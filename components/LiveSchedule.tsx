import { useContext, useMemo, useState } from "react";
import { ArrivalDetail } from "./ArrivalDetail";
import { SwipePages } from "./SwipePages";
import { ShippingSessionContext } from "../helpers/ShippingSessionContext";
import { AccessRoles } from "../helpers/AccessRoles";
import { AlertTriangle, CalendarDays, ChevronLeft, ChevronRight, Info, Mic, RefreshCw, ShoppingCart, StickyNote, Tag } from "lucide-react";
import { Button } from "./Button";
import { Skeleton } from "./Skeleton";
import { WmsQueries } from "../helpers/WmsQueries";
import { WmsResultView } from "../helpers/WmsResultView";
import { LiveSessionTypes, type LiveSession } from "../helpers/LiveSessionTypes";
import { HostConfig } from "../helpers/HostConfig";
import styles from "./LiveSchedule.module.css";

const weekdays = ["日", "一", "二", "三", "四", "五", "六"];

function monthCells(month: string) {
  const [y, m] = month.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells: (string | null)[] = Array.from({ length: first }, () => null);
  for (let d = 1; d <= days; d++) cells.push(`${month}-${String(d).padStart(2, "0")}`);
  while (cells.length % 7) cells.push(null);
  return cells;
}
const cartLabel = (s: LiveSession) => s.cart ? `購物車 ${s.cart}` : "購物車未填";
const dateLabel = (date: string) => {
  const [, m, d] = date.split("-").map(Number);
  const w = weekdays[new Date(`${date}T00:00:00Z`).getUTCDay()];
  return `${m}/${d}（${w}）`;
};

