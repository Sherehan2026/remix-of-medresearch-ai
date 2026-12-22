import { act, cleanup, renderHook } from "@testing-library/react";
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
  afterEach(() => {
    cleanup();
    clearGuestComparison();
  });

  it("keeps selections in memory and caps them at four", () => {
    const { result } = renderHook(() => useGuestComparison());
    act(() => {
      for (let i = 1; i <= guestComparisonLimit + 1; i++) toggleGuestComparison(study(String(i)));
    });
    expect(result.current.map((item) => item.pmid)).toEqual(["1", "2", "3", "4"]);
  });

  it("toggles an existing selection off", () => {
    const { result } = renderHook(() => useGuestComparison());
    act(() => {
      toggleGuestComparison(study("10"));
      toggleGuestComparison(study("10"));
    });
    expect(result.current).toEqual([]);
  });

  it("clears selections on request", () => {
    const { result } = renderHook(() => useGuestComparison());
    act(() => toggleGuestComparison(study("20")));
    expect(result.current.map((item) => item.pmid)).toEqual(["20"]);
    act(() => clearGuestComparison());
    expect(result.current).toEqual([]);
  });
});
