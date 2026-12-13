import { describe, expect, it } from "vitest";
import { verifiedSourceRecordUrl, verifiedStudyAbstractSourceUrl, verifiedStudyDoiUrl, verifiedStudyFieldSourceUrl, verifiedStudyPrimarySourceUrl, type SourceReference, type Study } from "@/lib/pubmed";

describe("verified source record URLs", () => {
  it("accepts an exact PubMed PMID record URL", () => {
    const ref: SourceReference = {
      provider: "PubMed", identifierType: "pmid", identifier: "123456",
      recordUrl: "https://pubmed.ncbi.nlm.nih.gov/123456/",
    };
    expect(verifiedSourceRecordUrl(ref)).toBe(ref.recordUrl);
  });

  it("rejects PubMed URLs whose record identifier does not match", () => {
    expect(verifiedSourceRecordUrl({
      provider: "PubMed", identifierType: "pmid", identifier: "123456",
      recordUrl: "https://pubmed.ncbi.nlm.nih.gov/654321/",
    })).toBe("");
  });

  it("accepts matching Europe PMC MED and PMCID records", () => {
    const med: SourceReference = {
      provider: "Europe PMC", identifierType: "europepmc", identifier: "MED:123",
      recordUrl: "https://europepmc.org/article/MED/123",
    };
    const pmc: SourceReference = {
      provider: "Europe PMC", identifierType: "pmcid", identifier: "PMC7654321",
      recordUrl: "https://europepmc.org/article/PMC/PMC7654321",
    };
    expect(verifiedSourceRecordUrl(med)).toBe(med.recordUrl);
    expect(verifiedSourceRecordUrl(pmc)).toBe(pmc.recordUrl);
    expect(verifiedSourceRecordUrl({ ...med, recordUrl: "https://europepmc.org/article/MED/999" })).toBe("");
  });

  it("accepts Crossref API record URLs only for the exact DOI, not DOI resolver URLs", () => {
    const doi: SourceReference = {
      provider: "Crossref", identifierType: "doi", identifier: "10.1000/example",
      recordUrl: "https://doi.org/10.1000/example",
    };
    expect(verifiedSourceRecordUrl(doi)).toBe("");
    expect(verifiedSourceRecordUrl({
      ...doi, recordUrl: "https://api.crossref.org/works/10.1000/example",
    })).toBe("https://api.crossref.org/works/10.1000/example");
    expect(verifiedSourceRecordUrl({
      ...doi, recordUrl: "https://api.crossref.org/works/10.1000/another",
    })).toBe("");
  });

  it("rejects PMCID paths with extra or mismatched record segments", () => {
    const base: SourceReference = {
      provider: "Europe PMC", identifierType: "pmcid", identifier: "PMC7654321",
      recordUrl: "https://europepmc.org/article/PMC/PMC7654321",
    };
    expect(verifiedSourceRecordUrl(base)).toBe(base.recordUrl);
    expect(verifiedSourceRecordUrl({
      ...base, recordUrl: "https://europepmc.org/article/PMC/PMC7654321/extra",
    })).toBe("");
    expect(verifiedSourceRecordUrl({
      ...base, recordUrl: "https://europepmc.org/article/PMC/PMC1111111",
    })).toBe("");
  });

  it("accepts OpenAlex work URLs only for the matching work ID", () => {
    const reference: SourceReference = {
      provider: "OpenAlex", identifierType: "openalex",
      identifier: "https://openalex.org/W1234567890",
      recordUrl: "https://openalex.org/W1234567890",
    };
    expect(verifiedSourceRecordUrl(reference)).toBe(reference.recordUrl);
    expect(verifiedSourceRecordUrl({
      ...reference, recordUrl: "https://openalex.org/W9999999999",
    })).toBe("");
  });

  it("accepts canonical OpenAlex API work paths and rejects extra path segments", () => {
    const base: SourceReference = {
      provider: "OpenAlex", identifierType: "openalex",
      identifier: "https://openalex.org/W1234567890",
      recordUrl: "https://api.openalex.org/works/W1234567890",
    };
    expect(verifiedSourceRecordUrl(base)).toBe(base.recordUrl);
    expect(verifiedSourceRecordUrl({
      ...base, recordUrl: "https://api.openalex.org/works/W1234567890/related",
    })).toBe("");
  });

  it("rejects valid hosts paired with the wrong provider", () => {
    expect(verifiedSourceRecordUrl({
      provider: "PubMed", identifierType: "pmid", identifier: "123456",
      recordUrl: "https://europepmc.org/article/MED/123456",
    })).toBe("");
    expect(verifiedSourceRecordUrl({
      provider: "Europe PMC", identifierType: "pmid", identifier: "123456",
      recordUrl: "https://pubmed.ncbi.nlm.nih.gov/123456/",
    })).toBe("");
  });

  it("rejects provider and identifier-type mismatches", () => {
    // A DOI resolver identifies the work but does not prove that the record came from PubMed.
    expect(verifiedSourceRecordUrl({
      provider: "PubMed", identifierType: "doi", identifier: "10.1000/example",
      recordUrl: "https://doi.org/10.1000/example",
    })).toBe("");
    expect(verifiedSourceRecordUrl({
      provider: "PubMed", identifierType: "doi", identifier: "10.1000/example",
      recordUrl: "https://doi.org/10.1000/another",
    })).toBe("");
    expect(verifiedSourceRecordUrl({
      provider: "Crossref", identifierType: "pmid", identifier: "123456",
      recordUrl: "https://pubmed.ncbi.nlm.nih.gov/123456/",
    })).toBe("");
  });

  it("rejects insecure URLs, credentials, ports and deceptive hosts", () => {
    const base: SourceReference = {
      provider: "PubMed", identifierType: "pmid", identifier: "123456",
      recordUrl: "https://pubmed.ncbi.nlm.nih.gov/123456/",
    };
    for (const recordUrl of [
      "http://pubmed.ncbi.nlm.nih.gov/123456/",
      "https://pubmed.ncbi.nlm.nih.gov.evil.example/123456/",
      "https://user:pass@pubmed.ncbi.nlm.nih.gov/123456/",
      "https://pubmed.ncbi.nlm.nih.gov:8443/123456/",
      "https://pubmed.ncbi.nlm.nih.gov/123456/?redirect=https://evil.example",
      "https://pubmed.ncbi.nlm.nih.gov/123456/#fragment",
      "https://evil.example/123456/",
    ]) {
      expect(verifiedSourceRecordUrl({ ...base, recordUrl })).toBe("");
    }
    expect(verifiedSourceRecordUrl({ ...base, identifier: "" })).toBe("");
    expect(verifiedSourceRecordUrl(undefined)).toBe("");
  });

  it("rejects malformed percent-encoded paths without throwing", () => {
    expect(verifiedSourceRecordUrl({
      provider: "PubMed", identifierType: "pmid", identifier: "123456",
      recordUrl: "https://pubmed.ncbi.nlm.nih.gov/%ZZ",
    })).toBe("");
  });
});

