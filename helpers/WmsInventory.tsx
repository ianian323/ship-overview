// Server-only inventory reporting and read-only GLINK queries.
import { sql } from "kysely";
import { db } from "./db";
import { WmsReadProtocol } from "./WmsReadProtocol";
import { WmsInternalConfig } from "./WmsInternalConfig";
import { WmsProductNames } from "./WmsProductNames";

const GATEWAY = "https://edi-glink.800best.com/gateway/api/glink";
const MAX_BATCH = 200;
const rec = (value: unknown): Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const clean = (value: unknown, max = 256) => typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;
const number = (value: unknown): number | null => {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value.trim())) return Number(value);
  return null;
};
const n = (value: unknown) => value === null || value === undefined ? null : Number(value);
const iso = (value: Date | string | null | undefined) => value ? new Date(value).toISOString() : null;

export type InventoryFilter = "all" | "available" | "zero" | "unknown" | "allocated" | "quarantined";
export type InventorySort = "sku" | "available_desc" | "available_asc" | "total_desc" | "total_asc" | "updated_desc" | "updated_asc";
export type InventoryListInput = { search?: string; filter: InventoryFilter; sort: InventorySort; page: number; pageSize: number };

function credentials() {
  const partnerId = process.env.WMS_ACCESS_ID;
  const partnerKey = process.env.WMS_SECRET_KEY;
  if (!partnerId || !partnerKey) throw new Error("後端尚未設定 WMS 金鑰。");
  return { partnerId, partnerKey, customerCode: WmsInternalConfig.customerCode, warehouseCode: WmsInternalConfig.warehouseCode };
}

async function callInventory(skus: string[]) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25_000);
  try {
    const response = await fetch(GATEWAY, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8", Accept: "application/json" },
      body: WmsReadProtocol.inventory({ ...credentials(), skus }),
      redirect: "error",
      cache: "no-store",
      signal: controller.signal,
    });
    const raw = await response.text();
    if (raw.length > 4 * 1048576) throw new Error("WMS 回傳資料過大。");
    let root: Record<string, unknown>;
    try { root = rec(JSON.parse(raw)); } catch { throw new Error(`WMS 回傳格式不正確（HTTP ${response.status}）。`); }
    if (!response.ok || root.success !== true) throw new Error(`WMS 未接受庫存查詢（HTTP ${response.status}）。`);
    return root;
  } catch (error) {
    if (controller.signal.aborted) throw new Error("WMS 庫存查詢逾時。");
    throw error;
  } finally { clearTimeout(timer); }
}

function parseRows(skus: string[], root: Record<string, unknown>) {
  const requested = new Set(skus);
  const rows = (Array.isArray(root.inventoryVOList) ? root.inventoryVOList : []).map(rec)
    .filter(row => row.warehouseCode == null || row.warehouseCode === WmsInternalConfig.warehouseCode)
    .map(row => ({
      sku: clean(row.sku, 128), name: WmsProductNames.direct(row)?.name ?? null, barcode: clean(row.barcode ?? row.barCode, 128),
      total: number(row.total), available: number(row.available), allocated: number(row.allocated), quarantined: number(row.quarantined),
      holdQuantity: number(row.holdQty), missingQuantity: number(row.missingQty), stockStatus: clean(row.stockStatus, 80),
    }))
    .filter((row): row is typeof row & { sku: string } => !!row.sku && requested.has(row.sku));
  const merged = new Map<string, (typeof rows)[number]>();
  const add = (a: number | null, b: number | null) => a === null && b === null ? null : (a ?? 0) + (b ?? 0);
  for (const row of rows) {
    const prior = merged.get(row.sku);
    if (!prior) { merged.set(row.sku, row); continue; }
    const statuses = [...new Set([prior.stockStatus, row.stockStatus].filter((v): v is string => !!v))];
    merged.set(row.sku, { ...prior, name: prior.name ?? row.name, barcode: prior.barcode ?? row.barcode,
      total: add(prior.total, row.total), available: add(prior.available, row.available), allocated: add(prior.allocated, row.allocated),
      quarantined: add(prior.quarantined, row.quarantined), holdQuantity: add(prior.holdQuantity, row.holdQuantity), missingQuantity: add(prior.missingQuantity, row.missingQuantity),
      stockStatus: statuses.length ? statuses.join(",") : null });
  }
  for (const sku of skus) if (!merged.has(sku)) merged.set(sku, { sku, name: null, barcode: null, total: null, available: null, allocated: null, quarantined: null, holdQuantity: null, missingQuantity: null, stockStatus: null });
  return [...merged.values()];
}

