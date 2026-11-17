// Shared parser for WMS inbound-order notes. Notes are the primary session evidence;
// SKU and product-name parsing remain auxiliary clues for the manager workbench only.
// Host names, short marks and SKU prefixes come from HostConfig.
import { HostConfig } from "./HostConfig";
export namespace ArrivalKeys {
  export type Key = { host:string;date:string };
  export type NoteClassification = "single"|"multiple"|"insufficient"|"none";
  export type NoteFlags = { supplement:boolean;secondOrder:boolean;possibleCorrection:boolean };
  export type NoteAnalysis = {
    raw:string|null;classification:NoteClassification;hosts:string[];dates:string[];months:number[];
    primaryHost:string|null;primaryDate:string|null;flags:NoteFlags;evidence:string[];
    known:string;needed:string;reason:string;
  };
  export const hostsBySkuPrefix:Record<string,string>=Object.fromEntries(HostConfig.hosts.map(h=>[h.skuPrefix,h.name]));
  export const hostsByNameMark:Record<string,string>=Object.fromEntries(HostConfig.hosts.flatMap(h=>h.aliases.map(a=>[a,h.name])));
  const skuPrefixPattern=HostConfig.hosts.map(h=>h.skuPrefix).join("|");
  export function isMarker(sku:string|null|undefined){return !!sku&&/^PA\d{6}-\d{8}$/.test(sku);}
  function validDate(y:number,m:number,d:number){
    const dt=new Date(Date.UTC(y,m-1,d));
    return dt.getUTCFullYear()===y&&dt.getUTCMonth()===m-1&&dt.getUTCDate()===d?`${y}-${String(m).padStart(2,"0")}-${String(d).padStart(2,"0")}`:null;
  }
  function referenceDay(value:string|Date){
    if(value instanceof Date)return value.toISOString().slice(0,10);
    const match=String(value).match(/^\d{4}-\d{2}-\d{2}/);return match?.[0]??"1970-01-01";
  }
  function inferYear(month:number,day:number,reference:string|Date){
    const anchor=referenceDay(reference),year=Number(anchor.slice(0,4)),at=new Date(anchor+"T00:00:00Z").getTime();
    return [year-1,year,year+1].map(y=>validDate(y,month,day)).filter((x):x is string=>!!x)
      .sort((a,b)=>Math.abs(new Date(a+"T00:00:00Z").getTime()-at)-Math.abs(new Date(b+"T00:00:00Z").getTime()-at))[0]??null;
  }
  function normalizeHost(value:string){return HostConfig.normalize(value);}
  export function fromSku(sku:string|null|undefined):Key|null{
    const m=sku?.match(/^([A-Z]+)(\d{2})(\d{2})(\d{2})-/);
    if(!m||!hostsBySkuPrefix[m[1]])return null;
    const date=validDate(2000+Number(m[2]),Number(m[3]),Number(m[4]));
    return date?{host:hostsBySkuPrefix[m[1]],date}:null;
  }
  export function fromName(name:string|null|undefined,reference:string|Date):Key|null{
    const m=name?.match(new RegExp(`^\\s*(\\d{1,2})\\/(\\d{1,2})\\s*(${HostConfig.markPattern})`));
    if(!m)return null;const date=inferYear(Number(m[1]),Number(m[2]),reference);
    return date?{host:hostsByNameMark[m[3]],date}:null;
  }
  const md=(date:string)=>`${Number(date.slice(5,7))}/${date.slice(8,10)}`;
  export function analyzeNote(note:string|null|undefined,reference:string|Date):NoteAnalysis{
    const raw=note?.trim()||null;
    const emptyFlags:NoteFlags={supplement:false,secondOrder:false,possibleCorrection:false};
    if(!raw)return {raw:null,classification:"none",hosts:[],dates:[],months:[],primaryHost:null,primaryDate:null,flags:emptyFlags,evidence:[],known:"這張入庫單沒有填寫直播場次資訊。",needed:"請向倉庫確認直播主與直播日期。",reason:"入庫單沒有備註"};
    const compact=raw.replace(/\s+/g,"");
    const flags:NoteFlags={
      supplement:/補入庫|補入|補寄|補貨|加單|追加/i.test(compact),
      secondOrder:/二次收單|二次下單|二收/i.test(compact),
      possibleCorrection:/重新入倉|重新建單|重建|新建補入庫|補點收|修正|換條碼|新條碼/i.test(compact)
    };
    const dates=new Set<string>(),months=new Set<number>(),evidence:string[]=[];
    const special=compact.match(new RegExp(`^(${skuPrefixPattern})(\\d{2})(\\d{2})(\\d{2})-\\d+$`,"i"));
    const specialHost=special?hostsBySkuPrefix[special[1].toUpperCase()]??null:null;
    if(special){const date=validDate(2000+Number(special[2]),Number(special[3]),Number(special[4]));if(date){dates.add(date);evidence.push(`場次識別碼 ${special[0]}`);}}
    for(const match of compact.matchAll(/(?:^|[^\d])(20\d{2})[\/-](\d{1,2})[\/-](\d{1,2})(?!\d)/g)){
      const date=validDate(Number(match[1]),Number(match[2]),Number(match[3]));if(date){dates.add(date);evidence.push(`完整日期 ${match[1]}/${match[2]}/${match[3]}`);}
    }
    for(const match of compact.matchAll(/(?:^|[^\d])(\d{1,2})\/(\d{1,2})(?![\d/])/g)){
      const date=inferYear(Number(match[1]),Number(match[2]),reference);if(date){dates.add(date);evidence.push(`日期 ${match[1]}/${match[2]}`);}
    }
    for(const match of compact.matchAll(/\d{4}/g)){
      const index=match.index??0,before=compact.slice(Math.max(0,index-8),index),prev=compact[index-1]??"",after=compact[index+4]??"";
      if(/\d/.test(prev)||/\d/.test(after))continue;
      const contextual=index===0||new RegExp(`(${HostConfig.pattern})$`).test(before)||/[+＋、,，/／&＆]$/.test(before)||/(?:及|與)$/.test(before);
      if(!contextual)continue;
      const month=Number(match[0].slice(0,2)),day=Number(match[0].slice(2,4)),date=inferYear(month,day,reference);
      if(date){dates.add(date);evidence.push(`日期代碼 ${match[0]}`);}
    }
    for(const match of compact.matchAll(/(\d{1,2})(?:、|,|，|\+|及|與)(\d{1,2})月/g)){for(const value of [match[1],match[2]]){const month=Number(value);if(month>=1&&month<=12)months.add(month);}}
    for(const match of compact.matchAll(/(?:^|\D)(\d{1,2})月/g)){const month=Number(match[1]);if(month>=1&&month<=12)months.add(month);}
    const hostText=compact
      .replace(/[（(][^（）()]{0,30}(?:代播|代班)[^（）()]*[）)]/g,"")
      .replace(new RegExp(`(?:由)?(?:${HostConfig.pattern})(?:代播|代班)`,"g"),"");
    const hosts=new Set<string>();if(specialHost)hosts.add(specialHost);
    for(const match of hostText.matchAll(new RegExp(HostConfig.pattern,"g")))hosts.add(normalizeHost(match[0]));
    const hostList=[...hosts],dateList=[...dates].sort(),monthList=[...months].sort((a,b)=>a-b);
    const classification:NoteClassification=hostList.length>1||dateList.length>1?"multiple":hostList.length===1&&dateList.length===1?"single":"insufficient";
    const primaryHost=hostList.length===1?hostList[0]:null,primaryDate=dateList.length===1?dateList[0]:null;
    let known="",needed="",reason="";
    if(classification==="single"){
      known=`這張入庫單備註寫的是 ${primaryHost} ${md(primaryDate!)}${flags.supplement||flags.secondOrder?"，並註明是後續補入或追加商品":""}。`;
      needed=flags.supplement||flags.secondOrder?"請確認這批是新增數量，還是原單修正，避免重複計算。":"備註資訊完整，系統可自動歸入這個場次。";
      reason=flags.supplement||flags.secondOrder?"補入庫或二次收單的單據關係需要確認":"備註可辨識單一場次";
    }else if(classification==="multiple"){
      known=`這張入庫單備註包含${hostList.length>1?hostList.join("、")+"等直播主":""}${hostList.length>1&&dateList.length>1?"，以及":""}${dateList.length>1?dateList.map(md).join("、")+"等日期":""}。`;
      needed="請打開商品明細，確認每項商品分別屬於哪一場直播。";reason="同一張入庫單涉及多個場次";
    }else if(dateList.length===1){
      known=`這張入庫單備註有寫 ${md(dateList[0])}，但沒有寫清楚直播主。`;needed=`請確認是${HostConfig.namesText}的場次。`;reason="有直播日期，但缺少直播主";
    }else if(hostList.length===1){
      known=`這張入庫單備註有寫 ${hostList[0]}，但沒有可確認的直播日期。`;needed="請向倉庫確認正確的直播日期。";reason="有直播主，但缺少直播日期";
    }else if(monthList.length){
      known=`這張入庫單只提到 ${monthList.join("、")} 月，無法確認單一直播日期。`;needed="請確認正確的直播日期與直播主。";reason="只有月份範圍，沒有單一場次";
    }else{
      known="這張入庫單有備註，但內容沒有足夠的直播主與日期資訊。";needed="請向倉庫確認商品屬於哪一場直播。";reason="備註資訊不足";
    }
    return {raw,classification,hosts:hostList,dates:dateList,months:monthList,primaryHost,primaryDate,flags,evidence:[...new Set(evidence)],known,needed,reason};
  }
  export function fromNote(note:string|null|undefined,reference:string|Date):{host:string|null;date:string}|null{
    const parsed=analyzeNote(note,reference);return parsed.dates.length===1?{host:parsed.primaryHost,date:parsed.dates[0]}:null;
  }
  export function of(sku:string|null|undefined,name:string|null|undefined,reference:string|Date):Key|null{return fromSku(sku)??fromName(name,reference);}
}