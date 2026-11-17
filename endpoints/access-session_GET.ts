import superjson from "superjson";
import { ShippingAccess } from "../helpers/ShippingAccess";
import type { OutputType } from "./access-session_GET.schema";
export async function handle(request: Request) {
  try {
    const session = await ShippingAccess.requireSession(request, "user");
    return new Response(superjson.stringify({ authenticated: true, role: session.role, expiresAt: session.expiresAt } satisfies OutputType), { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  } catch (error) { return ShippingAccess.failure(error); }
}
