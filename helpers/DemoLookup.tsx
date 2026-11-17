// Server-only service. UI and future LINE adapters share this customer-data-free contract.
import type { OrderTypes } from "./OrderTypes";
type OrderSummary = OrderTypes.OrderSummary;
type LookupMode = OrderTypes.LookupMode;

class LookupError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status: number) { super(message); this.code = code; this.status = status; }
}
function validateOrderNumber(value: string): string {
  const number = value.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{3,63}$/.test(number)) throw new LookupError("INVALID_ORDER", "請輸入 4–64 碼訂單編號，可包含英文、數字、短橫線與底線。", 400);
  return number;
}
// Implement only after vendor confirms endpoints, credential type, signing and field semantics.
interface QianyiReadAdapter { lookupOrder(orderNumber: string): Promise<OrderSummary>; }
const qianyiAdapter: QianyiReadAdapter = {
  async lookupOrder() {
    throw new LookupError("QIANYI_NOT_CONFIGURED", "千易 API 尚未串接，目前無法查詢真實訂單。請切換示範模式體驗。", 503);
  },
};
export async function DemoLookup(value: string, mode: LookupMode): Promise<OrderSummary> {
  const orderNumber = validateOrderNumber(value);
  if (mode === "live") return qianyiAdapter.lookupOrder(orderNumber);
  const base = {
    orderNumber, source: "demo" as const, payment: "paid" as const, erpReceived: true, warehouseTransferred: true,
    createdAt: "2026-10-13T10:20:00+08:00", sourceUpdatedAt: "2026-10-14T17:35:00+08:00", queriedAt: new Date().toISOString(),
  };
  if (orderNumber === "DEMO-1001") return {
    ...base, scenario: "部分出貨", status: "部分出貨",
    items: [
      { id: "i1", sku: "HOME-001", name: "晨光陶瓷馬克杯", quantity: 1, inventory: { available: 36, allocated: 12, incoming: 0 } },
      { id: "i2", sku: "HOME-002", name: "柔感棉麻收納袋", quantity: 2, inventory: { available: 0, allocated: 2, incoming: 20 } },
    ],
    parcels: [
      { id: "P01", status: "shipped", items: [{ itemId: "i1", quantity: 1 }], carrier: "示範物流", trackingNumber: "DEMO-TRACK-001", waybillStatus: "available" },
      { id: "P02", status: "waiting", items: [{ itemId: "i2", quantity: 2 }], carrier: null, trackingNumber: null, waybillStatus: "unavailable" },
    ],
    notices: ["此訂單分為 2 個包裹，仍有 1 個包裹待出貨。", "收納袋可用庫存為 0；已有訂單占用與在途數量，仍須依公司流程確認供貨狀況。"],
    diagnostics: { fixture: "partial-shipment", status: "DEMO_PARTIAL", dataDictionary: "尚未對應千易欄位", pdfParser: "尚未串接" },
  };
  if (orderNumber === "DEMO-1002") return {
    ...base, scenario: "已出貨", status: "全部已出貨",
    items: [{ id: "i1", sku: "HOME-003", name: "日常隨行保溫瓶", quantity: 1, inventory: { available: 58, allocated: 7, incoming: 30 } }],
    parcels: [{ id: "P01", status: "shipped", items: [{ itemId: "i1", quantity: 1 }], carrier: "示範物流", trackingNumber: "DEMO-TRACK-002", waybillStatus: "available" }],
    notices: [], diagnostics: { fixture: "shipped", status: "DEMO_SHIPPED", dataDictionary: "尚未對應千易欄位" },
  };
  if (orderNumber === "DEMO-1003") return {
    ...base, scenario: "庫存不足", status: "等待出貨", warehouseTransferred: false,
    items: [{ id: "i1", sku: "HOME-004", name: "暖白桌面收納盒", quantity: 3, inventory: { available: 0, allocated: 0, incoming: null } }],
    parcels: [{ id: "P01", status: "waiting", items: [{ itemId: "i1", quantity: 3 }], carrier: null, trackingNumber: null, waybillStatus: "pending" }],
    notices: ["目前可用庫存不足。在途資料未提供，請先確認實際供貨與出貨安排。", "尚未確認轉倉，托運資料待後續解析。"],
    diagnostics: { fixture: "low-stock", status: "DEMO_WAITING", incoming: null, pdfParser: "尚未串接", dataDictionary: "尚未對應千易欄位" },
  };
  throw new LookupError("NOT_FOUND", "示範模式只有 3 筆範例。請選擇下方示範訂單；目前尚未連線千易，無法搜尋公司訂單。", 404);
}