import { describe, expect, it } from "vitest";
import { areAllSearchProvidersUnavailable, type SearchProviderStatus } from "@/lib/search-status";

const healthy: SearchProviderStatus = {
  pubmed: "ok",
  europePmc: "ok",
  openAlex: "ok",
  crossrefSearch: "ok",
};

describe("search provider availability", () => {
  it("reports an outage only when every search provider is unavailable", () => {
    expect(areAllSearchProvidersUnavailable({
      pubmed: "error",
      europePmc: "error",
      openAlex: "error",
      crossrefSearch: "error",
    })).toBe(true);
  });

  it("does not mistake a partial provider outage for a total outage", () => {
    expect(areAllSearchProvidersUnavailable({
      ...healthy,
      europePmc: "error",
      openAlex: "error",
      crossrefSearch: "error",
    })).toBe(false);
  });

  it("does not mistake successful zero-result responses for provider outages", () => {
    expect(areAllSearchProvidersUnavailable(healthy)).toBe(false);
  });
});
