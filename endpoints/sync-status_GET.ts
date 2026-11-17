import superjson from "superjson";
import { ShippingAccess } from "../helpers/ShippingAccess";
import { WmsSync } from "../helpers/WmsSync";
import type { OutputType } from "./sync-status_GET.schema";
export async function handle(request: Request) {
  try {
    await ShippingAccess.requireSession(request, "user");
    const o = await WmsSync.overview();
    return new Response(superjson.stringify({ running: WmsSync.view(o.running), lastSucceeded: WmsSync.view(o.lastSucceeded), lastFailed: WmsSync.view(o.lastFailed), coverageFrom: o.coverageFrom?.toISOString() ?? null } satisfies OutputType), { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  } catch (error) { return ShippingAccess.failure(error); }
}
