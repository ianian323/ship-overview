import superjson from "superjson";
export type OutputType={itemLines:number;totalAsns:number;autoAsns:number;reviewAsns:number;multiAsns:number;insufficientAsns:number;noInfoAsns:number;supplementAsns:number;manualLines:number;assignedLines:number;pendingLines:number;excludedLines:number;manualAsns:number};
export async function postArrivalReanalyze(init?:RequestInit):Promise<OutputType>{
 const response=await fetch("/_api/arrival-reanalyze",{...init,method:"POST",credentials:"include",headers:{"Content-Type":"application/json","X-Shipping-Client":"1"},body:"{}",cache:"no-store"});
 const text=await response.text();if(response.status===401){window.dispatchEvent(new Event("shipping-session-expired"));throw new Error("登入已過期");}
 const data=superjson.parse<any>(text);if(!response.ok)throw new Error(data?.error??"重新分析未完成");return data;
}