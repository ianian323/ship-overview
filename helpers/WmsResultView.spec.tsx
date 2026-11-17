import { WmsResultView } from "./WmsResultView";
describe("WMS customer-facing status and Taiwan time", () => {
  it("formats source offsets in Taiwan without exposing technical date strings", () => {
    expect(WmsResultView.time("2026-10-12T19:54:15+0800")).toBe("2026/10/12 19:54");
    expect(WmsResultView.time("2026-10-12T11:54:15Z")).toBe("2026/10/12 19:54");
    expect(WmsResultView.time("2026-10-12 00:03:02")).toBe("2026/10/12 00:03");
    expect(WmsResultView.shippingTime(null, "揀貨中")).toBe("尚未發運");
    expect(WmsResultView.shippingTime(null, "已發貨")).toBe("發運時間尚未提供");
    expect(WmsResultView.time("not-a-date")).toBe("時間格式待確認");
  });
  it("uses only recognized source statuses, keeping unknown and cancelled distinct", () => {
    expect(WmsResultView.status("已發貨").tone).toBe("shipped");
    expect(WmsResultView.status("已取消").tone).toBe("cancelled");
    expect(WmsResultView.status("揀貨中").label).toBe("出庫處理中");
    expect(WmsResultView.status("揀貨中").detail).toBe("揀貨中");
    expect(WmsResultView.status("來源未提供可辨識的狀態").tone).toBe("unknown");
    expect(WmsResultView.status("UNVERIFIED_NEW_STATUS").tone).toBe("unknown");
  });
  it("keeps actual event timestamps separate from query time and never invents a packing time", () => {
    expect(WmsResultView.statusNote("已打包", "2026-10-15T13:40:43+0800").timing).toBe("打包完成時間：尚未取得");
    expect(WmsResultView.statusNote("已發貨", "2026-10-12T19:54:15+0800").timing).toBe("發貨時間：2026/10/12 19:54");
    expect(WmsResultView.status("庫存不足").label).toBe("缺貨／等待出貨");
    expect(WmsResultView.statusNote("庫存不足", null).note).toContain("補貨時間尚未取得");
  });
});