describe("verified study DOI links", () => {
  const base: Study = {
    pmid: "123456", title: "Verified DOI fixture", authors: [], journal: "", journalFull: "",
    year: "", volume: "", issue: "", pages: "", doi: "10.1000/example", abstract: [], pubTypes: [],
    sourceReferences: [
      { provider: "PubMed", identifierType: "pmid", identifier: "123456", recordUrl: "https://pubmed.ncbi.nlm.nih.gov/123456/" },
      {
        provider: "PubMed", identifierType: "doi", identifier: "10.1000/example",
        recordUrl: "https://doi.org/10.1000/example",
      },
    ],
  };

  it("accepts a DOI only when a matching provider record URL is verified", () => {
    expect(verifiedStudyDoiUrl(base)).toBe("https://doi.org/10.1000/example");
  });

  it("rejects a syntactically valid DOI without matching source provenance", () => {
    expect(verifiedStudyDoiUrl({ ...base, sourceReferences: [] })).toBe("");
    expect(verifiedStudyDoiUrl({
      ...base,
      sourceReferences: [{
        provider: "PubMed", identifierType: "doi", identifier: "10.1000/other",
        recordUrl: "https://doi.org/10.1000/other",
      }],
    })).toBe("");
  });

  it("rejects DOI links for unresolved identities", () => {
    expect(verifiedStudyDoiUrl({ ...base, identityStatus: "unresolved" })).toBe("");
  });

  it("recovers legacy DOI provenance only from the provider's canonical record URL", () => {
    const { sourceReferences: _sourceReferences, ...legacyBase } = base;
    const legacy: Study = { ...legacyBase, source: "Crossref", sourceUrl: "https://api.crossref.org/works/10.1000/example" };
    expect(verifiedStudyDoiUrl(legacy)).toBe("https://doi.org/10.1000/example");
    expect(verifiedStudyDoiUrl({ ...legacy, sourceUrl: "https://doi.org/10.1000/example" })).toBe("");
    expect(verifiedStudyDoiUrl({ ...legacy, sourceUrl: "https://api.crossref.org/works/10.1000/other" })).toBe("");
    expect(verifiedStudyDoiUrl({ ...legacy, sourceUrl: "https://attacker.example/10.1000/example" })).toBe("");
    const { source: _source, metadataSources: _metadataSources, ...unattributed } = legacy;
    expect(verifiedStudyDoiUrl(unattributed)).toBe("");
  });


  it("rejects malformed DOI values even when an unrelated source reference exists", () => {
    expect(verifiedStudyDoiUrl({ ...base, doi: "not-a-doi" })).toBe("");
  });
});


