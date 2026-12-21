import { afterEach, describe, expect, it } from "vitest";
import type { Study } from "@/lib/pubmed";
import { clearGuestComparison, guestComparisonLimit, toggleGuestComparison, useGuestComparison } from "@/lib/guest-comparison";

function study(pmid: string): Study {
  return {
    pmid, title: `Study ${pmid}`, authors: [], journal: "", journalFull: "", year: "",
    volume: "", issue: "", pages: "", doi: "", abstract: [], pubTypes: [],
  };
}

describe("guest comparison", () => {
  afterEach(() => clearGuestComparison());

  it("keeps selections in memory and caps them at four", () => {
    for (let i = 1; i <= guestComparisonLimit + 1; i++) toggleGuestComparison(study(String(i)));
    expect(useGuestComparison().map((item) => item.pmid)).toEqual(["1", "2", "3", "4"]);
  });

  it("toggles an existing selection off", () => {
    toggleGuestComparison(study("10"));
    toggleGuestComparison(study("10"));
    expect(useGuestComparison()).toEqual([]);
  });

  it("clears selections on request", () => {
    toggleGuestComparison(study("20"));
    clearGuestComparison();
    expect(useGuestComparison()).toEqual([]);
  });
});
