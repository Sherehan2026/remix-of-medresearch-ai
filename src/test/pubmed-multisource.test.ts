import { afterEach, describe, expect, it, vi } from "vitest";
import { applyCrossrefWorkMetadata, interleaveStudiesBySource, mapEuropePmcRecord, normalizeCrossrefSearchResponse, normalizeEuropePmcSearchResponse, normalizeOpenAlexSearchResponse, normalizePubMedSearchResponse, searchStudies, verifiedSourceRecordUrl, verifiedStudyFieldSourceUrl, type Study } from "@/lib/pubmed";

function study(id: string, source: NonNullable<Study["source"]>): Study {
  return {
    pmid: id, title: id, authors: [], journal: "", journalFull: "", year: "",
    volume: "", issue: "", pages: "", doi: "", abstract: [], pubTypes: [], source,
  };
}

describe("PubMed ESearch response validation", () => {
  it("accepts a valid response and filters malformed PMID values", () => {
    expect(normalizePubMedSearchResponse({
      esearchresult: { idlist: ["123", "0", "bad", 456, "789"], count: "12" },
    })).toEqual({ ids: ["123", "789"], total: 12, fetchedCount: 5, rejectedCount: 3 });
  });

  it("rejects a total smaller than the returned identifier page", () => {
    expect(() => normalizePubMedSearchResponse({
      esearchresult: { idlist: ["123", "456"], count: "1" },
    })).toThrow("PubMed returned an inconsistent identifier list or result count.");
  });

  it("rejects duplicate valid identifiers even when the reported total is large enough", () => {
    expect(() => normalizePubMedSearchResponse({
      esearchresult: { idlist: ["123", "123"], count: "2" },
    })).toThrow("PubMed returned an inconsistent identifier list or result count.");
  });

  it("compares the total with valid identifiers after filtering malformed values", () => {
    expect(normalizePubMedSearchResponse({
      esearchresult: { idlist: ["123", "bad", 456], count: "1" },
    })).toEqual({ ids: ["123"], total: 1, fetchedCount: 3, rejectedCount: 2 });
  });

  it("accepts a numeric non-negative result count", () => {
    expect(normalizePubMedSearchResponse({
      esearchresult: { idlist: [], count: 0 },
    })).toEqual({ ids: [], total: 0, fetchedCount: 0, rejectedCount: 0 });
  });

  it.each([
    null,
    [],
    {},
    { esearchresult: null },
    { esearchresult: { count: "0" } },
    { esearchresult: { idlist: [], count: "not-a-number" } },
    { esearchresult: { idlist: [], count: -1 } },
    { esearchresult: { idlist: [], count: 1.5 } },
  ])("rejects malformed search payloads: %j", (payload) => {
    expect(() => normalizePubMedSearchResponse(payload)).toThrow();
  });
});


describe("PubMed malformed identifier accounting", () => {
  it("marks filtered identifiers as partial without inventing another result page", async () => {
    const fetchMock = vi.fn<typeof fetch>((input) => {
      const url = String(input);
      if (url.includes("esearch.fcgi")) {
        return Promise.resolve(new Response(JSON.stringify({
          esearchresult: { idlist: ["malformed-id"], count: "1" },
        }), { status: 200, headers: { "Content-Type": "application/json" } }));
      }
      if (url.includes("ebi.ac.uk/europepmc")) {
        return Promise.resolve(new Response(JSON.stringify({ resultList: { result: [] }, hitCount: 0 }), { status: 200 }));
      }
      if (url.includes("api.openalex.org")) {
        return Promise.resolve(new Response(JSON.stringify({ results: [], meta: { count: 0 } }), { status: 200 }));
      }
      if (url.includes("api.crossref.org")) {
        return Promise.resolve(new Response(JSON.stringify({ message: { items: [], "total-results": 0 } }), { status: 200 }));
      }
      throw new Error("Unexpected provider URL: " + url);
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await searchStudies("malformed identifier", 0, 10);

    expect(result.sourceStatus.pubmed).toBe("partial");
    expect(result.sourceErrors?.pubmed).toContain("1 malformed identifier");
    expect(result.sourceDiagnostics.pubmed).toMatchObject({
      fetchedIds: 1, requestedIds: 0, rejectedIds: 1, returnedDetails: 0, missingDetails: 0,
    });
    expect(result.windowTruncated).toBe(false);
    expect(result.hasNextPage).toBe(false);
    expect(result.studies).toHaveLength(0);
  });
});

describe("external provider search response validation", () => {
  it("accepts structurally valid Europe PMC responses", () => {
    expect(normalizeEuropePmcSearchResponse({ resultList: { result: [{ title: "T" }] }, hitCount: 1 }))
      .toEqual({ records: [{ title: "T" }], total: 1 });
  });
  it.each([
    null,
    {},
    { resultList: {} },
    { resultList: { result: "not-an-array" }, hitCount: 1 },
    { resultList: { result: [null] }, hitCount: 1 },
    { resultList: { result: [] }, hitCount: -1 },
  ])("rejects malformed Europe PMC responses: %j", (payload) => {
    expect(() => normalizeEuropePmcSearchResponse(payload)).toThrow();
  });

  it("accepts structurally valid OpenAlex responses", () => {
    expect(normalizeOpenAlexSearchResponse({ results: [{ id: "https://openalex.org/W1" }], meta: { count: 1 } }))
      .toEqual({ records: [{ id: "https://openalex.org/W1" }], total: 1 });
  });
  it.each([
    null,
    {},
    { results: "not-an-array", meta: { count: 0 } },