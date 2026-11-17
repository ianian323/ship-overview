import superjson from "superjson";
import type { LiveSession } from "../helpers/LiveSessionTypes";
export type OutputType = {
  month: string;
  /** "demo" = 尚未串接 Ragic，顯示示範資料；"ragic" = 已從 Ragic 讀取 */
  source: "demo" | "ragic";
  sessions: LiveSession[];
  fetchedAt: string;
};
export async function getLiveSessions(month: string, init?: RequestInit): Promise<OutputType> {
  const response = await fetch(`/_api/live-sessions?month=${encodeURIComponent(month)}`, { ...init, credentials: "include", headers: { "X-Shipping-Client": "1" }, cache: "no-store" });
  const text = await response.text();
  if (response.status === 401) { window.dispatchEvent(new window.Event("shipping-session-expired")); throw new Error("登入已過期，請重新登入。"); }
  if (!response.ok) throw new Error(superjson.parse<{ error?: string }>(text).error ?? "無法讀取直播場次。");
  return superjson.parse<OutputType>(text);
}
