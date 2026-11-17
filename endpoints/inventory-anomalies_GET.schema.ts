import superjson from "superjson";
export type AnomalyStatus="open"|"pending"|"completed"|"excluded";
export type PossibleSession={id:string;code:string;host:string;date:string;cart:string|null};
export type ManualResult={status:"pending"|"assigned"|"excluded";sessionId:string|null;sessionCode:string|null;sessionHost:string|null;sessionDate:string|null;sessionCart:string|null;reason:string|null;note:string|null;updatedBy:string;updatedAt:string;version:number}|null;
export type AuditEntry={action:"assign"|"pending"|"exclude"|"restore";actorRole:string;note:string|null;createdAt:string};
export type AnomalyLine={id:string;lineIndex:number;sku:string;name:string|null;expected:number|null;received:number|null;manual:ManualResult;history:AuditEntry[]};
export type Anomaly={
 id:string;asnNumber:string;notes:string|null;itemCount:number;classification:"single"|"multiple"|"insufficient"|"none";
 recognizedHosts:string[];recognizedDates:string[];recognizedMonths:string[];flags:{supplement:boolean;secondOrder:boolean;possibleCorrection:boolean};
 known:string;needed:string;reason:string;ragicStatus:"matched"|"multiple"|"not_found"|"unavailable"|"not_needed";
 currentSession:PossibleSession|null;possibleSessions:PossibleSession[];status:AnomalyStatus;manualConflict:boolean;analyzedAt:string;lines:AnomalyLine[];
};
export type AnalysisStats={itemLines:number;totalAsns:number;autoAsns:number;reviewAsns:number;multiAsns:number;insufficientAsns:number;noInfoAsns:number;supplementAsns:number;manualLines:number;assignedLines:number;pendingLines:number;excludedLines:number;manualAsns:number};
export type OutputType={rows:Anomaly[];total:number;summary:Record<AnomalyStatus,number>;stats:AnalysisStats|null;lastAnalyzedAt:string|null;disclaimer:string};
export async function getInventoryAnomalies(init?:RequestInit):Promise<OutputType>{
 const response=await fetch("/_api/inventory-anomalies",{...init,credentials:"include",headers:{"X-Shipping-Client":"1"},cache:"no-store"});
 const text=await response.text();
 if(response.status===401){window.dispatchEvent(new Event("shipping-session-expired"));throw new Error("登入已過期");}
 if(!response.ok)throw new Error(superjson.parse<{error?:string}>(text).error??"場次對應異常讀取失敗");
 return superjson.parse<OutputType>(text);
}