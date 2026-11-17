// Server-only. Outgoing operations are fixed order and warehouse QUERY services only.
import { createHash } from "node:crypto";
import { WmsReadProtocol } from "./WmsReadProtocol";
import { WmsResponseFields } from "./WmsResponseFields";
import { WmsProductNames } from "./WmsProductNames";
import { WmsQueryTrace } from "./WmsQueryTrace";
import { WmsInternalConfig } from "./WmsInternalConfig";
type Input = { number: string; customerCode?: string; warehouseCode?: string; numberType?: "auto" | "wms" | "external"; environment: "production" | "test" };
type Product = { sku: string | null; quantity: number | null; name: string | null; nameSource: string | null };
type Parcel = { number: string | null; tracking: string | null; carrier: string | null; items: Product[] };
type Order = { number: string; status: string; carrier: string | null; tracking: string | null; shippingTime: string | null; parcels: Parcel[]; orderItems: Product[]; dataQuality: { packages: "provided" | "missing" | "invalid"; orderItems: "provided" | "missing" | "invalid"; productsInvalid: boolean; truncated: boolean } };
type Result = { ok: boolean; code: string; message: string; attempted: boolean; queriedAt: string; environment: string; httpStatus?: number; vendorCode?: string; lookupType?: "wms" | "external"; serviceType?: string; queriedNumber?: string; orders: Order[]; responseFields?: ReturnType<typeof WmsResponseFields.inspect> };
type ScopeResult = { customerCode: string; warehouseCode: string; ok: boolean; code: string; attempted: boolean; httpStatus?: number; message?: string; warehouseCount?: number; targetWarehouseFound?: boolean };
const SERVICE = "GLINK_QUERY_ORDER_NOTIFY";
const GATEWAYS = { production: "https://edi-glink.800best.com/gateway/api/glink", test: "https://kytest.800best.com/gateway/api/glink" } as const;
const record = (v: unknown): Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {};
const str = (v: unknown): string | null => typeof v === "string" && v.trim() && ![process.env.WMS_ACCESS_ID, process.env.WMS_SECRET_KEY].some(secret => !!secret && v.includes(secret)) ? v.slice(0, 256) : null;
const qty = (v: unknown): number | null => typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
const statuses: Record<string, string> = { Creating: "建立中", Processing: "處理中", SendingToWms: "傳送倉庫中", Received: "倉庫已接收／待處理", Shipped: "已發貨", Error: "異常", OverAllocated: "超額分配", Voided: "已取消", InsufficientInventory: "庫存不足" };
function normalize(payload: unknown, number: string, context?: Pick<Input, "numberType" | "customerCode" | "warehouseCode">): Order[] {
  const root = record(payload);
  if (!Array.isArray(root.orderInfoList)) throw new Error("INVALID_RESPONSE");
  if (root.orderInfoList.length > 100) throw new Error("INVALID_RESPONSE");
  return root.orderInfoList.map(value => {
    const row = record(value);
    if ((context?.numberType === "external" ? row.extOrderNumber : row.orderNumber) !== number || !str(row.orderNumber)) throw new Error("ORDER_MISMATCH");
    if (context?.customerCode && row.customerCode !== context.customerCode) throw new Error("CUSTOMER_MISMATCH");
    if (context?.warehouseCode && row.warehouseCode !== context.warehouseCode) throw new Error("WAREHOUSE_MISMATCH");
    // Explicit allowlist. No customer names, phones, addresses, attachments or free-text notes.
    const names = WmsProductNames.index(row.items);
    const invalidOrderItems = row.items != null && (!Array.isArray(row.items) || row.items.some(value => value === null || typeof value !== "object" || Array.isArray(value)));
    let productsInvalid = invalidOrderItems;
    let truncated = (Array.isArray(row.packages) && row.packages.length > 200) || (Array.isArray(row.items) && row.items.length > 2000);
    // Preserve source ORDER lines independently. They never establish parcel allocation.
    const orderItems = Array.isArray(row.items) ? row.items.slice(0, 2000).map(value => { const item = record(value); const found = WmsProductNames.resolve(item, names); return { sku: str(item.sku), quantity: qty(item.quantity), name: found.name, nameSource: found.nameSource ? found.nameSource.startsWith("items.") ? found.nameSource : "items." + found.nameSource : null }; }) : [];
    const parcels = Array.isArray(row.packages) ? row.packages.slice(0, 200).map(value => {
      const p = record(value);
      if (p.packageContents != null && !Array.isArray(p.packageContents)) productsInvalid = true;
      if (Array.isArray(p.packageContents) && p.packageContents.length > 500) truncated = true;
      return { number: str(p.packageNumber), tracking: str(p.trackingNumber), carrier: str(p.carrier),
        items: Array.isArray(p.packageContents) ? p.packageContents.slice(0, 500).map(value => { const item = record(value); if (!value || typeof value !== "object" || Array.isArray(value)) productsInvalid = true; return { sku: str(item.sku), quantity: qty(item.quantity), ...WmsProductNames.resolve(item, names) }; }) : [] };
    }) : [];
    const stages: Record<string, string> = { CREATED: "已建立", REVIEW: "審核中", DUE_OUT: "待出庫", ALLOCATED: "已分配", RELEASED: "已釋放", PICK: "揀貨中", PICKING: "揀貨中", PICKED: "已揀貨", PACK: "打包中", PACKING: "打包中", PACKED: "已打包", ROUTING: "路由中", SHIPPED: "已發貨" };
    // A processing stage must not hide an explicit shortage/cancellation/error status.
    const exceptional = new Set(["InsufficientInventory", "Error", "OverAllocated", "Voided"]);
    const status = row.status === "CANCELLED" ? "已取消" : row.status === "HELD" ? "掛起" : exceptional.has(String(row.status)) ? statuses[String(row.status)] : stages[String(row.stage)] ?? statuses[String(row.status)] ?? "來源未提供可辨識的狀態";
    const packagesInvalid = row.packages != null && (!Array.isArray(row.packages) || row.packages.some(value => value === null || typeof value !== "object" || Array.isArray(value)));
    return { number: str(row.orderNumber)!, status, carrier: str(row.carrier), tracking: str(row.trackingNumber), shippingTime: str(row.shippingTime), parcels, orderItems, dataQuality: { packages: packagesInvalid ? "invalid" : Array.isArray(row.packages) ? "provided" : "missing", orderItems: invalidOrderItems ? "invalid" : Array.isArray(row.items) ? "provided" : "missing", productsInvalid, truncated } };
  });
}
function classify(payload: unknown): { code: string; message: string } {
  const root = record(payload);
  // Inspect upstream errors, but NEVER forward their raw text or arbitrary fields.
  const fields = ["code", "errorCode", "message", "errorMsg", "msg", "errorMessage", "errorDescription", "description"];
  const values = fields.map(key => root[key]);
  if (Array.isArray(root.errorMessageList)) values.push(...root.errorMessageList.slice(0, 20).map(v => typeof v === "string" ? v : fields.map(key => record(v)[key]).join(" ")));
  const text = values.filter(v => typeof v === "string" || typeof v === "number").join(" ").slice(0, 8192).toLowerCase();
  if (/sign|signature|签名|簽名/.test(text)) return { code: "WMS_SIGNATURE_REJECTED", message: "WMS 未接受簽名；需確認這組 Access ID／Secret Key 的驗證規格。" };
  if (/partner|access.?id|合作伙伴|合作夥伴|商家/.test(text)) return { code: "WMS_PARTNER_REJECTED", message: "WMS 未識別此合作夥伴，請確認金鑰所屬環境與 partnerId 對應。" };
  if (/customer|owner|客户|客戶|货主|貨主/.test(text)) return { code: "WMS_CUSTOMER_REQUIRED", message: "WMS 要求有效的客戶編碼 customerCode。請補入編碼後重查；目前尚未取得訂單資料。" };
  if (/warehouse|仓库|倉庫/.test(text)) return { code: "WMS_WAREHOUSE_REQUIRED", message: "WMS 要求倉庫資料，需由廠商確認此帳號適用的查詢規格。" };
  if (/permission|forbidden|unauthor|权限|權限/.test(text)) return { code: "WMS_ACCESS_DENIED", message: "WMS 拒絕查詢權限，請確認此金鑰已開放訂單查詢。" };
  if (/service|接口不存在|不支持|不支援|unsupported/.test(text)) return { code: "WMS_SERVICE_UNSUPPORTED", message: "WMS 未接受此查詢版本，需確認此帳號可用的訂單查詢接口。" };
  if (/ordernumbers|订单号|訂單號|出库单|出庫單/.test(text)) return { code: "WMS_ORDER_FILTER_REJECTED", message: "WMS 未接受目前的訂單篩選方式，可能仍要求出庫單號或其他查詢條件。" };
  if (/time|date|时间|時間|日期/.test(text)) return { code: "WMS_DATE_FILTER_REQUIRED", message: "WMS 回覆需要日期或時間條件，需確認此查詢版本的必要參數。" };
  if (/invalid|参数|參數|parameter|argument/.test(text)) return { code: "WMS_PARAMETER_REJECTED", message: "WMS 未接受查詢參數，需核對此帳號適用的查詢條件。" };
  if (/系统异常|系統異常|系统错误|系統錯誤|internal.?error|system.?error|exception/.test(text)) return { code: "WMS_VENDOR_ERROR", message: "WMS 回覆系統異常；需由廠商查詢該次請求的服務端錯誤。" };
  if (/不存在|未找到|查无|查無|not.?found|no.?data/.test(text)) return { code: "WMS_VENDOR_NO_DATA", message: "WMS 的錯誤訊息指出未找到資料；仍需核對訂單編號的實際對應。" };
  return { code: "WMS_REJECTED", message: "WMS 未接受這次訂單查詢；目前沒有取得資料，需要核對帳號的實際 API 規格。" };
}
async function limitedText(response: Response): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let size = 0;
  try {
    while (true) { const { done, value } = await reader.read(); if (done) break; size += value.byteLength; if (size > 1048576) { await reader.cancel(); throw new Error("RESPONSE_TOO_LARGE"); } chunks.push(value); }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size); let offset = 0; for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return new TextDecoder().decode(bytes);
}
async function queryExact(input: Input, version: "v2" | "batch" = "v2", inspectFields = false, trace?: WmsQueryTrace.Recorder): Promise<Result> {
  const base = { attempted: false, queriedAt: new Date().toISOString(), environment: input.environment, orders: [] as Order[] };
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{3,63}$/.test(input.number)) return { ...base, ok: false, code: "INVALID_ORDER", message: "請輸入有效的訂單編號。" };
  if (!Object.prototype.hasOwnProperty.call(GATEWAYS, input.environment)) return { ...base, ok: false, code: "INVALID_ENVIRONMENT", message: "請選擇正式或測試環境。" };
  if (input.numberType && input.numberType !== "wms" && input.numberType !== "external") return { ...base, ok: false, code: "INVALID_NUMBER_TYPE", message: "請選擇出庫單號或外部訂單號。" };
  if ((input.warehouseCode || input.numberType === "external") && (!input.customerCode || !input.warehouseCode)) return { ...base, ok: false, code: "WMS_CONTEXT_REQUIRED", message: "訂單 V2 查詢需提供客戶編碼及倉庫編碼。" };
  const partnerId = process.env.WMS_ACCESS_ID; const partnerKey = process.env.WMS_SECRET_KEY;
  if (!partnerId || !partnerKey) return { ...base, ok: false, code: "WMS_KEYS_MISSING", message: "後端尚未設定 WMS 金鑰。" };
  // User explicitly authorized using the provided WMS credentials for a read-only first attempt.
  // No guessed owner/warehouse codes: when absent, omit owner and show the real gateway rejection.
  const business = { ...(input.customerCode ? { customerCode: input.customerCode } : {}), orderNumbers: [input.number], queryPackageContentsFromWms: true };
  const bizData = JSON.stringify(business);
  const sign = createHash("md5").update(bizData + partnerKey, "utf8").digest("hex");
  const body = input.warehouseCode ? WmsReadProtocol.order({ partnerId, partnerKey, customerCode: input.customerCode!, warehouseCode: input.warehouseCode, orderNumber: input.number, numberType: input.numberType ?? "wms" }, version) : new URLSearchParams({ partnerId, serviceType: SERVICE, bizData, sign }).toString();
  const controller = new AbortController(); const timeout = setTimeout(() => controller.abort(), 12000);
  let httpStatus: number | undefined;
  try {
    trace?.add("WMS_CONNECTION", "start", "正在連接 WMS…");
    const response = await fetch(GATEWAYS[input.environment], { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8", Accept: "application/json" }, body, redirect: "error", signal: controller.signal, cache: "no-store" });
    httpStatus = response.status;
    trace?.add("WMS_CONNECTION", "success", "WMS API 連線成功");
    trace?.add("ORDER_DATA", "start", "正在確認訂單…");
    const raw = await limitedText(response);
    let payload: unknown; try { payload = JSON.parse(raw); } catch { trace?.add("ORDER_DATA", "error", "WMS 回覆格式無法解析", { code: "WMS_NON_JSON" }); return { ...base, attempted: true, httpStatus, ok: false, code: "WMS_NON_JSON", message: "WMS 回傳非 JSON 格式，尚未取得可辨識的訂單資料。" }; }
    const root = record(payload);
    if (!response.ok || root.success !== true) {
      const rawCode = str(root.code) ?? str(root.errorCode);
      const vendorCode = rawCode && /^[A-Za-z0-9_:-]{1,80}$/.test(rawCode) && !rawCode.includes(partnerId) && !rawCode.includes(partnerKey) ? rawCode : undefined;
      trace?.add("ORDER_DATA", "error", "WMS 未接受訂單查詢", { code: classify(payload).code });
      return { ...base, attempted: true, httpStatus, vendorCode, ok: false, ...classify(payload) };
    }
    const orders = normalize(payload, input.number, input);
    if (orders.length) {
      trace?.add("ORDER_DATA", "success", "找到訂單", { count: orders.length });
      trace?.add("SHIPPING_DATA", "start", "正在取得出貨資料…");
      const unknownStatus = orders.some(order => order.status === "來源未提供可辨識的狀態");
      trace?.add("SHIPPING_DATA", unknownStatus ? "warning" : "success", unknownStatus ? "來源未提供可辨識的貨運狀態" : "出貨狀態取得完成");
      trace?.add("PACKAGE_DATA", "start", "正在整理包裹商品…");
      const parcels = orders.flatMap(order => order.parcels);
      const invalidPackages = orders.some(order => order.dataQuality.packages === "invalid");
      const missingPackageFields = orders.some(order => order.dataQuality.packages === "missing");
      const missingPackages = missingPackageFields || parcels.length === 0;
      trace?.add("PACKAGE_DATA", invalidPackages ? "error" : missingPackages ? "warning" : "success", invalidPackages ? "包裹資料格式驗證失敗" : missingPackages ? "WMS 尚未提供完整包裹資料" : "包裹資料取得完成", { ...(!invalidPackages && !missingPackageFields ? { count: parcels.length } : {}), ...(invalidPackages ? { code: "INVALID_PACKAGE_DATA" } : {}) });
      const useOrderItems = orders.some(order => !order.parcels.some(parcel => parcel.items.length) && order.orderItems.length);
      const items = orders.flatMap(order => { const contents = order.parcels.flatMap(parcel => parcel.items); return contents.length ? contents : order.orderItems; });
      const invalidProducts = orders.some(order => order.dataQuality.productsInvalid);
      const incompleteProducts = !items.length || items.some(item => item.sku === null || item.quantity === null);
      trace?.add("PRODUCT_DATA", invalidProducts ? "error" : incompleteProducts ? "warning" : "success", invalidProducts ? "商品資料格式驗證失敗" : incompleteProducts ? "商品資料尚未完整提供" : useOrderItems ? "訂單商品取得完成，包裹分配尚未提供" : "商品資料取得完成", { ...(items.length && !invalidProducts ? { count: items.length } : {}), ...(invalidProducts ? { code: "INVALID_PRODUCT_DATA" } : {}) });
      const missingNames = items.filter(item => !item.name).length;
      trace?.add("PRODUCT_NAMES", !items.length || missingNames ? "warning" : "success", !items.length ? "尚無商品可比對中文名稱" : missingNames ? "商品 API 未回傳中文名稱" : "商品名稱比對完成", { ...(items.length ? { count: missingNames || items.length } : {}), ...(missingNames ? { code: "PRODUCT_NAME_MISSING" } : {}) });
      if (orders.some(order => order.dataQuality.truncated)) trace?.add("PACKAGE_DATA", "warning", "來源資料超出顯示上限，部分明細未列出", { code: "DATA_TRUNCATED" });
    }
    if (!orders.length) { trace?.add("ORDER_DATA", "info", input.numberType === "external" ? "外部訂單編號精確查詢未回傳資料" : "出庫單編號精確查詢未回傳資料", { code: "WMS_NOT_FOUND", count: 0 }); return { ...base, attempted: true, httpStatus, ok: false, code: "WMS_NOT_FOUND", message: `已收到 WMS 成功回覆，但目前客戶、倉庫與環境下，未回傳此${input.numberType === "external" ? "外部訂單號" : "出庫單號"}的資料。這不代表訂單不存在，需核對 ERP 訂單與 WMS 出庫單的對應。` }; }
    return { ...base, attempted: true, httpStatus, ok: true, code: "WMS_SUCCESS", message: input.numberType === "external" ? "已透過外部訂單號取得對應的 WMS 出庫單資料。" : "已取得 WMS 真實訂單資料。", lookupType: input.numberType === "external" ? "external" : "wms", queriedNumber: input.number, serviceType: input.warehouseCode ? version === "batch" ? "GLINK_BATCH_QUERY_ORDER_NOTIFY" : "GLINK_QUERY_ORDER_NOTIFY_V2" : SERVICE, orders, ...(inspectFields ? { responseFields: WmsResponseFields.inspect(payload) } : {}) };
  } catch (error) {
    trace?.add(httpStatus === undefined ? "WMS_CONNECTION" : "ORDER_DATA", "error", controller.signal.aborted ? "WMS 查詢逾時" : httpStatus === undefined ? "WMS API 連線失敗" : "訂單回覆資料驗證未通過", { code: controller.signal.aborted ? "WMS_TIMEOUT" : httpStatus === undefined ? "WMS_CONNECTION_FAILED" : "INVALID_ORDER_RESPONSE" });
    return { ...base, attempted: true, httpStatus, ok: false, code: controller.signal.aborted ? "WMS_TIMEOUT" : "WMS_CONNECTION_OR_RESPONSE_FAILED", message: controller.signal.aborted ? "WMS 回應逾時，請稍後重試。" : "WMS 連線或回應驗證未通過，尚未取得可用訂單資料。" };
  } finally { clearTimeout(timeout); }
}
async function query(input: Input, diagnosticVersion?: "v2" | "batch", inspectFields = false, trace?: WmsQueryTrace.Recorder): Promise<Result> {
  if (input.numberType === "auto") {
    if (!input.customerCode || !input.warehouseCode) return { ok: false, code: "WMS_CONTEXT_REQUIRED", message: "自動識別需提供客戶與倉庫編碼。", attempted: false, queriedAt: new Date().toISOString(), environment: input.environment, orders: [] };
    const outbound = await queryExact({ ...input, numberType: "wms" }, "batch", inspectFields, trace);
    // Only a genuine empty successful query may trigger the second, exact external-number lookup.
    // Authentication, parameter, upstream and response-validation failures must never be hidden by a fallback.
    if (outbound.code !== "WMS_NOT_FOUND") return outbound;
    trace?.add("ORDER_DATA", "info", "正在以外部訂單編號精確比對");
    return queryExact({ ...input, numberType: "external" }, "batch", inspectFields, trace);
  }
  // Explicit versions are server-side diagnostics only; clients cannot select arbitrary service names.
  return queryExact(input, diagnosticVersion ?? (input.warehouseCode ? "batch" : "v2"), inspectFields, trace);
}
async function checkScope(input: Pick<Input, "customerCode" | "warehouseCode" | "environment"> = WmsInternalConfig): Promise<ScopeResult> {
  // Diagnostic for the customer's explicitly provided scope only; fixed QUERY operation.
  const context = { customerCode: input.customerCode ?? "", warehouseCode: input.warehouseCode ?? "" };
  if (!/^[A-Za-z0-9_.-]{1,128}$/.test(context.customerCode) || !/^[A-Za-z0-9_.-]{1,128}$/.test(context.warehouseCode) || !Object.prototype.hasOwnProperty.call(GATEWAYS, input.environment)) return { ...context, ok: false, code: "WMS_CONTEXT_REQUIRED", attempted: false };
  const partnerId = process.env.WMS_ACCESS_ID; const partnerKey = process.env.WMS_SECRET_KEY;
  if (!partnerId || !partnerKey) return { ...context, ok: false, code: "WMS_KEYS_MISSING", attempted: false };
  const bizData = JSON.stringify({ customerCode: context.customerCode, partnerId });
  const sign = createHash("md5").update(bizData + partnerKey, "utf8").digest("hex");
  const body = new URLSearchParams({ partnerId, serviceType: "GLINK_QUERY_WAREHOUSE_NOTIFY", bizData, sign }).toString();
  const controller = new AbortController(); const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(GATEWAYS[input.environment], { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8", Accept: "application/json" }, body, redirect: "error", signal: controller.signal, cache: "no-store" });
    const payload: unknown = JSON.parse(await limitedText(response)); const root = record(payload);
    if (!response.ok || root.success !== true) return { ...context, ok: false, attempted: true, httpStatus: response.status, ...classify(payload) };
    if (!Array.isArray(root.resultList) || root.resultList.length > 1000) return { ...context, ok: false, attempted: true, httpStatus: response.status, code: "WMS_SCOPE_RESPONSE_INVALID" };
    // Only a count and exact-match boolean leave the server; no contacts or addresses.
    return { ...context, ok: true, attempted: true, httpStatus: response.status, code: "WMS_SCOPE_CHECKED", warehouseCount: root.resultList.length, targetWarehouseFound: root.resultList.some(value => record(value).warehouseCode === context.warehouseCode) };
  } catch { return { ...context, ok: false, attempted: true, code: controller.signal.aborted ? "WMS_SCOPE_TIMEOUT" : "WMS_SCOPE_FAILED" }; }
  finally { clearTimeout(timeout); }
}
export const WmsOrderLookup = Object.freeze({ query, normalize, classify, checkScope });
