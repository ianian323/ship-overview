import { z } from "zod";
import superjson from "superjson";
export const schema = z.object({ number: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{3,63}$/) }).strict();
export type InputType = z.infer<typeof schema>;
export type TrackingItem = { carrierName: string; number: string | null; status: "found" | "unreadable" | "no_label" | "error"; note: string | null };
export type OutputType = { items: TrackingItem[] };
export async function postTrackingLookup(body: InputType, init?: RequestInit): Promise<OutputType> {
  const response = await fetch("/_api/tracking-lookup", { ...init, method: "POST", credentials: "include", headers: { "Content-Type": "application/json", "X-Shipping-Client": "1" }, body: superjson.stringify(schema.parse(body)), cache: "no-store" });
  const text = await response.text();
  if (response.status === 401) { window.dispatchEvent(new window.Event("shipping-session-expired")); throw new Error("登入已過期，請重新登入。"); }
  if (!response.ok) throw new Error(superjson.parse<{ error?: string }>(text).error ?? "托運單號暫時無法讀取。");
  return superjson.parse<OutputType>(text);
}
