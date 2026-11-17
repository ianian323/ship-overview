// Server-only. Manual, resumable, READ-ONLY sync from GLINK into the app database.
// Stores order numbers, SKUs, product names, quantities, stages and times only — never recipient data.
import { sql, type Selectable } from "kysely";
import { db } from "./db";
import type { WmsSyncRuns } from "./schema";
import { WmsReadProtocol } from "./WmsReadProtocol";
import { CompanyArrivals } from "./CompanyArrivals";
import { ArrivalAnalysis } from "./ArrivalAnalysis";
import { WmsInternalConfig } from "./WmsInternalConfig";
import { ShippingLabels } from "./ShippingLabels";
import { WmsProductNames } from "./WmsProductNames";

const GATEWAY = "https://edi-glink.800best.com/gateway/api/glink";
/** Bump when ShippingLabels learns to read more label layouts; older "unreadable" results are then retried once. */
const LABEL_PARSER_UPDATED_AT = new Date("2026-11-13T00:00:00+08:00");
const PAGE_SIZE = 100;
const STEP_BUDGET_MS = 40_000;
const LEASE_MS = 90_000;
const STALE_MS = 15 * 60_000;
const OVERLAP_MS = 30 * 60_000;
const INITIAL_DAYS = 30;
type Phase = "created" | "stages" | "shipping" | "open" | "asns" | "inventory" | "labels" | "done";
const ASN_PAGE_SIZE = 20; // ~60 KB per inbound order with its receiving details
const ASN_BACKFILL_DAYS = 90;
const LABEL_BATCH = 20;
const LABEL_PAGES_PER_RUN = 10; // ≤200 labels per update; the rest continue on the next update
const LABEL_LOOKBACK_DAYS = 7;
const OPEN_LOOKBACK_DAYS = 60;
const OPEN_FILTERS: { stage?: string; status?: string }[] = [
  ...["CREATED", "REVIEW", "DUE_OUT", "ALLOCATED", "RELEASED", "PICK", "PICKING", "PICKED", "PACK", "PACKING", "PACKED", "ROUTING"].map(stage => ({ stage })),
  { status: "HELD" },
];
type Run = Selectable<WmsSyncRuns>;

class SyncError extends Error { constructor(public stage: string, message: string) { super(message); } }

const rec = (v: unknown): Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {};
function secrets() { return [process.env.WMS_ACCESS_ID, process.env.WMS_SECRET_KEY].filter(Boolean) as string[]; }
function text(v: unknown, max = 256): string | null {
  if (typeof v !== "string") return null;
  const value = v.trim();
  if (!value || /[\u0000-\u001f]/.test(value) || secrets().some(secret => value.includes(secret))) return null;
  return value.slice(0, max);
}
function num(v: unknown): number | null { return typeof v === "number" && Number.isFinite(v) ? v : null; }
function time(v: unknown): Date | null {
  if (typeof v !== "string" || !v.trim()) return null;
  let source = v.trim().replace(/([+-]\d{2})(\d{2})$/, "$1:$2");
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(source)) source = source.replace(" ", "T") + "+08:00";
  const parsed = new Date(source);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}
/** GLINK expects Taiwan local time "yyyy-MM-dd HH:mm:ss". */
function taipei(date: Date) {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(date);
  const g = (t: string) => p.find(x => x.type === t)?.value ?? "00";
  return `${g("year")}-${g("month")}-${g("day")} ${g("hour")}:${g("minute")}:${g("second")}`;
}

function credentials() {
  const partnerId = process.env.WMS_ACCESS_ID; const partnerKey = process.env.WMS_SECRET_KEY;
  if (!partnerId || !partnerKey) throw new SyncError("WMS_CONNECTION", "後端尚未設定 WMS 金鑰。");
  return { partnerId, partnerKey, customerCode: WmsInternalConfig.customerCode, warehouseCode: WmsInternalConfig.warehouseCode };
}

