import { CompanyArrivalMetrics } from "./CompanyArrivalMetrics";
import type { ArrivalLine } from "../endpoints/company-arrivals_POST.schema";

const row=(asnNumber:string,lineIndex:number,expected:number|null,received:number,session:string|null=null):ArrivalLine=>({asnNumber,lineIndex,sku:"SKU",name:null,expected,received,putaway:0,outstanding:expected===null?null:Math.max(expected-received,0),state:CompanyArrivalMetrics.state(expected,received),arrivalTime:null,lastSeenAt:"2026-11-10T00:00:00Z",session,possibleCorrection:false});
describe("company arrival metrics",()=>{
  it("counts each inbound line, including reused SKU and unassigned sessions",()=>{
    const s=CompanyArrivalMetrics.summarize([row("A1",0,10,12),row("A2",0,10,2),row("A2",1,0,3)]);
    expect(s.asns).toBe(2);expect(s.lines).toBe(3);expect(s.expected).toBe(20);
    expect(s.received).toBe(17);expect(s.receivedForRate).toBe(12);expect(s.outstanding).toBe(8);
    expect(s.rate).toBe(.6);expect(s.complete).toBe(1);expect(s.over).toBe(1);expect(s.partial).toBe(1);
    expect(s.invalidExpected).toBe(1);expect(s.unassigned).toBe(3);expect(s.incompleteAsns).toBe(1);
  });
  it("never treats an unknown expected quantity as complete",()=>{
    expect(CompanyArrivalMetrics.state(null,0)).toBe("no_expected");
    expect(CompanyArrivalMetrics.state(0,1)).toBe("no_expected");
  });
});