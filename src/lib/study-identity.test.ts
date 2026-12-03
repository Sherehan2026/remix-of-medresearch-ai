import { describe, expect, it } from "vitest";
import type { Study } from "./pubmed";
import { mergeStudies, studyIdentity } from "./study-identity";

const makeStudy = (overrides: Partial<Study> = {}): Study => ({
  pmid: "", title: "Example study", authors: ["Author A"], journal: "Journal", journalFull: "Journal",
  year: "2025", volume: "", issue: "", pages: "", doi: "", abstract: [], pubTypes: [],
  source: "Europe PMC", sourceId: "123", url: "https://europepmc.org/article/MED/123", sourceDatabases: ["Europe PMC"],
  ...overrides,
});

describe("multi-source study identity", () => {
  it("prefers PMID when available", () => {
    expect(studyIdentity(makeStudy({ pmid: "12345", doi: "10.1000/example" }))).toBe("pmid:12345");
  });
  it("uses normalized DOI when PMID is absent", () => {
    expect(studyIdentity(makeStudy({ doi: "10.1000/ABC" }))).toBe("doi:10.1000/abc");
  });
  it("falls back to a source-native identifier without inventing PMID", () => {
    const study = makeStudy();
    expect(studyIdentity(study)).toBe("Europe PMC:123");
    expect(study.pmid).toBe("");
  });
  it("normalizes DOI URLs as the same DOI", () => {
    expect(studyIdentity(makeStudy({ doi: "https://doi.org/10.1000/ABC" }))).toBe("doi:10.1000/abc");
  });
  it("deduplicates cross-source records by DOI when one source lacks PMID", () => {
    const europe = makeStudy({ doi: "10.1000/example", pmid: "", source: "Europe PMC", sourceId: "PMC:1" });
    const pubmed = makeStudy({ doi: "https://doi.org/10.1000/example", pmid: "12345", source: "PubMed", sourceId: "12345", sourceDatabases: ["PubMed"] });
    const result = mergeStudies([europe, pubmed]);
    expect(result).toHaveLength(1);
    expect(result[0].pmid).toBe("12345");
    expect(result[0].sourceDatabases).toEqual(expect.arrayContaining(["Europe PMC", "PubMed"]));
    expect(result[0].sourceDatabases).toHaveLength(2);
  });
  it("deduplicates records by preserved source-native identifiers when PMID and DOI are absent", () => {
    const first = makeStudy({ pmid: "", doi: "", source: "Europe PMC", sourceId: "MED:77", sourceIdentifiers: [{ source: "MED", id: "77" }] });
    const second = makeStudy({ pmid: "", doi: "", source: "Europe PMC", sourceId: "MED:77-alt", sourceIdentifiers: [{ source: "MED", id: "77" }] });
    const result = mergeStudies([first, second]);
    expect(result).toHaveLength(1);
    expect(result[0].sourceIdentifiers).toEqual(expect.arrayContaining([{ source: "MED", id: "77" }]));
  });
  it("deduplicates PubMed and Europe PMC records by PMID and preserves provenance", () => {
    const pubmed = makeStudy({ pmid: "12345", source: "PubMed", sourceId: "12345", sourceDatabases: ["PubMed"], title: "PubMed title" });
    const europe = makeStudy({ pmid: "12345", source: "Europe PMC", sourceId: "MED:12345", sourceDatabases: ["Europe PMC"], title: "Europe title" });
    const result = mergeStudies([europe, pubmed]);
    expect(result).toHaveLength(1);
    expect(result[0].title).toBe("PubMed title");
    expect(result[0].sourceDatabases).toEqual(expect.arrayContaining(["Europe PMC", "PubMed"]));
    expect(result[0].sourceDatabases).toHaveLength(2);
    expect(result[0].sourceIdentifiers).toEqual(expect.arrayContaining([
      { source: "Europe PMC", id: "MED:12345" },
      { source: "PubMed", id: "12345" },
    ]));
  });
});
