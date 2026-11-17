import superjson from "superjson";
export async function postAccessLogout(): Promise<void> {
  const response = await fetch("/_api/access-logout", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json", "X-Shipping-Client": "1" }, body: superjson.stringify({}), cache: "no-store" });
  if (!response.ok) throw new Error("登出未完成，請重試。");
}