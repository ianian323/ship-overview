// Server-only. 商品到貨率依已分析的 WMS 入庫單備註與人工確認結果歸屬。
// SKU／商品名稱只在主管查看明細時提供線索，不再強制決定場次。
import { sql } from "kysely";
import { db } from "./db";
import { WmsSync } from "./WmsSync";
import { HostConfig } from "./HostConfig";
import type { ArrivalItem, ArrivalGroup, OverviewOutput, DetailOutput } from "../endpoints/arrival-overview_GET.schema";

const n = (v: unknown) => v === null || v === undefined ? 0 : Number(v);
function taipeiToday() { return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()); }
type Line = { asnNumber:string;lineIndex:number;notes:string|null;stage:string|null;sku:string;name:string|null;expected:string|null;received:string|null;putaway:string|null;arrivalTime:Date|null;receiveTime:Date|null;overrideStatus:"pending"|"assigned"|"excluded"|null;sessionId:string|null;sessionCode:string|null;sessionHost:string|null;sessionDate:Date|null;sessionCart:string|null;analysisNeedsReview:boolean|null;matchedSessionId:string|null;matchedSessionCode:string|null;matchedSessionHost:string|null;matchedSessionDate:Date|null;matchedSessionCart:string|null };
type SessionKey={host:string;date:string};
/** Ragic codes may write a host by its full name or a short mark (see HostConfig); compare one canonical name everywhere. */
const normalizeHost=(value:string)=>HostConfig.normalize(value);
type Keyed = { key:SessionKey|null;source:"note"|"manual";note:string|null;sessionId:string|null;sessionCode:string|null;sessionCart:string|null;line:Line };

async function keyedLines(): Promise<Keyed[]> {
  const result = await sql<Line>`
    SELECT a.asn_number AS "asnNumber", l.line_index AS "lineIndex", a.warehouse_notes AS notes, a.stage, l.sku,
      COALESCE(r.name,l.name,v.name,(SELECT max(i.name) FROM wms_order_items i WHERE i.sku = l.sku)) AS name,
      l.expected_quantity AS expected, l.received_quantity AS received, l.putaway_quantity AS putaway,
      a.arrival_time AS "arrivalTime", a.receive_time AS "receiveTime",ov.status AS "overrideStatus",
      ov.session_id AS "sessionId",ov.session_code AS "sessionCode",ov.session_host AS "sessionHost",ov.session_date AS "sessionDate",ov.session_cart AS "sessionCart",
      an.needs_review AS "analysisNeedsReview",an.matched_session_id AS "matchedSessionId",an.matched_session_code AS "matchedSessionCode",an.matched_session_host AS "matchedSessionHost",an.matched_session_date AS "matchedSessionDate",an.matched_session_cart AS "matchedSessionCart"
    FROM wms_asn_lines l
    JOIN wms_asns a ON a.asn_number = l.asn_number
    LEFT JOIN wms_inventory v ON v.sku = l.sku
    LEFT JOIN product_name_registry r ON r.sku = l.sku
    LEFT JOIN arrival_assignment_overrides ov ON ov.asn_number=l.asn_number AND ov.line_index=l.line_index
    LEFT JOIN arrival_note_analysis an ON an.asn_number=l.asn_number
    WHERE l.sku IS NOT NULL
      AND l.sku !~ '^PA[0-9]{6}-[0-9]{8}$'
      AND a.asn_type IN ('SUPPLIER_RECEIPT','PURCHASE')
      AND upper(COALESCE(a.status,'')) NOT IN ('VOIDED','CANCELLED','CANCELED')
      AND upper(COALESCE(a.stage,'')) NOT IN ('VOID','VOIDED','CANCELLED','CANCELED')`.execute(db);
  const out: Keyed[] = [];
  for(const line of result.rows){
    if(line.overrideStatus==="excluded")continue;
    if(line.overrideStatus==="assigned"&&line.sessionHost&&line.sessionDate&&line.sessionId){
      out.push({key:{host:normalizeHost(line.sessionHost),date:line.sessionDate.toISOString().slice(0,10)},source:"manual",note:line.notes,sessionId:line.sessionId,sessionCode:line.sessionCode,sessionCart:line.sessionCart,line});
    }else if(line.overrideStatus==="pending"){
      out.push({key:null,source:"note",note:line.notes,sessionId:null,sessionCode:null,sessionCart:null,line});
    }else if(line.analysisNeedsReview===false&&line.matchedSessionId&&line.matchedSessionHost&&line.matchedSessionDate){
      out.push({key:{host:normalizeHost(line.matchedSessionHost),date:line.matchedSessionDate.toISOString().slice(0,10)},source:"note",note:line.notes,sessionId:line.matchedSessionId,sessionCode:line.matchedSessionCode,sessionCart:line.matchedSessionCart,line});
    }else{
      out.push({key:null,source:"note",note:line.notes,sessionId:null,sessionCode:null,sessionCart:null,line});
    }
  }
  return out;
}

