import { describe, expect, it } from "vitest";
import type { Study } from "./pubmed";
import { mergeStudiesByIdentity } from "./pubmed";

function study(overrides: Partial<Study> = {}): Study {
  return {
    pmid: "",
    title: "Example study",
    authors: [],
    journal: "",
    journalFull: "",
    year: "",
    volume: "",
    issue: "",
    pages: "",
    doi: "",
    abstract: [],
    pubTypes: [],
    source: "Europe PMC",
    ...overrides,
  };
}

describe("mergeStudiesByIdentity", () => {
  it("does not merge distinct PMIDs that share a conflicting DOI", () => {
    const first = study({ pmid: "111111", doi: "10.1000/shared", title: "First PMID", source: "PubMed" });
    const second = study({ pmid: "222222", doi: "10.1000/shared", title: "Second PMID", source: "PubMed" });

    const result = mergeStudiesByIdentity([first, second]);

    expect(result).toHaveLength(2);
    expect(result.map((item) => item.pmid)).toEqual(["111111", "222222"]);
    expect(result.map((item) => item.title)).toEqual(["First PMID", "Second PMID"]);
  });

  it("does not let a PMID-less DOI record bridge two conflicting PMID identities", () => {
    const first = study({ pmid: "111111", doi: "10.1000/shared", title: "First PMID", source: "PubMed" });
    const bridge = study({ pmid: "", doi: "10.1000/shared", title: "Bridge metadata" });
    const second = study({ pmid: "222222", doi: "10.1000/shared", title: "Second PMID", source: "PubMed" });

    const result = mergeStudiesByIdentity([first, bridge, second]);

    // The bridge has no PMID, so its DOI is ambiguous and it must remain
    // separate rather than being attached to either conflicting PMID group.
    expect(result).toHaveLength(3);
    expect(result.map((item) => item.pmid)).toEqual(["111111", "", "222222"]);
    expect(result.some((item) => item.title === "Bridge metadata")).toBe(true);
  });

  it("merges matching PMID records and preserves PubMed as preferred metadata", () => {
    const pubmed = study({ pmid: "333333", doi: "10.1000/match", title: "PubMed title", source: "PubMed" });
    const europe = study({ pmid: "333333", doi: "10.1000/match", title: "Europe PMC title", source: "Europe PMC" });

    const result = mergeStudiesByIdentity([europe, pubmed]);

    expect(result).toHaveLength(1);
    expect(result[0].pmid).toBe("333333");
    expect(result[0].title).toBe("PubMed title");
  });

  it("merges records that share a DOI when neither asserts a conflicting PMID", () => {
    const first = study({ doi: "10.1000/same", title: "First metadata" });
    const second = study({ doi: "https://doi.org/10.1000/same", title: "Second metadata", authors: ["A Researcher"] });

    const result = mergeStudiesByIdentity([first, second]);

    expect(result).toHaveLength(1);
    expect(result[0].authors).toEqual(["A Researcher"]);
  });
});
