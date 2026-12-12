import { describe, expect, it } from "vitest";
import { getComparisonAbstractSourceUrl, getPublishedAbstractFallback } from "@/components/StudyComparison";
import type { Study } from "@/lib/pubmed";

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
