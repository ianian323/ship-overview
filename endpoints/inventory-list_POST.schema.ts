import { z } from "zod";
import superjson from "superjson";
export const schema = z.object({
  search: z.string().trim().max(128).optional(),
  filter: z.enum(["all", "available", "zero", "unknown", "allocated", "quarantined"]),
  sort: z.enum(["sku", "available_desc", "available_asc", "total_desc", "total_asc", "updated_desc", "updated_asc"]),
  page: z.number().int().min(1).max(10000), pageSize: z.number().int().min(10).max(100),
}).strict();
export type InputType = z.infer<typeof schema>;
export type InventoryRow = { sku: string; name: string | null; barcode: string | null; total: number | null; available: number | null; allocated: number | null; quarantined: number | null; holdQuantity: number | null; missingQuantity: number | null; stockStatus: string | null; checkedAt: string };
export type OutputType = { rows: InventoryRow[]; total: number; page: number; pageSize: number; summary: { knownSkus: number; total: number | null; available: number | null; allocated: number | null; zeroAvailable: number; unknownSkus: number; lastUpdatedAt: string | null } };
export async function postInventoryList(body: InputType, init?: RequestInit): Promise<OutputType> {
  const response = await fetch("/_api/inventory-list", { ...init, method: "POST", credentials: "include", headers: { "Content-Type": "application/json", "X-Shipping-Client": "1" }, body: superjson.stringify(schema.parse(body)), cache: "no-store" });
  const text = await response.text();
  if (response.status === 401) { window.dispatchEvent(new Event("shipping-session-expired")); throw new Error("登入已過期，請重新登入。"); }
  if (!response.ok) throw new Error(superjson.parse<{ error?: string }>(text).error ?? "無法讀取庫存資料。");
  return superjson.parse<OutputType>(text);
}