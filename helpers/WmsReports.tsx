// Server-only. Read-only reports over the synced WMS tables. Order-marker lines (SKU = order number) are excluded from product statistics.
import { sql, type Expression, type SqlBool } from "kysely";
import { createHash } from "node:crypto";
import { db } from "./db";
import { WmsSync } from "./WmsSync";
import { TrackingLabels } from "./TrackingLabels";
import type { InputType as ShippingInput, OutputType as ShippingOutput } from "../endpoints/shipping-orders_POST.schema";
import type { OutputType as DashboardOutput } from "../endpoints/dashboard_GET.schema";

const PAGE_SIZE = 50;
const OPEN = sql<SqlBool>`(o.status IS DISTINCT FROM 'CANCELLED' AND o.status IS DISTINCT FROM 'HELD' AND o.stage IS DISTINCT FROM 'SHIPPED')`;
const SHIPPED = sql<SqlBool>`(o.status IS DISTINCT FROM 'CANCELLED' AND o.status IS DISTINCT FROM 'HELD' AND o.stage = 'SHIPPED')`;
const HELD = sql<SqlBool>`(o.status = 'HELD')`;
const CANCELLED = sql<SqlBool>`(o.status = 'CANCELLED')`;
const byView: Record<ShippingInput["view"], Expression<SqlBool> | null> = { open: OPEN, shipped: SHIPPED, held: HELD, cancelled: CANCELLED, all: null };
const n = (v: unknown) => v === null || v === undefined ? 0 : Number(v);
const nn = (v: unknown) => v === null || v === undefined ? null : Number(v);
function dayStart(day: string) { return new Date(`${day}T00:00:00+08:00`); }
function nextDay(day: string) { return new Date(dayStart(day).getTime() + 86_400_000); }

async function freshness() {
  const o = await WmsSync.overview();
  return { lastUpdatedAt: o.lastSucceeded?.finishedAt?.toISOString() ?? null, coverageFrom: o.coverageFrom?.toISOString() ?? null };
}

