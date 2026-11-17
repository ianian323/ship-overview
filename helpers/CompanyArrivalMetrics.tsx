import type { ArrivalLine, Summary } from "../endpoints/company-arrivals_POST.schema";

export namespace CompanyArrivalMetrics {
  export function summarize(rows: ArrivalLine[]): Summary {
    const asns = new Set<string>(), incomplete = new Set<string>(), corrections = new Set<string>();
    const result: Summary = { asns: 0, lines: rows.length, expected: 0, received: 0, receivedForRate: 0, outstanding: 0, putaway: 0, rate: null, complete: 0, partial: 0, notArrived: 0, over: 0, invalidExpected: 0, unassigned: 0, incompleteAsns: 0, possibleCorrections: 0, missingArrivalTime: 0 };
    for (const row of rows) {
      asns.add(row.asnNumber);
      if (row.possibleCorrection) corrections.add(row.asnNumber);
      if (!row.arrivalTime) result.missingArrivalTime++;
      if (!row.session) result.unassigned++;
      result.received += row.received;
      result.putaway += row.putaway;
      if (row.expected === null || row.expected <= 0) { result.invalidExpected++; continue; }
      result.expected += row.expected;
      result.receivedForRate += Math.min(Math.max(row.received, 0), row.expected);
      result.outstanding += Math.max(row.expected - row.received, 0);
      if (row.received <= 0) result.notArrived++;
      else if (row.received < row.expected) result.partial++;
      else { result.complete++; if (row.received > row.expected) result.over++; }
      if (row.received < row.expected) incomplete.add(row.asnNumber);
    }
    result.asns = asns.size;
    result.incompleteAsns = incomplete.size;
    result.possibleCorrections = corrections.size;
    result.rate = result.expected > 0 ? result.receivedForRate / result.expected : null;
    return result;
  }
  export function state(expected: number | null, received: number): ArrivalLine["state"] {
    return expected === null || expected <= 0 ? "no_expected" : received <= 0 ? "not_arrived" : received < expected ? "partial" : received > expected ? "over" : "complete";
  }
}