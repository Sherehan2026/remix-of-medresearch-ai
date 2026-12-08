import { describe, expect, it } from "vitest";
import { verifiedSourceRecordUrl, type SourceReference } from "@/lib/pubmed";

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

  it("accepts DOI resolver and Crossref API URLs only for the exact DOI", () => {
    const doi: SourceReference = {
      provider: "Crossref", identifierType: "doi", identifier: "10.1000/example",
      recordUrl: "https://doi.org/10.1000/example",
    };
    expect(verifiedSourceRecordUrl(doi)).toBe(doi.recordUrl);
    expect(verifiedSourceRecordUrl({
      ...doi, recordUrl: "https://api.crossref.org/works/10.1000/example",
    })).toBe("https://api.crossref.org/works/10.1000/example");
    expect(verifiedSourceRecordUrl({
      ...doi, recordUrl: "https://doi.org/10.1000/another",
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
    expect(verifiedSourceRecordUrl({
      provider: "PubMed", identifierType: "doi", identifier: "10.1000/example",
      recordUrl: "https://doi.org/10.1000/example",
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
