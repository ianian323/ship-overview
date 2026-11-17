import React from "react";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import superjson from "superjson";
import { MemoryRouter } from "react-router-dom";
import { WmsLookupPanel as Panel } from "../components/WmsLookupPanel";
const WmsLookupPanel = () => <MemoryRouter><Panel/></MemoryRouter>;
import { WmsQueryTrace } from "./WmsQueryTrace";
describe("Customer order lookup results", () => {
  afterEach(cleanup);
  it("shows source order products separately when no package contents exist, and does not invent package1", async () => {
    const network = spyOn(globalThis, "fetch").and.callFake(async url => new Response(superjson.stringify(String(url)==="/_api/related-orders" ? {groups:[],hasMore:false,source:""} : { ok: true, code: "WMS_SUCCESS", message: "已找到訂單", attempted: true, environment: "production", queriedAt: "2026-10-15T08:06:00Z", orders: [{ number: "INTERNAL-WMS", status: "待出庫", carrier: null, tracking: null, shippingTime: null, parcels: [], orderItems: [{ sku: "SKU-A", quantity: 2, name: "未分包商品甲" }, { sku: "SKU-B", quantity: 1, name: "未分包商品乙" }], dataQuality: { packages: "missing", orderItems: "provided", productsInvalid: false, truncated: false } }] })));
    const view = render(<WmsLookupPanel/>);
    fireEvent.change(screen.getByLabelText("訂單編號"), { target: { value: "TEST-ORDER-ONLY" } });
    fireEvent.click(screen.getByRole("button", { name: "查詢" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "TEST-ORDER-ONLY" })).toBeTruthy());
    expect(screen.getByRole("region", { name: "訂單商品（尚未取得包裹分配）" }).textContent).toContain("未分包商品甲");
    expect(screen.getByText("未分包商品乙")).toBeTruthy();
    expect(screen.getByText("包裹數量待確認")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "包裹 1" })).toBeNull();
    expect(view.container.textContent).not.toContain("INTERNAL-WMS");
    const original = Object.getOwnPropertyDescriptor(navigator, "clipboard"); const writer = jasmine.createSpy("writeText").and.resolveTo(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: writer } });
    try { fireEvent.click(screen.getByRole("button", { name: "複製摘要" })); await waitFor(() => expect(writer).toHaveBeenCalled()); const text = writer.calls.mostRecent().args[0]; expect(text).toContain("未分包商品甲"); expect(text).toContain("尚未取得包裹分配"); expect(text).toContain("WMS 出庫單號：INTERNAL-WMS"); expect(text).not.toContain("包裹 1"); }
    finally { if (original) Object.defineProperty(navigator, "clipboard", original); else Reflect.deleteProperty(navigator, "clipboard"); }
    expect(network.calls.all().filter(c => String(c.args[0]) === "/_api/wms-lookup").length).toBe(1);
  });
  it("shows a partial-number group with original and supplemental outbound documents separately", async () => {
    const network = spyOn(globalThis, "fetch").and.callFake(async url => new Response(superjson.stringify(String(url)==="/_api/related-orders" ? {groups:[{number:"PA260101-10000001",shipments:[{orderNumber:"S1-00001",externalNumber:"PA260101-10000001",relation:"原單編號",stage:"SHIPPED",status:"Shipped",createdInWmsAt:null,shippedAt:null,lastSeenAt:new Date().toISOString()},{orderNumber:"S2-10872",externalNumber:"PA260101-10000001 數量錯誤補寄",relation:"同編號的其他出庫單",stage:"SHIPPED",status:"Shipped",createdInWmsAt:null,shippedAt:null,lastSeenAt:new Date().toISOString()}]}],hasMore:false,source:""} : {ok:false,code:"WMS_NOT_FOUND",attempted:true,queriedAt:new Date().toISOString(),orders:[]})));
    render(<WmsLookupPanel/>);
    fireEvent.change(screen.getByLabelText("訂單編號"), { target: { value: "72889972" } });
    fireEvent.click(screen.getByRole("button", { name: "查詢" }));
    await waitFor(() => expect(screen.getByRole("region",{name:"相關出庫單"}).textContent).toContain("PA260101-10000001 數量錯誤補寄"));
    expect(screen.getAllByRole("button", {name:"查看即時明細"}).length).toBe(2);
    expect(screen.getByText("S1-00001")).toBeTruthy(); expect(screen.getByText("S2-10872")).toBeTruthy();
    expect(network.calls.all().filter(c => String(c.args[0]) === "/_api/wms-lookup").length).toBe(0);
  });
  it("starts empty and shows the submitted order, source product names and separate packages without internal shipping identifiers", async () => {
    const trace = WmsQueryTrace.create();
    for (const stage of ["WMS_CONNECTION", "ORDER_DATA", "SHIPPING_DATA", "PACKAGE_DATA", "PRODUCT_DATA"] as const) trace.add(stage, "success", "資料取得完成");
    trace.add("PRODUCT_NAMES", "warning", "商品 API 未回傳中文名稱", { code: "PRODUCT_NAME_MISSING", count: 1 });
    const network = spyOn(globalThis, "fetch").and.callFake(async url => new Response(superjson.stringify(String(url)==="/_api/related-orders" ? {groups:[],hasMore:false,source:""} : { ok: true, code: "WMS_SUCCESS", message: "已取得對應訂單", attempted: true, environment: "production", queriedAt: "2026-10-15T07:08:00Z", queriedNumber: "TEST-EXTERNAL", trace: trace.finish(), orders: [{ number: "INTERNAL-WMS-001", status: "已發貨", carrier: "PRIVATE-CARRIER", tracking: "PRIVATE-TRACKING", shippingTime: "2026-10-12T19:54:15+0800", parcels: [{ number: "PK-1", tracking: "PRIVATE-PARCEL-TRACKING", items: [{ sku: "SKU-A", quantity: 1, name: "中文商品甲" }] }, { number: "PK-2", items: [{ sku: "SKU-B", quantity: 2, name: null }] }] }] })));
    const view = render(<WmsLookupPanel/>);
    const field = screen.getByLabelText("訂單編號") as HTMLInputElement;
    expect(field.value).toBe(""); expect(view.container.querySelectorAll("input").length).toBe(1); expect(network).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: "TEST-EXTERNAL" } }); fireEvent.click(screen.getByRole("button", { name: "查詢" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "TEST-EXTERNAL" })).toBeTruthy());
    expect(screen.getByText("貨運狀態")).toBeTruthy(); expect(screen.getByText("2026/10/12 19:54")).toBeTruthy();
    expect(screen.getByText("中文商品甲")).toBeTruthy(); expect(screen.getByText("商品名稱：尚未取得")).toBeTruthy();
    expect(screen.getByRole("region", { name: "包裹 1" }).textContent).toContain("SKU-A");
    expect(screen.getByRole("region", { name: "包裹 2" }).textContent).toContain("SKU-B");
    expect(screen.getByRole("region", { name: "包裹 1" }).textContent).not.toContain("SKU-B");
    expect(view.container.textContent).not.toContain("INTERNAL-WMS-001"); expect(view.container.textContent).not.toContain("PRIVATE-");
    expect(view.container.textContent).not.toContain("出庫單號"); expect(view.container.textContent).not.toContain("承運商");
    // The internal WMS tracking id is never shown; the only tracking number shown is the carrier number read from the label.
    expect(view.container.textContent).not.toContain("PRIVATE-TRACKING");
    expect(screen.getByText("查看詳細系統日誌")).toBeTruthy(); expect(network.calls.all().filter(c => String(c.args[0]) === "/_api/wms-lookup").length).toBe(1);
    const [url, init] = network.calls.all().find(c => String(c.args[0]) === "/_api/wms-lookup")!.args; expect(url).toBe("/_api/wms-lookup"); expect(superjson.parse<any>(String(init?.body))).toEqual({ number: "TEST-EXTERNAL" });
    const original = Object.getOwnPropertyDescriptor(navigator, "clipboard"); const writer = jasmine.createSpy("writeText").and.resolveTo(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: writer } });
    try { fireEvent.click(screen.getByRole("button", { name: "複製摘要" })); await waitFor(() => expect(writer).toHaveBeenCalled()); const text = writer.calls.mostRecent().args[0]; expect(text).toContain("TEST-EXTERNAL"); expect(text).toContain("中文商品甲"); expect(text).toContain("WMS 出庫單號：INTERNAL-WMS-001"); expect(text).not.toContain("PRIVATE-"); }
    finally { if (original) Object.defineProperty(navigator, "clipboard", original); else Reflect.deleteProperty(navigator, "clipboard"); }
  });
});