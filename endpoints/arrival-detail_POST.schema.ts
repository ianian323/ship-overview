import { z } from "zod";
import superjson from "superjson";
import type { DetailOutput } from "./arrival-overview_GET.schema";
export const schema = z.union([
  z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), host: z.string().trim().min(1).max(40), sessionId: z.string().trim().min(1).max(128).nullable().optional() }).strict(),
  z.object({ unassigned: z.literal(true) }).strict(),
]);
export type InputType = z.infer<typeof schema>;
export type OutputType = DetailOutput;
export async function postArrivalDetail(body: InputType, init?: RequestInit): Promise<OutputType> {
  const response = await fetch("/_api/arrival-detail", { ...init, method: "POST", credentials: "include", headers: { "Content-Type": "application/json", "X-Shipping-Client": "1" }, body: superjson.stringify(schema.parse(body)), cache: "no-store" });
  const text = await response.text();
  if (response.status === 401) { window.dispatchEvent(new window.Event("shipping-session-expired")); throw new Error("登入已過期，請重新登入。"); }
  if (!response.ok) throw new Error(superjson.parse<{ error?: string }>(text).error ?? "無法讀取到貨明細。");
  return superjson.parse<OutputType>(text);
}
