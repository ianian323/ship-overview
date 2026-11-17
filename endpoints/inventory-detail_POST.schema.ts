import { z } from "zod";
import superjson from "superjson";
import type { InventoryRow } from "./inventory-list_POST.schema";
export const schema = z.object({ sku: z.string().trim().min(1).max(128).regex(/^[A-Za-z0-9_.\-]+$/) }).strict();
export type InputType = z.infer<typeof schema>;
export type OutputType = null | { inventory: InventoryRow; inbound: { asnNumber: string; wmsAsnNumber: string | null; expectedQuantity: number | null; receivedQuantity: number | null; putawayQuantity: number | null; status: string | null; stage: string | null; putawayStage: string | null; receiveTime: string | null; putawayTime: string | null }[]; history: { total: number | null; available: number | null; allocated: number | null; checkedAt: string; source: string }[]; pendingOrders:{orderNumber:string;externalNumber:string|null;stage:string|null;createdAt:string|null}[];consumption:{shippedUnits30d:number|null;shippedOrderCount30d:number;dailyAverage:number|null;coverDays:number|null;trend:{day:string;units:number|null;orders:number}[]} };
export async function postInventoryDetail(body: InputType, init?: RequestInit): Promise<OutputType> {
  const response = await fetch("/_api/inventory-detail", { ...init, method: "POST", credentials: "include", headers: { "Content-Type": "application/json", "X-Shipping-Client": "1" }, body: superjson.stringify(schema.parse(body)), cache: "no-store" });
  const text = await response.text(); if (response.status === 401) { window.dispatchEvent(new Event("shipping-session-expired")); throw new Error("登入已過期，請重新登入。"); }
  if (!response.ok) throw new Error(superjson.parse<{ error?: string }>(text).error ?? "無法讀取商品明細。"); return superjson.parse<OutputType>(text);
}