import { WmsOrderLookup } from "./WmsOrderLookup";
import { WmsQueryTrace } from "./WmsQueryTrace";
describe("WMS first-version safety and response handling", () => {
  const number = "PA260101-10000002";
  it("returns only approved fields, preserves unknown quantity, and does not infer shipped from a tracking number", () => {
    const rows = WmsOrderLookup.normalize({ orderInfoList: [{ orderNumber: number, status: null, trackingNumber: "TRACK-TEST", shipTo: { name: "PRIVATE-NAME", phoneNumber: "PRIVATE-PHONE" }, packages: [{ packageNumber: "P1", packageContents: [{ sku: "A", quantity: null }] }] }] }, number);
    expect(rows[0].status).toBe("來源未提供可辨識的狀態");
    expect(rows[0].parcels[0].items[0].quantity).toBeNull();
    expect(JSON.stringify(rows)).not.toContain("PRIVATE");
    expect(JSON.stringify(rows)).not.toContain("shipTo");
  });
  it("rejects a different order and malformed successful payload", () => {
    expect(() => WmsOrderLookup.normalize({ orderInfoList: [{ orderNumber: "OTHER-ORDER" }] }, number)).toThrow();
    expect(() => WmsOrderLookup.normalize({ success: true }, number)).toThrow();
  });
  it("retains shortage orders without parcels and does not hide shortage behind a processing stage", () => {
    const rows = WmsOrderLookup.normalize({ orderInfoList: [{ orderNumber: number, status: "InsufficientInventory", stage: "DUE_OUT", packages: [] }] }, number);
    expect(rows.length).toBe(1);
    expect(rows[0].status).toBe("庫存不足");
    expect(rows[0].parcels.length).toBe(0);
  });
  it("does not forward private upstream error text", () => {
    const result = WmsOrderLookup.classify({ message: "customer invalid PRIVATE-SECRET PRIVATE-PHONE" });
    expect(result.code).toBe("WMS_CUSTOMER_REQUIRED");
    expect(JSON.stringify(result)).not.toContain("PRIVATE");
  });
  describe("outgoing query", () => {
    it("matches an external number to its actual WMS order and verifies owner/warehouse", () => {
      const context = { numberType: "external" as const, customerCode: "TEST-OWNER", warehouseCode: "TEST-WH" };
      const row = { orderNumber: "WMS-001", extOrderNumber: number, customerCode: "TEST-OWNER", warehouseCode: "TEST-WH", status: "VALID", stage: "SHIPPED" };
      const result = WmsOrderLookup.normalize({ orderInfoList: [row] }, number, context);
      expect(result[0].number).toBe("WMS-001");
      expect(result[0].status).toBe("已發貨");
      expect(() => WmsOrderLookup.normalize({ orderInfoList: [{ ...row, warehouseCode: "OTHER" }] }, number, context)).toThrow();
      expect(() => WmsOrderLookup.normalize({ orderInfoList: [{ ...row, customerCode: undefined }] }, number, context)).toThrow();
      expect(() => WmsOrderLookup.normalize({ orderInfoList: [{ ...row, extOrderNumber: "OTHER" }] }, number, context)).toThrow();
    });
    it("keeps a cancelled V2 order cancelled despite a shipped stage", () => {
      expect(WmsOrderLookup.normalize({ orderInfoList: [{ orderNumber: number, status: "CANCELLED", stage: "SHIPPED" }] }, number)[0].status).toBe("已取消");
    });
    let previousId: string | undefined; let previousKey: string | undefined;
    beforeEach(() => { previousId = process.env.WMS_ACCESS_ID; previousKey = process.env.WMS_SECRET_KEY; process.env.WMS_ACCESS_ID = "TEST-ONLY-ID"; process.env.WMS_SECRET_KEY = "TEST-ONLY-SECRET"; process.env.WMS_CUSTOMER_CODE = "TEST-CUSTOMER"; process.env.WMS_WAREHOUSE_CODE = "TEST-WAREHOUSE"; });
    afterEach(() => { if (previousId === undefined) Reflect.deleteProperty(process.env, "WMS_ACCESS_ID"); else process.env.WMS_ACCESS_ID = previousId; if (previousKey === undefined) Reflect.deleteProperty(process.env, "WMS_SECRET_KEY"); else process.env.WMS_SECRET_KEY = previousKey; });
    it("only posts the fixed query operation over HTTPS and never invents customerCode", async () => {
      const fetcher = spyOn(globalThis, "fetch").and.resolveTo(new Response(JSON.stringify({ success: false, message: "customerCode required" }), { status: 200 }));
      const result = await WmsOrderLookup.query({ number, environment: "production", serviceType: "GLINK_CREATE_ORDER_NOTIFY" } as any);
      const [url, init] = fetcher.calls.mostRecent().args;
      const form = new URLSearchParams(String(init?.body));
      expect(String(url)).toBe("https://edi-glink.800best.com/gateway/api/glink");
      expect(init?.redirect).toBe("error");
      expect(form.get("serviceType")).toBe("GLINK_QUERY_ORDER_NOTIFY");
      expect(JSON.parse(form.get("bizData")!).customerCode).toBeUndefined();
      expect(result.ok).toBe(false);
      expect(result.code).toBe("WMS_CUSTOMER_REQUIRED");
      expect(JSON.stringify(result)).not.toContain("TEST-ONLY-SECRET");
      expect(JSON.stringify(result)).not.toContain("TEST-ONLY-ID");
    });
    it("does not call the gateway for invalid input or missing credentials", async () => {
      const fetcher = spyOn(globalThis, "fetch");
      await WmsOrderLookup.query({ number: "", environment: "production" });
      await WmsOrderLookup.query({ number, environment: "__proto__" } as any);
      await WmsOrderLookup.query({ number, environment: "production", numberType: "external", customerCode: "TEST-OWNER" });
      Reflect.deleteProperty(process.env, "WMS_SECRET_KEY");
      await WmsOrderLookup.query({ number, environment: "production" });
      expect(fetcher).not.toHaveBeenCalled();
    });
    it("uses only V2 read service when warehouse and external number are supplied", async () => {
      const fetcher = spyOn(globalThis, "fetch").and.resolveTo(new Response(JSON.stringify({ success: false, code: "139" }), { status: 200 }));
      const result = await WmsOrderLookup.query({ number, environment: "production", customerCode: "TEST-OWNER", warehouseCode: "TEST-WH", numberType: "external" }, "v2");
      const body = new URLSearchParams(String(fetcher.calls.mostRecent().args[1]?.body));
      expect(body.get("serviceType")).toBe("GLINK_QUERY_ORDER_NOTIFY_V2");
      const biz = JSON.parse(body.get("bizData")!);
      expect(biz.customerCode).toBe("TEST-OWNER");
      expect(biz.warehouseCode).toBe("TEST-WH");
      expect(biz.extOrderNumbers).toEqual([number]);
      expect(biz.orderNumbers).toBeUndefined();
      expect(result.vendorCode).toBe("139");
    });
    it("resolves auto lookup through a bounded external-number read after an empty outbound query", async () => {
      const fetcher = spyOn(globalThis, "fetch").and.callFake(async (_url, init) => {
        const form = new URLSearchParams(String(init?.body));
        expect(form.get("serviceType")).toBe("GLINK_BATCH_QUERY_ORDER_NOTIFY");
        const biz = JSON.parse(form.get("bizData")!);
        if (biz.orderNumbers) return new Response(JSON.stringify({ success: true, orderInfoList: [] }));
        expect(biz.extOrderNumbers).toEqual([number]);
        expect(biz.createdTimeFrom).toBeUndefined();
        return new Response(JSON.stringify({ success: true, orderInfoList: [{ orderNumber: "WMS-TEST-001", extOrderNumber: number, customerCode: "TEST-OWNER", warehouseCode: "TEST-WH", stage: "PICKING", shipTo: { name: "PRIVATE-NAME" } }] }));
      });
      const result = await WmsOrderLookup.query({ number, environment: "production", numberType: "auto", customerCode: "TEST-OWNER", warehouseCode: "TEST-WH" });
      expect(fetcher).toHaveBeenCalledTimes(2);
      expect(result.ok).toBe(true);
      expect(result.orders[0].number).toBe("WMS-TEST-001");
      expect(result.orders[0].status).toBe("揀貨中");
      expect(result.lookupType).toBe("external");
      expect(result.queriedNumber).toBe(number);
      expect(JSON.stringify(result)).not.toContain("PRIVATE");
    });
    it("does not mask upstream errors or cross-tenant responses with automatic fallback", async () => {
      const fetcher = spyOn(globalThis, "fetch").and.resolveTo(new Response(JSON.stringify({ success: false, message: "permission denied" })));
      const input = { number, environment: "production" as const, numberType: "auto" as const, customerCode: "TEST-OWNER", warehouseCode: "TEST-WH" };
      expect((await WmsOrderLookup.query(input)).code).toBe("WMS_ACCESS_DENIED");
      expect(fetcher).toHaveBeenCalledTimes(1);
      fetcher.calls.reset();
      fetcher.and.resolveTo(new Response(JSON.stringify({ success: true, orderInfoList: [{ orderNumber: number, customerCode: "OTHER", warehouseCode: "TEST-WH" }] })));
      expect((await WmsOrderLookup.query(input)).ok).toBe(false);
      expect(fetcher).toHaveBeenCalledTimes(1);
      fetcher.calls.reset();
      await WmsOrderLookup.query({ ...input, warehouseCode: undefined });
      expect(fetcher).not.toHaveBeenCalled();
    });
    it("checks only the known warehouse scope and strips contacts from its response", async () => {
      const fetcher = spyOn(globalThis, "fetch").and.resolveTo(new Response(JSON.stringify({ success: true, resultList: [{ warehouseCode: "TEST-WAREHOUSE", contact: "PRIVATE-CONTACT", address: "PRIVATE-ADDRESS" }] })));
      const result = await WmsOrderLookup.checkScope();
      const [url, init] = fetcher.calls.mostRecent().args;
      const form = new URLSearchParams(String(init?.body));
      expect(String(url)).toBe("https://edi-glink.800best.com/gateway/api/glink");
      expect(form.get("serviceType")).toBe("GLINK_QUERY_WAREHOUSE_NOTIFY");
      expect(JSON.parse(form.get("bizData")!).customerCode).toBe("TEST-CUSTOMER");
      expect(result.ok).toBe(true);
      expect(result.targetWarehouseFound).toBe(true);
      expect(JSON.stringify(result)).not.toContain("PRIVATE");
      expect(JSON.stringify(result)).not.toContain("TEST-ONLY");
      fetcher.and.resolveTo(new Response(JSON.stringify({ success: true, resultList: [{ warehouseCode: "OTHER" }] })));
      expect((await WmsOrderLookup.checkScope()).targetWarehouseFound).toBe(false);
    });
    it("does not equate an order miss with a connection failure", async () => {
      spyOn(globalThis, "fetch").and.resolveTo(new Response(JSON.stringify({ success: true, orderInfoList: [] })));
      const result = await WmsOrderLookup.query({ number, environment: "production", customerCode: "TEST-OWNER", warehouseCode: "TEST-WH" });
      expect(result.code).toBe("WMS_NOT_FOUND");
      expect(result.attempted).toBe(true);
      expect(result.httpStatus).toBe(200);
      expect(result.message).toContain("不代表訂單不存在");
    });
    it("records two genuine empty successful exact lookups without inventing a shortage reason", async () => {
      const fetcher = spyOn(globalThis, "fetch").and.callFake(async () => new Response(JSON.stringify({ success: true, orderInfoList: [] })));
      const trace = WmsQueryTrace.create();
      const result = await WmsOrderLookup.query({ number, environment: "production", numberType: "auto", customerCode: "TEST-OWNER", warehouseCode: "TEST-WH" }, undefined, false, trace);
      expect(result.code).toBe("WMS_NOT_FOUND");
      expect(fetcher).toHaveBeenCalledTimes(2);
      const events = trace.finish().events;
      expect(events.filter(event => event.stage === "WMS_CONNECTION" && event.state === "success").length).toBe(2);
      expect(events.filter(event => event.code === "WMS_NOT_FOUND" && event.count === 0).length).toBe(2);
      expect(events.some(event => /缺貨|庫存不足/.test(event.message))).toBe(false);
    });
    it("redacts network exceptions and rejects redirected or malformed responses", async () => {
      const fetcher = spyOn(globalThis, "fetch").and.rejectWith(new Error("PRIVATE-KEY"));
      const result = await WmsOrderLookup.query({ number, environment: "production" });
      expect(result.ok).toBe(false);
      expect(JSON.stringify(result)).not.toContain("PRIVATE");
      fetcher.and.resolveTo(new Response("<html>PRIVATE-ERROR</html>", { status: 502 }));
      const next = await WmsOrderLookup.query({ number, environment: "production" });
      expect(next.code).toBe("WMS_NON_JSON");
      expect(JSON.stringify(next)).not.toContain("PRIVATE");
    });
  });
});