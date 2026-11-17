import superjson from "superjson";
import { schema } from "./arrival-detail_POST.schema";
import { ShippingAccess } from "../helpers/ShippingAccess";
import { ArrivalReports } from "../helpers/ArrivalReports";
const headers = { "Content-Type": "application/json", "Cache-Control": "no-store" };
export async function handle(request: Request) {
  try {
    await ShippingAccess.requireSession(request, "manager");
    const raw = await request.text();
    if (raw.length > 512) return new Response(superjson.stringify({ error: "請求過大。" }), { status: 413, headers });
    let input: unknown;
    try { input = superjson.parse(raw); } catch { return new Response(superjson.stringify({ error: "格式不正確。" }), { status: 400, headers }); }
    const parsed = schema.safeParse(input);
    if (!parsed.success) return new Response(superjson.stringify({ error: "參數不正確。" }), { status: 400, headers });
    return new Response(superjson.stringify(await ArrivalReports.detail(parsed.data)), { headers });
  } catch (error) { return ShippingAccess.failure(error); }
}
