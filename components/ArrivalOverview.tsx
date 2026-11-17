import { useMemo, useState } from "react";
import { CalendarDays, ChevronDown, ChevronRight } from "lucide-react";
import { Button } from "./Button";
import { Calendar } from "./Calendar";
import { Popover, PopoverContent, PopoverTrigger } from "./Popover";
import { Skeleton } from "./Skeleton";
import { ArrivalDetail, pct } from "./ArrivalDetail";
import { WmsQueries } from "../helpers/WmsQueries";
import styles from "./ArrivalOverview.module.css";

const weekdays = ["日", "一", "二", "三", "四", "五", "六"];
const dayLabel = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8))}（${weekdays[new Date(`${date}T00:00:00Z`).getUTCDay()]}）`;
const toLocal = (date: string) => new Date(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8)));
const fromLocal = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** 商品到貨率: the manager picks a live-stream date, then sees each 直播主's arrival detail for that day. */
export function ArrivalOverview({ className }: { className?: string }) {
  const [showSessions, setShowSessions] = useState(false);
  const overview = WmsQueries.useArrivalOverview(showSessions);
  const [date, setDate] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const data = overview.data;
  const dataDates = useMemo(() => [...new Set((data?.groups ?? []).map(g => g.date))].sort(), [data]);
  const latest = dataDates[dataDates.length - 1] ?? null;
  const groups = (data?.groups ?? []).filter(g => g.date === date);

  return <section className={`${styles.panel} ${className ?? ""}`} aria-label="直播場次商品到貨率">
    <header>
      <div><h2>直播場次商品到貨率</h2><span>分場次查詢；上方「公司整體商品到貨率」包含所有有效採購入庫商品。</span></div>
      <button type="button" className={styles.toggle} onClick={() => setShowSessions(v => !v)} aria-expanded={showSessions}>{showSessions ? <ChevronDown size={15}/> : <ChevronRight size={15}/>} {showSessions ? "收起場次查詢" : "展開場次查詢"}</button>
    </header>
    {showSessions && <>
    <div className={styles.datePicker}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button variant="outline" disabled={!data || !dataDates.length}><CalendarDays size={15}/>{date ? dayLabel(date) : "選擇直播日期"}</Button>
        </PopoverTrigger>
        <PopoverContent removeBackgroundAndPadding align="end">
          <Calendar mode="single" selected={date ? toLocal(date) : undefined} defaultMonth={toLocal(date ?? latest ?? fromLocal(new Date()))}
            onSelect={(d: Date | undefined) => { if (d) { setDate(fromLocal(d)); setOpen(false); } }}
            modifiers={{ hasData: dataDates.map(toLocal) }} modifiersClassNames={{ hasData: styles.hasData }}/>
          <p className={styles.legend}><i/>有到貨資料的日期</p>
        </PopoverContent>
      </Popover>
    </div>

    {overview.isError && <p className={styles.muted} role="alert">{overview.error instanceof Error ? overview.error.message : "無法讀取到貨率。"}</p>}
    {!data && !overview.isError && <Skeleton style={{ height: 80 }}/>}
    {data && !dataDates.length && <p className={styles.muted}>尚無入庫單資料。按「更新資料」後會讀取 WMS 近 90 天的入庫單。</p>}
    {data && !!dataDates.length && !date && <div className={styles.prompt}><CalendarDays size={22}/><p>請按右上角「選擇直播日期」。日曆上有底色的日期代表有到貨資料，最近一場是 {dayLabel(latest!)}。</p></div>}
    {date && !groups.length && <p className={styles.muted}>{dayLabel(date)} 沒有對應的採購入庫單。</p>}
    {groups.map(g => <div key={g.sessionId??g.host} className={styles.session}>
      <div className={styles.sessionHead}><strong>{dayLabel(g.date)} {g.sessionCode??g.host}{g.cart? `・購物車 ${g.cart}`:""}</strong><span className={styles.num}>{g.received.toLocaleString()}／{g.expected.toLocaleString()}</span><span className={styles.num} data-tone={g.rate === null ? "none" : g.rate >= 1 ? "done" : g.rate >= 0.5 ? "mid" : "low"}>{pct(g.rate)}</span></div>
      <ArrivalDetail query={{ date: g.date, host: g.host,sessionId:g.sessionId }}/>
    </div>)}

    <p className={styles.note}>場次到貨率依入庫單備註的明確辨識與人工確認結果計算；資訊不足或多場次的單據不會被強行歸類。未分場次的有效採購入庫商品仍計入上方公司整體到貨率。超收不抵銷其他商品的未到貨數量。</p>
    </>}
  </section>;
}
