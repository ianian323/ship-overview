import superjson from "superjson";
import { schema } from "./inventory-anomaly-actions_POST.schema";
import { ShippingAccess } from "../helpers/ShippingAccess";
import { ArrivalAnomalies } from "../helpers/ArrivalAnomalies";
const headers = { "Content-Type": "application/json", "Cache-Control": "no-store" };
export async function handle(request: Request) {
  try {
    const session = await ShippingAccess.requireSession(request, "manager");
    const raw = await request.text();
    if (raw.length > 100000) return new Response(superjson.stringify({ error: "請求過大。" }), { status: 413, headers });
    let input: unknown;
    try { input = superjson.parse(raw); } catch { return new Response(superjson.stringify({ error: "格式不正確。" }), { status: 400, headers }); }
    const parsed = schema.safeParse(input);
    if (!parsed.success) return new Response(superjson.stringify({ error: parsed.error.issues[0]?.message ?? "處理內容格式不正確。" }), { status: 400, headers });
    return new Response(superjson.stringify(await ArrivalAnomalies.apply(parsed.data, session.role)), { headers });
  } catch (error) {
    if (ArrivalAnomalies.isActionError(error)) return new Response(superjson.stringify({ error: error instanceof Error ? error.message : "異常處理未完成。" }), { status: 409, headers });
    return ShippingAccess.failure(error);
  }
}