class VendorRejected extends SyncError {}
async function call(body: string, stage: string): Promise<Record<string, unknown>> {
  const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 25_000);
  try {
    let response: Response;
    try { response = await fetch(GATEWAY, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8", Accept: "application/json" }, body, redirect: "error", signal: controller.signal, cache: "no-store" }); }
    catch { throw new SyncError(stage, controller.signal.aborted ? "WMS 回應逾時。" : "無法連線到 WMS。"); }
    const raw = await response.text();
    if (raw.length > 4 * 1048576) throw new SyncError(stage, "WMS 回傳資料過大。");
    let root: Record<string, unknown>;
    try { root = rec(JSON.parse(raw)); } catch { throw new SyncError(stage, `WMS 回傳非預期格式（HTTP ${response.status}）。`); }
    if (!response.ok || root.success !== true) {
      const code = text(root.code, 40); const safeCode = code && /^[A-Za-z0-9_:.-]+$/.test(code) ? code : null;
      console.log("wms rejected", stage, response.status, safeCode ?? "-", typeof root.message === "string" ? root.message.slice(0, 120).replace(/[\u0000-\u001f]/g, " ") : "-");
      throw new VendorRejected(stage, `WMS 未接受查詢（HTTP ${response.status}${safeCode ? "，代碼 " + safeCode : ""}）。`);
    }
    return root;
  } finally { clearTimeout(timer); }
}

async function saveOrders(rows: unknown[], stage: string): Promise<number> {
  const { customerCode, warehouseCode } = WmsInternalConfig;
  const now = new Date();
  const parsed = rows.map(rec).map(row => {
    if (row.customerCode !== customerCode || row.warehouseCode !== warehouseCode) throw new SyncError(stage, "WMS 回傳了不屬於本倉庫的資料，已停止更新。");
    const orderNumber = text(row.orderNumber, 128);
    if (!orderNumber) throw new SyncError(stage, "WMS 回傳的訂單缺少出庫單號。");
    const extOrderNumber = text(row.extOrderNumber, 128);
    const items = (Array.isArray(row.items) ? row.items.slice(0, 2000) : []).map(rec).map((item, lineIndex) => {
      const sku = text(item.sku, 128);
      const rawName = text(item.skuDescription, 256) ?? text(item.retailDescription, 256);
      return { orderNumber, lineIndex, sku, name: rawName && /\p{Script=Han}/u.test(rawName) ? rawName : null, quantity: num(item.quantity), isOrderMarker: !!sku && (sku === extOrderNumber || sku === orderNumber) };
    });
    const packageItems = (Array.isArray(row.packages) ? row.packages.slice(0, 200) : []).map(rec).flatMap((pkg, packageIndex) =>
      (Array.isArray(pkg.packageContents) ? pkg.packageContents.slice(0, 500) : []).map(rec).map((item, lineIndex) => ({ orderNumber, packageIndex, lineIndex, packageNumber: text(pkg.packageNumber, 128), sku: text(item.sku, 128), quantity: num(item.quantity) })));
    const real = items.filter(item => !item.isOrderMarker);
    const exception = rec(row.shippingExceptionVO);
    return {
      order: {
        orderNumber, extOrderNumber, stage: text(row.stage, 40), status: text(row.status, 40), omsStatus: text(row.omsOrderStatus, 40), carrier: text(row.carrier, 80),
        orderTime: time(row.orderTime), createdInWmsAt: time(row.orderCreatedTime), shippedAt: time(row.shippingTime),
        packageCount: Array.isArray(row.packages) ? row.packages.length : null,
        itemLineCount: real.length, itemQuantity: real.reduce((sum, item) => sum + (item.quantity ?? 0), 0), hasOrderMarker: items.some(item => item.isOrderMarker),
        exceptionCode: text(exception.code, 80), exceptionMessage: text(exception.message, 200), lastSeenAt: now,
      },
      items, packageItems,
    };
  });
  // WMS can return the same order twice in one page; keep the last copy so each order is written once.
  const orders = [...new Map(parsed.map(o => [o.order.orderNumber, o])).values()];
  if (!orders.length) return 0;
  const numbers = orders.map(o => o.order.orderNumber);
  await db.transaction().execute(async trx => {
    const existing = await trx.selectFrom("wmsOrders").select(["orderNumber", "stage", "status"]).where("orderNumber", "in", numbers).execute();
    const before = new Map(existing.map(row => [row.orderNumber, row]));
    await trx.insertInto("wmsOrders").values(orders.map(o => ({ ...o.order, firstSeenAt: now, stageChangedAt: now })))
      .onConflict(conflict => conflict.column("orderNumber").doUpdateSet(eb => ({
        extOrderNumber: eb.ref("excluded.extOrderNumber"), stage: eb.ref("excluded.stage"), status: eb.ref("excluded.status"), omsStatus: eb.ref("excluded.omsStatus"), carrier: eb.ref("excluded.carrier"),
        orderTime: eb.ref("excluded.orderTime"), createdInWmsAt: eb.ref("excluded.createdInWmsAt"), shippedAt: eb.ref("excluded.shippedAt"), packageCount: eb.ref("excluded.packageCount"),
        itemLineCount: eb.ref("excluded.itemLineCount"), itemQuantity: eb.ref("excluded.itemQuantity"), hasOrderMarker: eb.ref("excluded.hasOrderMarker"),
        exceptionCode: eb.ref("excluded.exceptionCode"), exceptionMessage: eb.ref("excluded.exceptionMessage"), lastSeenAt: eb.ref("excluded.lastSeenAt"),
        stageChangedAt: sql`CASE WHEN wms_orders.stage IS DISTINCT FROM excluded.stage OR wms_orders.status IS DISTINCT FROM excluded.status THEN excluded.last_seen_at ELSE wms_orders.stage_changed_at END`,
      }))).execute();
    const changed = orders.filter(o => { const prior = before.get(o.order.orderNumber); return !prior || prior.stage !== o.order.stage || prior.status !== o.order.status; });
    if (changed.length) await trx.insertInto("wmsStageHistory").values(changed.map(o => ({ orderNumber: o.order.orderNumber, stage: o.order.stage, status: o.order.status, seenAt: now }))).execute();
    await trx.deleteFrom("wmsOrderItems").where("orderNumber", "in", numbers).execute();
    await trx.deleteFrom("wmsPackageItems").where("orderNumber", "in", numbers).execute();
    const items = orders.flatMap(o => o.items);
    for (let i = 0; i < items.length; i += 1000) await trx.insertInto("wmsOrderItems").values(items.slice(i, i + 1000)).execute();
    const packageItems = orders.flatMap(o => o.packageItems);
    for (let i = 0; i < packageItems.length; i += 1000) await trx.insertInto("wmsPackageItems").values(packageItems.slice(i, i + 1000)).execute();
  });
  return orders.length;
}

async function saveInventory(runId: string, skus: string[], root: Record<string, unknown>) {
  const now = new Date();
  const rows = (Array.isArray(root.inventoryVOList) ? root.inventoryVOList : []).map(rec)
    .filter(row => row.warehouseCode == null || row.warehouseCode === WmsInternalConfig.warehouseCode)
    .map(row => ({ sku: text(row.sku, 128), name: WmsProductNames.direct(row)?.name ?? null, barcode: text(row.barcode ?? row.barCode, 128), stockStatus: text(row.stockStatus, 80), total: num(row.total), available: num(row.available), allocated: num(row.allocated), quarantined: num(row.quarantined), holdQuantity: num(row.holdQty), missingQuantity: num(row.missingQty), checkedAt: now }))
    .filter((row): row is typeof row & { sku: string } => !!row.sku && skus.includes(row.sku));
  // Combine duplicate rows (e.g. several stock statuses) per SKU so one SKU = one row.
  const merged = new Map<string, (typeof rows)[number]>();
  const add = (a: number | null, b: number | null) => a === null && b === null ? null : (a ?? 0) + (b ?? 0);
  for (const row of rows) { const prior = merged.get(row.sku); const statuses = prior ? [...new Set([prior.stockStatus, row.stockStatus].filter(Boolean))].join(",") || null : row.stockStatus; merged.set(row.sku, prior ? { ...prior, name: prior.name ?? row.name, barcode: prior.barcode ?? row.barcode, stockStatus: statuses, total: add(prior.total, row.total), available: add(prior.available, row.available), allocated: add(prior.allocated, row.allocated), quarantined: add(prior.quarantined, row.quarantined), holdQuantity: add(prior.holdQuantity, row.holdQuantity), missingQuantity: add(prior.missingQuantity, row.missingQuantity) } : row); }
  // SKUs WMS did not return are recorded as checked with unknown (null) quantities — never as zero.
  for (const sku of skus) if (!merged.has(sku)) merged.set(sku, { sku, name: null, barcode: null, stockStatus: null, total: null, available: null, allocated: null, quarantined: null, holdQuantity: null, missingQuantity: null, checkedAt: now });
  const values = [...merged.values()];
  await db.transaction().execute(async trx => {
    await trx.insertInto("wmsInventory").values(values).onConflict(c => c.column("sku").doUpdateSet(eb => ({
      name: sql`COALESCE(excluded.name, wms_inventory.name)`, barcode: sql`COALESCE(excluded.barcode, wms_inventory.barcode)`, stockStatus: sql`COALESCE(excluded.stock_status, wms_inventory.stock_status)`, total: eb.ref("excluded.total"), available: eb.ref("excluded.available"), allocated: eb.ref("excluded.allocated"),
      quarantined: eb.ref("excluded.quarantined"), holdQuantity: eb.ref("excluded.holdQuantity"), missingQuantity: eb.ref("excluded.missingQuantity"), checkedAt: eb.ref("excluded.checkedAt"),
    }))).execute();
    await trx.insertInto("wmsInventorySnapshots").values(values.map(v => ({ syncRunId: runId, sku: v.sku, total: v.total, available: v.available, allocated: v.allocated, checkedAt: now })))
      .onConflict(c => c.columns(["syncRunId", "sku"]).doNothing()).execute();
  });
  return values.length;
}

/** Inbound orders: keeps type, stages, times and per-SKU expected/received/put-away quantities only (no notes, files or supplier data). */
async function saveAsns(rows: unknown[]): Promise<number> {
  const { customerCode, warehouseCode } = WmsInternalConfig;
  const now = new Date();
  const parsed = rows.map(rec).filter(r => r.customerCode === customerCode && (r.warehouseCode == null || r.warehouseCode === warehouseCode)).map(r => {
    const asnNumber = text(r.asnNumber, 128);
    if (!asnNumber) return null;
    const lines = (Array.isArray(r.asnLineItems) ? r.asnLineItems.slice(0, 5000) : []).map(rec).map((l, lineIndex) => ({
      asnNumber, lineIndex, sku: text(l.sku, 128), name: WmsProductNames.direct(l)?.name ?? null,
      expectedQuantity: num(l.expectedQuantity), receivedQuantity: num(l.quantity), putawayQuantity: num(l.putawayedQuantity),
    }));
    // warehouseNotes = 千易 入庫單「備註」; the company writes the live session there (e.g. 晴晴1013-示範).
    return { asn: { asnNumber, wmsAsnNumber: text(r.wmsAsnNumber, 128), warehouseNotes: text(r.warehouseNotes, 200), asnType: text(r.asnType, 40), status: text(r.status, 40), stage: text(r.stage, 40), putawayStage: text(r.putawayStage, 40), arrivalTime: time(r.arrivalTime), receiveTime: time(r.receiveTime), putawayTime: time(r.putawayTime), lastSeenAt: now }, lines };
  }).filter((x): x is NonNullable<typeof x> => !!x);
  const unique = [...new Map(parsed.map(p => [p.asn.asnNumber, p])).values()];
  if (!unique.length) return 0;
  const numbers = unique.map(u => u.asn.asnNumber);
  await db.transaction().execute(async trx => {
    await trx.insertInto("wmsAsns").values(unique.map(u => u.asn)).onConflict(c => c.column("asnNumber").doUpdateSet(eb => ({
      wmsAsnNumber: eb.ref("excluded.wmsAsnNumber"), warehouseNotes: eb.ref("excluded.warehouseNotes"), asnType: eb.ref("excluded.asnType"), status: eb.ref("excluded.status"), stage: eb.ref("excluded.stage"), putawayStage: eb.ref("excluded.putawayStage"),
      arrivalTime: eb.ref("excluded.arrivalTime"), receiveTime: eb.ref("excluded.receiveTime"), putawayTime: eb.ref("excluded.putawayTime"), lastSeenAt: eb.ref("excluded.lastSeenAt"),
    }))).execute();
    const priorNames = await trx.selectFrom("wmsAsnLines").select(["asnNumber","lineIndex","name"]).where("asnNumber","in",numbers).execute();
    const names = new Map(priorNames.map(row=>[`${row.asnNumber}|${row.lineIndex}`,row.name]));
    await trx.deleteFrom("wmsAsnLines").where("asnNumber", "in", numbers).execute();
    const lines = unique.flatMap(u => u.lines).map(line=>({...line,name:line.name??names.get(`${line.asnNumber}|${line.lineIndex}`)??null}));
    for (let i = 0; i < lines.length; i += 1000) await trx.insertInto("wmsAsnLines").values(lines.slice(i, i + 1000)).execute();
  });
  return unique.length;
}

/** Read-only historical inbound page used by the product-name maintenance job. */
async function backfillAsnNames(input:{from:string;to:string;page:number}) {
  const root=await call(WmsReadProtocol.asns({...credentials(),range:"created",from:input.from,to:input.to,page:input.page,pageSize:20}),"INBOUND_NAME_BACKFILL");
  const rows=Array.isArray(root.asnInfoList)?root.asnInfoList:[];
  const saved=await saveAsns(rows);
  const total=typeof root.total==="number"?root.total:null;
  const names=rows.reduce((sum,row)=>{const value=rec(row);return sum+(Array.isArray(value.asnLineItems)?value.asnLineItems:[]).map(rec).filter(line=>!!WmsProductNames.direct(line)).length;},0);
  return {page:input.page,saved,names,total,finished:rows.length<20||(total!==null&&input.page*20>=total)};
}

async function expireStale(now = new Date()) {
  await db.updateTable("wmsSyncRuns").set({ status: "failed", finishedAt: now, errorStage: "TIMEOUT", errorMessage: "更新中斷（超過 15 分鐘未完成），請重新更新。", leaseUntil: null })
    .where("status", "=", "running").where("heartbeatAt", "<", new Date(now.getTime() - STALE_MS)).execute();
}

/** Starts a new run, or returns the run already in progress. */
async function start(): Promise<Run> {
  const now = new Date();
  await expireStale(now);
  const running = await db.selectFrom("wmsSyncRuns").selectAll().where("status", "=", "running").orderBy("startedAt", "desc").executeTakeFirst();
  if (running) return running;
  // A run that failed within the last hour resumes from where it stopped instead of starting over.
  const latest = await db.selectFrom("wmsSyncRuns").selectAll().orderBy("startedAt", "desc").executeTakeFirst();
  if (latest?.status === "failed" && latest.finishedAt && now.getTime() - latest.finishedAt.getTime() < 60 * 60_000 && latest.errorStage !== "TIMEOUT") {
    return db.updateTable("wmsSyncRuns").set({ status: "running", finishedAt: null, errorStage: null, errorMessage: null, heartbeatAt: now, leaseUntil: null })
      .where("id", "=", latest.id).returningAll().executeTakeFirstOrThrow();
  }
  const last = await db.selectFrom("wmsSyncRuns").select("windowTo").where("status", "=", "succeeded").orderBy("startedAt", "desc").executeTakeFirst();
  const windowFrom = last ? new Date(last.windowTo.getTime() - OVERLAP_MS) : new Date(now.getTime() - INITIAL_DAYS * 86_400_000);
  return db.insertInto("wmsSyncRuns").values({ mode: last ? "incremental" : "initial", status: "running", startedAt: now, heartbeatAt: now, windowFrom, windowTo: now, phase: "created", phasePage: 1 }).returningAll().executeTakeFirstOrThrow();
}

/** Advances a run for up to ~40 seconds. Safe to call repeatedly; a lease prevents two callers working the same run. */
async function step(runId: string): Promise<Run> {
  const startedStep = Date.now();
  await expireStale();
  const claimed = await db.updateTable("wmsSyncRuns").set({ leaseUntil: new Date(startedStep + LEASE_MS), heartbeatAt: new Date() })
    .where("id", "=", runId).where("status", "=", "running")
    .where(eb => eb.or([eb("leaseUntil", "is", null), eb("leaseUntil", "<", new Date())]))
    .returningAll().executeTakeFirst();
  if (!claimed) return db.selectFrom("wmsSyncRuns").selectAll().where("id", "=", runId).executeTakeFirstOrThrow();
  let run = claimed;
  const id = credentials();
  try {
    while (Date.now() - startedStep < STEP_BUDGET_MS && run.phase !== "done") {
      const phase = run.phase as Phase;
      let next: Partial<{ phase: Phase; phasePage: number; phaseTotal: number | null }> = {};
      let apiCalls = 0, ordersSaved = 0, skusChecked = 0;
      if (phase === "created" || phase === "shipping") {
        const root = await call(WmsReadProtocol.batch({ ...id, range: phase, from: taipei(run.windowFrom), to: taipei(run.windowTo), page: run.phasePage, pageSize: PAGE_SIZE }), phase === "created" ? "NEW_ORDERS" : "SHIPPED_ORDERS");
        apiCalls = 1;
        const rows = Array.isArray(root.orderInfoList) ? root.orderInfoList : [];
        ordersSaved = await saveOrders(rows, phase === "created" ? "NEW_ORDERS" : "SHIPPED_ORDERS");
        const total = typeof root.total === "number" ? root.total : null;
        const finished = rows.length < PAGE_SIZE || (total !== null && run.phasePage * PAGE_SIZE >= total);
        next = finished ? { phase: phase === "created" ? "stages" : "open", phasePage: 1, phaseTotal: null } : { phasePage: run.phasePage + 1, phaseTotal: total };
      } else if (phase === "stages") {
        // Unshipped orders, one stage at a time over the last 60 days. Small result sets keep paging stable,
        // because WMS creates hundreds of orders in the same second and a single large created-time query can skip some.
        const index = Math.floor((run.phasePage - 1) / 1000); const page = ((run.phasePage - 1) % 1000) + 1;
        const filter = OPEN_FILTERS[index];
        if (!filter) next = { phase: "shipping", phasePage: 1, phaseTotal: null };
        else {
          let root: Record<string, unknown>;
          try { root = await call(WmsReadProtocol.batch({ ...id, ...filter, range: "created", from: taipei(new Date(run.windowTo.getTime() - OPEN_LOOKBACK_DAYS * 86_400_000)), to: taipei(run.windowTo), page, pageSize: PAGE_SIZE }), "OPEN_STAGES"); }
          catch (error) { if (!(error instanceof VendorRejected)) throw error; root = { orderInfoList: [], total: 0 }; } // WMS does not accept every stage code as a filter; skip it.
          apiCalls = 1;
          const rows = Array.isArray(root.orderInfoList) ? root.orderInfoList : [];
          ordersSaved = await saveOrders(rows, "OPEN_STAGES");
          const total = typeof root.total === "number" ? root.total : null;
          const finished = rows.length < PAGE_SIZE || (total !== null && page * PAGE_SIZE >= total);
          next = { phasePage: finished ? (index + 1) * 1000 + 1 : run.phasePage + 1, phaseTotal: OPEN_FILTERS.length };
        }
      } else if (phase === "open") {
        const pending = await db.selectFrom("wmsOrders").select("orderNumber")
          .where(sql<boolean>`stage IS DISTINCT FROM 'SHIPPED' AND status IS DISTINCT FROM 'CANCELLED'`)
          .where("lastSeenAt", "<", run.startedAt).orderBy("createdInWmsAt", "asc").limit(PAGE_SIZE).execute();
        if (!pending.length) next = { phase: "asns", phasePage: 1, phaseTotal: null };
        else {
          const numbers = pending.map(p => p.orderNumber);
          const root = await call(WmsReadProtocol.batch({ ...id, orderNumbers: numbers, page: 1, pageSize: PAGE_SIZE }), "OPEN_ORDERS");
          apiCalls = 1;
          ordersSaved = await saveOrders(Array.isArray(root.orderInfoList) ? root.orderInfoList : [], "OPEN_ORDERS");
          // Orders WMS no longer returned stay open but are marked as checked so the run can finish.
          await db.updateTable("wmsOrders").set({ lastSeenAt: new Date() }).where("orderNumber", "in", numbers).where("lastSeenAt", "<", run.startedAt).execute();
          next = { phasePage: run.phasePage + 1 };
        }
      } else if (phase === "asns") {
        // Inbound orders (入庫單). First time: everything created in the last 90 days; afterwards only those
        // updated since the previous update. phasePage > 10000 marks the 90-day backfill.
        let page = run.phasePage;
        if (page === 1 && !(await db.selectFrom("wmsAsns").select("asnNumber").limit(1).executeTakeFirst())) page = 10001;
        const backfill = page > 10000;
        const pageNo = backfill ? page - 10000 : page;
        const from = backfill ? new Date(run.windowTo.getTime() - ASN_BACKFILL_DAYS * 86_400_000) : run.windowFrom;
        const root = await call(WmsReadProtocol.asns({ ...id, range: backfill ? "created" : "updated", from: taipei(from), to: taipei(run.windowTo), page: pageNo, pageSize: ASN_PAGE_SIZE }), "INBOUND");
        apiCalls = 1;
        const rows = Array.isArray(root.asnInfoList) ? root.asnInfoList : [];
        ordersSaved = await saveAsns(rows);
        const total = typeof root.total === "number" ? root.total : null;
        const finished = rows.length < ASN_PAGE_SIZE || (total !== null && pageNo * ASN_PAGE_SIZE >= total);
        next = finished ? { phase: "inventory", phasePage: 1, phaseTotal: null } : { phasePage: page + 1, phaseTotal: total };
      } else if (phase === "inventory") {
        const skus = await db.selectFrom("wmsOrderItems as i").innerJoin("wmsOrders as o", "o.orderNumber", "i.orderNumber")
          .leftJoin("wmsInventory as v", "v.sku", "i.sku")
          .select("i.sku").distinct()
          .where("i.isOrderMarker", "=", false).where("i.sku", "is not", null)
          .where(sql<boolean>`o.stage IS DISTINCT FROM 'SHIPPED' AND o.status IS DISTINCT FROM 'CANCELLED'`)
          .where(eb => eb.or([eb("v.checkedAt", "is", null), eb("v.checkedAt", "<", run.startedAt)]))
          .limit(200).execute();
        let list = skus.map(s => s.sku).filter((s): s is string => !!s);
        if (!list.length) {
          // Inbound products never seen in an order still need their Chinese name: look them up once.
          const inbound = await db.selectFrom("wmsAsnLines as l").leftJoin("wmsInventory as v", "v.sku", "l.sku")
            .select("l.sku").distinct().where("l.sku", "is not", null)
            .where(eb=>eb.or([eb("v.sku","is",null),eb("v.name","is",null),sql<boolean>`v.name !~ '[一-龥]'`]))
            .where(eb=>eb.not(eb.exists(
              eb.selectFrom("wmsInventorySnapshots as s").select("s.sku")
                .whereRef("s.sku","=","l.sku").where("s.syncRunId","=",run.id)
            )))
            .where(sql<boolean>`l.sku !~ '^PA[0-9]{6}-[0-9]{8}$'`).limit(200).execute();
          list = inbound.map(s => s.sku).filter((s): s is string => !!s);
        }
        if (!list.length) next = { phase: "labels", phasePage: 1, phaseTotal: null };
        else {
          const root = await call(WmsReadProtocol.inventory({ ...id, skus: list }), "INVENTORY");
          apiCalls = 1;
          skusChecked = await saveInventory(run.id, list, root);
          next = { phasePage: run.phasePage + 1 };
        }
      }
      if (phase === "labels") {
        // Tracking numbers from shipping labels: recent shipments and orders still in the warehouse.
        const candidates = run.phasePage > LABEL_PAGES_PER_RUN ? [] : await db.selectFrom("wmsOrders").select("orderNumber")
          .where(sql<boolean>`status IS DISTINCT FROM 'CANCELLED'`)
          .where(eb => eb.or([eb("shippedAt", ">=", new Date(Date.now() - LABEL_LOOKBACK_DAYS * 86_400_000)), sql<boolean>`stage IS DISTINCT FROM 'SHIPPED'`]))
          .where(eb => eb.or([eb("trackingStatus", "is", null), eb("trackingStatus", "=", "no_label"), eb.and([eb("trackingStatus", "=", "error"), eb("trackingAttempts", "<", 5)]),
            // Labels judged unreadable by an older parser are read once more with the current one.
            eb.and([eb("trackingStatus", "=", "unreadable"), eb("trackingCheckedAt", "<", LABEL_PARSER_UPDATED_AT)])]))
          .where(eb => eb.or([eb("trackingCheckedAt", "is", null), eb("trackingCheckedAt", "<", run.startedAt)]))
          .orderBy(sql`shipped_at DESC NULLS LAST`).orderBy("createdInWmsAt", "desc").limit(LABEL_BATCH).execute();
        if (!candidates.length) next = { phase: "done" };
        else {
          const result = await ShippingLabels.processOrders(candidates.map(c => c.orderNumber));
          apiCalls = result.apiCalls; skusChecked = 0;
          next = { phasePage: run.phasePage + 1, phaseTotal: LABEL_PAGES_PER_RUN * LABEL_BATCH };
        }
      }
      const done = next.phase === "done";
      run = await db.updateTable("wmsSyncRuns").set(eb => ({
        ...next, heartbeatAt: new Date(),
        apiCalls: eb("apiCalls", "+", apiCalls), ordersSaved: eb("ordersSaved", "+", ordersSaved), skusChecked: eb("skusChecked", "+", skusChecked),
        ...(done ? { status: "succeeded" as const, finishedAt: new Date(), leaseUntil: null } : {}),
      })).where("id", "=", run.id).returningAll().executeTakeFirstOrThrow();
    }
    if (run.status === "running") run = await db.updateTable("wmsSyncRuns").set({ leaseUntil: null, heartbeatAt: new Date() }).where("id", "=", run.id).returningAll().executeTakeFirstOrThrow();
    if (run.status === "succeeded") {
      try { await CompanyArrivals.captureSnapshot(run.id); }
      catch (error) { console.error("company arrival snapshot failed", error instanceof Error ? error.message : "unknown"); }
      // New or changed inbound orders must be re-analyzed, otherwise they never count toward a live session's arrival rate
      // until someone presses 重新分析 by hand (and the rate then jumps). Read-only toward WMS/Ragic; manual overrides untouched.
      if (run.finishedAt && Date.now() - run.finishedAt.getTime() < 120_000) {
        try { await ArrivalAnalysis.reanalyze("sync"); }
        catch (error) { console.error("arrival reanalysis after sync failed", error instanceof Error ? error.message : "unknown"); }
      }
    }
    return run;
  } catch (error) {
    const stage = error instanceof SyncError ? error.stage : "PROCESSING";
    const message = error instanceof SyncError ? error.message : "資料整理時發生錯誤，本次更新未完成。";
    if (!(error instanceof SyncError)) console.error("wms sync failed", error instanceof Error ? error.message : "unknown");
    return db.updateTable("wmsSyncRuns").set({ status: "failed", finishedAt: new Date(), errorStage: stage, errorMessage: message, leaseUntil: null })
      .where("id", "=", run.id).returningAll().executeTakeFirstOrThrow();
  }
}

async function overview() {
  await expireStale();
  const running = await db.selectFrom("wmsSyncRuns").selectAll().where("status", "=", "running").orderBy("startedAt", "desc").executeTakeFirst();
  const lastSucceeded = await db.selectFrom("wmsSyncRuns").selectAll().where("status", "=", "succeeded").orderBy("startedAt", "desc").executeTakeFirst();
  const lastFailed = await db.selectFrom("wmsSyncRuns").selectAll().where("status", "=", "failed").orderBy("startedAt", "desc").executeTakeFirst();
  const first = await db.selectFrom("wmsSyncRuns").select("windowFrom").where("status", "=", "succeeded").orderBy("startedAt", "asc").executeTakeFirst();
  return { running: running ?? null, lastSucceeded: lastSucceeded ?? null, lastFailed: lastFailed && (!lastSucceeded || lastFailed.startedAt > lastSucceeded.startedAt) ? lastFailed : null, coverageFrom: first?.windowFrom ?? null };
}

function view(run: Run | null) {
  if (!run) return null;
  return { id: run.id, mode: run.mode, status: run.status, phase: run.phase, phasePage: run.phasePage, phaseTotal: run.phaseTotal, apiCalls: run.apiCalls, ordersSaved: run.ordersSaved, skusChecked: run.skusChecked, startedAt: run.startedAt.toISOString(), finishedAt: run.finishedAt?.toISOString() ?? null, windowTo: run.windowTo.toISOString(), errorMessage: run.errorMessage };
}

export const WmsSync = Object.freeze({ start, step, overview, view, backfillAsnNames });
