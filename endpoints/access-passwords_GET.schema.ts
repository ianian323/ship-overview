import superjson from "superjson";
type Slot = { configured: boolean; updatedAt: string | null };
export type OutputType = { user: Slot; manager: Slot };
export async function getAccessPasswords(init?: RequestInit): Promise<OutputType> {
  const response = await fetch("/_api/access-passwords", { ...init, credentials: "include", headers: { "X-Shipping-Client": "1" }, cache: "no-store" });
  const text = await response.text();
  if (response.status === 401) { window.dispatchEvent(new window.Event("shipping-session-expired")); throw new Error("登入已過期，請重新登入。"); }
  if (!response.ok) throw new Error(superjson.parse<{ error?: string }>(text).error ?? "無法讀取密碼設定。");
  return superjson.parse<OutputType>(text);
}
