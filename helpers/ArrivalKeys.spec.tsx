import { ArrivalKeys } from "./ArrivalKeys";
describe("入庫單備註場次辨識",()=>{
 const ref="2026-10-20";
 it("以直播主與單一日期辨識明確場次",()=>{
  expect(ArrivalKeys.analyzeNote("晴晴1006-清雅水晶",ref).classification).toBe("single");
  expect(ArrivalKeys.fromNote("星星1017",ref)).toEqual({host:"星星",date:"2026-10-17"});
  expect(ArrivalKeys.fromNote("晴 0902 場次補入",ref)).toEqual({host:"晴晴",date:"2026-09-02"});
  expect(ArrivalKeys.fromNote("星1008補寄",ref)).toEqual({host:"星星",date:"2026-10-08"});
 });
 it("代播文字不改變主要直播主",()=>{
  const parsed=ArrivalKeys.analyzeNote("晴晴 1018場次 (星星代播)",ref);
  expect(parsed.hosts).toEqual(["晴晴"]);expect(parsed.primaryDate).toBe("2026-10-18");
 });
 it("同張單的多日期全部保留",()=>{
  expect(ArrivalKeys.analyzeNote("晴晴0929+0930-泰國佛牌",ref).dates).toEqual(["2026-09-29","2026-09-30"]);
  expect(ArrivalKeys.analyzeNote("星星1004、1010共1箱",ref).classification).toBe("multiple");
 });
 it("只有日期時保留線索但不猜直播主",()=>{
  const parsed=ArrivalKeys.analyzeNote("0904場次補入庫",ref);
  expect(parsed.primaryDate).toBe("2026-09-04");expect(parsed.primaryHost).toBeNull();expect(parsed.classification).toBe("insufficient");
 });
 it("場次識別碼必須符合已確認的完整格式",()=>{
  expect(ArrivalKeys.fromNote("Z260801-3",ref)).toEqual({host:"晴晴",date:"2026-08-01"});
  expect(ArrivalKeys.fromNote("PA260101-10000003",ref)).toBeNull();
  expect(ArrivalKeys.analyzeNote("床墊補入",ref).classification).toBe("insufficient");
  expect(ArrivalKeys.analyzeNote(null,ref).classification).toBe("none");
 });
 it("無年份日期依入庫參考時間選擇最近年度",()=>{
  expect(ArrivalKeys.fromNote("晴晴1230","2026-01-05")).toEqual({host:"晴晴",date:"2025-12-30"});
 });
 it("SKU 與品名只保留為輔助線索",()=>{
  expect(ArrivalKeys.of("Z261002-11",null,ref)).toEqual({host:"晴晴",date:"2026-10-02"});
  expect(ArrivalKeys.of("6975673703258","09/03 晴 013 零氟系列",ref)).toEqual({host:"晴晴",date:"2026-09-03"});
 });
});