async function save(rows: ReturnType<typeof parseRows>, source: "quick_lookup" | "inventory_refresh") {
  const checkedAt = new Date();
  await db.transaction().execute(async trx => {
    await trx.insertInto("wmsInventory").values(rows.map(row => ({ ...row, checkedAt })))
      .onConflict(c => c.column("sku").doUpdateSet(eb => ({
        name: sql`COALESCE(excluded.name, wms_inventory.name)`, barcode: sql`COALESCE(excluded.barcode, wms_inventory.barcode)`,
        stockStatus: sql`COALESCE(excluded.stock_status, wms_inventory.stock_status)`, total: eb.ref("excluded.total"), available: eb.ref("excluded.available"),
        allocated: eb.ref("excluded.allocated"), quarantined: eb.ref("excluded.quarantined"), holdQuantity: eb.ref("excluded.holdQuantity"),
        missingQuantity: eb.ref("excluded.missingQuantity"), checkedAt: eb.ref("excluded.checkedAt"),
      }))).execute();
    await trx.insertInto("wmsInventorySnapshots").values(rows.map(row => ({ syncRunId: null, source, sku: row.sku, total: row.total, available: row.available, allocated: row.allocated, checkedAt }))).execute();
  });
  return checkedAt;
}

function applyFilter<T extends { where: Function }>(query: T, filter: InventoryFilter): T {
  if (filter === "available") return query.where("available", ">", 0) as T;
  if (filter === "zero") return query.where("available", "=", 0) as T;
  if (filter === "unknown") return query.where("available", "is", null).where("total", "is", null) as T;
  if (filter === "allocated") return query.where("allocated", ">", 0) as T;
  if (filter === "quarantined") return query.where("quarantined", ">", 0) as T;
  return query;
}

function applySearch<T extends { where: Function }>(query: T, search?: string): T {
  if (!search) return query;
  const escaped = search.replace(/[\\%_]/g, "\\$&");
  return query.where((eb: any) => eb.or([
    eb("sku", "ilike", `%${escaped}%`), eb("name", "ilike", `%${escaped}%`), eb("barcode", "ilike", `%${escaped}%`),
  ])) as T;
}

function rowView(row: any) {
  return { sku: row.sku, name: row.name, barcode: row.barcode, total: n(row.total), available: n(row.available), allocated: n(row.allocated),
    quarantined: n(row.quarantined), holdQuantity: n(row.holdQuantity), missingQuantity: n(row.missingQuantity), stockStatus: row.stockStatus, checkedAt: iso(row.checkedAt)! };
}

async function list(input: InventoryListInput) {
  let rowsQuery: any = db.selectFrom("wmsInventory").selectAll();
  rowsQuery = applySearch(applyFilter(rowsQuery, input.filter), input.search);
  const order = input.sort;
  // SKUs that WMS returned no stock for go last, so the list opens on real stock data.
  rowsQuery = rowsQuery.orderBy(sql`(total IS NULL AND available IS NULL AND allocated IS NULL) ASC`);
  if (order === "available_desc") rowsQuery = rowsQuery.orderBy(sql`available DESC NULLS LAST`);
  else if (order === "available_asc") rowsQuery = rowsQuery.orderBy(sql`available ASC NULLS LAST`);
  else if (order === "total_desc") rowsQuery = rowsQuery.orderBy(sql`total DESC NULLS LAST`);
  else if (order === "total_asc") rowsQuery = rowsQuery.orderBy(sql`total ASC NULLS LAST`);
  else if (order === "updated_asc") rowsQuery = rowsQuery.orderBy("checkedAt", "asc");
  else if (order === "updated_desc") rowsQuery = rowsQuery.orderBy("checkedAt", "desc");
  else rowsQuery = rowsQuery.orderBy("sku", "asc");
  let countQuery: any = db.selectFrom("wmsInventory").select(eb => eb.fn.countAll<string>().as("count"));
  countQuery = applySearch(applyFilter(countQuery, input.filter), input.search);
  const [rows, count, summary] = await Promise.all([
    rowsQuery.offset((input.page - 1) * input.pageSize).limit(input.pageSize).execute(), countQuery.executeTakeFirstOrThrow(),
    sql<any>`SELECT
      count(*) FILTER (WHERE total IS NOT NULL OR available IS NOT NULL OR allocated IS NOT NULL OR quarantined IS NOT NULL OR hold_quantity IS NOT NULL OR missing_quantity IS NOT NULL) AS known_skus,
      sum(total) FILTER (WHERE total IS NOT NULL) AS total_sum,
      sum(available) FILTER (WHERE available IS NOT NULL) AS available_sum,
      sum(allocated) FILTER (WHERE allocated IS NOT NULL) AS allocated_sum,
      count(*) FILTER (WHERE available = 0) AS zero_available,
      count(*) FILTER (WHERE total IS NULL AND available IS NULL AND allocated IS NULL AND quarantined IS NULL AND hold_quantity IS NULL AND missing_quantity IS NULL) AS unknown_skus,
      max(checked_at) AS last_updated
      FROM wms_inventory`.execute(db),
  ]);
  // The db helper's CamelCasePlugin renames raw-SQL result columns too (known_skus → knownSkus).
  const s = summary.rows[0];
  return { rows: rows.map(rowView), total: Number(count.count), page: input.page, pageSize: input.pageSize,
    summary: { knownSkus: Number(s.knownSkus ?? 0), total: n(s.totalSum), available: n(s.availableSum), allocated: n(s.allocatedSum), zeroAvailable: Number(s.zeroAvailable ?? 0), unknownSkus: Number(s.unknownSkus ?? 0), lastUpdatedAt: iso(s.lastUpdated) } };
}

