import React from "react";
import { render, screen, cleanup, within } from "@testing-library/react";
import { WmsQueryLog } from "../components/WmsQueryLog";
import { WmsQueryTrace } from "./WmsQueryTrace";
describe("Query log failure presentation", () => {
  afterEach(cleanup);
  it("distinguishes a completed empty lookup from failed connectivity or an unexecuted order query", () => {
    const trace = WmsQueryTrace.create();
    trace.add("WMS_CONNECTION", "success", "WMS API 連線成功");
    trace.add("ORDER_DATA", "warning", "WMS 未回傳對應訂單", { code: "WMS_NOT_FOUND", count: 0 });
    render(<WmsQueryLog trace={trace.finish()} number="TEST-NOT-FOUND" durationMs={10}/>);
    expect(screen.getByText("WMS 連線").closest("li")?.getAttribute("data-state")).toBe("success");
    expect(screen.getByText("訂單資料").closest("li")?.getAttribute("data-state")).toBe("notFound");
    expect(screen.getByText("未查得")).toBeTruthy();
    expect(screen.queryByText("錯誤階段：")).toBeNull();
  });
  it("shows five latest events outside the collapsed detail, newest first, without fabricating extra rows", () => {
    const trace = WmsQueryTrace.create();
    for (let index = 0; index < 7; index++) trace.add("RESULT", "info", "紀錄 " + index);
    render(<WmsQueryLog trace={trace.finish()} number="TEST-ORDER" durationMs={20}/>);
    const recent = screen.getByRole("region", { name: "最新查詢紀錄" });
    const rows = within(recent).getAllByRole("listitem");
    expect(rows.length).toBe(5);
    expect(rows[0].textContent).toContain("紀錄 6");
    expect(rows[4].textContent).toContain("紀錄 2");
    expect(recent.closest("details")).toBeNull();
    expect(screen.getByText("查看詳細系統日誌").closest("details")?.querySelectorAll("li").length).toBe(7);
  });
  it("shows the actual failed stage and leaves unexecuted stages unconfirmed", () => {
    const trace = WmsQueryTrace.create();
    trace.add("WMS_CONNECTION", "success", "WMS API 連線成功");
    trace.add("ORDER_DATA", "success", "找到訂單");
    trace.add("PACKAGE_DATA", "error", "包裹資料格式驗證失敗", { code: "INVALID_PACKAGE_DATA" });
    render(<WmsQueryLog trace={trace.finish()} number="TEST-ORDER" durationMs={1234}/>);
    expect(screen.getByText("包裹資料").closest("li")?.getAttribute("data-state")).toBe("error");
    expect(screen.getByText("商品資料").closest("li")?.getAttribute("data-state")).toBe("pending");
    expect(screen.getByText("PACKAGE_DATA")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "最新查詢紀錄" })).getAllByRole("listitem").length).toBe(3);
    expect(screen.getByText("本次查詢耗時：1.23 秒")).toBeTruthy();
    const details = screen.getByText("查看詳細系統日誌").closest("details");
    expect(details?.hasAttribute("open")).toBe(false);
  });
});