/** One item per (session, SKU): a reused SKU appears separately under each session it was received for. */
function itemsOf(rows: Keyed[]): ArrivalItem[] {
  const bySku = new Map<string, Keyed[]>();
  for (const r of rows) { const list = bySku.get(r.line.sku) ?? []; list.push(r); bySku.set(r.line.sku, list); }
  return [...bySku.entries()].map(([sku, list]) => {
    const expected = list.reduce((s, r) => s + n(r.line.expected), 0), received = list.reduce((s, r) => s + n(r.line.received), 0), putaway = list.reduce((s, r) => s + n(r.line.putaway), 0);
    const asns = new Set(list.map(r => r.line.asnNumber));
    const openAsns = new Set(list.filter(r => r.line.stage !== "CLOSED").map(r => r.line.asnNumber));
    const times = list.map(r => r.line.receiveTime ?? r.line.arrivalTime).filter((t): t is Date => !!t).sort((a, b) => b.getTime() - a.getTime());
    const state: ArrivalItem["state"] = expected <= 0 ? "no_expected" : received <= 0 ? "not_arrived" : received < expected ? "partial" : received === expected ? "complete" : "over";
    return { sku, name: list.find(r => r.line.name)?.line.name ?? null, expected, received, putaway, rate: expected > 0 ? received / expected : null, state, inboundOrders: asns.size, openInboundOrders: openAsns.size, lastReceivedAt: times[0]?.toISOString() ?? null, source: list.some(r => r.source === "manual") ? "manual" : "note" };
  });
}

function summarize(items: ArrivalItem[]) {
  const expected = items.reduce((s, i) => s + i.expected, 0);
  const received = items.reduce((s, i) => s + Math.min(i.received, i.expected), 0); // over-receipt of one item never hides another's shortage
  const putaway = items.reduce((s, i) => s + Math.min(i.putaway, i.expected), 0);
  return { skus: items.length, expected, received, putaway, rate: expected > 0 ? received / expected : null, notArrived: items.filter(i => i.state === "not_arrived").length, partial: items.filter(i => i.state === "partial").length, complete: items.filter(i => i.state === "complete" || i.state === "over").length };
}

async function freshness() {
  const o = await WmsSync.overview();
  return o.lastSucceeded?.finishedAt?.toISOString() ?? null;
}

async function overview(): Promise<OverviewOutput> {
  const rows = await keyedLines();
  const groups = new Map<string, { date: string; host: string; sessionId:string|null;sessionCode:string|null;cart:string|null;rows: Keyed[] }>();
  const unassigned: Keyed[] = [];
  for (const r of rows) {
    if (!r.key) { unassigned.push(r); continue; }
    const id = r.sessionId?`session|${r.sessionId}`:`auto|${r.key.date}|${r.key.host}`;
    const g = groups.get(id) ?? { date: r.key.date, host: r.key.host, sessionId:r.sessionId,sessionCode:r.sessionCode,cart:r.sessionCart,rows: [] };
    g.rows.push(r); groups.set(id, g);
  }
  const list: ArrivalGroup[] = [...groups.values()].map(g => ({ date: g.date, host: g.host,sessionId:g.sessionId,sessionCode:g.sessionCode,cart:g.cart,...summarize(itemsOf(g.rows)) })).sort((a, b) => b.date.localeCompare(a.date) || a.host.localeCompare(b.host)||String(a.cart??"").localeCompare(String(b.cart??"")));
  return { lastUpdatedAt: await freshness(), groups: list, unassigned: summarize(itemsOf(unassigned)) };
}

async function detail(input: { date: string; host: string;sessionId?:string|null } | { unassigned: true }): Promise<DetailOutput> {
  const all=await keyedLines();
  const host="unassigned" in input?"":normalizeHost(input.host);
  let rows:Keyed[];
  if("unassigned" in input)rows=all.filter(r=>!r.key);
  else if(input.sessionId){
    const exact=all.filter(r=>r.sessionId===input.sessionId);
    const anyManualForDate=all.some(r=>!!r.sessionId&&r.key?.date===input.date&&r.key.host===host);
    rows=exact.length?exact:anyManualForDate?[]:all.filter(r=>!r.sessionId&&r.key?.date===input.date&&r.key.host===host);
  }else rows=all.filter(r=>r.key?.date===input.date&&r.key.host===host);
  const items = itemsOf(rows);
  const order: Record<ArrivalItem["state"], number> = { not_arrived: 0, partial: 1, no_expected: 2, over: 3, complete: 4 };
  items.sort((a, b) => order[a.state] - order[b.state] || (a.rate ?? 0) - (b.rate ?? 0) || a.sku.localeCompare(b.sku));
  const notes = [...new Set(rows.filter(r => r.source === "note" && r.note).map(r => r.note!))].slice(0, 10);
  const pendingDateAsns="unassigned" in input?0:Number((await sql<{count:string}>`
    SELECT count(DISTINCT a.asn_number) AS count FROM arrival_note_analysis an
    JOIN wms_asns a ON a.asn_number=an.asn_number
    WHERE an.needs_review=true AND an.recognized_dates @> jsonb_build_array(${input.date}::text)
      AND (jsonb_array_length(an.recognized_hosts)=0 OR an.recognized_hosts @> jsonb_build_array(${host}::text))
      AND a.asn_type IN ('SUPPLIER_RECEIPT','PURCHASE')
      AND upper(COALESCE(a.status,'')) NOT IN ('VOIDED','CANCELLED','CANCELED')
      AND upper(COALESCE(a.stage,'')) NOT IN ('VOID','VOIDED','CANCELLED','CANCELED')`.execute(db)).rows[0]?.count??0);
  return { lastUpdatedAt: await freshness(), totals: summarize(items), items, notes, pendingDateAsns };
}

export const ArrivalReports = Object.freeze({ overview, detail });
