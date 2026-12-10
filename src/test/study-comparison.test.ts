import { describe, expect, it } from "vitest";
import { getPublishedAbstractFallback, hasVerifiablePublishedAbstract } from "@/components/StudyComparison";
import type { Study } from "@/lib/pubmed";

const savedStudy = (overrides: Partial<Study> = {}): Study => ({
  pmid: "123", title: "Study title", authors: [], journal: "Journal", journalFull: "Journal",
  year: "2024", volume: "", issue: "", pages: "", doi: "", abstract: [{ label: "RESULTS", text: "A result." }],
  pubTypes: [], source: "PubMed", ...overrides,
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


describe("saved abstract source verification", () => {
  it("does not treat legacy saved abstract text without source attribution as a published abstract", () => {
    expect(hasVerifiablePublishedAbstract(savedStudy())).toBe(false);
  });

  it("requires an HTTPS provider record URL that matches the abstract source identifier", () => {
    const sourceReferences = [{ provider: "PubMed" as const, identifierType: "pmid" as const, identifier: "123", recordUrl: "https://pubmed.ncbi.nlm.nih.gov/123/" }];
    expect(hasVerifiablePublishedAbstract(savedStudy({
      abstractSource: sourceReferences[0]!,
      sourceReferences,
    }))).toBe(true);
    expect(hasVerifiablePublishedAbstract(savedStudy({
      abstractSource: sourceReferences[0]!,
      sourceReferences: [],
    }))).toBe(false);
    expect(hasVerifiablePublishedAbstract(savedStudy({
      abstractSource: sourceReferences[0]!,
      sourceReferences: [{ ...sourceReferences[0]!, identifier: "456", recordUrl: "https://pubmed.ncbi.nlm.nih.gov/456/" }],
    }))).toBe(false);
    expect(hasVerifiablePublishedAbstract(savedStudy({
      abstractSource: { ...sourceReferences[0]!, recordUrl: "https://example.org/123" },
      sourceReferences: [{ ...sourceReferences[0]!, recordUrl: "https://example.org/123" }],
    }))).toBe(false);
    expect(hasVerifiablePublishedAbstract(savedStudy({
      abstractSource: { ...sourceReferences[0]!, identifier: "999" },
      sourceReferences,
    }))).toBe(false);
  });

  it("does not call empty abstract text a verified published abstract", () => {
    const sourceReferences = [{ provider: "PubMed" as const, identifierType: "pmid" as const, identifier: "123", recordUrl: "https://pubmed.ncbi.nlm.nih.gov/123/" }];
    expect(hasVerifiablePublishedAbstract(savedStudy({
      abstract: [],
      abstractSource: sourceReferences[0]!,
      sourceReferences,
    }))).toBe(false);
  });
});