describe("verified study field source links", () => {
  const reference: SourceReference = {
    provider: "PubMed", identifierType: "pmid", identifier: "123456",
    recordUrl: "https://pubmed.ncbi.nlm.nih.gov/123456/",
  };
  const study: Study = {
    pmid: "123456", title: "Verified field fixture", authors: ["Smith AB"], journal: "", journalFull: "",
    year: "2024", volume: "", issue: "", pages: "", doi: "", abstract: [], pubTypes: [],
    sourceReferences: [reference],
    fieldSources: { title: reference, year: reference },
  };

  it("returns a source only when field provenance matches a verified record on the study", () => {
    expect(verifiedStudyFieldSourceUrl(study, "title")).toBe(reference.recordUrl);
    expect(verifiedStudyFieldSourceUrl(study, "year")).toBe(reference.recordUrl);
  });

  it("rejects field provenance absent from the study source references", () => {
    const other: SourceReference = { ...reference, identifier: "654321", recordUrl: "https://pubmed.ncbi.nlm.nih.gov/654321/" };
    expect(verifiedStudyFieldSourceUrl({ ...study, fieldSources: { title: other } }, "title")).toBe("");
  });

  it("rejects field sources whose bibliographic value is empty", () => {
    expect(verifiedStudyFieldSourceUrl({ ...study, title: "" }, "title")).toBe("");
    expect(verifiedStudyFieldSourceUrl({ ...study, year: "" }, "year")).toBe("");
  });


  it("rejects abstract provenance that does not match a verified record on the study", () => {
    const other: SourceReference = {
      provider: "PubMed", identifierType: "pmid", identifier: "654321",
      recordUrl: "https://pubmed.ncbi.nlm.nih.gov/654321/",
    };
    const withAbstract: Study = {
      ...study,
      abstract: [{ label: "", text: "Abstract text without matching provenance." }],
      abstractSource: other,
    };
    expect(verifiedStudyAbstractSourceUrl(withAbstract)).toBe("");
  });

  it("withholds DOI-based abstract and primary-source links when DOI metadata conflicts", () => {
    const doiReference: SourceReference = {
      provider: "Crossref",
      identifierType: "doi",
      identifier: "10.1000/conflicted",
      recordUrl: "https://api.crossref.org/works/10.1000%2Fconflicted",
    };
    const conflicted: Study = {
      pmid: "DOI:10.1000/conflicted",
      title: "Conflicted DOI record",
      authors: [],
      journal: "",
      year: "",
      volume: "",
      issue: "",
      pages: "",
      doi: "10.1000/conflicted",
      abstract: [{ label: "", text: "Abstract linked only through the conflicted DOI." }],
      pubTypes: [],
      identityStatus: "verified",
      metadataConflicts: ["doi"],
      sourceReferences: [doiReference],
      abstractSource: doiReference,
    };

    expect(verifiedStudyAbstractSourceUrl(conflicted)).toBe("");
    expect(verifiedStudyPrimarySourceUrl(conflicted)).toBe("");
  });

  it("accepts abstract provenance only when the exact verified record is attached", () => {
    const withAbstract: Study = {
      ...study,
      abstract: [{ label: "", text: "Abstract text with verified provenance." }],
      abstractSource: reference,
    };
    expect(verifiedStudyAbstractSourceUrl(withAbstract)).toBe(reference.recordUrl);
  });

  it("rejects abstract and primary source links for unresolved identities", () => {
    const unresolved: Study = {
      ...study,
      identityStatus: "unresolved",
      abstract: [{ label: "", text: "Verified abstract text." }],
      abstractSource: reference,
    };
    expect(verifiedStudyAbstractSourceUrl(unresolved)).toBe("");
    expect(verifiedStudyPrimarySourceUrl(unresolved)).toBe("");
  });

  it("rejects missing field provenance and unresolved identities", () => {
    expect(verifiedStudyFieldSourceUrl({ ...study, fieldSources: {} }, "title")).toBe("");
    expect(verifiedStudyFieldSourceUrl({ ...study, identityStatus: "unresolved" }, "title")).toBe("");
  });
});