async function detail(sku: string) {
  const [inventory, inbound, history] = await Promise.all([
    db.selectFrom("wmsInventory").selectAll().where("sku", "=", sku).executeTakeFirst(),
    db.selectFrom("wmsAsnLines as l").innerJoin("wmsAsns as a", "a.asnNumber", "l.asnNumber")
      .select(["a.asnNumber", "a.wmsAsnNumber", "a.status", "a.stage", "a.putawayStage", "a.receiveTime", "a.putawayTime", "l.expectedQuantity", "l.receivedQuantity", "l.putawayQuantity"])
      .where("l.sku", "=", sku).orderBy(sql`COALESCE(a.putaway_time, a.receive_time, a.arrival_time, a.last_seen_at) DESC`).limit(100).execute(),
    db.selectFrom("wmsInventorySnapshots").select(["total", "available", "allocated", "checkedAt", "source"]).where("sku", "=", sku).orderBy("checkedAt", "desc").limit(120).execute(),
  ]);
  if (!inventory) return null;
  const [pending, consumption] = await Promise.all([
    sql<{ orderNumber: string; extOrderNumber: string | null; stage: string | null; createdInWmsAt: Date | null }>`
      SELECT DISTINCT o.order_number AS "orderNumber", o.ext_order_number AS "extOrderNumber", o.stage,
        o.created_in_wms_at AS "createdInWmsAt"
      FROM wms_order_items i JOIN wms_orders o ON o.order_number=i.order_number
      WHERE i.sku=${sku} AND i.is_order_marker=false AND o.stage IS DISTINCT FROM 'SHIPPED'
        AND o.status IS DISTINCT FROM 'CANCELLED' AND o.status IS DISTINCT FROM 'HELD'
      ORDER BY "createdInWmsAt" DESC NULLS LAST LIMIT 100`.execute(db),
    sql<{day: string; orders: string; units: string | null}>`
      SELECT to_char(o.shipped_at AT TIME ZONE 'Asia/Taipei','YYYY-MM-DD') AS day,
        count(DISTINCT o.order_number) AS orders,
        sum(i.quantity) FILTER (WHERE i.quantity IS NOT NULL) AS units
      FROM wms_order_items i JOIN wms_orders o ON o.order_number=i.order_number
      WHERE i.sku=${sku} AND i.is_order_marker=false AND o.stage='SHIPPED'
        AND o.status IS DISTINCT FROM 'CANCELLED' AND o.status IS DISTINCT FROM 'HELD'
        AND o.shipped_at >= now()-interval '30 days'
      GROUP BY 1 ORDER BY 1`.execute(db),
  ]);
  const totalUnits = consumption.rows.some(x => x.units !== null) ? consumption.rows.reduce((a,x)=>a+Number(x.units??0),0) : null;
  const dailyAverage = totalUnits === null ? null : totalUnits/30;
  const available = n(inventory.available);
  const coverDays = available !== null && dailyAverage !== null && dailyAverage > 0 ? available/dailyAverage : null;
  return { inventory: rowView(inventory), inbound: inbound.map(r => ({ asnNumber: r.asnNumber, wmsAsnNumber: r.wmsAsnNumber, expectedQuantity: n(r.expectedQuantity), receivedQuantity: n(r.receivedQuantity), putawayQuantity: n(r.putawayQuantity), status: r.status, stage: r.stage, putawayStage: r.putawayStage, receiveTime: iso(r.receiveTime), putawayTime: iso(r.putawayTime) })),
    history: history.map(r => ({ total: n(r.total), available: n(r.available), allocated: n(r.allocated), checkedAt: iso(r.checkedAt)!, source: r.source })),
    pendingOrders: pending.rows.map(r=>({orderNumber:r.orderNumber,externalNumber:r.extOrderNumber,stage:r.stage,createdAt:iso(r.createdInWmsAt)})),
    consumption: { shippedUnits30d: totalUnits, shippedOrderCount30d: consumption.rows.reduce((a,r)=>a+Number(r.orders),0),
      dailyAverage, coverDays, trend: consumption.rows.map(r=>({day:r.day, units:n(r.units), orders:Number(r.orders)})) } };
}

