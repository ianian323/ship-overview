// Read-only search of synced order references; no customer contact data is stored or returned.
import { db } from "./db";
import type { OutputType } from "../endpoints/related-orders_POST.schema";

function baseNumber(value:string|null){
  if(!value)return null;
  return /^([A-Za-z]{1,4}\d{6}-\d{6,12})(?:\s|$)/.exec(value)?.[1]??value;
}
function like(value:string){return `%${value.replace(/[\\%_]/g,"\\$&")}%`;}
type Row={orderNumber:string;extOrderNumber:string|null;stage:string|null;status:string|null;createdInWmsAt:Date|null;shippedAt:Date|null;lastSeenAt:Date};
async function search(term:string):Promise<OutputType>{
  const pattern=like(term);
  const matching=await db.selectFrom("wmsOrders").select(["orderNumber","extOrderNumber","stage","status","createdInWmsAt","shippedAt","lastSeenAt"])
    .where(eb=>eb.or([eb("orderNumber","ilike",pattern),eb("extOrderNumber","ilike",pattern)]))
    .orderBy("extOrderNumber","asc").orderBy("orderNumber","asc").limit(51).execute();
  const bases=[...new Set(matching.slice(0,50).map(r=>baseNumber(r.extOrderNumber)).filter((v):v is string=>!!v))].slice(0,25);
  const related:Row[]=bases.length?await db.selectFrom("wmsOrders")
    .select(["orderNumber","extOrderNumber","stage","status","createdInWmsAt","shippedAt","lastSeenAt"])
    .where(eb=>eb.or(bases.flatMap(base=>[eb("extOrderNumber","=",base),eb("extOrderNumber","like",`${base.replace(/[\\%_]/g,"\\$&")} %`)])))
    .orderBy("createdInWmsAt","asc").orderBy("orderNumber","asc").limit(200).execute():[];
  const all=new Map([...matching.slice(0,50),...related].map(r=>[r.orderNumber,r]));
  const groups=new Map<string,Row[]>();
  for(const row of all.values()){const key=baseNumber(row.extOrderNumber)??row.orderNumber;groups.set(key,[...(groups.get(key)??[]),row]);}
  return {groups:[...groups].map(([number,rows])=>({number,shipments:rows.sort((a,b)=>(a.createdInWmsAt?.getTime()??0)-(b.createdInWmsAt?.getTime()??0)||a.orderNumber.localeCompare(b.orderNumber)).map(r=>({orderNumber:r.orderNumber,externalNumber:r.extOrderNumber,relation:r.extOrderNumber===number?"原單編號":"同編號的其他出庫單",stage:r.stage,status:r.status,createdInWmsAt:r.createdInWmsAt?.toISOString()??null,shippedAt:r.shippedAt?.toISOString()??null,lastSeenAt:r.lastSeenAt.toISOString()}))})).sort((a,b)=>a.number.localeCompare(b.number)),hasMore:matching.length>50||bases.length>=25||related.length>=200,source:"已同步至平台的 WMS 出庫單；即時狀態請逐張查詢"};
}
export const RelatedOrderSearch=Object.freeze({search,baseNumber});