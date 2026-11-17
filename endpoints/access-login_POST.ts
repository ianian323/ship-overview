import superjson from "superjson";
import { schema, type OutputType } from "./access-login_POST.schema";
import { ShippingAccess } from "../helpers/ShippingAccess";
import { ShippingPasswords } from "../helpers/ShippingPasswords";
import type { AccessRoles } from "../helpers/AccessRoles";
const headers = { "Content-Type": "application/json", "Cache-Control": "no-store" };
export async function handle(request: Request) {
  try {
    ShippingAccess.assertClient(request);
    const raw = await request.text();
    if (raw.length > 2048) return new Response(superjson.stringify({ error: "請求過大。" }), { status: 413, headers });
    let input: unknown;
    try { input = superjson.parse(raw); } catch { return new Response(superjson.stringify({ error: "登入格式不正確。" }), { status: 400, headers }); }
    const parsed = schema.safeParse(input);
    if (!parsed.success) return new Response(superjson.stringify({ error: "請輸入密碼。" }), { status: 400, headers });
    const client = ShippingPasswords.clientKey(request);
    if (await ShippingPasswords.isLocked(client)) return new Response(superjson.stringify({ error: "輸入錯誤次數過多，請 15 分鐘後再試。" }), { status: 429, headers });
    const password = parsed.data.password;
    let granted: { role: AccessRoles.Role; version: number } | null = null;
    if (ShippingAccess.isAdminKey(password)) granted = { role: "admin", version: 0 };
    else granted = await ShippingPasswords.verify(password);
    if (!granted) {
      await ShippingPasswords.recordFailure(client);
      return new Response(superjson.stringify({ error: "密碼不正確，請重新輸入。" }), { status: 401, headers });
    }
    await ShippingPasswords.clearFailures(client);
    return new Response(superjson.stringify({ authenticated: true, role: granted.role } satisfies OutputType), { headers: { ...headers, "Set-Cookie": ShippingAccess.issue(granted.role, granted.version) } });
  } catch (error) { return ShippingAccess.failure(error); }
}
