import superjson from "superjson";
import { schema, type OutputType } from "./access-passwords_POST.schema";
import { ShippingAccess } from "../helpers/ShippingAccess";
import { ShippingPasswords } from "../helpers/ShippingPasswords";
const headers = { "Content-Type": "application/json", "Cache-Control": "no-store" };
export async function handle(request: Request) {
  try {
    await ShippingAccess.requireSession(request, "admin");
    const raw = await request.text();
    if (raw.length > 1024) return new Response(superjson.stringify({ error: "請求過大。" }), { status: 413, headers });
    let input: unknown;
    try { input = superjson.parse(raw); } catch { return new Response(superjson.stringify({ error: "格式不正確。" }), { status: 400, headers }); }
    const parsed = schema.safeParse(input);
    if (!parsed.success) return new Response(superjson.stringify({ error: "密碼須為 4–8 位數字。" }), { status: 400, headers });
    if (ShippingAccess.isAdminKey(parsed.data.password)) return new Response(superjson.stringify({ error: "不可與管理員密碼相同。" }), { status: 400, headers });
    try { await ShippingPasswords.set(parsed.data.role, parsed.data.password); }
    catch (error) { if (error instanceof ShippingPasswords.PasswordRuleError) return new Response(superjson.stringify({ error: error.message }), { status: 400, headers }); throw error; }
    return new Response(superjson.stringify({ saved: true, role: parsed.data.role } satisfies OutputType), { headers });
  } catch (error) { return ShippingAccess.failure(error); }
}