async function shippingOrders(input: ShippingInput): Promise<ShippingOutput> {
  const summaryRow = await db.selectFrom("wmsOrders as o").select([
    sql<string>`count(*)`.as("all"), sql<string>`count(*) FILTER (WHERE ${OPEN})`.as("open"), sql<string>`count(*) FILTER (WHERE ${SHIPPED})`.as("shipped"),
    sql<string>`count(*) FILTER (WHERE ${HELD})`.as("held"), sql<string>`count(*) FILTER (WHERE ${CANCELLED})`.as("cancelled"),
  ]).executeTakeFirstOrThrow();
  const openByStage = await db.selectFrom("wmsOrders as o").select(["o.stage", sql<string>`count(*)`.as("count")]).where(OPEN).groupBy("o.stage").orderBy(sql`count(*)`, "desc").execute();

  let query = db.selectFrom("wmsOrders as o");
  const condition = byView[input.view];
  if (condition) query = query.where(condition);
  if (input.stage) query = query.where("o.stage", "=", input.stage);
  const column = input.dateField === "shipped" ? "o.shippedAt" : "o.createdInWmsAt";
  if (input.from) query = query.where(column, ">=", dayStart(input.from));
  if (input.to) query = query.where(column, "<", nextDay(input.to));
  if (input.keyword) { const like = `%${input.keyword}%`; const tracking = `%${input.keyword.replace(/-/g, "")}%`; query = query.where(eb => eb.or([eb("o.extOrderNumber", "ilike", like), eb("o.orderNumber", "ilike", like), eb("o.trackingNumber", "ilike", tracking)])); }
  if (input.sku) { const sku = input.sku; query = query.where(eb => eb.exists(eb.selectFrom("wmsOrderItems as i").select("i.sku").whereRef("i.orderNumber", "=", "o.orderNumber").where("i.isOrderMarker", "=", false).where("i.sku", "ilike", `${sku}%`))); }
  const totalRow = await query.select(sql<string>`count(*)`.as("total")).executeTakeFirstOrThrow();
  let ordered = query;
  if (input.sort === "created_asc") ordered = ordered.orderBy(sql`o.created_in_wms_at ASC NULLS LAST`);
  else if (input.sort === "created_desc") ordered = ordered.orderBy(sql`o.created_in_wms_at DESC NULLS LAST`);
  else if (input.sort === "stage_changed_asc") ordered = ordered.orderBy(sql`o.stage_changed_at ASC NULLS LAST`);
  else if (input.sort === "stage_changed_desc") ordered = ordered.orderBy(sql`o.stage_changed_at DESC NULLS LAST`);
  else {
    const duration = sql`EXTRACT(EPOCH FROM (CASE WHEN o.stage = 'SHIPPED' AND o.shipped_at IS NOT NULL THEN o.shipped_at ELSE now() END) - o.created_in_wms_at)`;
    ordered = input.sort === "days_asc" ? ordered.orderBy(sql`${duration} ASC NULLS LAST`) : ordered.orderBy(sql`${duration} DESC NULLS LAST`);
  }
  const rows = await ordered.select(["o.orderNumber", "o.extOrderNumber", "o.stage", "o.status", "o.itemQuantity", "o.itemLineCount", "o.packageCount", "o.createdInWmsAt", "o.shippedAt", "o.lastSeenAt", "o.stageChangedAt", "o.exceptionCode", "o.exceptionMessage", "o.carrier", "o.trackingNumber", "o.trackingStatus"])
    .orderBy("o.orderNumber", "asc").limit(PAGE_SIZE).offset((input.page - 1) * PAGE_SIZE).execute();
  const externalNumbers=[...new Set(rows.map(r=>r.extOrderNumber).filter((v):v is string=>!!v))];
  const related=externalNumbers.length?await db.selectFrom("wmsOrders")
    .select(["extOrderNumber",sql<string>`count(*) FILTER (WHERE stage = 'SHIPPED' AND status IS DISTINCT FROM 'CANCELLED')`.as("shippedCount")])
    .where("extOrderNumber","in",externalNumbers).groupBy("extOrderNumber").execute():[];
  const relatedCounts=new Map(related.map(r=>[r.extOrderNumber,Number(r.shippedCount)]));
  const now = Date.now();
  return {
    summary: { all: n(summaryRow.all), open: n(summaryRow.open), shipped: n(summaryRow.shipped), held: n(summaryRow.held), cancelled: n(summaryRow.cancelled), openByStage: openByStage.map(r => ({ stage: r.stage, count: n(r.count) })) },
    rows: rows.map(r => {
      const end = r.stage === "SHIPPED" && r.shippedAt ? r.shippedAt.getTime() : now;
      return {
        rowKey: createHash("sha256").update(r.orderNumber).digest("hex"), lookupNumber: r.extOrderNumber ?? r.orderNumber, stage: r.stage, status: r.status,
        // WMS reports item quantities as shipped quantities: they are 0 until the order ships, so they are unknown before that.
        itemQuantity: r.stage === "SHIPPED" ? n(r.itemQuantity) : null, itemLines: r.itemLineCount, packageCount: r.packageCount,
        createdInWmsAt: r.createdInWmsAt?.toISOString() ?? null, shippedAt: r.shippedAt?.toISOString() ?? null,
        lastSeenAt:r.lastSeenAt?.toISOString()??null,stageChangedAt:r.stageChangedAt?.toISOString()??null,
        relatedShippedCount:r.extOrderNumber?Math.max(0,(relatedCounts.get(r.extOrderNumber)??0)-(r.stage==="SHIPPED"?1:0)):0,
        days: r.createdInWmsAt ? Math.max(0, Math.round((end - r.createdInWmsAt.getTime()) / 8_640_000) / 10) : null,
        exception: r.exceptionCode || r.exceptionMessage ? [r.exceptionCode, r.exceptionMessage].filter(Boolean).join("：") : null,
        carrierName: TrackingLabels.carrierNames[TrackingLabels.kind(r.carrier)],
        trackingNumber: TrackingLabels.format(r.trackingNumber, TrackingLabels.kind(r.carrier)), trackingStatus: r.trackingStatus,
      };
    }),
    total: n(totalRow.total), page: input.page, pageSize: PAGE_SIZE, ...(await freshness()),
  };
}

