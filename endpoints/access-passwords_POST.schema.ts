import { z } from "zod";
import superjson from "superjson";
export const schema = z.object({
  role: z.enum(["user", "manager"]),
  password: z.string().regex(/^\d{4,8}$/, "密碼須為 4–8 位數字。"),
}).strict();
export type InputType = z.infer<typeof schema>;
export type OutputType = { saved: true; role: "user" | "manager" };
export async function postAccessPasswords(body: InputType): Promise<OutputType> {
  const response = await fetch("/_api/access-passwords", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json", "X-Shipping-Client": "1" }, body: superjson.stringify(schema.parse(body)), cache: "no-store" });
  const text = await response.text();
  if (response.status === 401) { window.dispatchEvent(new window.Event("shipping-session-expired")); throw new Error("登入已過期，請重新登入。"); }
  if (!response.ok) throw new Error(superjson.parse<{ error?: string }>(text).error ?? "密碼未能儲存。");
  return superjson.parse<OutputType>(text);
}
