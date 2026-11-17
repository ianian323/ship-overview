import { AlertTriangle, Loader2, RefreshCw } from "lucide-react";
import { Button } from "./Button";
import { WmsQueries } from "../helpers/WmsQueries";
import { WmsResultView } from "../helpers/WmsResultView";
import type { useSyncRunner } from "../helpers/useSyncRunner";
import styles from "./SyncControls.module.css";

type Runner = ReturnType<typeof useSyncRunner>;
const phaseLabels: Record<string, string> = { created: "整理新進 WMS 的訂單", stages: "逐一確認處理中的訂單", shipping: "整理已發貨訂單", open: "重新確認未發貨訂單", asns: "整理入庫單（到貨）", inventory: "查詢庫存", labels: "讀取托運單號", done: "完成" };
const fmt = (v: string | null | undefined) => v ? WmsResultView.time(v) : "—";

/** The 更新資料 button. Resumes an interrupted update when one exists. */
export function SyncButton({ runner, className }: { runner: Runner; className?: string }) {
  const status = WmsQueries.useSyncStatus();
  const other = !runner.busy && status.data?.running ? status.data.running : null;
  return <Button className={className} onClick={() => other ? runner.resume(other.id) : runner.start()} disabled={runner.busy}>
    {runner.busy ? <Loader2 size={15} className={styles.spin}/> : <RefreshCw size={15}/>}{runner.busy ? "更新中…" : other ? "接續更新" : "更新資料"}
  </Button>;
}

/** Progress, interrupted-update hint and last error, shown under the toolbar. */
export function SyncStatusPanel({ runner, className }: { runner: Runner; className?: string }) {
  const status = WmsQueries.useSyncStatus();
  const running = runner.busy ? runner.run : null;
  const other = !runner.busy && status.data?.running ? status.data.running : null;
  const failed = !runner.busy && (runner.error || status.data?.lastFailed?.errorMessage);
  if (!running && !other && !failed) return null;
  return <div className={`${styles.wrap} ${className ?? ""}`}>
    {running && <div className={styles.progress} role="status">
      <div className={styles.bar}><span/></div>
      <p>{running.mode === "initial" ? "第一次建立資料（約 3–5 分鐘）" : "更新中，約需 1–3 分鐘"}：{phaseLabels[running.phase] ?? running.phase}{running.phase === "labels" ? `，第 ${running.phasePage} 批` : ""}・已處理 {running.ordersSaved.toLocaleString()} 筆</p>
    </div>}
    {other && <p className={styles.hint}>另一次更新正在進行或中斷了（{fmt(other.startedAt)} 開始），可按「接續更新」完成它。</p>}
    {failed && <div className={styles.alert} role="alert"><AlertTriangle size={17}/><div><strong>最近一次更新未完成</strong><p>{failed}　畫面仍顯示上一次成功更新的資料；一小時內再按一次會從中斷處接續。</p></div></div>}
  </div>;
}
