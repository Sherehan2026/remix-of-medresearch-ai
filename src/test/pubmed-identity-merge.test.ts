import { describe, expect, it } from "vitest";
import { mergeStudiesByIdentity, type Study } from "@/lib/pubmed";

function record(pmid: string, doi = "", source: NonNullable<Study["source"]> = "PubMed"): Study {
  return {
    pmid, doi, title: pmid, authors: [], journal: "", journalFull: "", year: "",
    volume: "", issue: "", pages: "", abstract: [], pubTypes: [], source,
    metadataSources: [source],
  };
}

describe("publication identity merging", () => {
  it("merges a PMID record and DOI record when a later record bridges both identifiers", () => {
    const merged = mergeStudiesByIdentity([
      record("123", "", "PubMed"),
      record("DOI:10.1000/example", "10.1000/example", "Crossref"),
      record("123", "10.1000/example", "Europe PMC"),
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0].pmid).toBe("123");
    expect(merged[0].doi).toBe("10.1000/example");
    expect(merged[0].metadataSources).toEqual(expect.arrayContaining(["PubMed", "Crossref", "Europe PMC"]));
  });

  it("merges DOI URL variants case-insensitively", () => {
    const merged = mergeStudiesByIdentity([
      record("DOI:10.1000/ABC", "https://doi.org/10.1000/ABC", "Crossref"),
      record("DOI:10.1000/abc", "10.1000/abc", "OpenAlex"),
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0].metadataSources).toEqual(expect.arrayContaining(["Crossref", "OpenAlex"]));
  });

  it("preserves records with distinct verified identifiers", () => {
    const merged = mergeStudiesByIdentity([
      record("111", "10.1000/one"),
      record("222", "10.1000/two", "OpenAlex"),
    ]);
    expect(merged).toHaveLength(2);
  });
});