async function insights() {
  const results = await Promise.allSettled([
    sql<{ asnNumber:string; sku:string; name:string|null; expected:string|null; received:string|null; putaway:string|null; stage:string|null; updatedAt:Date|null }>`
      SELECT a.asn_number AS "asnNumber", l.sku, max(v.name) AS name,
        sum(l.expected_quantity) AS expected, sum(l.received_quantity) AS received,
        sum(l.putaway_quantity) AS putaway,
        max(COALESCE(a.putaway_stage,a.stage,a.status)) AS stage,
        max(COALESCE(a.receive_time,a.arrival_time,a.last_seen_at)) AS "updatedAt"
      FROM wms_asn_lines l JOIN wms_asns a ON a.asn_number=l.asn_number
      LEFT JOIN wms_inventory v ON v.sku=l.sku
      WHERE l.sku IS NOT NULL AND a.asn_type IN ('SUPPLIER_RECEIPT','PURCHASE')
        AND a.status IS DISTINCT FROM 'VOID' AND a.status IS DISTINCT FROM 'Voided'
        AND l.sku !~ '^PA[0-9]{6}-[0-9]{8}$'
      GROUP BY a.asn_number,l.sku
      HAVING sum(l.expected_quantity) > coalesce(sum(l.received_quantity),0)
      ORDER BY "updatedAt" DESC NULLS LAST LIMIT 30`.execute(db),
    sql<{day:string;orders:string;units:string|null}>`
      SELECT to_char(o.shipped_at AT TIME ZONE 'Asia/Taipei','YYYY-MM-DD') AS day,
        count(DISTINCT o.order_number) AS orders, sum(i.quantity) FILTER(WHERE i.quantity IS NOT NULL) AS units
      FROM wms_orders o JOIN wms_order_items i ON i.order_number=o.order_number AND i.is_order_marker=false
      WHERE o.stage='SHIPPED' AND o.status IS DISTINCT FROM 'CANCELLED'
        AND o.shipped_at >= now()-interval '30 days'
      GROUP BY 1 ORDER BY 1`.execute(db),
    sql<{day:string;total:string|null;available:string|null;allocated:string|null;sampledSkus:string}>`
      WITH per_day AS (
        SELECT DISTINCT ON (sku, (checked_at AT TIME ZONE 'Asia/Taipei')::date)
          sku, (checked_at AT TIME ZONE 'Asia/Taipei')::date AS day,
          total, available, allocated
        FROM wms_inventory_snapshots
        WHERE checked_at >= now()-interval '30 days'
        ORDER BY sku, (checked_at AT TIME ZONE 'Asia/Taipei')::date, checked_at DESC, id DESC
      )
      SELECT to_char(day,'YYYY-MM-DD') AS day, sum(total) AS total, sum(available) AS available,
        sum(allocated) AS allocated, count(*) AS "sampledSkus"
      FROM per_day GROUP BY day ORDER BY day`.execute(db),
    db.selectFrom("wmsInventory").select(eb=>eb.fn.countAll<string>().as("count")).executeTakeFirstOrThrow()
  ]);
  const [inboundResult, trendResult, stockResult, coveredResult] = results;
  const check = (r:PromiseSettledResult<unknown>,label:string) => {
    if(r.status==="rejected"){ console.error("inventory-insights "+label+":",r.reason instanceof Error?r.reason.message:"unknown");return "該區資料讀取失敗"; }
    return undefined;
  };
  const errors={inbound:check(inboundResult,"inbound"),shipped:check(trendResult,"shipped"),stock:check(stockResult,"stock")};
  const inbound=inboundResult.status==="fulfilled"?inboundResult.value:{rows:[]};
  const trend=trendResult.status==="fulfilled"?trendResult.value:{rows:[]};
  const stock=stockResult.status==="fulfilled"?stockResult.value:{rows:[]};
  const covered=coveredResult.status==="fulfilled"?coveredResult.value:{count:"0"};
  return {
    errors,
    inbound: inbound.rows.map(r=>({asnNumber:r.asnNumber,sku:r.sku,name:r.name,expected:n(r.expected),received:n(r.received),putaway:n(r.putaway),stage:r.stage,updatedAt:iso(r.updatedAt)})),
    stockTrend:stock.rows.map(r=>({day:r.day,total:n(r.total),available:n(r.available),allocated:n(r.allocated),sampledSkus:Number(r.sampledSkus)})),
    shippedTrend:trend.rows.map(r=>({day:r.day,orders:Number(r.orders),units:n(r.units)})),
    coveredSkus:Number(covered.count)
  };
}

