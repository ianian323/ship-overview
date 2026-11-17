import superjson from "superjson";
import { schema, type OutputType } from "./tracking-lookup_POST.schema";
import { ShippingAccess } from "../helpers/ShippingAccess";
import { ShippingLabels } from "../helpers/ShippingLabels";
import { TrackingLabels } from "../helpers/TrackingLabels";
const headers = { "Content-Type": "application/json", "Cache-Control": "no-store" };
export async function handle(request: Request) {
  try {
    await ShippingAccess.requireSession(request, "user");
    const raw = await request.text();
    if (raw.length > 512) return new Response(superjson.stringify({ error: "請求過大。" }), { status: 413, headers });
    let input: unknown;
    try { input = superjson.parse(raw); } catch { return new Response(superjson.stringify({ error: "格式不正確。" }), { status: 400, headers }); }
    const parsed = schema.safeParse(input);
    if (!parsed.success) return new Response(superjson.stringify({ error: "訂單編號格式不正確。" }), { status: 400, headers });
    const found = await ShippingLabels.forLookup(parsed.data.number);
    const items = found.length
      ? found.map(({ carrier, result }) => { const kind = TrackingLabels.kind(carrier); return { carrierName: TrackingLabels.carrierNames[kind], number: TrackingLabels.format(result.number, kind), status: result.status, note: result.note }; })
      : [{ carrierName: "", number: null, status: "no_label" as const, note: null }];
    return new Response(superjson.stringify({ items } satisfies OutputType), { headers });
  } catch (error) {
    if (error instanceof Error && !("status" in error)) { console.error("tracking lookup failed", error.message.slice(0, 80)); return new Response(superjson.stringify({ error: "托運單號暫時無法讀取，請稍後再試。" }), { status: 502, headers }); }
    return ShippingAccess.failure(error);
  }
}
