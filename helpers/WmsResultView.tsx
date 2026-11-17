import type { OutputType } from "../endpoints/wms-lookup_POST.schema";
import type { WmsQueryTrace } from "./WmsQueryTrace";
type Tone = "waiting" | "processing" | "shipped" | "error" | "cancelled" | "unknown";
const waiting = new Set(["已建立", "審核中", "待出庫", "建立中", "倉庫已接收／待處理", "庫存不足"]);
const processing = new Set(["已分配", "已釋放", "揀貨中", "已揀貨", "打包中", "已打包", "路由中", "處理中", "傳送倉庫中"]);
function status(value: string): { label: string; detail: string | null; tone: Tone; icon: string } {
  if (value === "已發貨") return { label: "已發貨", detail: null, tone: "shipped", icon: "✅" };
  if (value === "已取消") return { label: "已取消", detail: null, tone: "cancelled", icon: "⚪" };
  if (value === "庫存不足") return { label: "缺貨／等待出貨", detail: "WMS 回報庫存不足", tone: "waiting", icon: "🟡" };
  if (waiting.has(value)) return { label: "等待出貨", detail: value, tone: "waiting", icon: "🟡" };
  if (processing.has(value)) return { label: "出庫處理中", detail: value, tone: "processing", icon: "🔵" };
  if (value === "掛起") return { label: "暫停處理", detail: "來源狀態：掛起", tone: "waiting", icon: "🟡" };
  if (value === "異常" || value === "超額分配") return { label: "訂單處理異常", detail: value, tone: "error", icon: "🔴" };
  return { label: "貨運狀態尚未確認", detail: null, tone: "unknown", icon: "⚪" };
}
function date(value: string): Date | null {
  let source = value.trim().replace(/([+-]\d{2})(\d{2})$/, "$1:$2");
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(source)) source = source.replace(" ", "T") + "+08:00";
  const parsed = new Date(source);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}
function time(value: string, seconds = false): string {
  const parsed = date(value); if (!parsed) return "時間格式待確認";
  const parts = new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", ...(seconds ? { second: "2-digit" as const } : {}), hourCycle: "h23" }).formatToParts(parsed);
  const get = (type: string) => parts.find(part => part.type === type)?.value ?? "";
  return `${get("year")}/${get("month")}/${get("day")} ${get("hour")}:${get("minute")}${seconds ? ":" + get("second") : ""}`;
}
function clock(value: string) { return time(value, true).split(" ")[1] ?? "時間待確認"; }
function shippingTime(value: string | null, sourceStatus: string) {
  if (value) return time(value);
  return waiting.has(sourceStatus) || processing.has(sourceStatus) ? "尚未發運" : "發運時間尚未提供";
}
function statusNote(sourceStatus: string, shippedAt: string | null) {
  const labels: Record<string, string> = { "已建立": "建立時間", "建立中": "建立時間", "審核中": "審核開始時間", "待出庫": "待出庫時間", "已分配": "分配時間", "已釋放": "釋放時間", "揀貨中": "揀貨開始時間", "已揀貨": "揀貨完成時間", "打包中": "打包開始時間", "已打包": "打包完成時間", "路由中": "路由開始時間", "處理中": "處理開始時間", "傳送倉庫中": "傳送開始時間", "倉庫已接收／待處理": "倉庫接收時間", "庫存不足": "缺貨回報時間", "掛起": "暫停時間", "已取消": "取消時間", "異常": "異常發生時間", "超額分配": "異常發生時間" };
  const timing = sourceStatus === "已發貨" ? `發貨時間：${shippedAt ? time(shippedAt) : "尚未取得"}` : `${labels[sourceStatus] ?? "狀態發生時間"}：尚未取得`;
  const note = sourceStatus === "庫存不足" ? "缺貨品項與預計補貨時間尚未取得。" : sourceStatus === "掛起" ? "暫停原因尚未取得，需確認後續處理進度。" : sourceStatus === "異常" || sourceStatus === "超額分配" ? "來源回報訂單異常，詳細原因尚未取得。" : null;
  return { timing, note };
}
function prepare(data: OutputType, onPhase?: (stage: WmsQueryTrace.Stage) => void) {
  onPhase?.("SHIPPING_DATA");
  const orders = data.orders.map(order => ({ source: order, shipping: status(order.status), shippingTime: shippingTime(order.shippingTime, order.status), statusNote: statusNote(order.status, order.shippingTime) }));
  onPhase?.("PACKAGE_DATA");
  const grouped = orders.map(order => ({ ...order, parcels: order.source.parcels.map(parcel => ({ number: parcel.number, items: parcel.items })) }));
  onPhase?.("PRODUCT_DATA");
  const product = (item: OutputType["orders"][number]["parcels"][number]["items"][number]) => ({ sku: item.sku, quantity: item.quantity, name: typeof item.name === "string" && /\p{Script=Han}/u.test(item.name) ? item.name : null });
  // WMS order-line quantities are shipped quantities: 0 before shipping means "not provided yet", never a real zero.
  const prepared = grouped.map(order => { const orderItems = (order.source.orderItems ?? []).map(product).map(item => order.source.status !== "已發貨" && item.quantity === 0 ? { ...item, quantity: null } : item); return { ...order, orderItems, showOrderItems: orderItems.length > 0 && !order.parcels.some(parcel => parcel.items.length), parcels: order.parcels.map(parcel => ({ ...parcel, items: parcel.items.map(product) })) }; });
  onPhase?.("RESULT");
  return { orders: prepared, parcelCount: prepared.reduce((sum, order) => sum + order.parcels.length, 0), itemCount: prepared.reduce((sum, order) => sum + (order.showOrderItems ? order.orderItems.length : order.parcels.reduce((n, parcel) => n + parcel.items.length, 0)), 0) };
}
export const WmsResultView = Object.freeze({ status, time, clock, shippingTime, statusNote, prepare });