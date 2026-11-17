import { ResponsiveContainer, LineChart, Line, CartesianGrid, XAxis, YAxis, Tooltip, Legend } from "recharts";
import { WmsQueries } from "../helpers/WmsQueries";
import type { OutputType as Detail } from "../endpoints/inventory-detail_POST.schema";
import styles from "./InventoryInsights.module.css";

const number = (v:number|null)=>v===null?"未知":v.toLocaleString("zh-TW");

export function InventoryInsights() {
  const q=WmsQueries.useInventoryInsights();
  const data=q.data;
  return <div className={styles.blocks}>
    <section className={styles.panel}>
      <header><h2>庫存變化趨勢</h2><span>近30天每日最後一次庫存快照</span></header>
      {q.isError?<p>{q.error instanceof Error?q.error.message:"無法取得趨勢資料。"}</p>:!data?<p>正在讀取庫存快照…</p>:data.errors.stock?<p role="alert">{data.errors.stock}</p>:data.stockTrend.length>=2?
      <div className={styles.chart}><ResponsiveContainer width="100%" height={210}><LineChart data={data.stockTrend}><CartesianGrid vertical={false} stroke="var(--border)"/><XAxis dataKey="day" tick={{fontSize:10}} minTickGap={22}/><YAxis allowDecimals={false} tick={{fontSize:10}}/><Tooltip/><Legend/><Line type="monotone" dataKey="total" name="樣本庫存總量" stroke="#233e62" dot={false} connectNulls={false}/><Line type="monotone" dataKey="available" name="樣本可用庫存" stroke="#2f765b" dot={false} connectNulls={false}/><Line type="monotone" dataKey="allocated" name="樣本已分配庫存" stroke="#b7791f" dot={false} connectNulls={false}/></LineChart></ResponsiveContainer></div>:
      <p>歷史庫存快照不足，至少需要兩個日期才能呈現趨勢。</p>}
      <small>僅加總當日曾查詢的 SKU，每日涵蓋商品數可能不同，跨日變化不等於全倉真實增減。單品完整快照可點開商品查看。</small>
    </section>
    <section className={styles.panel}>
      <header><h2>庫存變化與出貨分析</h2><span>近30天出貨件數趨勢</span></header>
      {data?.errors.shipped?<p role="alert">{data.errors.shipped}</p>:data?.shippedTrend.length?<div className={styles.chart}><ResponsiveContainer width="100%" height={210}><LineChart data={data.shippedTrend}><CartesianGrid vertical={false} stroke="var(--border)"/><XAxis dataKey="day" tick={{fontSize:10}} minTickGap={22}/><YAxis allowDecimals={false} tick={{fontSize:10}}/><Tooltip/><Line dataKey="units" name="已發貨件數" stroke="#233e62" dot={false} connectNulls={false}/></LineChart></ResponsiveContainer></div>:<p>目前沒有足夠的已發貨件數紀錄。</p>}
      <small>僅計 WMS 已發貨且有件數的商品明細，不包含未進 WMS 的訂單；本圖不能用來推斷庫存淨增減。</small>
    </section>
  </div>;
}

export function InventoryExtensions({data}:{data:NonNullable<Detail>}) {
  const c=data.consumption;
  return <div className={styles.blocks}>
    <section className={styles.panel}>
      <header><h2>D. 庫存與待出貨訂單關聯</h2><span>目前 WMS 已掌握的未出貨出庫單</span></header>
      <div className={styles.metrics}><div><small>關聯未出貨單</small><strong>{data.pendingOrders.length}{data.pendingOrders.length===100?"＋":""} 張</strong></div><div><small>當前可用庫存</small><strong>{number(data.inventory.available)}</strong></div></div>
      {data.pendingOrders.length>0?<div className={styles.orderList}>{data.pendingOrders.slice(0,20).map(r=><div key={r.orderNumber}><span>{r.externalNumber??r.orderNumber}</span><small>{r.stage??"階段未知"}</small></div>)}</div>:<p>目前沒有已掌握的關聯待出貨單。</p>}
      <small>只計算已進 WMS 的訂單；未發貨商品數量可能未提供，不能推算欠貨件數。可用庫存為0不代表確定缺貨。</small>
    </section>
    <section className={styles.panel}>
      <header><h2>E. 庫存消耗速度</h2><span>近30天已發貨紀錄推算</span></header>
      <div className={styles.metrics}>
        <div><small>近30天出貨件數</small><strong>{number(c.shippedUnits30d)}</strong></div>
        <div><small>每日平均發貨</small><strong>{c.dailyAverage===null?"無法估算":c.dailyAverage.toFixed(1)+" 件"}</strong></div>
        <div><small>估計可支撐天數</small><strong>{c.coverDays===null?"無法估算":c.coverDays.toFixed(1)+" 天"}</strong></div>
      </div>
      {c.trend.length>0&&<div className={styles.chart}><ResponsiveContainer width="100%" height={200}><LineChart data={c.trend}><CartesianGrid vertical={false} stroke="var(--border)"/><XAxis dataKey="day" tick={{fontSize:10}} minTickGap={18}/><YAxis allowDecimals={false} tick={{fontSize:10}}/><Tooltip/><Line dataKey="units" name="當日發貨件數" stroke="#233e62" dot={false} connectNulls={false}/></LineChart></ResponsiveContainer></div>}
      <small>每日平均＝近30日已發貨件數÷30；可支撐天數＝目前可用庫存÷每日平均。此為歷史估算，不等於實際需求、承諾出貨日期或未來庫存預測；平均為0時不計算可支撐天數。</small>
    </section>
  </div>;
}