import { z } from "zod";
import superjson from "superjson";
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const schema = z.object({
  view: z.enum(["open", "shipped", "held", "cancelled", "all"]),
  stage: z.string().regex(/^[A-Z_]{1,40}$/).optional(),
  dateField: z.enum(["created", "shipped"]).optional(),
  from: day.optional(),
  to: day.optional(),
  sku: z.string().trim().max(64).regex(/^[A-Za-z0-9_.\-]*$/).optional(),
  keyword: z.string().trim().max(64).regex(/^[A-Za-z0-9_\-]*$/).optional(),
  sort: z.enum(["created_asc", "created_desc", "days_asc", "days_desc", "stage_changed_asc", "stage_changed_desc"]),
  page: z.number().int().min(1).max(10000),
}).strict();
export type InputType = z.infer<typeof schema>;
export type ShippingRow = {
  rowKey: string; lookupNumber: string; stage: string | null; status: string | null;
  /** Shipped piece count; null before shipping because WMS reports 0 until then. */
  itemQuantity: number | null; itemLines: number; packageCount: number | null;
  createdInWmsAt: string | null; shippedAt: string | null; days: number | null;
  lastSeenAt: string | null; stageChangedAt: string | null;
  relatedShippedCount: number;
  exception: string | null;
  carrierName: string; trackingNumber: string | null; trackingStatus: "found" | "unreadable" | "no_label" | "error" | null;
};
export type OutputType = {
  summary: { all: number; open: number; shipped: number; held: number; cancelled: number; openByStage: { stage: string | null; count: number }[] };
  rows: ShippingRow[]; total: number; page: number; pageSize: number;
  lastUpdatedAt: string | null; coverageFrom: string | null;
};
export async function postShippingOrders(body: InputType, init?: RequestInit): Promise<OutputType> {
  const response = await fetch("/_api/shipping-orders", { ...init, method: "POST", credentials: "include", headers: { "Content-Type": "application/json", "X-Shipping-Client": "1" }, body: superjson.stringify(schema.parse(body)), cache: "no-store" });
  const text = await response.text();
  if (response.status === 401) { window.dispatchEvent(new window.Event("shipping-session-expired")); throw new Error("登入已過期，請重新登入。"); }
  if (!response.ok) throw new Error(superjson.parse<{ error?: string }>(text).error ?? "無法讀取出貨進度。");
  return superjson.parse<OutputType>(text);
}
