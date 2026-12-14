import { describe, expect, it } from "vitest";
import { areAllSearchProvidersUnavailable, getCrossrefEnrichmentStatus, getSearchProviderStatusLabel, getProviderResponseStatus, hasIncompleteSearchProvider, providerHasMoreResults, type SearchProviderStatus } from "@/lib/search-status";

const healthy: SearchProviderStatus = {
  pubmed: "ok",
  europePmc: "ok",
  openAlex: "ok",
  crossrefSearch: "ok",
};

describe("Crossref enrichment availability", () => {
  it("does not call enrichment unavailable when no DOI candidates exist", () => {
    expect(getCrossrefEnrichmentStatus(0, 0)).toBe("not-needed");
  });
  it("reports an outage when all attempted DOI lookups fail", () => {
    expect(getCrossrefEnrichmentStatus(0, 4)).toBe("unavailable");
  });
  it("reports partial success only when some DOI lookups succeed", () => {
    expect(getCrossrefEnrichmentStatus(2, 4)).toBe("partial");
  });
  it("reports partial enrichment when only the capped subset of DOI candidates was attempted", () => {
    expect(getCrossrefEnrichmentStatus(10, 10, 24)).toBe("partial");
  });
  it("reports complete enrichment when all candidates fit within the cap and succeed", () => {
    expect(getCrossrefEnrichmentStatus(10, 10, 10)).toBe("ok");
  });
  it("reports complete success when every attempted DOI lookup succeeds", () => {
    expect(getCrossrefEnrichmentStatus(4, 4)).toBe("ok");
  });
  it("reports a successful verified lookup even when it adds no new metadata", () => {
    expect(getCrossrefEnrichmentStatus(1, 1)).toBe("ok");
  });
});

describe("provider response completeness", () => {
  it("marks an unavailable provider as an error", () => {
    expect(getProviderResponseStatus(false, 0, 0, 50, 100)).toBe("error");
  });
  it("marks missing records from a reported result window as partial", () => {
    expect(getProviderResponseStatus(true, 10, 7, 10, 100)).toBe("partial");
  });
  it("marks a full provider window as available", () => {
    expect(getProviderResponseStatus(true, 25, 25, 500, 25)).toBe("ok");
  });
  it("marks rejected raw records as partial even when the provider filled its page", () => {
    expect(getProviderResponseStatus(true, 25, 22, 100, 25)).toBe("partial");
  });
  it("does not treat a short final page as partial when it matches the reported total", () => {
    expect(getProviderResponseStatus(true, 7, 7, 7, 25)).toBe("ok");
  });
  it("keeps a successful zero-result response as available", () => {
    expect(getProviderResponseStatus(true, 0, 0, 0, 100)).toBe("ok");
  });
});

describe("provider result-window boundaries", () => {
  it("reports more results only when the provider total exceeds raw records fetched", () => {
    expect(providerHasMoreResults(101, 100)).toBe(true);
    expect(providerHasMoreResults(100, 100)).toBe(false);
    expect(providerHasMoreResults(7, 7)).toBe(false);
    expect(providerHasMoreResults(0, 0)).toBe(false);
  });
  it("does not mistake rejected records for unfetched records", () => {
    const fetchedRecords = 100;
    const acceptedRecords = 90;
    const reportedTotal = 100;
    expect(acceptedRecords).toBeLessThan(fetchedRecords);
    expect(providerHasMoreResults(reportedTotal, fetchedRecords)).toBe(false);
    expect(getProviderResponseStatus(true, fetchedRecords, acceptedRecords, reportedTotal, 100)).toBe("partial");
  });
  it("does not treat missing PubMed detail records as additional search matches", () => {
    const requestedIds = 100;
    const returnedDetails = 92;
    const reportedTotal = 100;
    expect(returnedDetails).toBeLessThan(requestedIds);
    expect(providerHasMoreResults(reportedTotal, requestedIds)).toBe(false);
  });
  it("still reports an incomplete raw window when records remain beyond the fetch limit", () => {
    const fetchedRecords = 100;
    const reportedTotal = 140;
    expect(providerHasMoreResults(reportedTotal, fetchedRecords)).toBe(true);
  });
});

describe("search provider status labels", () => {
  it("labels partial responses as partial instead of unavailable", () => {
    expect(getSearchProviderStatusLabel("partial", 18)).toBe("Partial · 18 results");
  });
  it("labels failed providers as unavailable", () => {
    expect(getSearchProviderStatusLabel("error", 0)).toBe("Unavailable");
  });
  it("preserves successful zero-result responses as connected", () => {
    expect(getSearchProviderStatusLabel("ok", 0)).toBe("Connected · 0 results");
  });
});

describe("search provider availability", () => {
  it("reports an outage only when every search provider is unavailable", () => {
    expect(areAllSearchProvidersUnavailable({
      pubmed: "error", europePmc: "error", openAlex: "error", crossrefSearch: "error",
    })).toBe(true);
  });
  it("does not mistake a partial provider outage for a total outage", () => {
    expect(areAllSearchProvidersUnavailable({
      ...healthy, europePmc: "error", openAlex: "error", crossrefSearch: "error",
    })).toBe(false);
  });
  it("does not mistake successful zero-result responses for provider outages", () => {
    expect(areAllSearchProvidersUnavailable(healthy)).toBe(false);
  });
  it("flags partial retrieval even when the provider has zero accepted records", () => {
    expect(hasIncompleteSearchProvider({
      pubmed: "partial", europePmc: "error", openAlex: "error", crossrefSearch: "error",
    })).toBe(true);
  });
  it("does not flag complete zero-result responses as incomplete", () => {
    expect(hasIncompleteSearchProvider(healthy)).toBe(false);
  });
  it("flags provider failures when another provider completed with zero results", () => {
    expect(hasIncompleteSearchProvider({
      pubmed: "error", europePmc: "ok", openAlex: "error", crossrefSearch: "error",
    })).toBe(true);
  });
});
