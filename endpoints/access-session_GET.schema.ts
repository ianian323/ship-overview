import superjson from "superjson";
import type { AccessRoles } from "../helpers/AccessRoles";
export type OutputType = { authenticated: true; role: AccessRoles.Role; expiresAt: string };
export async function getAccessSession(signal?: AbortSignal): Promise<OutputType | null> {
  const response = await fetch("/_api/access-session", { credentials: "include", headers: { "X-Shipping-Client": "1" }, signal, cache: "no-store" });
  if (response.status === 401) return null;
  if (!response.ok) { const data = superjson.parse<{ error: string }>(await response.text()); throw new Error(data.error ?? "無法確認登入狀態。"); }
  return superjson.parse<OutputType>(await response.text());
}
