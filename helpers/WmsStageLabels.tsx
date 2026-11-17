// Shared (frontend + backend). Maps GLINK stage/status codes to Chinese labels and display groups.
export namespace WmsStageLabels {
  export type Category = "open" | "shipped" | "held" | "cancelled";
  const stages: Record<string, string> = {
    CREATED: "已建立", REVIEW: "審核中", DUE_OUT: "待出庫", ALLOCATED: "已分配", RELEASED: "已釋放",
    PICK: "揀貨中", PICKING: "揀貨中", PICKED: "已揀貨", PACK: "打包中", PACKING: "打包中", PACKED: "已打包", ROUTING: "路由中", SHIPPED: "已發貨",
  };
  export const categoryLabels: Record<Category, string> = { open: "處理中", shipped: "已發貨", held: "掛起", cancelled: "已取消" };
  export function category(stage: string | null, status: string | null): Category {
    if (status === "CANCELLED") return "cancelled";
    if (status === "HELD") return "held";
    if (stage === "SHIPPED") return "shipped";
    return "open";
  }
  export function stageLabel(stage: string | null): string {
    return stage ? stages[stage] ?? `其他（${stage}）` : "階段未提供";
  }
  export function label(stage: string | null, status: string | null): string {
    const group = category(stage, status);
    if (group === "cancelled") return "已取消";
    if (group === "held") return "掛起";
    return stageLabel(stage);
  }
}
