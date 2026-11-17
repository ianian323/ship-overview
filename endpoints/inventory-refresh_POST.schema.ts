import superjson from "superjson";
export type OutputType = { id: string; status: string; total: number; succeeded: number; failed: number; untouched: number; lastSuccessAt: string | null; errorMessage: string | null };
export async function postInventoryRefresh(init?: RequestInit): Promise<OutputType> {
  const response = await fetch("/_api/inventory-refresh", { ...init, method: "POST", credentials: "include", headers: { "Content-Type": "application/json", "X-Shipping-Client": "1" }, body: superjson.stringify({}), cache: "no-store" });
  const text = await response.text(); if (response.status === 401) { window.dispatchEvent(new Event("shipping-session-expired")); throw new Error("登入已過期，請重新登入。"); }
  if (!response.ok) throw new Error(superjson.parse<{ error?: string }>(text).error ?? "庫存更新失敗。"); return superjson.parse<OutputType>(text);
}