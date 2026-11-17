import { z } from "zod";
import superjson from "superjson";
import type { WmsQueryTrace } from "../helpers/WmsQueryTrace";
export const schema = z.object({
  number: z.string().trim().min(4).max(64).regex(/^[A-Za-z0-9][A-Za-z0-9_-]{3,63}$/),
}).strict();
export type InputType = z.infer<typeof schema>;
type Product = { sku: string | null; quantity: number | null; name?: string | null; nameSource?: string | null };
type Parcel = { number: string | null; tracking: string | null; carrier: string | null; items: Product[] };
export type OutputType = { ok: boolean; code: string; message: string; attempted: boolean; queriedAt: string; environment: string; httpStatus?: number; vendorCode?: string; lookupType?: "wms" | "external"; queriedNumber?: string; serviceType?: string; trace?: WmsQueryTrace.Report; orders: { number: string; status: string; carrier: string | null; tracking: string | null; shippingTime: string | null; parcels: Parcel[]; orderItems?: Product[]; dataQuality?: { packages: "provided" | "missing" | "invalid"; orderItems?: "provided" | "missing" | "invalid"; productsInvalid: boolean; truncated: boolean } }[] };
export class WmsLookupError extends Error { constructor(message: string, public status: number, public trace?: WmsQueryTrace.Report) { super(message); } }
export async function postWmsLookup(body: InputType, init?: RequestInit, onPhase?: (stage: WmsQueryTrace.Stage) => void): Promise<OutputType> {
  onPhase?.("WMS_CONNECTION");
  const response = await fetch("/_api/wms-lookup", { ...init, method: "POST", credentials: "include", headers: { "Content-Type": "application/json", "X-Shipping-Client": "1" }, body: superjson.stringify(schema.parse(body)), cache: "no-store" });
  onPhase?.("ORDER_DATA");
  let data: OutputType & { error?: string };
  try { data = superjson.parse(await response.text()); } catch { throw new WmsLookupError("查詢服務回覆格式異常，請稍後再試。", response.status); }
  if (response.status === 401) { window.dispatchEvent(new window.Event("shipping-session-expired")); throw new Error("登入已過期，請重新輸入 KEY。"); }
  if (!response.ok) throw new WmsLookupError(data.error ?? "查詢服務暫時無法使用，請稍後再試。", response.status, data.trace);
  return data;
}
