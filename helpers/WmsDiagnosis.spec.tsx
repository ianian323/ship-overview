import { WmsDiagnosis } from "./WmsDiagnosis";
describe("WMS diagnostic evidence and isolation", () => {
  const input = { number: "EXT-TEST-001", customerCode: "TEST-OWNER", warehouseCode: "TEST-WH", environment: "production" as const };
  let id: string | undefined; let key: string | undefined;
  beforeEach(() => { id = process.env.WMS_ACCESS_ID; key = process.env.WMS_SECRET_KEY; process.env.WMS_ACCESS_ID = "TEST-ONLY-ID"; process.env.WMS_SECRET_KEY = "TEST-ONLY-SECRET"; });
  afterEach(() => { if (id === undefined) Reflect.deleteProperty(process.env, "WMS_ACCESS_ID"); else process.env.WMS_ACCESS_ID = id; if (key === undefined) Reflect.deleteProperty(process.env, "WMS_SECRET_KEY"); else process.env.WMS_SECRET_KEY = key; });
  it("finds the working read service without requiring missing data or exposing raw errors", async () => {
    const network = spyOn(globalThis, "fetch").and.callFake(async (_url, init) => {
      const form = new URLSearchParams(String(init?.body));
      const biz = JSON.parse(form.get("bizData")!);
      if (form.get("serviceType") === "GLINK_QUERY_WAREHOUSE_NOTIFY") return new Response(JSON.stringify({ success: true, resultList: [{ warehouseCode: "TEST-WH", phone: "PRIVATE-PHONE" }] }));
      if (form.get("serviceType") === "GLINK_BATCH_QUERY_ORDER_NOTIFY" && biz.extOrderNumbers) return new Response(JSON.stringify({ success: true, orderInfoList: [{ orderNumber: "WMS-TEST-001", extOrderNumber: input.number, customerCode: "TEST-OWNER", warehouseCode: "TEST-WH", stage: "PICKING" }] }));
      if (biz.extOrderNumbers) return new Response(JSON.stringify({ success: false, code: "139", message: "PRIVATE-ERROR" }));
      return new Response(JSON.stringify({ success: true, orderInfoList: [] }));
    });
    const result = await WmsDiagnosis.run(input);
    expect(network).toHaveBeenCalledTimes(5);
    expect(result.scopeMatched).toBe(true);
    expect(result.orderResult?.ok).toBe(true);
    expect(result.requiredInfo).toEqual([]);
    expect(result.checks.find(check => check.id === "v2-external")?.vendorCode).toBe("139");
    expect(JSON.stringify(result)).not.toContain("PRIVATE");
    expect(JSON.stringify(result)).not.toContain("TEST-ONLY");
  });
  it("stops without a key and rejects unknown fields before any request", async () => {
    const network = spyOn(globalThis, "fetch");
    Reflect.deleteProperty(process.env, "WMS_SECRET_KEY");
    const result = await WmsDiagnosis.run(input);
    expect(result.checks.length).toBe(1);
    expect(result.checks[0].code).toBe("WMS_KEYS_MISSING");
    expect(network).not.toHaveBeenCalled();
    await expectAsync(WmsDiagnosis.run({ ...input, serviceType: "GLINK_CREATE_ORDER_NOTIFY" } as any)).toBeRejected();
    expect(network).not.toHaveBeenCalled();
  });
});