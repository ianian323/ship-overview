import superjson from "superjson";
import { schema } from "./company-arrivals_POST.schema";
import { ShippingAccess } from "../helpers/ShippingAccess";
import { CompanyArrivals } from "../helpers/CompanyArrivals";
const headers = { "Content-Type": "application/json", "Cache-Control": "no-store" };
export async function handle(request: Request) {
  try {
    await ShippingAccess.requireSession(request, "manager");
    const raw = await request.text();
    if (raw.length > 4096) return new Response(superjson.stringify({ error: "查詢條件過長。" }), { status: 413, headers });
    let input: unknown;
    try { input = superjson.parse(raw); } catch { return new Response(superjson.stringify({ error: "查詢格式不正確。" }), { status: 400, headers }); }
    const parsed = schema.safeParse(input);
    if (!parsed.success) return new Response(superjson.stringify({ error: "請檢查日期與篩選條件。" }), { status: 400, headers });
    return new Response(superjson.stringify(await CompanyArrivals.report(parsed.data)), { headers });
  } catch (error) { return ShippingAccess.failure(error); }
}