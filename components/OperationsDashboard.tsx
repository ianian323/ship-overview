import { AlertTriangle, Clock3 } from "lucide-react";
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid, Legend } from "recharts";
import { Skeleton } from "./Skeleton";
import { SyncButton, SyncStatusPanel } from "./SyncControls";
import { ArrivalOverview } from "./ArrivalOverview";
import { CompanyArrivalOverview } from "./CompanyArrivalOverview";
import { WmsQueries } from "../helpers/WmsQueries";
import { WmsResultView } from "../helpers/WmsResultView";
import { useSyncRunner } from "../helpers/useSyncRunner";
import styles from "./OperationsDashboard.module.css";

const fmt = (v: string | null | undefined) => v ? WmsResultView.time(v) : "—";
const days = (v: number | null) => v === null ? "—" : `${v.toFixed(1)} 天`;
const qty = (v: number | null) => v === null ? "未取得" : v.toLocaleString();

export function OperationsDashboard({ className }: { className?: string }) {
  const dashboard = WmsQueries.useDashboard();
  const status = WmsQueries.useSyncStatus();
  const runner = useSyncRunner();
  const data = dashboard.data;
  const max = data ? Math.max(1, data.aging.upTo1, data.aging.from2To3, data.aging.from4To7, data.aging.over7) : 1;

  return <section className={`${styles.wrap} ${className ?? ""}`} aria-label="營運數據">
    <div className={styles.toolbar}>
      <div className={styles.freshness}>
        <span><Clock3 size={14}/>資料更新時間：<b>{status.data ? fmt(status.data.lastSucceeded?.finishedAt) : "…"}</b></span>
        <small>單數以已同步的 WMS 出庫單計算，同一原始訂單可有多張；不含尚未下發的 ERP 訂單{data?.coverageFrom ? `；首次同步範圍自 ${fmt(data.coverageFrom).slice(0, 10)} 起` : ""}。這是手動更新的資料，並非即時貨況。</small>
      </div>
      <SyncButton runner={runner}/>
    </div>
    <SyncStatusPanel runner={runner}/>

    {dashboard.isError && !data && <div className={styles.alert} role="alert"><AlertTriangle size={17}/><div><strong>無法讀取營運數據</strong><p>{dashboard.error instanceof Error ? dashboard.error.message : "請稍後再試。"}</p></div></div>}
    {data && !data.lastUpdatedAt && <div className={styles.empty}><h2>尚未建立資料</h2><p>按右上角「更新資料」，系統會讀取 WMS 過去 30 天的訂單，第一次約需 3–5 分鐘。</p></div>}

    {(!data || data.lastUpdatedAt) && <>
      <div className={styles.kpis}>
        <Kpi label="今日新進 WMS" value={data?.today.created} sub={data ? `昨日 ${data.yesterday.created.toLocaleString()}` : undefined}/>
        <Kpi label="今日發貨" value={data?.today.shipped} sub={data ? `昨日 ${data.yesterday.shipped.toLocaleString()}` : undefined}/>
        <Kpi label="目前處理中" value={data?.open} sub="已進 WMS、尚未發貨"/>
        <Kpi label="平均出貨天數" text={data ? days(data.shipDays.average) : undefined} sub={data ? `中位數 ${days(data.shipDays.median)}・近 30 天 ${data.shipDays.sample.toLocaleString()} 張` : undefined}/>
      </div>

      <div className={styles.grid}>
        <section className={styles.panel}>
          <header><h2>未發貨訂單停留天數</h2><span>從進 WMS 起算</span></header>
          {!data ? <Skeleton style={{ height: 150 }}/> : <div className={styles.aging}>
            {([["未滿 2 天", data.aging.upTo1, "ok"], ["2–3 天", data.aging.from2To3, "ok"], ["4–7 天", data.aging.from4To7, "warn"], ["8 天以上", data.aging.over7, "late"]] as const).map(([label, value, tone]) => <div key={label} className={styles.agingRow}>
              <span>{label}</span><div className={styles.track}><i data-tone={tone} style={{ width: `${(value / max) * 100}%` }}/></div><b>{value.toLocaleString()}</b>
            </div>)}
            {data.aging.unknown > 0 && <small>另有 {data.aging.unknown} 張缺少進 WMS 時間。</small>}
          </div>}
        </section>
        <section className={styles.panel}>
          <header><h2>掛起・取消・異常</h2><span>需要留意的訂單</span></header>
          {!data ? <Skeleton style={{ height: 150 }}/> : <div className={styles.flags}>
            <div><span>掛起</span><b data-alert={data.held > 0}>{data.held}</b></div>
            <div><span>近 30 天進 WMS、目前已取消</span><b>{data.cancelled30}</b></div>
            <div><span>處理中且有異常紀錄</span><b data-alert={data.exceptions > 0}>{data.exceptions}</b></div>
          </div>}
        </section>
      </div>

      <section className={styles.panel}>
        <header><h2>近 30 天每日訂單量</h2><span>發貨以倉庫整批交接物流的日期計算</span></header>
        {!data ? <Skeleton style={{ height: 260 }}/> : <div className={styles.chart}>
          <ResponsiveContainer width="100%" height={260}>
            <LineChart data={data.trend.map(d => ({ ...d, label: d.day.slice(5).replace("-", "/") }))} margin={{ top: 8, right: 12, bottom: 0, left: -12 }}>
              <CartesianGrid stroke="var(--border)" vertical={false}/>
              <XAxis dataKey="label" tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} tickLine={false} axisLine={{ stroke: "var(--border)" }} interval="preserveStartEnd" minTickGap={18}/>
              <YAxis tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} allowDecimals={false}/>
              <Tooltip contentStyle={{ fontSize: 12, borderRadius: 6, border: "1px solid var(--border)" }} labelFormatter={label => `${label}`}/>
              <Legend wrapperStyle={{ fontSize: 12 }}/>
              <Line type="monotone" dataKey="created" name="新進 WMS" stroke="var(--chart-color-3)" strokeWidth={2} dot={false}/>
              <Line type="monotone" dataKey="shipped" name="發貨" stroke="var(--chart-color-1)" strokeWidth={2} dot={false}/>
            </LineChart>
          </ResponsiveContainer>
        </div>}
      </section>

      <CompanyArrivalOverview/>
      <ArrivalOverview/>

      <div className={styles.grid}>
        <section className={styles.panel}>
          <header><h2>近 30 天出貨量前 10 名 SKU</h2><span>不含訂單比對標記</span></header>
          {!data ? <Skeleton style={{ height: 200 }}/> : data.topShipped.length ? <SkuTable rows={data.topShipped.map(r => ({ sku: r.sku, name: r.name, a: r.quantity.toLocaleString(), b: r.orders.toLocaleString() }))} heads={["出貨件數", "訂單數"]}/> : <p className={styles.muted}>近 30 天沒有發貨資料。</p>}
        </section>
      </div>
    </>}
  </section>;
}

function Kpi({ label, value, text, sub }: { label: string; value?: number; text?: string; sub?: string }) {
  const shown = text ?? (value === undefined ? undefined : value.toLocaleString());
  return <div className={styles.kpi}><span>{label}</span><strong>{shown ?? <Skeleton style={{ width: 70, height: 28 }}/>}</strong>{sub && <small>{sub}</small>}</div>;
}

function SkuTable({ rows, heads }: { rows: { sku: string; name: string | null; a: string; b: string; c?: string }[]; heads: string[] }) {
  return <div className={styles.tableWrap}><table className={styles.table}>
    <thead><tr><th>#</th><th>商品</th>{heads.map(h => <th key={h} className={styles.num}>{h}</th>)}</tr></thead>
    <tbody>{rows.map((r, i) => <tr key={r.sku}><td className={styles.rank}>{i + 1}</td><td><div className={styles.name}>{r.name ?? "商品名稱尚未取得"}</div><code>{r.sku}</code></td><td className={styles.num}>{r.a}</td><td className={styles.num}>{r.b}</td>{r.c !== undefined && <td className={styles.num}>{r.c}</td>}</tr>)}</tbody>
  </table></div>;
}
