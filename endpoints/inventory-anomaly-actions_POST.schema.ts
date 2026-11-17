import { z } from "zod";
import superjson from "superjson";
const item = z.object({
  asnNumber: z.string().trim().min(1).max(128),
  lineIndex: z.number().int().min(0),
  sku: z.string().trim().min(1).max(128),
}).strict();
const session = z.object({
  id: z.string().trim().min(1).max(128),
  code: z.string().trim().min(1).max(256),
  host: z.string().trim().min(1).max(40),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  cart: z.string().trim().max(80).nullable(),
}).strict();
export const schema = z.object({
  requestId: z.string().uuid(),
  action: z.enum(["assign", "pending", "exclude", "restore"]),
  items: z.array(item).min(1).max(1000),
  session: session.optional(),
  reason: z.string().trim().max(500).optional(),
  note: z.string().trim().max(1000).optional(),
}).strict().superRefine((value, ctx) => {
  if (value.action === "assign" && !value.session) ctx.addIssue({ code: "custom", message: "請選擇正確場次。" });
  if (value.action === "exclude" && !value.reason) ctx.addIssue({ code: "custom", message: "排除場次統計必須填寫原因。" });
  if (value.items.length > 1 && new Set(value.items.map(item => item.asnNumber)).size > 1) ctx.addIssue({ code: "custom", message: "批次處理僅限同一張入庫單中已確認屬於同一場次的商品。" });
});
export type InputType = z.infer<typeof schema>;
export type OutputType = { updated: number; recalculated: { sessionId: string; date: string; host: string }[] };
export async function postInventoryAnomalyActions(body: InputType, init?: RequestInit): Promise<OutputType> {
  const response = await fetch("/_api/inventory-anomaly-actions", { ...init, method: "POST", credentials: "include", headers: { "Content-Type": "application/json", "X-Shipping-Client": "1" }, body: superjson.stringify(schema.parse(body)), cache: "no-store" });
  const text = await response.text();
  if (response.status === 401) { window.dispatchEvent(new Event("shipping-session-expired")); throw new Error("登入已過期，請重新登入。"); }
  if (!response.ok) throw new Error(superjson.parse<{ error?: string }>(text).error ?? "異常處理未完成。");
  return superjson.parse<OutputType>(text);
}