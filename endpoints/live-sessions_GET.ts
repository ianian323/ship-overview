import superjson from "superjson";
import { ShippingAccess } from "../helpers/ShippingAccess";
import { LiveSessionTypes } from "../helpers/LiveSessionTypes";
import * as RagicLiveSessions from "../helpers/RagicLiveSessions";
import type { OutputType } from "./live-sessions_GET.schema";
export async function handle(request: Request) {
  try {
    await ShippingAccess.requireSession(request, "user");
    const month = new URL(request.url).searchParams.get("month") ?? LiveSessionTypes.taipeiMonth();
    if (!LiveSessionTypes.monthPattern.test(month)) ShippingAccess.reject(400, "月份格式不正確。");
    const configured = RagicLiveSessions.isConfigured();
    let sessions: Awaited<ReturnType<typeof RagicLiveSessions.fetchMonth>> = [];
    try {
      sessions = configured ? await RagicLiveSessions.fetchMonth(month) : RagicLiveSessions.demoMonth(month);
    } catch (error) {
      console.error("ragic live sessions failure", error instanceof Error ? error.message : "unknown");
      ShippingAccess.reject(502, "暫時無法讀取 Ragic 直播場次，請稍後再試。");
    }
    const output: OutputType = { month, source: configured ? "ragic" : "demo", sessions, fetchedAt: new Date().toISOString() };
    return new Response(superjson.stringify(output), { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  } catch (error) { return ShippingAccess.failure(error); }
}
