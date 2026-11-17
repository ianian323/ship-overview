import { CheckCircle2, AlertTriangle, XCircle, MinusCircle } from "lucide-react";
import type { WmsQueryTrace } from "../helpers/WmsQueryTrace";
import type { OutputType } from "../endpoints/wms-lookup_POST.schema";
import { WmsResultView } from "../helpers/WmsResultView";
import styles from "./WmsLookupPanel.module.css";
const categories: { stage: WmsQueryTrace.Stage; label: string }[] = [{ stage: "WMS_CONNECTION", label: "WMS 連線" }, { stage: "ORDER_DATA", label: "訂單資料" }, { stage: "SHIPPING_DATA", label: "出貨資料" }, { stage: "PACKAGE_DATA", label: "包裹資料" }, { stage: "PRODUCT_DATA", label: "商品資料" }];
function stageState(events: WmsQueryTrace.Event[], stage: WmsQueryTrace.Stage) {
  const rows = events.filter(event => event.stage === stage);
  return rows.some(event => event.state === "error") ? "error" : rows.some(event => event.state === "warning" && event.code !== "WMS_NOT_FOUND") ? "warning" : rows.some(event => event.state === "success") ? "success" : rows.some(event => event.code === "WMS_NOT_FOUND") ? "notFound" : "pending";
}
function Icon({ state }: { state: string }) { return state === "success" ? <CheckCircle2 size={16}/> : state === "warning" ? <AlertTriangle size={16}/> : state === "error" ? <XCircle size={16}/> : <MinusCircle size={16}/>; }
function EventRow({ event, number, result }: { event: WmsQueryTrace.Event; number: string; result?: OutputType | null }) {
  return <li data-state={event.state}><time dateTime={event.at}>{WmsResultView.clock(event.at)}</time><div><p><Icon state={event.state}/>{event.message}</p>
    {event.stage === "REQUEST" && event.state === "success" && <span>{number}</span>}
    {event.stage === "SHIPPING_DATA" && event.state === "success" && result?.orders && <span>狀態：{[...new Set(result.orders.map(order => order.status))].join("、")}</span>}
    {event.count !== undefined && <span>{event.stage === "PACKAGE_DATA" ? `共 ${event.count} 個包裹` : event.stage === "PRODUCT_NAMES" && event.state === "warning" ? `${event.count} 筆商品未取得中文名稱` : `共 ${event.count} 筆資料`}</span>}
    {event.code && <code>{event.code}</code>}
  </div></li>;
}
export function WmsQueryLog({ trace, number, result, durationMs, className }: { trace: WmsQueryTrace.Report; number: string; result?: OutputType | null; durationMs: number; className?: string }) {
  const namesMissing = trace.events.some(event => event.stage === "PRODUCT_NAMES" && event.code === "PRODUCT_NAME_MISSING");
  const issues = trace.events.some(event => event.state === "warning" || event.state === "error");
  const latest = trace.events.slice(-5).reverse();
  return <section className={`${styles.system} ${className ?? ""}`} aria-label="系統狀態">
    <div className={styles.systemHeading}><h3>系統狀態</h3><span>{result?.code === "WMS_NOT_FOUND" ? "查詢完成，未找到對應資料" : result?.ok ? issues ? "資料整理完成，部分欄位待確認" : "資料整理完成" : "本次查詢未完成"}</span></div>
    <ul className={styles.systemChecks}>{categories.map(({ stage, label }) => { const state = stageState(trace.events, stage); return <li key={stage} data-state={state}><Icon state={state}/><span>{label}</span><small>{state === "success" ? "已取得" : state === "notFound" ? "未查得" : state === "warning" ? "尚未完整提供" : state === "error" ? "失敗" : "未執行"}</small></li>; })}</ul>
    {namesMissing && <p className={styles.warningText}><AlertTriangle size={15}/>商品 API 未回傳完整中文名稱，缺少的名稱已標示「尚未取得」。</p>}
    {trace.failedStage && <p className={styles.errorStage}>錯誤階段：<code>{trace.failedStage}</code></p>}
    <p className={styles.queryTime}>查詢時間：{WmsResultView.time(trace.finishedAt)}（台北）</p>
    <section className={`${styles.logs} ${styles.latestLogs}`} aria-label="最新查詢紀錄">
      <div className={styles.systemHeading}><h4>最新查詢紀錄</h4><span>最近 {latest.length} 筆 · 最新在上</span></div>
      <p className={styles.hint}>記錄本次讀取進度；訂單作業時間請見上方貨況備註。</p>
      <ol>{latest.map((event, index) => <EventRow key={index} event={event} number={number} result={result}/>)}</ol>
    </section>
    <p className={styles.elapsed}>本次查詢耗時：{(Math.max(0, durationMs) / 1000).toFixed(2)} 秒</p>
    <details className={styles.logs}><summary>查看詳細系統日誌</summary><ol>{trace.events.map((event, index) => <EventRow key={index} event={event} number={number} result={result}/>)}</ol></details>
  </section>;
}
