import superjson from "superjson";
import { ShippingAccess } from "./ShippingAccess";
import { ShippingPasswords } from "./ShippingPasswords";
import { handle as login } from "../endpoints/access-login_POST";
import { handle as session } from "../endpoints/access-session_GET";
import { handle as lookup } from "../endpoints/wms-lookup_POST";
import { handle as logout } from "../endpoints/access-logout_POST";
import { handle as setPassword } from "../endpoints/access-passwords_POST";
import { handle as syncRun } from "../endpoints/sync-run_POST";
import { handle as dashboard } from "../endpoints/dashboard_GET";
import { handle as arrivalOverview } from "../endpoints/arrival-overview_GET";
import { handle as arrivalDetail } from "../endpoints/arrival-detail_POST";
import { handle as inventoryRefresh } from "../endpoints/inventory-refresh_POST";
import { handle as inventoryExport } from "../endpoints/inventory-export_POST";
import { handle as inventoryList } from "../endpoints/inventory-list_POST";
import { schema as lookupSchema } from "../endpoints/wms-lookup_POST.schema";
describe("Three-level password access and fixed WMS scope", () => {
  const adminKey = "TEST-ONLY-ADMIN-KEY-1234567890";
  let saved: Record<string, string | undefined> = {};
  let versions: Record<"user" | "manager", number | null>;
  const request = (body: unknown, cookie?: string, method = "POST") => new Request("https://test.invalid/_api/test", { method, headers: { "Content-Type": "application/json", "X-Shipping-Client": "1", ...(cookie ? { Cookie: cookie } : {}) }, ...(method === "POST" ? { body: superjson.stringify(body) } : {}) });
  const cookieFor = (role: "user" | "manager" | "admin") => ShippingAccess.issue(role, role === "admin" ? 0 : versions[role] ?? 1).split(";")[0];
  beforeEach(() => {
    saved = { SHIPPING_ACCESS_KEY: process.env.SHIPPING_ACCESS_KEY, WMS_ACCESS_ID: process.env.WMS_ACCESS_ID, WMS_SECRET_KEY: process.env.WMS_SECRET_KEY, WMS_CUSTOMER_CODE: process.env.WMS_CUSTOMER_CODE, WMS_WAREHOUSE_CODE: process.env.WMS_WAREHOUSE_CODE };
    process.env.SHIPPING_ACCESS_KEY = adminKey; process.env.WMS_ACCESS_ID = "TEST-WMS-ID"; process.env.WMS_SECRET_KEY = "TEST-WMS-SECRET"; process.env.WMS_CUSTOMER_CODE = "TEST-CUSTOMER"; process.env.WMS_WAREHOUSE_CODE = "TEST-WAREHOUSE";
    versions = { user: 3, manager: 5 };
    spyOn(ShippingPasswords, "version").and.callFake(async role => versions[role]);
    spyOn(ShippingPasswords, "isLocked").and.resolveTo(false);
    spyOn(ShippingPasswords, "recordFailure").and.resolveTo();
    spyOn(ShippingPasswords, "clearFailures").and.resolveTo();
    spyOn(ShippingPasswords, "verify").and.callFake(async candidate => candidate === "1234" ? { role: "user", version: 3 } : candidate === "56789012" ? { role: "manager", version: 5 } : null);
  });
  afterEach(() => { const env = process.env as Record<string, string | undefined>; for (const [name, value] of Object.entries(saved)) { if (value === undefined) Reflect.deleteProperty(env, name); else env[name] = value; } });

  it("signs in each level to the right role, and never returns the password or token in JSON", async () => {
    for (const [password, role] of [[adminKey, "admin"], ["1234", "user"], ["56789012", "manager"]] as const) {
      const response = await login(request({ password }));
      expect(response.status).toBe(200);
      const body = await response.text();
      expect(superjson.parse<any>(body).role).toBe(role);
      const cookie = response.headers.get("Set-Cookie")!;
      expect(cookie).toContain("HttpOnly"); expect(cookie).toContain("Secure");
      expect(body).not.toContain(password); expect(body).not.toContain(cookie.split(";")[0]);
      const who = superjson.parse<any>(await (await session(request({}, cookie.split(";")[0], "GET"))).text());
      expect(who.role).toBe(role);
    }
  });

  it("rejects a wrong password, records the failure and blocks when locked", async () => {
    const bad = await login(request({ password: "0000" }));
    expect(bad.status).toBe(401); expect(bad.headers.get("Set-Cookie")).toBeNull();
    expect(ShippingPasswords.recordFailure).toHaveBeenCalled();
    (ShippingPasswords.isLocked as jasmine.Spy).and.resolveTo(true);
    const locked = await login(request({ password: adminKey }));
    expect(locked.status).toBe(429); expect(locked.headers.get("Set-Cookie")).toBeNull();
  });

  it("enforces the minimum level on the server", async () => {
    const network = spyOn(globalThis, "fetch");
    expect((await dashboard(request({}, cookieFor("user"), "GET"))).status).toBe(403);
    expect((await arrivalOverview(request({}, cookieFor("user"), "GET"))).status).toBe(403);
    expect((await arrivalDetail(request({ date: "2026-10-02", host: "晴晴" }, cookieFor("user")))).status).toBe(403);
    expect((await inventoryRefresh(request({}, cookieFor("user")))).status).toBe(403);
    expect((await inventoryExport(request({ filter: "all", sort: "sku" }, cookieFor("user")))).status).toBe(403);
    expect((await syncRun(request({ action: "start" }))).status).toBe(401); // update requires a signed-in user
    expect((await setPassword(request({ role: "user", password: "4321" }, cookieFor("manager")))).status).toBe(403);
    expect(network).not.toHaveBeenCalled();
    await expectAsync(ShippingAccess.requireSession(request({}, cookieFor("manager")), "manager")).toBeResolved();
    await expectAsync(ShippingAccess.requireSession(request({}, cookieFor("admin")), "manager")).toBeResolved();
  });

  it("protects inventory data", async () => {
    const listBody = { filter: "all", sort: "sku", page: 1, pageSize: 50 };
    expect((await inventoryList(request(listBody))).status).toBe(401);
  });

  it("logs out a user or manager whose password was changed", async () => {
    const cookie = cookieFor("user");
    versions.user = 4;
    await expectAsync(ShippingAccess.requireSession(request({}, cookie), "user")).toBeRejected();
    versions.user = null;
    await expectAsync(ShippingAccess.requireSession(request({}, cookie), "user")).toBeRejected();
  });

  it("lets only the admin set passwords, rejects the admin KEY as a password and enforces 4–8 digits", async () => {
    const set = spyOn(ShippingPasswords, "set").and.resolveTo();
    expect((await setPassword(request({ role: "user", password: "12a4" }, cookieFor("admin")))).status).toBe(400);
    expect((await setPassword(request({ role: "user", password: "123" }, cookieFor("admin")))).status).toBe(400);
    expect((await setPassword(request({ role: "user", password: "123456789" }, cookieFor("admin")))).status).toBe(400);
    expect(set).not.toHaveBeenCalled();
    const ok = await setPassword(request({ role: "manager", password: "24680" }, cookieFor("admin")));
    expect(ok.status).toBe(200); expect(set).toHaveBeenCalledWith("manager", "24680");
    expect(await ok.text()).not.toContain("24680");
  });

  it("rejects missing, forged, expired and rotated sessions before calling WMS", async () => {
    const network = spyOn(globalThis, "fetch");
    expect((await lookup(request({ number: "TEST-ORDER" }))).status).toBe(401);
    expect((await lookup(request({ number: "TEST-ORDER" }, "__Host-shipping_session=forged.signature"))).status).toBe(401);
    expect(network).not.toHaveBeenCalled();
    const now = Date.now(); const cookie = ShippingAccess.issue("admin", 0, now).split(";")[0];
    expect(() => ShippingAccess.readSession(request({}, cookie), now + 8 * 60 * 60 * 1000)).toThrow();
    process.env.SHIPPING_ACCESS_KEY = "ROTATED-TEST-KEY-1234567890";
    expect(() => ShippingAccess.readSession(request({}, cookie), now)).toThrow();
    expect(() => ShippingAccess.readSession(new Request("https://test.invalid", { headers: { Cookie: cookie } }))).toThrow();
  });

  it("accepts only an order number and binds customer/warehouse/environment on the server", async () => {
    const cookie = cookieFor("user");
    const network = spyOn(globalThis, "fetch").and.callFake(async (_url, init) => {
      const form = new URLSearchParams(String(init?.body)); const biz = JSON.parse(form.get("bizData")!);
      expect(form.get("serviceType")).toBe("GLINK_BATCH_QUERY_ORDER_NOTIFY");
      expect(biz.customerCode).toBe("TEST-CUSTOMER"); expect(biz.warehouseCode).toBe("TEST-WAREHOUSE");
      return new Response(JSON.stringify({ success: true, orderInfoList: [{ orderNumber: "TEST-ORDER", customerCode: "TEST-CUSTOMER", warehouseCode: "TEST-WAREHOUSE", stage: "PICKING" }] }));
    });
    const rejected = await lookup(request({ number: "TEST-ORDER", customerCode: "OTHER-TENANT" }, cookie));
    expect(rejected.status).toBe(400); expect(network).not.toHaveBeenCalled();
    expect(lookupSchema.safeParse({ number: "TEST-ORDER", environment: "test" }).success).toBe(false);
    const result = await lookup(request({ number: "TEST-ORDER" }, cookie));
    expect(result.status).toBe(200);
    const body = superjson.parse<any>(await result.text()); expect(body.ok).toBe(true); expect(body.orders[0].status).toBe("揀貨中");
    expect(JSON.stringify(body)).not.toContain("TEST-CUSTOMER"); expect(JSON.stringify(body)).not.toContain("TEST-WAREHOUSE");
    const loggedOut = await logout(request({})); expect(loggedOut.headers.get("Set-Cookie")).toContain("Max-Age=0");
  });
});
