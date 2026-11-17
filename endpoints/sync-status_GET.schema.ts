import superjson from "superjson";
export type SyncRunView = {
  id: string; mode: "initial" | "incremental"; status: "running" | "succeeded" | "failed";
  phase: string; phasePage: number; phaseTotal: number | null;
  apiCalls: number; ordersSaved: number; skusChecked: number;
  startedAt: string; finishedAt: string | null; windowTo: string; errorMessage: string | null;
};
export type OutputType = { running: SyncRunView | null; lastSucceeded: SyncRunView | null; lastFailed: SyncRunView | null; coverageFrom: string | null };
export async function getSyncStatus(init?: RequestInit): Promise<OutputType> {
  const response = await fetch("/_api/sync-status", { ...init, credentials: "include", headers: { "X-Shipping-Client": "1" }, cache: "no-store" });
  const text = await response.text();
  if (response.status === 401) { window.dispatchEvent(new window.Event("shipping-session-expired")); throw new Error("登入已過期，請重新登入。"); }
  if (!response.ok) throw new Error(superjson.parse<{ error?: string }>(text).error ?? "無法讀取更新狀態。");
  return superjson.parse<OutputType>(text);
}
