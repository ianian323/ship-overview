// Server-only request builder. Never import from pages, components or endpoint schemas.
// This module does NOT send requests or assume Access ID maps to partnerId.
// Source: https://open.qianyierp.com/zh-CN/WMS/WMS-reference.html
import { createHash } from "node:crypto";

type Identity = { partnerId: string; partnerKey: string; customerCode: string; warehouseCode: string };
type OrderQuery = Identity & { orderNumber: string; numberType: "wms" | "external" };
type InventoryQuery = Identity & { skus: string[] };
const ORDER_QUERY = "GLINK_QUERY_ORDER_NOTIFY_V2";
const INVENTORY_QUERY = "GLINK_QUERY_INVENTORY_NOTIFY";
const BATCH_QUERY = "GLINK_BATCH_QUERY_ORDER_NOTIFY";
const ASN_QUERY = "GLINK_BATCH_QUERY_ASN_NOTIFY";
const READ_SERVICES = new Set([ORDER_QUERY, BATCH_QUERY, INVENTORY_QUERY, ASN_QUERY]);

function required(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.length > 256 || /[\u0000-\u001f]/.test(value)) {
    throw new Error("WMS 查詢參數未填寫或格式不正確。");
  }
  return value.trim();
}
function identity(input: Identity) {
  if (!input || typeof input !== "object") throw new Error("WMS 查詢參數未填寫或格式不正確。");
  required(input.partnerKey);
  return { partnerId: required(input.partnerId), customerCode: required(input.customerCode), warehouseCode: required(input.warehouseCode) };
}
function form(serviceType: string, partnerId: string, partnerKey: string, business: Record<string, unknown>) {
  // Defense in depth: new/write service types cannot pass through this builder.
  if (!READ_SERVICES.has(serviceType)) throw new Error("只允許 WMS 訂單與庫存查詢。");
  const bizData = JSON.stringify(business);
  // Sign the EXACT UTF-8 business string before form URL encoding.
  const sign = createHash("md5").update(bizData + partnerKey, "utf8").digest("hex");
  return new URLSearchParams({ bizData, sign, serviceType, partnerId }).toString();
}
function order(input: OrderQuery, version: "v2" | "batch" = "v2"): string {
  const owner = identity(input);
  const orderNumber = required(input.orderNumber);
  if (input.numberType !== "wms" && input.numberType !== "external") throw new Error("請確認查詢編號是出庫單號或外部訂單號。");
  const numbers = input.numberType === "wms" ? { orderNumbers: [orderNumber] } : { extOrderNumbers: [orderNumber] };
  if (version !== "v2" && version !== "batch") throw new Error("不允許的查詢版本。");
  return form(version === "batch" ? BATCH_QUERY : ORDER_QUERY, owner.partnerId, input.partnerKey, {
    ...owner, ...numbers, queryFile: false, ifNeedBatchInfo: false, page: 1, pageSize: 100,
  });
}
type BatchQuery = Identity & { page: number; pageSize: number; stage?: string; status?: string; withLabels?: boolean } & (
  | { orderNumbers: string[] }
  | { range: "created" | "shipping"; from: string; to: string });
/** Batch order query for the sync service: by up to 100 outbound numbers, or by a created/shipping time window. Read-only. */
function batch(input: BatchQuery): string {
  const owner = identity(input);
  if (!Number.isInteger(input.page) || input.page < 1 || input.page > 1000) throw new Error("頁碼不正確。");
  if (!Number.isInteger(input.pageSize) || input.pageSize < 1 || input.pageSize > 100) throw new Error("每頁筆數不正確。");
  let filter: Record<string, unknown>;
  if ("orderNumbers" in input) {
    if (!Array.isArray(input.orderNumbers) || input.orderNumbers.length === 0 || input.orderNumbers.length > 100) throw new Error("一次需提供 1–100 個出庫單號。");
    filter = { orderNumbers: [...new Set(input.orderNumbers.map(required))] };
  } else {
    const pattern = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
    if (!pattern.test(input.from) || !pattern.test(input.to)) throw new Error("時間格式不正確。");
    filter = input.range === "created" ? { createdTimeFrom: input.from, createdTimeTo: input.to } : { shippingTimeFrom: input.from, shippingTimeTo: input.to };
  }
  if (input.stage !== undefined) { if (!/^[A-Z_]{1,40}$/.test(input.stage)) throw new Error("階段格式不正確。"); filter.stage = input.stage; }
  if (input.status !== undefined) { if (!/^[A-Z_]{1,40}$/.test(input.status)) throw new Error("狀態格式不正確。"); filter.status = input.status; }
  // queryFile only adds attachment links (shipping labels) to the read-only response.
  return form(BATCH_QUERY, owner.partnerId, input.partnerKey, { ...owner, ...filter, queryFile: input.withLabels === true, ifNeedBatchInfo: false, page: input.page, pageSize: input.pageSize });
}
function inventory(input: InventoryQuery): string {
  const owner = identity(input);
  if (!Array.isArray(input.skus) || input.skus.length === 0 || input.skus.length > 200) throw new Error("庫存查詢需提供 1–200 個 SKU。");
  const skus = [...new Set(input.skus.map(required))];
  return form(INVENTORY_QUERY, owner.partnerId, input.partnerKey, { ...owner, skus, allStockStatus: false });
}

/** Inbound orders (入庫單) created or last updated within a time window. Read-only. */
function asns(input: Identity & { range: "created" | "updated"; from: string; to: string; page: number; pageSize: number }): string {
  const owner = identity(input);
  const pattern = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
  if (!pattern.test(input.from) || !pattern.test(input.to)) throw new Error("時間格式不正確。");
  if (!Number.isInteger(input.page) || input.page < 1 || input.page > 1000) throw new Error("頁碼不正確。");
  if (!Number.isInteger(input.pageSize) || input.pageSize < 1 || input.pageSize > 50) throw new Error("每頁筆數不正確。");
  const window = input.range === "created" ? { createdTimeFrom: input.from, createdTimeTo: input.to } : { lastUpdatedTimeFrom: input.from, lastUpdatedTimeTo: input.to };
  return form(ASN_QUERY, owner.partnerId, input.partnerKey, { ...owner, ...window, ifNeedBatchInfo: false, page: input.page, pageSize: input.pageSize });
}

export const WmsReadProtocol = Object.freeze({ order, batch, inventory, asns });