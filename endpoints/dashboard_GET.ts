import superjson from "superjson";
import { ShippingAccess } from "../helpers/ShippingAccess";
import { WmsReports } from "../helpers/WmsReports";
export async function handle(request: Request) {
  try {
    await ShippingAccess.requireSession(request, "manager");
    return new Response(superjson.stringify(await WmsReports.dashboard()), { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  } catch (error) { return ShippingAccess.failure(error); }
}
