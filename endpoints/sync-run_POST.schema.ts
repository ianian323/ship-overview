import { z } from "zod";
import superjson from "superjson";
import type { SyncRunView } from "./sync-status_GET.schema";
export const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("start") }).strict(),
  z.object({ action: z.literal("continue"), runId: z.string().regex(/^\d{1,18}$/) }).strict(),
]);
export type InputType = z.infer<typeof schema>;
export type OutputType = { run: SyncRunView };
export async function postSyncRun(body: InputType, init?: RequestInit): Promise<OutputType> {
  const response = await fetch("/_api/sync-run", { ...init, method: "POST", credentials: "include", headers: { "Content-Type": "application/json", "X-Shipping-Client": "1" }, body: superjson.stringify(schema.parse(body)), cache: "no-store" });
  const text = await response.text();
  if (response.status === 401) { window.dispatchEvent(new window.Event("shipping-session-expired")); throw new Error("登入已過期，請重新登入。"); }
  if (!response.ok) throw new Error(superjson.parse<{ error?: string }>(text).error ?? "更新未能完成。");
  return superjson.parse<OutputType>(text);
}