async function dashboard(): Promise<DashboardOutput> {
  const tz = sql.lit("Asia/Taipei");
  const today = await sql<{ todayStart: Date; yesterdayStart: Date }>`SELECT (date_trunc('day', now() AT TIME ZONE ${tz}) AT TIME ZONE ${tz}) AS today_start, ((date_trunc('day', now() AT TIME ZONE ${tz}) - interval '1 day') AT TIME ZONE ${tz}) AS yesterday_start`.execute(db);
  const { todayStart, yesterdayStart } = today.rows[0];
  const counts = await db.selectFrom("wmsOrders as o").select([
    sql<string>`count(*) FILTER (WHERE o.created_in_wms_at >= ${todayStart})`.as("createdToday"),
    sql<string>`count(*) FILTER (WHERE o.created_in_wms_at >= ${yesterdayStart} AND o.created_in_wms_at < ${todayStart})`.as("createdYesterday"),
    sql<string>`count(*) FILTER (WHERE ${SHIPPED} AND o.shipped_at >= ${todayStart})`.as("shippedToday"),
    sql<string>`count(*) FILTER (WHERE ${SHIPPED} AND o.shipped_at >= ${yesterdayStart} AND o.shipped_at < ${todayStart})`.as("shippedYesterday"),
    sql<string>`count(*) FILTER (WHERE ${OPEN})`.as("open"),
    sql<string>`count(*) FILTER (WHERE ${HELD})`.as("held"),
    sql<string>`count(*) FILTER (WHERE ${CANCELLED} AND o.created_in_wms_at >= now() - interval '30 days')`.as("cancelled30"),
    sql<string>`count(*) FILTER (WHERE ${OPEN} AND (o.exception_code IS NOT NULL OR o.exception_message IS NOT NULL))`.as("exceptions"),
    sql<string>`count(*) FILTER (WHERE ${OPEN} AND now() - o.created_in_wms_at < interval '2 days')`.as("age0"),
    sql<string>`count(*) FILTER (WHERE ${OPEN} AND now() - o.created_in_wms_at >= interval '2 days' AND now() - o.created_in_wms_at < interval '4 days')`.as("age2"),
    sql<string>`count(*) FILTER (WHERE ${OPEN} AND now() - o.created_in_wms_at >= interval '4 days' AND now() - o.created_in_wms_at < interval '8 days')`.as("age4"),
    sql<string>`count(*) FILTER (WHERE ${OPEN} AND now() - o.created_in_wms_at >= interval '8 days')`.as("age8"),
    sql<string>`count(*) FILTER (WHERE ${OPEN} AND o.created_in_wms_at IS NULL)`.as("ageUnknown"),
    sql<string | null>`avg(extract(epoch FROM o.shipped_at - o.created_in_wms_at) / 86400) FILTER (WHERE ${SHIPPED} AND o.shipped_at >= now() - interval '30 days' AND o.created_in_wms_at IS NOT NULL)`.as("avgDays"),
    sql<string | null>`percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM o.shipped_at - o.created_in_wms_at) / 86400) FILTER (WHERE ${SHIPPED} AND o.shipped_at >= now() - interval '30 days' AND o.created_in_wms_at IS NOT NULL)`.as("medianDays"),
    sql<string>`count(*) FILTER (WHERE ${SHIPPED} AND o.shipped_at >= now() - interval '30 days' AND o.created_in_wms_at IS NOT NULL)`.as("shippedSample"),
  ]).executeTakeFirstOrThrow();

  const trend = await sql<{ day: string; created: string; shipped: string }>`
    WITH days AS (SELECT generate_series(date_trunc('day', now() AT TIME ZONE ${tz}) - interval '29 days', date_trunc('day', now() AT TIME ZONE ${tz}), interval '1 day') AS d)
    SELECT to_char(days.d, 'YYYY-MM-DD') AS day,
      (SELECT count(*) FROM wms_orders o WHERE (o.created_in_wms_at AT TIME ZONE ${tz}) >= days.d AND (o.created_in_wms_at AT TIME ZONE ${tz}) < days.d + interval '1 day') AS created,
      (SELECT count(*) FROM wms_orders o WHERE ${SHIPPED} AND (o.shipped_at AT TIME ZONE ${tz}) >= days.d AND (o.shipped_at AT TIME ZONE ${tz}) < days.d + interval '1 day') AS shipped
    FROM days ORDER BY days.d`.execute(db);

  const risk = await sql<{ sku: string; name: string | null; openOrders: string; neededQuantity: string | null; available: string | null; total: string | null; allocated: string | null; checkedAt: Date | null }>`
    SELECT i.sku, COALESCE(max(r.name),max(v.name),max(i.name)) AS name, count(DISTINCT o.order_number) AS open_orders, NULL::numeric AS needed_quantity,
      max(v.available) AS available, max(v.total) AS total, max(v.allocated) AS allocated, max(v.checked_at) AS checked_at
    FROM wms_order_items i JOIN wms_orders o ON o.order_number = i.order_number LEFT JOIN wms_inventory v ON v.sku = i.sku LEFT JOIN product_name_registry r ON r.sku=i.sku
    WHERE ${OPEN} AND i.is_order_marker = false AND i.sku IS NOT NULL
    GROUP BY i.sku`.execute(db);
  const riskRows = risk.rows.map(r => ({ sku: r.sku, name: r.name, openOrders: n(r.openOrders), neededQuantity: nn(r.neededQuantity), available: nn(r.available), total: nn(r.total), allocated: nn(r.allocated), checked: !!r.checkedAt }));
  const zero = riskRows.filter(r => r.checked && r.available === 0).sort((a, b) => b.openOrders - a.openOrders || (b.neededQuantity ?? 0) - (a.neededQuantity ?? 0));

  const top = await sql<{ sku: string; name: string | null; quantity: string; orders: string }>`
    SELECT i.sku, COALESCE(max(r.name),max(i.name)) AS name, sum(i.quantity) AS quantity, count(DISTINCT o.order_number) AS orders
    FROM wms_order_items i JOIN wms_orders o ON o.order_number = i.order_number LEFT JOIN product_name_registry r ON r.sku=i.sku
    WHERE ${SHIPPED} AND o.shipped_at >= now() - interval '30 days' AND i.is_order_marker = false AND i.sku IS NOT NULL
    GROUP BY i.sku ORDER BY sum(i.quantity) DESC NULLS LAST, i.sku LIMIT 10`.execute(db);

  return {
    ...(await freshness()),
    today: { created: n(counts.createdToday), shipped: n(counts.shippedToday) },
    yesterday: { created: n(counts.createdYesterday), shipped: n(counts.shippedYesterday) },
    open: n(counts.open), held: n(counts.held), cancelled30: n(counts.cancelled30), exceptions: n(counts.exceptions),
    aging: { upTo1: n(counts.age0), from2To3: n(counts.age2), from4To7: n(counts.age4), over7: n(counts.age8), unknown: n(counts.ageUnknown) },
    shipDays: { average: nn(counts.avgDays), median: nn(counts.medianDays), sample: n(counts.shippedSample) },
    trend: trend.rows.map(r => ({ day: r.day, created: n(r.created), shipped: n(r.shipped) })),
    inventoryRisk: { skusInOpenOrders: riskRows.length, zeroAvailable: zero.length, unchecked: riskRows.filter(r => !r.checked || r.available === null).length, top: zero.slice(0, 10) },
    topShipped: top.rows.map(r => ({ sku: r.sku, name: r.name, quantity: n(r.quantity), orders: n(r.orders) })),
  };
}

export const WmsReports = Object.freeze({ shippingOrders, dashboard });
