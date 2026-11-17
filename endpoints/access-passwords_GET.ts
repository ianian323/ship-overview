import superjson from "superjson";
import { ShippingAccess } from "../helpers/ShippingAccess";
import { ShippingPasswords } from "../helpers/ShippingPasswords";
import type { OutputType } from "./access-passwords_GET.schema";
export async function handle(request: Request) {
  try {
    await ShippingAccess.requireSession(request, "admin");
    return new Response(superjson.stringify((await ShippingPasswords.status()) satisfies OutputType), { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  } catch (error) { return ShippingAccess.failure(error); }
}