async function resolveTokens(tokens: string[]) {
  const resolved = new Set<string>(); const unresolved: string[] = [];
  for (const token of tokens) {
    const exact = await db.selectFrom("wmsInventory").select("sku").where(eb => eb.or([eb("sku", "=", token), eb("barcode", "=", token)])).limit(1).executeTakeFirst();
    if (exact) { resolved.add(exact.sku); continue; }
    if (/^[A-Za-z0-9_.\-]{1,128}$/.test(token)) { resolved.add(token); continue; }
    const matches = await db.selectFrom("wmsInventory").select("sku").where("name", "ilike", `%${token.replace(/[\\%_]/g, "\\$&")}%`).orderBy("checkedAt", "desc").limit(20).execute();
    if (!matches.length) unresolved.push(token); else matches.forEach(row => resolved.add(row.sku));
    if (resolved.size > MAX_BATCH) throw new Error("符合的商品超過 200 個，請縮小查詢範圍。");
  }
  return { skus: [...resolved], unresolved };
}

async function lookup(tokens: string[]) {
  const resolved = await resolveTokens(tokens);
  if (!resolved.skus.length) return { rows: [], unresolved: resolved.unresolved, checkedAt: null };
  const parsed = parseRows(resolved.skus, await callInventory(resolved.skus));
  const checkedAt = await save(parsed, "quick_lookup");
  const rows = await db.selectFrom("wmsInventory").selectAll().where("sku", "in", resolved.skus).orderBy("sku").execute();
  return { rows: rows.map(rowView), unresolved: resolved.unresolved, checkedAt: checkedAt.toISOString() };
}

async function refreshAll() {
  const stale = new Date(Date.now() - 20 * 60_000);
  await db.updateTable("wmsInventoryRefreshRuns").set({ status: "failed", finishedAt: new Date(), errorMessage: "更新逾時中斷。" }).where("status", "=", "running").where("startedAt", "<", stale).execute();
  const skus = (await db.selectFrom("wmsInventory").select("sku").orderBy("sku").execute()).map(r => r.sku);
  let run: any;
  try { run = await db.insertInto("wmsInventoryRefreshRuns").values({ status: "running", totalSkus: skus.length }).returningAll().executeTakeFirstOrThrow(); }
  catch { throw new Error("已有庫存更新正在進行，請勿重複送出。"); }
  let succeeded = 0, failed = 0; const errors: string[] = []; let lastSuccess: Date | null = null;
  for (let i = 0; i < skus.length; i += MAX_BATCH) {
    const batch = skus.slice(i, i + MAX_BATCH);
    try { const parsed = parseRows(batch, await callInventory(batch)); lastSuccess = await save(parsed, "inventory_refresh"); succeeded += batch.length; }
    catch (error) { failed += batch.length; errors.push(`${batch[0]}～${batch[batch.length - 1]}：${error instanceof Error ? error.message : "查詢失敗"}`); }
  }
  const status = failed === 0 ? "succeeded" : succeeded > 0 ? "partial" : "failed";
  const finished = await db.updateTable("wmsInventoryRefreshRuns").set({ status, finishedAt: new Date(), succeededSkus: succeeded, failedSkus: failed, untouchedSkus: Math.max(0, skus.length - succeeded - failed), lastSuccessAt: lastSuccess, errorMessage: errors.length ? errors.join("；").slice(0, 4000) : null }).where("id", "=", run.id).returningAll().executeTakeFirstOrThrow();
  return { id: String(finished.id), status, total: skus.length, succeeded, failed, untouched: Math.max(0, skus.length - succeeded - failed), lastSuccessAt: iso(lastSuccess), errorMessage: finished.errorMessage };
}

async function exportRows(input: Omit<InventoryListInput, "page" | "pageSize">) {
  return (await list({ ...input, page: 1, pageSize: 100000 })).rows;
}

export const WmsInventory = Object.freeze({ list, detail, insights, lookup, refreshAll, exportRows });