export function LiveSchedule({ className }: { className?: string }) {
  const session = useContext(ShippingSessionContext);
  const canSeeArrival = AccessRoles.allows(session?.role, "manager");
  const [month, setMonth] = useState(() => LiveSessionTypes.taipeiMonth());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const query = WmsQueries.useLiveSessions(month);
  const data = query.data?.month === month ? query.data : undefined;
  const today = LiveSessionTypes.taipeiToday();
  const cells = useMemo(() => monthCells(month), [month]);
  const byDate = useMemo(() => {
    const map = new Map<string, LiveSession[]>();
    for (const s of data?.sessions ?? []) map.set(s.date, [...(map.get(s.date) ?? []), s]);
    return map;
  }, [data]);
  const selected = data?.sessions.find(s => s.id === selectedId) ?? null;
  const hostCounts = useMemo(() => (data?.sessions ?? []).reduce((counts, s) => {
    counts[LiveSessionTypes.hostTone(s.host)] += 1;
    return counts;
  }, { a: 0, b: 0, other: 0 }), [data]);
  const [y, m] = month.split("-").map(Number);

  function go(delta: number) { setMonth(current => LiveSessionTypes.shiftMonth(current, delta)); setSelectedId(null); }

  return <section className={`${styles.wrap} ${className ?? ""}`} aria-label="直播場次行事曆">
    {data?.source === "demo" && <div className={styles.demo}><Info size={15}/><span><b>示範資料</b>・尚未設定 Ragic API Key。設定完成後，這裡會顯示 Ragic 的直播場次與注意事項。</span></div>}
    {query.isError && <div className={styles.error} role="alert"><AlertTriangle size={16}/><span>{query.error instanceof Error ? query.error.message : "無法讀取直播場次。"}</span></div>}

    <div className={styles.toolbar}>
      <div className={styles.monthNav}>
        <Button variant="outline" size="icon-sm" aria-label="上個月" onClick={() => go(-1)}><ChevronLeft size={16}/></Button>
        <h2>{y} 年 {m} 月</h2>
        <Button variant="outline" size="icon-sm" aria-label="下個月" onClick={() => go(1)}><ChevronRight size={16}/></Button>
        {month !== LiveSessionTypes.taipeiMonth() && <Button variant="ghost" size="sm" onClick={() => { setMonth(LiveSessionTypes.taipeiMonth()); setSelectedId(null); }}>本月</Button>}
      </div>
      <div className={styles.toolbarRight}>
        <div className={styles.counts}>{data ? <>
          <span className={styles.count}>本月 {data.sessions.length} 場</span>
          {HostConfig.hosts.map(h => <span key={h.name} className={styles.hostCount} data-host={h.tone}>{h.name} {hostCounts[h.tone]}</span>)}
          {hostCounts.other > 0 && <span className={styles.hostCount} data-host="other">其他 {hostCounts.other}</span>}
          <span className={styles.count}>讀取時間 {WmsResultView.time(data.fetchedAt).slice(11, 16)}</span>
        </> : <span className={styles.count}>讀取中…</span>}</div>
        <Button variant="outline" size="sm" disabled={query.isFetching} onClick={() => void query.refetch()}><RefreshCw size={14} className={query.isFetching ? styles.spin : undefined}/>{query.isFetching ? "同步中…" : "重新同步"}</Button>
      </div>
    </div>

    <div className={styles.layout}>
      <div className={styles.calendar}>
        <div className={styles.weekRow}>{weekdays.map(w => <span key={w}>{w}</span>)}</div>
        <div className={styles.grid}>
          {cells.map((date, i) => {
            if (!date) return <div key={`e${i}`} className={styles.emptyCell}/>;
            const list = byDate.get(date) ?? [];
            return <div key={date} className={styles.cell} data-today={date === today}>
              <span className={styles.dayNum}>{Number(date.slice(8))}</span>
              {!data && i % 9 === 3 && <Skeleton style={{ height: 18, width: "80%" }}/>}
              {list.map(s => <button key={s.id} type="button" className={styles.chip} data-host={LiveSessionTypes.hostTone(s.host)} data-active={s.id === selectedId} onClick={() => setSelectedId(s.id)} title={s.code}>
                {s.cart && <span className={styles.chipCart}>{s.cart}</span>}<span className={styles.chipTitle}>{s.topic ?? s.code}</span>
              </button>)}
            </div>;
          })}
        </div>
      </div>

      <aside className={styles.detail} data-host={LiveSessionTypes.hostTone(selected?.host ?? null)} aria-live="polite">
        {selected ? <>
          <span className={styles.detailEyebrow}>{dateLabel(selected.date)}</span>
          <h3>{selected.code}</h3>
          <dl>
            <div><dt><Tag size={14}/>主題</dt><dd>{selected.topic ?? "—"}</dd></div>
            <div><dt><Mic size={14}/>直播主</dt><dd>{selected.host ?? "—"}</dd></div>
            <div><dt><ShoppingCart size={14}/>購物車</dt><dd>{selected.cart ?? "—"}</dd></div>
          </dl>
          {canSeeArrival
            ? <SwipePages key={selected.id} labels={["注意事項", "到貨率"]} pages={[
                <div key="notes" className={styles.notes}><strong><StickyNote size={14}/>注意事項</strong><p>{selected.notes ?? "Ragic 未填寫注意事項。"}</p></div>,
                <div key="arrival" className={styles.arrival}>{selected.host ? <ArrivalDetail compact query={{ date: selected.date, host: selected.host,sessionId:selected.id }}/> : <p className={styles.arrivalNone}>場次代號沒有直播主，無法對應到貨資料。</p>}</div>,
              ]}/>
            : <div className={styles.notes}><strong><StickyNote size={14}/>注意事項</strong><p>{selected.notes ?? "Ragic 未填寫注意事項。"}</p></div>}
        </> : <div className={styles.placeholder}><CalendarDays size={26}/><p>點行事曆上的場次，查看購物車與注意事項。</p></div>}
      </aside>
    </div>

    <div className={styles.list}>
      <h3>本月場次</h3>
      {data && !data.sessions.length && <p className={styles.none}>這個月沒有直播場次。</p>}
      {data?.sessions.map(s => <button key={s.id} type="button" className={styles.listItem} data-host={LiveSessionTypes.hostTone(s.host)} data-active={s.id === selectedId} onClick={() => setSelectedId(s.id)}>
        <span className={styles.listDate}>{dateLabel(s.date)}</span>
        <span className={styles.listMain}><strong>{s.code}</strong><small>{s.topic ? `${s.topic}・` : ""}{s.host ?? "直播主未知"}・{cartLabel(s)}</small>{s.notes && <small className={styles.listNote}>{s.notes}</small>}</span>
      </button>)}
    </div>

    <p className={styles.footnote}>資料來源：{data?.source === "ragic" ? "Ragic 直播場次表（唯讀，每次開啟頁面即時讀取）" : "示範資料"}。直播主取自場次代號開頭的文字。場次與注意事項以 Ragic 為準，本平台只讀取、不修改。</p>
  </section>;
}
