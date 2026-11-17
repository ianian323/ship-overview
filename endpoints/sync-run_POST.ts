import superjson from "superjson";
import { schema, type OutputType } from "./sync-run_POST.schema";
import { ShippingAccess } from "../helpers/ShippingAccess";
import { WmsSync } from "../helpers/WmsSync";
const headers = { "Content-Type": "application/json", "Cache-Control": "no-store" };
export async function handle(request: Request) {
  try {
    // Anyone who can open 出貨進度 (user and above) may start a manual, read-only update.
    await ShippingAccess.requireSession(request, "user");
    const raw = await request.text();
    if (raw.length > 512) return new Response(superjson.stringify({ error: "請求過大。" }), { status: 413, headers });
    let input: unknown;
    try { input = superjson.parse(raw); } catch { return new Response(superjson.stringify({ error: "格式不正確。" }), { status: 400, headers }); }
    const parsed = schema.safeParse(input);
    if (!parsed.success) return new Response(superjson.stringify({ error: "參數不正確。" }), { status: 400, headers });
    const runId = parsed.data.action === "start" ? (await WmsSync.start()).id : parsed.data.runId;
    const run = WmsSync.view(await WmsSync.step(runId))!;
    return new Response(superjson.stringify({ run } satisfies OutputType), { headers });
  } catch (error) { return ShippingAccess.failure(error); }
}
