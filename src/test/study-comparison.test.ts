import { describe, expect, it } from "vitest";
import { getComparisonAbstractAttributionLabel, getComparisonAbstractSourceUrl, getComparisonBibliographicValue, getPublishedAbstractFallback } from "@/components/StudyComparison";
import type { Study } from "@/lib/pubmed";

describe("comparison bibliographic conflict guards", () => {
  const base: Study = { pmid: "123", title: "Verified title", authors: ["Author AB"], journal: "J Test", journalFull: "Journal Test", year: "2024", volume: "1", issue: "2", pages: "3-4", doi: "10.1000/test", abstract: [], pubTypes: ["Journal Article"] };
  it("withholds every conflicted bibliographic field", () => {
    const study: Study = { ...base, metadataConflicts: ["title", "authors", "journal", "journalFull", "year", "doi", "pubTypes"] };
    for (const field of ["title", "authors", "journal", "year", "doi", "pubTypes"] as const) expect(getComparisonBibliographicValue(study, field)).toBe("");
  });
  it("keeps non-conflicted metadata available", () => {
    expect(getComparisonBibliographicValue(base, "title")).toBe("Verified title");
    expect(getComparisonBibliographicValue(base, "journal")).toBe("Journal Test");
    expect(getComparisonBibliographicValue(base, "doi")).toBe("10.1000/test");
  });
});
describe("published abstract fallback labels", () => {
  it("never treats a Background paragraph as the research objective", () => {
    const abstract = [
      { label: "BACKGROUND", text: "Clinical context only." },
      { label: "METHODS", text: "Methods text." },
    ];
    expect(getPublishedAbstractFallback(abstract, "objective")).toBeNull();
  });

  it("uses only explicitly labelled Objective, Purpose or Aim paragraphs", () => {
    const abstract = [
      { label: "BACKGROUND", text: "Context." },
      { label: "PURPOSE", text: "To evaluate the intervention." },
    ];
    expect(getPublishedAbstractFallback(abstract, "objective")).toEqual({
      label: "PURPOSE",
      text: "To evaluate the intervention.",
    });
  });

  it("returns Results as a published abstract excerpt, not an AI extraction", () => {
    const abstract = [{ label: "RESULTS", text: "The primary outcome improved." }];
    expect(getPublishedAbstractFallback(abstract, "findings")).toEqual({
      label: "RESULTS",
      text: "The primary outcome improved.",
    });
  });

  it("does not substitute unrelated abstract sections for findings", () => {
    const abstract = [{ label: "CONCLUSION", text: "A conclusion." }];
    expect(getPublishedAbstractFallback(abstract, "findings")).toBeNull();
  });
});


describe("comparison abstract source provenance", () => {
  const baseStudy: Study = {
    pmid: "123",
    title: "A verified study",
    authors: [],
    journal: "",
    journalFull: "",
    year: "",
    volume: "",
    issue: "",
    pages: "",
    doi: "",
    abstract: [{ label: "RESULTS", text: "Retrieved abstract text." }],
    pubTypes: [],
    source: "PubMed",
    sourceReferences: [{
      provider: "PubMed",
      identifierType: "pmid",
      identifier: "123",
      recordUrl: "https://pubmed.ncbi.nlm.nih.gov/123/",
    }],
    abstractSource: {
      provider: "PubMed",
      identifierType: "pmid",
      identifier: "123",
      recordUrl: "https://pubmed.ncbi.nlm.nih.gov/123/",
    },
  };

  it("returns the abstract URL only when it matches the study's verified source reference", () => {
    expect(getComparisonAbstractSourceUrl(baseStudy)).toBe("https://pubmed.ncbi.nlm.nih.gov/123/");
  });

  it("does not expose a valid-looking abstract URL belonging to a different record", () => {
    const mismatched: Study = {
      ...baseStudy,
      abstractSource: {
        provider: "PubMed",
        identifierType: "pmid",
        identifier: "999",
        recordUrl: "https://pubmed.ncbi.nlm.nih.gov/999/",
      },
    };
    expect(getComparisonAbstractSourceUrl(mismatched)).toBe("");
  });

  it("does not expose abstract provenance for unresolved identities", () => {
    expect(getComparisonAbstractSourceUrl({ ...baseStudy, identityStatus: "unresolved" })).toBe("");
  });
});

describe("comparison abstract attribution labels", () => {
  const attributedStudy: Study = {
    pmid: "123", title: "A study", authors: [], journal: "", journalFull: "", year: "",
    volume: "", issue: "", pages: "", doi: "", abstract: [{ label: "RESULTS", text: "Result." }], pubTypes: [],
    source: "PubMed",
    sourceReferences: [{ provider: "PubMed", identifierType: "pmid", identifier: "123", recordUrl: "https://pubmed.ncbi.nlm.nih.gov/123/" }],
    abstractSource: { provider: "PubMed", identifierType: "pmid", identifier: "123", recordUrl: "https://pubmed.ncbi.nlm.nih.gov/123/" },
  };

  it("identifies the recorded source and verified link for an attributed abstract", () => {
    expect(getComparisonAbstractAttributionLabel(attributedStudy)).toBe("Abstract text · PubMed record 123 · source link verified");
  });

  it("does not call unattributed abstract text a published abstract", () => {
    const { abstractSource: _abstractSource, ...unattributedStudy } = attributedStudy;
    expect(getComparisonAbstractAttributionLabel(unattributedStudy))
      .toBe("Abstract text · source attribution unavailable");
  });

  it("withholds attribution for unresolved publication identities", () => {
    expect(getComparisonAbstractAttributionLabel({ ...attributedStudy, identityStatus: "unresolved" }))
      .toBe("Abstract text · source attribution unavailable");
  });
});
