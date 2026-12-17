import { describe, expect, it } from "vitest";
import { getComparisonAbstractAttributionLabel, getComparisonAbstractSourceUrl, getComparisonBibliographicAttribution, getComparisonBibliographicValue, getPublishedAbstractFallback } from "@/components/StudyComparison";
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
describe("comparison bibliographic field attribution", () => {
  const pubmedReference = {
    provider: "PubMed" as const,
    identifierType: "pmid" as const,
    identifier: "123",
    recordUrl: "https://pubmed.ncbi.nlm.nih.gov/123/",
  };
  const crossrefReference = {
    provider: "Crossref" as const,
    identifierType: "doi" as const,
    identifier: "10.1000/test",
    recordUrl: "https://api.crossref.org/works/10.1000%2Ftest",
  };
  const attributed: Study = {
    pmid: "123",
    title: "Verified title",
    authors: ["Author AB"],
    journal: "J Test",
    journalFull: "Journal Test",
    year: "2024",
    volume: "1",
    issue: "2",
    pages: "3-4",
    doi: "10.1000/test",
    abstract: [],
    pubTypes: ["Journal Article"],
    sourceReferences: [pubmedReference, crossrefReference],
    fieldSources: {
      title: pubmedReference,
      authors: pubmedReference,
      journal: pubmedReference,
      journalFull: pubmedReference,
      year: pubmedReference,
      doi: crossrefReference,
      pubTypes: pubmedReference,
    },
  };

  it("returns the exact verified provider record for each displayed bibliographic field", () => {
    expect(getComparisonBibliographicAttribution(attributed, "title")).toEqual({
      provider: "PubMed", identifierType: "pmid", identifier: "123", url: pubmedReference.recordUrl,
    });
    expect(getComparisonBibliographicAttribution(attributed, "doi")).toEqual({
      provider: "Crossref", identifierType: "doi", identifier: "10.1000/test", url: crossrefReference.recordUrl,
    });
  });

  it("uses the full-journal field provenance when that is the displayed journal value", () => {
    expect(getComparisonBibliographicAttribution(attributed, "journal")?.identifier).toBe("123");
    const missingFullJournalSource: Study = {
      ...attributed,
      fieldSources: {
        title: pubmedReference,
        authors: pubmedReference,
        journal: pubmedReference,
        year: pubmedReference,
        doi: crossrefReference,
        pubTypes: pubmedReference,
      },
    };
    expect(getComparisonBibliographicAttribution(missingFullJournalSource, "journal")).toBeNull();
  });

  it("does not claim attribution when a field source is missing or belongs to another record", () => {
    expect(getComparisonBibliographicAttribution({ ...attributed, fieldSources: {} }, "title")).toBeNull();
    expect(getComparisonBibliographicAttribution({
      ...attributed,
      fieldSources: { ...attributed.fieldSources, title: { ...pubmedReference, identifier: "999", recordUrl: "https://pubmed.ncbi.nlm.nih.gov/999/" } },
    }, "title")).toBeNull();
  });

  it("withholds field attribution for conflicted or unresolved records", () => {
    expect(getComparisonBibliographicAttribution({ ...attributed, metadataConflicts: ["title"] }, "title")).toBeNull();
    expect(getComparisonBibliographicAttribution({ ...attributed, identityStatus: "unresolved" }, "title")).toBeNull();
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
