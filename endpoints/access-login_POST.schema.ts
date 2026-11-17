import { z } from "zod";
import superjson from "superjson";
import type { AccessRoles } from "../helpers/AccessRoles";
export const schema = z.object({ password: z.string().min(1).max(512) }).strict();
export type InputType = z.infer<typeof schema>;
export type OutputType = { authenticated: true; role: AccessRoles.Role };
export async function postAccessLogin(body: InputType): Promise<OutputType> {
  const response = await fetch("/_api/access-login", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json", "X-Shipping-Client": "1" }, body: superjson.stringify(schema.parse(body)), cache: "no-store" });
  const data = superjson.parse<OutputType & { error?: string }>(await response.text());
  if (!response.ok) throw new Error(data.error ?? "登入失敗，請稍後再試。");
  return data;
}
