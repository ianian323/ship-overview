import { z } from "zod";
import superjson from "superjson";
import type { OrderTypes } from "../helpers/OrderTypes";
export const schema = z.object({
  number: z.string().trim().min(4).max(64).regex(/^[A-Za-z0-9][A-Za-z0-9_-]{3,63}$/, "訂單編號格式不正確。"),
  mode: z.enum(["demo", "live"]).default("demo"),
});
export type InputType = z.infer<typeof schema>;
export type OutputType = { order: OrderTypes.OrderSummary };
export async function postOrderLookup(body: InputType, init?: RequestInit): Promise<OutputType> {
  const parsed = schema.parse(body);
  const response = await fetch("/_api/order-lookup", {
    ...init, method: "POST", body: superjson.stringify(parsed),
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
  });
  if (!response.ok) {
    const failure = superjson.parse<{ error: string; code: string }>(await response.text());
    throw new Error(failure.error || "目前無法查詢，請稍後再試。");
  }
  return superjson.parse<OutputType>(await response.text());
}