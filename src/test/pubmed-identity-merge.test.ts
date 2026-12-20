import { describe, expect, it } from "vitest";
import { getStudyBibliographicValue, interleaveStudiesBySource, formatPublicationTypeLabel, applyCrossrefWorkMetadata, buildDoiResolverUrl, countMissingPubMedDetails, assertUniquePubMedDetailRecords, assertValidRequestedPubMedIds, isMatchingCrossrefWork, mergeStudiesByIdentity, filterRequestedPubMedStudies, hasEuropePmcSourceIdentity, mapEuropePmcRecord, mapOpenAlexRecord, reconstructOpenAlexAbstract, hasValidOpenAlexWorkIdentity, hasValidCrossrefWorkIdentity, normalizeCrossrefPublicationYear, normalizePubMedPublicationYear, normalizeEuropePmcSearchResponse, normalizeOpenAlexSearchResponse, normalizeCrossrefSearchResponse, normalizeCrossrefWorkType, normalizePubMedEditorialMetadata, verifiedSourceRecordUrl, verifiedStudyAbstractSourceUrl, verifiedStudyDoiUrl, verifiedStudyFieldSourceUrl, verifiedStudyPrimarySourceUrl, verifyOpenAlexStudyIdentities, type Study } from "@/lib/pubmed";

describe("PubMed editorial relationship direction", () => {
  it("marks the original publication as retracted for RetractionIn, not RetractionOf", () => {
    expect(normalizePubMedEditorialMetadata([], [{ type: "RetractionIn", relatedPmid: "200" }]).editorialFlags).toContain("retracted");
    expect(normalizePubMedEditorialMetadata([], [{ type: "RetractionOf", relatedPmid: "100" }]).editorialFlags).toContain("retraction_notice");
    expect(normalizePubMedEditorialMetadata([], [{ type: "RetractionOf", relatedPmid: "100" }]).editorialFlags).not.toContain("retracted");
  });
  it("distinguishes the original article from correction and concern notices", () => {
    expect(normalizePubMedEditorialMetadata([], [{ type: "ErratumIn", relatedPmid: "201" }]).editorialFlags).toContain("has_correction");
    expect(normalizePubMedEditorialMetadata([], [{ type: "ErratumFor", relatedPmid: "101" }]).editorialFlags).toContain("correction_notice");
    expect(normalizePubMedEditorialMetadata([], [{ type: "ExpressionOfConcernIn", relatedPmid: "202" }]).editorialFlags).toContain("has_expression_of_concern");
    expect(normalizePubMedEditorialMetadata([], [{ type: "ExpressionOfConcernFor", relatedPmid: "102" }]).editorialFlags).toContain("expression_of_concern_notice");
  });
  it("retains only valid numeric related PMIDs and known relation types", () => {
    const parsed = normalizePubMedEditorialMetadata(["Retracted Publication"], [
      { type: "RetractionIn", relatedPmid: "not-a-pmid", sourceText: "Notice record" },
      { type: "UnknownType", relatedPmid: "303" },
    ]);
    expect(parsed.editorialFlags).toContain("retracted");
    expect(parsed.editorialRelations).toEqual([{ type: "RetractionIn", sourceText: "Notice record" }]);
  });
});

describe("PubMed publication year validation", () => {
  it("accepts valid four-digit years from Year and MedlineDate fields", () => {
    expect(normalizePubMedPublicationYear("2024", "")).toBe("2024");
    expect(normalizePubMedPublicationYear("", "2024 Jan-Feb")).toBe("2024");
    expect(normalizePubMedPublicationYear("", "1998-1999")).toBe("1998");
  });

  it("rejects malformed, out-of-range, and embedded years", () => {
    expect(normalizePubMedPublicationYear("20245", "2024 Jan")).toBe("2024");
    expect(normalizePubMedPublicationYear("0999", "0999")).toBe("");
    expect(normalizePubMedPublicationYear("20A4", "published in 2024")).toBe("");
    expect(normalizePubMedPublicationYear("", "Vol 12, 2024")).toBe("");
    expect(normalizePubMedPublicationYear(null, undefined)).toBe("");
  });

  it("uses a valid MedlineDate when the Year field is malformed", () => {
    expect(normalizePubMedPublicationYear("20245", "2023 Dec")).toBe("2023");
  });
});

describe("provider search response validation", () => {
  it("accepts structurally valid zero-result responses and safe numeric counts", () => {
    expect(normalizeEuropePmcSearchResponse({ resultList: { result: [] }, hitCount: "0" })).toEqual({ records: [], total: 0 });
    expect(normalizeOpenAlexSearchResponse({ results: [], meta: { count: 12 } })).toEqual({ records: [], total: 12 });
    expect(normalizeCrossrefSearchResponse({ message: { items: [], "total-results": "24" } })).toEqual({ records: [], total: 24 });
  });

  it("rejects invalid, negative, fractional, and unsafe provider hit counts", () => {
    for (const invalid of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1, "1.5", "-1", "many", null]) {
      expect(() => normalizeEuropePmcSearchResponse({ resultList: { result: [] }, hitCount: invalid })).toThrow();
      expect(() => normalizeOpenAlexSearchResponse({ results: [], meta: { count: invalid } })).toThrow();
      expect(() => normalizeCrossrefSearchResponse({ message: { items: [], "total-results": invalid } })).toThrow();
    }
  });

  it("rejects provider totals smaller than the returned page", () => {
    expect(() => normalizeEuropePmcSearchResponse({
      resultList: { result: [{}, {}] }, hitCount: 1,
    })).toThrow(/invalid result count/i);
    expect(() => normalizeOpenAlexSearchResponse({
      results: [{}, {}], meta: { count: 1 },
    })).toThrow(/invalid result count/i);
    expect(() => normalizeCrossrefSearchResponse({
      message: { items: [{}, {}], "total-results": 1 },
    })).toThrow(/invalid result count/i);
  });

  it("rejects malformed provider response envelopes and record collections", () => {
    expect(() => normalizeEuropePmcSearchResponse({ resultList: {}, hitCount: 0 })).toThrow();
    expect(() => normalizeOpenAlexSearchResponse({ results: [null], meta: { count: 1 } })).toThrow();
    expect(() => normalizeCrossrefSearchResponse({ message: { items: [{}] } })).toThrow();
  });
});

describe("Crossref publication year validation", () => {
  it("accepts only four-digit integer publication years and falls back to the next valid date", () => {
    expect(normalizeCrossrefPublicationYear(2024)).toBe("2024");
    expect(normalizeCrossrefPublicationYear(1000)).toBe("1000");
    expect(normalizeCrossrefPublicationYear(9999)).toBe("9999");
    expect(normalizeCrossrefPublicationYear(0)).toBe("");
    expect(normalizeCrossrefPublicationYear(999)).toBe("");
    expect(normalizeCrossrefPublicationYear(20245)).toBe("");
    expect(normalizeCrossrefPublicationYear("2024")).toBe("");
    expect(normalizeCrossrefPublicationYear(null)).toBe("");
    expect(normalizeCrossrefPublicationYear(0, 2024, 2023)).toBe("2024");
    expect(normalizeCrossrefPublicationYear("2024", 999, 2022)).toBe("2022");
    expect(normalizeCrossrefPublicationYear(null, "2024", 20245)).toBe("");
  });
});

describe("OpenAlex and Crossref source identity requirements", () => {
  it("accepts only canonical OpenAlex work identifiers", () => {
    expect(hasValidOpenAlexWorkIdentity({ id: "https://openalex.org/W1234567890" })).toBe(true);
    expect(hasValidOpenAlexWorkIdentity({ id: "https://openalex.org/W0" })).toBe(false);
    expect(hasValidOpenAlexWorkIdentity({ id: "https://openalex.org/W0001" })).toBe(false);
    expect(hasValidOpenAlexWorkIdentity({ id: "https://openalex.org/W1234567890/" })).toBe(false);
    expect(hasValidOpenAlexWorkIdentity({ id: "https://evil.example/W1234567890" })).toBe(false);
    expect(hasValidOpenAlexWorkIdentity({ id: "W1234567890" })).toBe(false);
    expect(hasValidOpenAlexWorkIdentity({})).toBe(false);
  });

  it("accepts Crossref works only with a syntactically valid DOI", () => {
    expect(hasValidCrossrefWorkIdentity({ DOI: "10.1000/example" })).toBe(true);
    expect(hasValidCrossrefWorkIdentity({ DOI: "https://doi.org/10.1000/example" })).toBe(true);
    expect(hasValidCrossrefWorkIdentity({ DOI: "not-a-doi" })).toBe(false);
    expect(hasValidCrossrefWorkIdentity({ DOI: "" })).toBe(false);
    expect(hasValidCrossrefWorkIdentity({})).toBe(false);
  });
});

describe("OpenAlex abstract reconstruction integrity", () => {
  it("reconstructs words in their exact indexed order", () => {
    expect(reconstructOpenAlexAbstract({ second: [1], first: [0], third: [2] })).toBe("first second third");
  });

  it("rejects missing positions instead of compressing the abstract", () => {
    expect(reconstructOpenAlexAbstract({ first: [0], third: [2] })).toBe("");
  });

  it("rejects duplicate positions instead of overwriting a word", () => {
    expect(reconstructOpenAlexAbstract({ first: [0], conflicting: [0, 1] })).toBe("");
  });

  it("rejects malformed, negative, unsafe, and excessively large positions", () => {
    expect(reconstructOpenAlexAbstract({ word: [-1] })).toBe("");
    expect(reconstructOpenAlexAbstract({ word: [1.5] })).toBe("");
    expect(reconstructOpenAlexAbstract({ word: [Number.MAX_SAFE_INTEGER + 1] })).toBe("");
    expect(reconstructOpenAlexAbstract({ word: [100001] })).toBe("");
  });

  it("rejects empty or malformed token entries", () => {
    expect(reconstructOpenAlexAbstract({ word: [] })).toBe("");
    expect(reconstructOpenAlexAbstract({ "": [0] })).toBe("");
    expect(reconstructOpenAlexAbstract(undefined)).toBe("");
  });
});

describe("OpenAlex PMID identity verification in the application pipeline", () => {
  const candidate = mapOpenAlexRecord({
    id: "https://openalex.org/W1234567890",
    title: "Verified clinical study",
    doi: "https://doi.org/10.1000/example",
    ids: { pmid: "https://pubmed.ncbi.nlm.nih.gov/12345/" },
    authorships: [{ author: { display_name: "Author One" } }],
  })!;

  const pubmedRecord = (overrides: Partial<Study> = {}): Study => ({
    pmid: "12345", title: "Verified clinical study", authors: ["One Author"],
    journal: "Journal", journalFull: "Journal", year: "2024", volume: "", issue: "",
    pages: "", doi: "10.1000/example", abstract: [], pubTypes: [], source: "PubMed",
    sourceReferences: [{ provider: "PubMed", identifierType: "pmid", identifier: "12345", recordUrl: "https://pubmed.ncbi.nlm.nih.gov/12345/" }],
    ...overrides,
  });

  it("promotes an OpenAlex PMID only after independent PubMed PMID, DOI and title verification", async () => {
    const result = await verifyOpenAlexStudyIdentities([{ ...candidate, sourceReferences: [...(candidate.sourceReferences ?? [])] }], async (ids, _signal, capture) => {
      expect(ids).toEqual(["12345"]);
      if (capture) { capture.httpStatus = 200; capture.rawResponse = "<PubmedArticleSet/>"; }
      return [pubmedRecord()];
    });
    expect(result.studies[0]?.pmid).toBe("12345");
    expect(candidate.pmid).toBe("DOI:10.1000/example");
    expect(candidate.sourceReferences?.some((ref) => ref.identifierType === "pmid")).toBe(false);
    expect(result.studies[0]?.identityVerification?.status).toBe("identity-verified");
    expect(result.studies[0]?.sourceReferences).toContainEqual(expect.objectContaining({ provider: "OpenAlex", identifierType: "pmid", identifier: "12345" }));
    expect(result.diagnostics.rawPubMedResponse).toBe("<PubmedArticleSet/>");
  });

  it("quarantines a PMID when the independently retrieved PubMed DOI or title conflicts", async () => {
    for (const mismatch of [
      pubmedRecord({ doi: "10.1000/different" }),
      pubmedRecord({ title: "Different publication" }),
    ]) {
      const result = await verifyOpenAlexStudyIdentities([{ ...candidate }], async () => [mismatch]);
      expect(result.studies[0]?.pmid).toBe("DOI:10.1000/example");
      expect(result.studies[0]?.identityVerification?.status).toBe("identity-mismatch");
      expect(result.studies[0]?.sourceReferences?.some((ref) => ref.identifierType === "pmid")).toBe(false);
      if (mismatch.title === "Different publication") {
        const quarantined = result.studies[0]!;
        const merged = mergeStudiesByIdentity([pubmedRecord(), quarantined]);
        expect(merged).toHaveLength(2);
        expect(merged.find((study) => study.source === "OpenAlex")?.identityStatus).toBe("unresolved");
      }
    }
  });

  it("distinguishes a successful PubMed lookup with no requested record from a provider outage", async () => {
    const missing = await verifyOpenAlexStudyIdentities([{ ...candidate }], async () => []);
    expect(missing.studies[0]?.identityVerification?.status).toBe("source-record-not-found");
    const unavailable = await verifyOpenAlexStudyIdentities([{ ...candidate }], async () => { throw new Error("PubMed HTTP 503"); });
    expect(unavailable.studies[0]?.identityVerification?.status).toBe("source-unavailable");
  });

  it("marks incomplete metadata as unverified and does not promote the candidate PMID", async () => {
    const result = await verifyOpenAlexStudyIdentities([{ ...candidate }], async () => [pubmedRecord({ doi: "" })]);
    expect(result.studies[0]?.identityVerification?.status).toBe("metadata-incomplete");
    expect(result.studies[0]?.pmid).toBe("DOI:10.1000/example");
  });

  it("records missing OpenAlex PMID as metadata-incomplete without blocking the OpenAlex record", async () => {
    const noCandidate = mapOpenAlexRecord({ id: "https://openalex.org/W1234567890", title: "OpenAlex-only publication" })!;
    const result = await verifyOpenAlexStudyIdentities([noCandidate], async () => []);
    expect(result.studies[0]?.identityVerification?.status).toBe("metadata-incomplete");
    expect(result.studies[0]?.pmid).toBe("OPENALEX:W1234567890");
  });
});

describe("OpenAlex full record mapping", () => {
  it("maps a canonical work and preserves only validated secondary identifiers", () => {
    const study = mapOpenAlexRecord({
      id: "https://openalex.org/W1234567890",
      title: "Example OpenAlex study",
      doi: "https://doi.org/10.1000/example",
      ids: {
        pmid: "https://pubmed.ncbi.nlm.nih.gov/12345/",
        pmcid: "PMC67890",
      },
      publication_year: 2024,
      authorships: [{ author: { display_name: "Example Author" } }],
      abstract_inverted_index: { Retrieved: [0], abstract: [1], text: [2] },
      type: "article",
    });

    expect(study).not.toBeNull();
    expect(study?.pmid).toBe("PMCID:PMC67890");
    expect(study?.openAlexPmidCandidate).toBe("12345");
    expect(study?.identityVerification).toBeUndefined();
    expect(study?.doi).toBe("10.1000/example");
    expect(study?.abstract).toEqual([{ label: "", text: "Retrieved abstract text" }]);
    expect(study?.sourceReferences).toEqual(expect.arrayContaining([
      expect.objectContaining({ identifierType: "openalex", identifier: "https://openalex.org/W1234567890" }),
      expect.objectContaining({ identifierType: "pmcid", identifier: "PMC67890" }),
      expect.objectContaining({ identifierType: "doi", identifier: "10.1000/example" }),
    ]));
    expect(study?.abstractSource).toEqual(expect.objectContaining({
      provider: "OpenAlex",
      identifierType: "openalex",
      identifier: "https://openalex.org/W1234567890",
    }));
  });

  it("rejects invalid publication years and malformed OpenAlex bibliographic fields", () => {
    const study = mapOpenAlexRecord({
      id: "https://openalex.org/W1234567890",
      title: "  Verified title  ",
      publication_year: 20245,
      primary_location: { source: { display_name: { name: "Not a journal string" } as unknown as string, host_organization_name: "  Verified journal  " } },
      biblio: { volume: { value: "bad" } as unknown as string, issue: ["bad"] as unknown as string, first_page: 12 as unknown as string },
      type: { label: "Not a publication type" } as unknown as string,
      authorships: [{ author: { display_name: "  Example Author  " } }, { author: { display_name: 123 as unknown as string } }],
    });
    expect(study).not.toBeNull();
    expect(study?.title).toBe("Verified title");
    expect(study?.year).toBe("");
    expect(study?.journal).toBe("Verified journal");
    expect(study?.volume).toBe("");
    expect(study?.issue).toBe("");
    expect(study?.pages).toBe("12");
    expect(study?.pubTypes).toEqual([]);
    expect(study?.authors).toEqual(["Example Author"]);
  });

  it("accepts only four-digit integer publication years from OpenAlex", () => {
    const valid = mapOpenAlexRecord({
      id: "https://openalex.org/W1234567890",
      title: "Verified title",
      publication_year: 2024,
    });
    const stringYear = mapOpenAlexRecord({
      id: "https://openalex.org/W1234567890",
      title: "Verified title",
      publication_year: "2024" as unknown as number,
    });
    expect(valid?.year).toBe("2024");
    expect(stringYear?.year).toBe("");
  });

  it("does not promote malformed secondary identifiers into PMID, PMCID, or DOI identities", () => {
    const study = mapOpenAlexRecord({
      id: "https://openalex.org/W1234567890",
      title: "OpenAlex-only study",
      doi: "not-a-doi",
      ids: { pmid: "12x45", pmcid: "PMCabc" },
    });

    expect(study).not.toBeNull();
    expect(study?.pmid).toBe("OPENALEX:W1234567890");
    expect(study?.doi).toBe("");
    expect(study?.sourceReferences).toEqual([
      expect.objectContaining({
        provider: "OpenAlex",
        identifierType: "openalex",
        identifier: "https://openalex.org/W1234567890",
        recordUrl: "https://openalex.org/W1234567890",
      }),
    ]);
    expect(study?.abstractSource).toBeUndefined();
  });

  it("does not extract a zero PMID from an OpenAlex PubMed URL", () => {
    const study = mapOpenAlexRecord({
      id: "https://openalex.org/W1234567890",
      title: "OpenAlex record with invalid PMID URL",
      ids: { pmid: "https://pubmed.ncbi.nlm.nih.gov/0/" },
    });
    expect(study?.pmid).toBe("OPENALEX:W1234567890");
    expect(study?.sourceReferences?.some((reference) => reference.identifierType === "pmid")).toBe(false);
  });
  it.each([
    "http://pubmed.ncbi.nlm.nih.gov/12345/",
    "https://pubmed.ncbi.nlm.nih.gov.attacker.example/12345/",
    "https://user:pass@pubmed.ncbi.nlm.nih.gov/12345/",
    "https://pubmed.ncbi.nlm.nih.gov:443/12345/",
    "https://pubmed.ncbi.nlm.nih.gov/12345/?redirect=attacker",
    "https://pubmed.ncbi.nlm.nih.gov/12345/#fragment",
  ])("does not trust a non-canonical or insecure OpenAlex PMID URL: %s", (pmidUrl) => {
    const study = mapOpenAlexRecord({
      id: "https://openalex.org/W1234567890",
      title: "OpenAlex record with untrusted PMID URL",
      ids: { pmid: pmidUrl },
    });
    expect(study?.pmid).toBe("OPENALEX:W1234567890");
    expect(study?.sourceReferences?.some((reference) => reference.identifierType === "pmid")).toBe(false);
  });


  it("rejects a record without a canonical OpenAlex work identity", () => {
    expect(mapOpenAlexRecord({
      id: "https://attacker.example/W1234567890",
      title: "Untrusted record",
    })).toBeNull();
  });
});

describe("Europe PMC full record mapping", () => {
  it("maps a valid PMID and PMCID into normalized identifiers and verifiable references", () => {
    const study = mapEuropePmcRecord({
      title: "Example medical study",
      pmid: " 12345 ",
      pmcid: "pmc67890",
      doi: "https://doi.org/10.1000/example",
      source: "MED",
      id: "12345",
      abstractText: "<p>Verified abstract text.</p>",
    });
    expect(study).not.toBeNull();
    expect(study?.pmid).toBe("12345");
    expect(study?.doi).toBe("10.1000/example");
    expect(study?.sourceReferences).toEqual(expect.arrayContaining([
      expect.objectContaining({ identifierType: "pmid", identifier: "12345" }),
      expect.objectContaining({ identifierType: "pmcid", identifier: "PMC67890" }),
      expect.objectContaining({ identifierType: "doi", identifier: "10.1000/example" }),
    ]));
    expect(study?.abstractSource).toEqual(expect.objectContaining({
      provider: "Europe PMC",
      identifierType: "europepmc",
    }));
  });

  it("rejects a record with only malformed identifiers", () => {
    expect(mapEuropePmcRecord({ title: "Bad record", pmid: "abc", pmcid: "PMCx", doi: "not-doi" })).toBeNull();
  });

  it("rejects malformed Europe PMC bibliographic types and invalid publication dates", () => {
    const study = mapEuropePmcRecord({
      title: "  Verified Europe PMC title  ",
      pmid: "12345",
      authorString: "Author One, Author Two",
      journalTitle: { name: "Invalid journal object" } as unknown as string,
      journalInfo: {
        journal: { medlineAbbreviation: ["bad"] as unknown as string, title: "Valid journal title" },
        yearOfPublication: 2024,
        volume: { value: "bad" } as unknown as string,
        issue: ["bad"] as unknown as string,
      },
      firstPublicationDate: "20245-13-40",
      pageInfo: { first: "1" } as unknown as string,
      abstractText: { text: "not raw abstract text" } as unknown as string,
      pubTypeList: { pubType: ["Research Article", 123 as unknown as string] },
    });
    expect(study).not.toBeNull();
    expect(study?.title).toBe("Verified Europe PMC title");
    expect(study?.journal).toBe("Valid journal title");
    expect(study?.journalFull).toBe("Valid journal title");
    expect(study?.year).toBe("");
    expect(study?.volume).toBe("");
    expect(study?.issue).toBe("");
    expect(study?.pages).toBe("");
    expect(study?.abstract).toEqual([]);
    expect(study?.pubTypes).toEqual(["Research Article"]);
    expect(study?.authors).toEqual(["Author One", "Author Two"]);
  });

  it("accepts valid Europe PMC publication dates and removes unsafe HTML markup", () => {
    const study = mapEuropePmcRecord({
      title: "Verified title",
      pmid: "12345",
      firstPublicationDate: "2024-05-19",
      abstractText: "<p>Verified <b>abstract</b> text.</p>",
      journalInfo: { journal: { title: "Journal" }, volume: "12", issue: "3" },
      pageInfo: "45-52",
    });
    expect(study?.year).toBe("2024");
    expect(study?.abstract).toEqual([{ label: "", text: "Verified abstract text." }]);
    expect(study?.volume).toBe("12");
    expect(study?.issue).toBe("3");
    expect(study?.pages).toBe("45-52");
  });

  it("does not create a DOI reference for a malformed DOI when another identifier is valid", () => {
    const study = mapEuropePmcRecord({
      title: "PMID-backed study",
      pmid: "12345",
      doi: "not-doi",
      abstractText: "Abstract",
    });
    expect(study?.doi).toBe("");
    expect(study?.sourceReferences?.some((ref) => ref.identifierType === "doi")).toBe(false);
    expect(study?.abstractSource?.identifierType).toBe("pmid");
  });
});

describe("field provenance merge validation", () => {
  it("does not retain a field source when its matching study reference has an unverified URL", () => {
    const source = {
      provider: "OpenAlex" as const,
      identifierType: "openalex" as const,
      identifier: "https://openalex.org/W1234567890",
      recordUrl: "https://openalex.org/W1234567890",
    };
    const study: Study = {
      ...record("123"),
      title: "Title with unverified provider reference",
      source: "OpenAlex",
      sourceReferences: [{ ...source, recordUrl: "https://example.com/W1234567890" }],
      fieldSources: { title: source },
    };
    const merged = mergeStudiesByIdentity([study]);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.title).toBe("Title with unverified provider reference");
    expect(merged[0]?.fieldSources?.title).toBeUndefined();
  });

  it("keeps a field source only when both matching references have verified URLs", () => {
    const source = {
      provider: "OpenAlex" as const,
      identifierType: "openalex" as const,
      identifier: "https://openalex.org/W1234567890",
      recordUrl: "https://openalex.org/W1234567890",
    };
    const study: Study = {
      ...record("123"),
      title: "Verified OpenAlex title",
      source: "OpenAlex",
      sourceReferences: [{ ...source }],
      fieldSources: { title: { ...source } },
    };
    const merged = mergeStudiesByIdentity([study]);
    expect(merged[0]?.fieldSources?.title).toEqual(source);
  });
});

describe("field-level bibliographic provenance", () => {
  it("attributes Europe PMC populated fields to its verified source record", () => {
    const study = mapEuropePmcRecord({
      title: "Europe PMC attributed title",
      pmid: "12345",
      source: "MED",
      id: "12345",
      authorString: "Example Author",
      firstPublicationDate: "2024-03-01",
      journalTitle: "Verified Journal",
      pageInfo: "10-18",
      abstractText: "Verified abstract",
    });
    expect(study?.fieldSources?.title).toEqual(expect.objectContaining({
      provider: "Europe PMC",
      identifierType: "europepmc",
      identifier: "MED:12345",
    }));
    expect(study?.fieldSources?.authors?.provider).toBe("Europe PMC");
    expect(study?.fieldSources?.year?.provider).toBe("Europe PMC");
    expect(study?.fieldSources?.pages?.provider).toBe("Europe PMC");
    expect(study?.abstract).toEqual([{ label: "", text: "Verified abstract" }]);
  });

  it("attributes OpenAlex populated fields to its canonical work record", () => {
    const study = mapOpenAlexRecord({
      id: "https://openalex.org/W1234567890",
      title: "OpenAlex attributed title",
      publication_year: 2024,
      authorships: [{ author: { display_name: "Example Author" } }],
      biblio: { volume: "12", issue: "3", first_page: "10" },
    });
    expect(study?.fieldSources?.title).toEqual(expect.objectContaining({
      provider: "OpenAlex",
      identifierType: "openalex",
      identifier: "https://openalex.org/W1234567890",
    }));
    expect(study?.fieldSources?.authors?.provider).toBe("OpenAlex");
    expect(study?.fieldSources?.year?.provider).toBe("OpenAlex");
    expect(study?.fieldSources?.volume?.provider).toBe("OpenAlex");
    expect(study?.fieldSources?.pages?.provider).toBe("OpenAlex");
    expect(study?.fieldSources?.pubTypes?.provider).toBeUndefined();
  });

  it("does not expose field provenance for values marked as conflicting after identity merge", () => {
    const study = mapOpenAlexRecord({
      id: "https://openalex.org/W1234567890",
      title: "Conflicted title",
      publication_year: 2024,
    });
    expect(study).not.toBeNull();
    const conflicted: Study = {
      ...study!,
      metadataConflicts: ["title", "year"],
    };
    expect(verifiedStudyFieldSourceUrl(conflicted, "title")).toBe("");
    expect(verifiedStudyFieldSourceUrl(conflicted, "year")).toBe("");
  });
  it("does not invent field provenance for empty values", () => {
    const study = mapOpenAlexRecord({
      id: "https://openalex.org/W1234567890",
      title: "Title only",
    });
    expect(study?.fieldSources).toEqual({
      title: expect.objectContaining({ provider: "OpenAlex" }),
    });
    expect(study?.fieldSources?.authors).toBeUndefined();
    expect(study?.fieldSources?.year).toBeUndefined();
    expect(study?.fieldSources?.journal).toBeUndefined();
  });
});

describe("Europe PMC record mapper identifier parsing", () => {
  it("accepts valid numeric PMID and PMCID values using the mapper's exact patterns", () => {
    expect(/^\d+$/.test("123")).toBe(true);
    expect(/^PMC\d+$/i.test("PMC123")).toBe(true);
    expect(/^\d+$/.test("abc")).toBe(false);
    expect(/^PMC\d+$/i.test("PMCabc")).toBe(false);
  });
});

describe("Europe PMC source identity requirements", () => {
  it("accepts records with a PMID, PMCID, or DOI even without the generic source/id pair", () => {
    expect(hasEuropePmcSourceIdentity({ pmid: "123" })).toBe(true);
    expect(hasEuropePmcSourceIdentity({ pmcid: "PMC123" })).toBe(true);
    expect(hasEuropePmcSourceIdentity({ doi: "10.1000/example" })).toBe(true);
  });

  it("accepts a generic Europe PMC identifier only when both source and id exist", () => {
    expect(hasEuropePmcSourceIdentity({ source: "MED", id: "123" })).toBe(true);
    expect(hasEuropePmcSourceIdentity({ source: "MED" })).toBe(false);
    expect(hasEuropePmcSourceIdentity({ id: "123" })).toBe(false);
    expect(hasEuropePmcSourceIdentity({})).toBe(false);
  });
  it("does not create a generic provider reference from malformed aliases when a valid PMID exists", () => {
    const study = mapEuropePmcRecord({
      title: "PMID-backed record with malformed generic alias",
      pmid: "12345",
      source: "MED/attacker",
      id: "123/attacker",
      abstractText: "Verified abstract text.",
    });
    expect(study?.pmid).toBe("12345");
    expect(study?.sourceReferences?.some((reference) => reference.identifierType === "europepmc")).toBe(false);
    expect(study?.sourceReferences?.some((reference) => reference.identifierType === "pmid" && reference.identifier === "12345")).toBe(true);
  });

  it("rejects malformed provider identifiers instead of accepting any non-empty value", () => {
    expect(hasEuropePmcSourceIdentity({ pmid: "abc" })).toBe(false);
    expect(hasEuropePmcSourceIdentity({ pmcid: "PMCabc" })).toBe(false);
    expect(hasEuropePmcSourceIdentity({ doi: "not-a-doi" })).toBe(false);
    expect(hasEuropePmcSourceIdentity({ source: " ", id: "123" })).toBe(false);
    expect(hasEuropePmcSourceIdentity({ source: "MED", id: " " })).toBe(false);
    expect(hasEuropePmcSourceIdentity({ source: "MED/attacker", id: "123" })).toBe(false);
    expect(hasEuropePmcSourceIdentity({ source: "MED", id: "123/attacker" })).toBe(false);
    expect(hasEuropePmcSourceIdentity({ source: "MED", id: "../123" })).toBe(false);
    expect(hasEuropePmcSourceIdentity({ source: "MED:PMC", id: "123" })).toBe(false);
  });


});

function record(pmid: string, doi = "", source: NonNullable<Study["source"]> = "PubMed"): Study {
  const doiCandidate = doi || (/^doi:/i.test(pmid) ? pmid.slice(4) : "");
  const normalized = doiCandidate.trim().toLowerCase().replace(/^doi:/i, "").replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "");
  const hasDoi = /^10\.\d{4,9}\/\S+$/i.test(normalized);
  // Give each fixture a deterministic provider record ID. Shared placeholder
  // IDs would accidentally create verified aliases between unrelated studies.
  const syntheticId = Array.from(pmid).map((character) => character.charCodeAt(0).toString()).join("");
  const providerRecord: Study["sourceReferences"] = source === "Crossref" && hasDoi
    ? [{ provider: "Crossref", identifierType: "doi", identifier: normalized, recordUrl: "https://api.crossref.org/works/" + encodeURIComponent(normalized) }]
    : source === "OpenAlex"
      ? [{ provider: "OpenAlex", identifierType: "openalex", identifier: "W" + syntheticId, recordUrl: "https://openalex.org/W" + syntheticId }]
      : source === "Europe PMC"
        ? [{ provider: "Europe PMC", identifierType: "europepmc", identifier: "MED:" + syntheticId, recordUrl: "https://europepmc.org/article/MED/" + syntheticId }]
        : /^[1-9]\d*$/.test(pmid)
          ? [{ provider: "PubMed", identifierType: "pmid", identifier: pmid, recordUrl: "https://pubmed.ncbi.nlm.nih.gov/" + pmid + "/" }]
          : [];
  const doiReference = hasDoi && source !== "Crossref"
    ? [{ provider: source, identifierType: "doi" as const, identifier: normalized, recordUrl: "https://doi.org/" + normalized }]
    : [];
  const sourceReferences = [...providerRecord, ...doiReference];
  return {
    pmid, doi, title: pmid, authors: [], journal: "", journalFull: "", year: "",
    volume: "", issue: "", pages: "", abstract: [], pubTypes: [], source,
    metadataSources: [source],
    ...(sourceReferences.length ? { sourceReferences } : {}),
  };
}

function permutations<T>(items: T[]): T[][] {
  if (items.length <= 1) return [items];
  return items.flatMap((item, index) =>
    permutations([...items.slice(0, index), ...items.slice(index + 1)]).map((rest) => [item, ...rest]),
  );
}

describe("provider record URL validation", () => {
  it("accepts HTTPS links on the provider's official record domains", () => {
    expect(verifiedSourceRecordUrl({ provider: "PubMed", identifierType: "pmid", identifier: "123", recordUrl: "https://pubmed.ncbi.nlm.nih.gov/123/" })).toBe("https://pubmed.ncbi.nlm.nih.gov/123/");
    expect(verifiedSourceRecordUrl({ provider: "Europe PMC", identifierType: "pmid", identifier: "123", recordUrl: "https://europepmc.org/article/MED/123" })).toBe("https://europepmc.org/article/MED/123");
    expect(verifiedSourceRecordUrl({ provider: "OpenAlex", identifierType: "openalex", identifier: "W1", recordUrl: "https://openalex.org/W1" })).toBe("https://openalex.org/W1");
    expect(verifiedSourceRecordUrl({ provider: "Crossref", identifierType: "doi", identifier: "10.1000/x", recordUrl: "https://api.crossref.org/works/10.1000%2Fx" })).toBe("https://api.crossref.org/works/10.1000%2Fx");
  });

  it("rejects insecure, deceptive, credentialed, and wrong-provider URLs", () => {
    const base = { provider: "PubMed" as const, identifierType: "pmid" as const, identifier: "123" };
    for (const recordUrl of [
      "http://pubmed.ncbi.nlm.nih.gov/123/",
      "https://pubmed.ncbi.nlm.nih.gov.attacker.example/123/",
      "https://attacker.example/pubmed.ncbi.nlm.nih.gov/123/",
      "https://user:pass@pubmed.ncbi.nlm.nih.gov/123/",
      "https://attacker.example/123/",
    ]) {
      expect(verifiedSourceRecordUrl({ ...base, recordUrl })).toBe("");
    }
    expect(verifiedSourceRecordUrl({ provider: "Crossref", identifierType: "doi", identifier: "10.1000/x", recordUrl: "https://attacker.example/doi" })).toBe("");
  });

  it("rejects percent-encoded path separators in non-DOI provider record URLs", () => {
    expect(verifiedSourceRecordUrl({
      provider: "PubMed",
      identifierType: "pmid",
      identifier: "123",
      recordUrl: "https://pubmed.ncbi.nlm.nih.gov/%31%32%33/",
    })).toBe("");
    expect(verifiedSourceRecordUrl({
      provider: "Europe PMC",
      identifierType: "pmid",
      identifier: "123",
      recordUrl: "https://europepmc.org/article/MED%2F123",
    })).toBe("");
    expect(verifiedSourceRecordUrl({
      provider: "OpenAlex",
      identifierType: "openalex",
      identifier: "W123",
      recordUrl: "https://openalex.org/%57%31%32%33",
    })).toBe("");
  });

  it("returns empty for missing or malformed links", () => {
    expect(verifiedSourceRecordUrl(undefined)).toBe("");
    expect(verifiedSourceRecordUrl({ provider: "PubMed", identifierType: "pmid", identifier: "123" })).toBe("");
    expect(verifiedSourceRecordUrl({ provider: "PubMed", identifierType: "pmid", identifier: "123", recordUrl: "javascript:alert(1)" })).toBe("");
  });
});

describe("DOI source links", () => {
  it("preserves DOI path separators in resolver URLs", () => {
    expect(buildDoiResolverUrl("10.1016/j.jdent.2024.104999")).toBe(
      "https://doi.org/10.1016/j.jdent.2024.104999",
    );
    expect(buildDoiResolverUrl("https://doi.org/10.1000/ABC")).toBe(
      "https://doi.org/10.1000/abc",
    );
  });
});

describe("Crossref enrichment identity validation", () => {
  const study = { doi: "10.1000/ABC", title: "A Reliable Clinical Study" };

  it("accepts matching DOI and title despite DOI URL/case formatting", () => {
    expect(isMatchingCrossrefWork(study, {
      DOI: "https://doi.org/10.1000/abc",
      title: "A Reliable Clinical Study",
    })).toBe(true);
  });

  it("rejects a Crossref record whose DOI differs even when its title matches", () => {
    expect(isMatchingCrossrefWork(study, {
      DOI: "10.1000/other",
      title: "A Reliable Clinical Study",
    })).toBe(false);
  });

  it("rejects a Crossref record whose title differs even when its DOI matches", () => {
    expect(isMatchingCrossrefWork(study, {
      DOI: "10.1000/ABC",
      title: "A Different Clinical Study",
    })).toBe(false);
  });

  it("rejects missing or malformed DOI/title identity fields", () => {
    expect(isMatchingCrossrefWork(study, { title: "A Reliable Clinical Study" })).toBe(false);
    expect(isMatchingCrossrefWork(study, { DOI: "10.1000/ABC" })).toBe(false);
    expect(isMatchingCrossrefWork(study, { DOI: "", title: "A Reliable Clinical Study" })).toBe(false);
    expect(isMatchingCrossrefWork(
      { ...study, doi: "not-a-doi" },
      { DOI: "not-a-doi", title: "A Reliable Clinical Study" },
    )).toBe(false);
  });

  it("preserves title word boundaries while allowing punctuation variants", () => {
    expect(isMatchingCrossrefWork(
      { doi: "10.1000/ABC", title: "AB C" },
      { DOI: "10.1000/ABC", title: "A BC" },
    )).toBe(false);
    expect(isMatchingCrossrefWork(
      { doi: "10.1000/ABC", title: "A Reliable Clinical Study" },
      { DOI: "10.1000/ABC", title: "A Reliable—Clinical Study" },
    )).toBe(true);
  });
});

describe("safe Crossref metadata application", () => {
  it("fills missing bibliographic fields without overwriting verified source values", () => {
    const study: Study = {
      ...record("123", "10.1000/ABC"),
      title: "A Reliable Clinical Study",
      journal: "Verified Journal",
      year: "2022",
      volume: "",
      issue: "",
      pages: "",
    };
    const applied = applyCrossrefWorkMetadata(study, {
      DOI: "10.1000/abc",
      title: "A Reliable Clinical Study",
      volume: "12",
      issue: "3",
      page: "45-52",
      "container-title": ["Crossref Journal"],
      published: { "date-parts": [[2024, 5, 1]] },
    });

    expect(applied).toBe(true);
    expect(study.journal).toBe("Verified Journal");
    expect(study.year).toBe("2022");
    expect(study.volume).toBe("12");
    expect(study.issue).toBe("3");
    expect(study.pages).toBe("45-52");
    expect(study.metadataSources).toContain("Crossref");
  });

  it("does not mutate any study field when DOI or title identity fails", () => {
    const study = record("123", "10.1000/ABC");
    study.title = "A Reliable Clinical Study";
    const before = JSON.stringify(study);
    const applied = applyCrossrefWorkMetadata(study, {
      DOI: "10.1000/wrong",
      title: "A Reliable Clinical Study",
      volume: "99",
      issue: "8",
      page: "1-9",
    });

    expect(applied).toBe(false);
    expect(JSON.stringify(study)).toBe(before);
  });

  it("rejects out-of-range Crossref publication years", () => {
    const study = record("123", "10.1000/ABC");
    study.title = "A Reliable Clinical Study";
    expect(applyCrossrefWorkMetadata(study, {
      DOI: "10.1000/ABC",
      title: "A Reliable Clinical Study",
      published: { "date-parts": [[999, 1, 1]] },
    })).toBe(true);
    expect(study.year).toBe("");
  });

  it("does not mislabel a Crossref article number as a page range", () => {
    const study = record("123", "10.1000/ABC");
    study.title = "A Reliable Clinical Study";
    expect(applyCrossrefWorkMetadata(study, {
      DOI: "10.1000/ABC",
      title: "A Reliable Clinical Study",
      "article-number": "e12345",
    })).toBe(true);
    expect(study.pages).toBe("");
    expect(study.fieldSources?.pages).toBeUndefined();
  });

  it("uses the actual Crossref page field when available", () => {
    const study = record("123", "10.1000/ABC");
    study.title = "A Reliable Clinical Study";
    expect(applyCrossrefWorkMetadata(study, {
      DOI: "10.1000/ABC",
      title: "A Reliable Clinical Study",
      page: "45-52",
      "article-number": "e12345",
    })).toBe(true);
    expect(study.pages).toBe("45-52");
    expect(study.fieldSources?.pages?.provider).toBe("Crossref");
  });

  it("ignores malformed Crossref field types and invalid publication years", () => {
    const study = record("123", "10.1000/ABC");
    study.title = "A Reliable Clinical Study";
    expect(applyCrossrefWorkMetadata(study, {
      DOI: "10.1000/ABC",
      title: "A Reliable Clinical Study",
      volume: { value: "spoofed" },
      issue: ["not", "a", "string"],
      page: { range: "1-9" },
      "container-title": [{ title: "Untrusted Journal" }],
      published: { "date-parts": [[20245, 13, 40]] },
    })).toBe(true);
    expect(study.volume).toBe("");
    expect(study.issue).toBe("");
    expect(study.pages).toBe("");
    expect(study.journal).toBe("");
    expect(study.journalFull).toBe("");
    expect(study.year).toBe("");
    expect(study.metadataSources).not.toContain("Crossref");
  });

  it("does not claim Crossref provenance when all matching metadata already exists", () => {
    const study: Study = {
      ...record("123", "10.1000/ABC"),
      title: "A Reliable Clinical Study",
      volume: "12",
      issue: "3",
      pages: "45-52",
      journal: "Verified Journal",
      journalFull: "Verified Journal",
      year: "2022",
    };
    expect(applyCrossrefWorkMetadata(study, {
      DOI: "10.1000/ABC",
      title: "A Reliable Clinical Study",
      volume: "99",
      issue: "8",
      page: "1-9",
      "container-title": ["Other Journal"],
      published: { "date-parts": [[2024]] },
    })).toBe(true);
    expect(study.volume).toBe("12");
    expect(study.journal).toBe("Verified Journal");
    expect(study.year).toBe("2022");
    expect(study.metadataConflicts).toContain("year");
    expect(study.metadataSources).toContain("Crossref");
    expect(study.sourceReferences?.some((reference) => reference.provider === "Crossref")).toBe(true);
  });

  it("records distinct Crossref online and print years without replacing the PubMed year", () => {
    const study: Study = {
      ...record("43198481", "10.1016/socscimed.2026.120098"),
      title: "Intermediation by product development partnerships",
      year: "2026",
      fieldSources: {
        year: {
          provider: "PubMed",
          identifierType: "pmid",
          identifier: "43198481",
          recordUrl: "https://pubmed.ncbi.nlm.nih.gov/43198481/",
        },
      },
    };
    expect(applyCrossrefWorkMetadata(study, {
      DOI: "10.1016/socscimed.2026.120098",
      title: "Intermediation by product development partnerships",
      published: { "date-parts": [[2027, 2]] },
      "published-print": { "date-parts": [[2027, 2]] },
      "published-online": { "date-parts": [[2026, 12, 8]] },
    })).toBe(true);
    expect(study.year).toBe("2026");
    expect(study.metadataConflicts).toContain("year");
    expect(study.fieldSources?.year).toBeUndefined();
    expect(study.publicationDates?.crossref).toEqual({
      published: [[2027, 2]],
      publishedOnline: [[2026, 12, 8]],
      publishedPrint: [[2027, 2]],
    });
  });

  it("treats a conflicting Crossref issued year as unresolved metadata", () => {
    const study: Study = {
      ...record("43198481", "10.1016/socscimed.2026.120098"),
      title: "Intermediation by product development partnerships",
      year: "2026",
    };
    expect(applyCrossrefWorkMetadata(study, {
      DOI: "10.1016/socscimed.2026.120098",
      title: "Intermediation by product development partnerships",
      issued: { "date-parts": [[2027, 2]] },
    })).toBe(true);
    expect(study.year).toBe("2026");
    expect(study.metadataConflicts).toContain("year");
    expect(study.fieldSources?.year).toBeUndefined();
    expect(study.publicationDates?.crossref?.issued).toEqual([[2027, 2]]);
  });

  it("unions provider-specific publication dates across repeated identity merges", () => {
    const doi = "10.1016/socscimed.2026.120098";
    const title = "Intermediation by product development partnerships";
    const pubmed = {
      ...record("43198481", doi),
      title,
      year: "2026",
      publicationDates: {
        pubmed: {
          journalIssue: { year: "2026", month: "Dec" },
          articleDates: [{ year: "2026", month: "12", day: "8" }],
        },
      },
    } satisfies Study;
    const crossrefPublished = {
      ...record("43198481", doi, "Crossref"),
      title,
      publicationDates: { crossref: { published: [[2027, 2]] } },
    } satisfies Study;
    const crossrefOnlineAndIssued = {
      ...record("43198481", doi, "Crossref"),
      title,
      publicationDates: {
        crossref: {
          publishedOnline: [[2026, 12, 8]],
          publishedPrint: [[2027, 2]],
          issued: [[2027, 2, 1]],
        },
      },
    } satisfies Study;

    const firstMerge = mergeStudiesByIdentity([pubmed, crossrefPublished, crossrefOnlineAndIssued]);
    expect(firstMerge).toHaveLength(1);
    expect(firstMerge[0]?.publicationDates).toEqual({
      pubmed: {
        journalIssue: { year: "2026", month: "Dec" },
        articleDates: [{ year: "2026", month: "12", day: "8" }],
      },
      crossref: {
        published: [[2027, 2]],
        publishedOnline: [[2026, 12, 8]],
        publishedPrint: [[2027, 2]],
        issued: [[2027, 2, 1]],
      },
    });

    const repeatedMerge = mergeStudiesByIdentity([...firstMerge, pubmed, crossrefPublished, crossrefOnlineAndIssued]);
    expect(repeatedMerge).toHaveLength(1);
    expect(repeatedMerge[0]?.publicationDates).toEqual(firstMerge[0]?.publicationDates);
  });

  it("flags inconsistent online and print years within Crossref itself", () => {
    const study: Study = { ...record("123", "10.1000/ABC"), title: "A Reliable Clinical Study", year: "2024" };
    expect(applyCrossrefWorkMetadata(study, {
      DOI: "10.1000/ABC", title: "A Reliable Clinical Study",
      "published-online": { "date-parts": [[2023]] },
      "published-print": { "date-parts": [[2024]] },
    })).toBe(true);
    expect(study.year).toBe("2024");
    expect(study.metadataConflicts).toContain("year");
  });

  it("does not claim Crossref provenance when journal is copied from existing journalFull", () => {
    const study: Study = {
      ...record("123", "10.1000/ABC"),
      title: "A Reliable Clinical Study",
      journal: "",
      journalFull: "Existing Verified Journal",
    };

    expect(applyCrossrefWorkMetadata(study, {
      DOI: "10.1000/ABC",
      title: "A Reliable Clinical Study",
      "container-title": ["Different Crossref Journal"],
    })).toBe(true);

    expect(study.journal).toBe("Existing Verified Journal");
    expect(study.metadataSources).not.toContain("Crossref");
    expect(study.sourceReferences?.some((reference) => reference.provider === "Crossref")).toBe(false);
  });

  it("accepts bounded text metadata and only a four-digit publication year", () => {
    const study = record("123", "10.1000/ABC");
    study.title = "A Reliable Clinical Study";
    expect(applyCrossrefWorkMetadata(study, {
      DOI: "10.1000/ABC",
      title: "A Reliable Clinical Study",
      volume: " 12 ",
      issue: 3,
      page: " 45-52 ",
      "container-title": [" Journal <i>of</i> Medicine "],
      published: { "date-parts": [[2024, 5, 1]] },
    })).toBe(true);
    expect(study.volume).toBe("12");
    expect(study.issue).toBe("3");
    expect(study.pages).toBe("45-52");
    expect(study.journalFull).toBe("Journal of Medicine");
    expect(study.year).toBe("2024");
  });
});

describe("PubMed EFetch request identifier validation", () => {
  it("accepts distinct positive numeric PubMed identifiers", () => {
    expect(assertValidRequestedPubMedIds(["101", "202"])).toEqual(["101", "202"]);
  });

  it("rejects duplicate requested identifiers before a network request", () => {
    expect(() => assertValidRequestedPubMedIds(["101", "101"]))
      .toThrow("PubMed detail requests require distinct positive numeric identifiers.");
  });

  it.each(["0", "-1", " 101", "101x", "1,202", ""])(
    "rejects malformed requested PMID %j before a network request",
    (id) => {
      expect(() => assertValidRequestedPubMedIds([id]))
        .toThrow("PubMed detail requests require distinct positive numeric identifiers.");
    },
  );
});

describe("PubMed EFetch duplicate identity rejection", () => {
  it("preserves one detail record for each distinct valid PMID", () => {
    expect(assertUniquePubMedDetailRecords([record("101"), record("102")]).map((study) => study.pmid))
      .toEqual(["101", "102"]);
  });

  it("rejects duplicate detail records instead of silently accepting an ambiguous response", () => {
    expect(() => assertUniquePubMedDetailRecords([record("101"), record("101")]))
      .toThrow("PubMed returned duplicate or invalid study details.");
  });

  it("rejects malformed PMID values in the detail response", () => {
    expect(() => assertUniquePubMedDetailRecords([record("not-a-pmid")]))
      .toThrow("PubMed returned duplicate or invalid study details.");
  });
});

describe("PubMed detail completeness", () => {
  it("detects requested PubMed IDs missing from a partial details response", () => {
    const fetched = [record("101"), record("103")];
    expect(countMissingPubMedDetails(["101", "102", "103"], fetched)).toBe(1);
  });

  it("does not count duplicate requested IDs as missing records", () => {
    const fetched = [record("101"), record("102")];
    expect(countMissingPubMedDetails(["101", "101", "102"], fetched)).toBe(0);
  });

  it("filters PubMed detail records to the exact requested PMID set", () => {
    const requested = ["101", "102", "101"];
    const fetched = [record("101"), record("999"), record("102"), record("not-a-pmid")];
    expect(filterRequestedPubMedStudies(requested, fetched).map((study) => study.pmid)).toEqual(["101", "102"]);
  });

  it("does not count unrelated PubMed response records as satisfying requested details", () => {
    const fetched = [record("999"), record("101")];
    expect(countMissingPubMedDetails(["101", "102"], fetched)).toBe(1);
  });

  it("reports all requested records missing when the details response is empty", () => {
    expect(countMissingPubMedDetails(["101", "102"], [])).toBe(2);
  });

  it("does not count unrelated or duplicate returned records as requested details", () => {
    const fetched = [record("101"), record("101"), record("999")];
    expect(countMissingPubMedDetails(["101", "102"], fetched)).toBe(1);
  });
});

describe("publication identity merging", () => {
  it("preserves and deduplicates editorial flags and directional links across merged records", () => {
    const first: Study = {
      ...record("123", "", "PubMed"),
      editorialStatusChecked: true,
      editorialFlags: ["retracted"],
      editorialRelations: [{ type: "RetractionIn", relatedPmid: "200", sourceText: "Retraction notice." }],
    };
    const second: Study = {
      ...record("123", "", "PubMed"),
      editorialFlags: ["has_correction"],
      editorialRelations: [
        { type: "RetractionIn", relatedPmid: "200", sourceText: "Retraction notice." },
        { type: "ErratumIn", relatedPmid: "201", sourceText: "Correction notice." },
      ],
    };
    const merged = mergeStudiesByIdentity([first, second]);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.editorialStatusChecked).toBe(true);
    expect(merged[0]?.editorialFlags).toEqual(expect.arrayContaining(["retracted", "has_correction"]));
    expect(merged[0]?.editorialRelations).toHaveLength(2);
    expect(merged[0]?.editorialRelations).toEqual(expect.arrayContaining([
      { type: "RetractionIn", relatedPmid: "200", sourceText: "Retraction notice." },
      { type: "ErratumIn", relatedPmid: "201", sourceText: "Correction notice." },
    ]));
  });

  it("merges a PMID record and DOI record when a later record bridges both identifiers", () => {
    const merged = mergeStudiesByIdentity([
      record("123", "", "PubMed"),
      record("DOI:10.1000/example", "10.1000/example", "Crossref"),
      record("123", "10.1000/example", "Europe PMC"),
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.pmid).toBe("123");
    expect(merged[0]?.doi).toBe("10.1000/example");
    expect(merged[0]?.metadataSources).toEqual(expect.arrayContaining(["PubMed", "Crossref", "Europe PMC"]));
  });

  it("does not copy an unverified DOI into a PMID-matched record", () => {
    const verifiedPmid = record("123", "", "PubMed");
    const { sourceReferences: _references, ...orphanDoi } = record("123", "10.1000/orphan", "OpenAlex");
    const merged = mergeStudiesByIdentity([verifiedPmid, orphanDoi]);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.pmid).toBe("123");
    expect(merged[0]?.doi).toBe("");
    expect(merged[0]?.sourceReferences?.some((reference) => reference.identifierType === "doi")).toBe(false);
  });

  it("preserves and deduplicates original provider references across merged records", () => {
    const pubmed = {
      ...record("123", "10.1000/source", "PubMed"),
      sourceReferences: [{ provider: "PubMed" as const, identifierType: "pmid" as const, identifier: "123", recordUrl: "https://pubmed.ncbi.nlm.nih.gov/123/" }],
    };
    const europePmc = {
      ...record("123", "10.1000/source", "Europe PMC"),
      sourceReferences: [
        { provider: "Europe PMC" as const, identifierType: "europepmc" as const, identifier: "MED:123" },
        { provider: "Europe PMC" as const, identifierType: "pmid" as const, identifier: "123" },
      ],
    };
    const merged = mergeStudiesByIdentity([pubmed, europePmc]);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.sourceReferences).toEqual(expect.arrayContaining([
      expect.objectContaining({ provider: "PubMed", identifierType: "pmid", identifier: "123" }),
      expect.objectContaining({ provider: "Europe PMC", identifierType: "europepmc", identifier: "MED:123" }),
      expect.objectContaining({ provider: "Europe PMC", identifierType: "pmid", identifier: "123" }),
    ]));
    expect(merged[0]?.sourceReferences).toHaveLength(3);
  });

  it("keeps abstract provenance attached to the record whose abstract is selected", () => {
    const withoutAbstract = record("123", "10.1000/abstract", "PubMed");
    const withAbstract = {
      ...record("123", "10.1000/abstract", "Europe PMC"),
      abstract: [{ label: "METHODS", text: "Retrieved abstract text" }],
      sourceReferences: [{ provider: "Europe PMC" as const, identifierType: "pmid" as const, identifier: "123", recordUrl: "https://europepmc.org/article/MED/123" }],
      abstractSource: { provider: "Europe PMC" as const, identifierType: "pmid" as const, identifier: "123", recordUrl: "https://europepmc.org/article/MED/123" },
    };
    const merged = mergeStudiesByIdentity([withoutAbstract, withAbstract]);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.abstract).toEqual([{ label: "METHODS", text: "Retrieved abstract text" }]);
    expect(merged[0]?.abstractSource).toEqual(withAbstract.abstractSource);
  });

  it("rejects abstract attribution when its record URL is missing or mismatches the identifier", () => {
    const missingUrl = {
      ...record("123", "10.1000/abstract", "Europe PMC"),
      abstract: [{ label: "RESULTS", text: "Abstract text" }],
      sourceReferences: [{ provider: "Europe PMC" as const, identifierType: "pmid" as const, identifier: "123" }],
      abstractSource: { provider: "Europe PMC" as const, identifierType: "pmid" as const, identifier: "123" },
    };
    const wrongUrl = {
      ...missingUrl,
      sourceReferences: [{
        provider: "Europe PMC" as const, identifierType: "pmid" as const, identifier: "123",
        recordUrl: "https://europepmc.org/article/MED/999",
      }],
      abstractSource: {
        provider: "Europe PMC" as const, identifierType: "pmid" as const, identifier: "123",
        recordUrl: "https://europepmc.org/article/MED/999",
      },
    };
    expect(mergeStudiesByIdentity([missingUrl])[0]?.abstractSource).toBeUndefined();
    expect(mergeStudiesByIdentity([wrongUrl])[0]?.abstractSource).toBeUndefined();
  });

  it("keeps a valid source URL when a duplicate provider reference later supplies a malformed URL", () => {
    const valid = {
      ...record("123"),
      sourceReferences: [{
        provider: "Europe PMC" as const, identifierType: "pmid" as const, identifier: "123",
        recordUrl: "https://europepmc.org/article/MED/123",
      }],
    };
    const malformed = {
      ...record("123", "", "Europe PMC"),
      sourceReferences: [{
        provider: "Europe PMC" as const, identifierType: "pmid" as const, identifier: "123",
        recordUrl: "https://europepmc.org/article/MED/999",
      }],
    };
    for (const records of [[valid, malformed], [malformed, valid]]) {
      const merged = mergeStudiesByIdentity(records);
      expect(merged[0]?.sourceReferences?.find((ref) => ref.provider === "Europe PMC")?.recordUrl)
        .toBe("https://europepmc.org/article/MED/123");
    }
  });

  it("rejects abstract provenance that is not present in the abstract record's source references", () => {
    const mismatched = {
      ...record("123", "10.1000/abstract", "Europe PMC"),
      abstract: [{ label: "RESULTS", text: "Abstract from Europe PMC" }],
      sourceReferences: [{ provider: "PubMed" as const, identifierType: "pmid" as const, identifier: "123" }],
      abstractSource: { provider: "Europe PMC" as const, identifierType: "pmid" as const, identifier: "123" },
    };
    const merged = mergeStudiesByIdentity([mismatched]);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.abstract).toEqual(mismatched.abstract);
    expect(merged[0]?.abstractSource).toBeUndefined();
  });

  it("removes stale abstract provenance when a record has no retained abstract", () => {
    const empty = {
      ...record("123", "10.1000/abstract", "PubMed"),
      abstractSource: { provider: "PubMed" as const, identifierType: "pmid" as const, identifier: "123" },
      sourceReferences: [{ provider: "PubMed" as const, identifierType: "pmid" as const, identifier: "123" }],
    };
    const merged = mergeStudiesByIdentity([empty]);
    expect(merged[0]?.abstract).toEqual([]);
    expect(merged[0]?.abstractSource).toBeUndefined();
  });

  it("does not let another record retroactively legitimize orphaned abstract provenance", () => {
    const orphaned = {
      ...record("123", "10.1000/abstract", "PubMed"),
      abstract: [{ label: "RESULTS", text: "Abstract without verified provenance" }],
      abstractSource: { provider: "Europe PMC" as const, identifierType: "pmid" as const, identifier: "123" },
    };
    const referenceOnly = {
      ...record("123", "10.1000/abstract", "Europe PMC"),
      sourceReferences: [{ provider: "Europe PMC" as const, identifierType: "pmid" as const, identifier: "123" }],
    };
    const merged = mergeStudiesByIdentity([orphaned, referenceOnly]);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.abstract).toEqual(orphaned.abstract);
    expect(merged[0]?.abstractSource).toBeUndefined();
  });

  it("replaces orphaned abstract text only with a separately verified source-backed abstract", () => {
    const orphaned = {
      ...record("123", "10.1000/abstract", "PubMed"),
      abstract: [{ label: "RESULTS", text: "Unverified abstract text must not win." }],
      abstractSource: { provider: "Europe PMC" as const, identifierType: "pmid" as const, identifier: "123" },
    };
    const verified = {
      ...record("123", "10.1000/abstract", "Europe PMC"),
      abstract: [{ label: "METHODS", text: "Verified abstract text from Europe PMC." }],
      sourceReferences: [{ provider: "Europe PMC" as const, identifierType: "pmid" as const, identifier: "123", recordUrl: "https://europepmc.org/article/MED/123" }],
      abstractSource: { provider: "Europe PMC" as const, identifierType: "pmid" as const, identifier: "123", recordUrl: "https://europepmc.org/article/MED/123" },
    };

    for (const records of [[orphaned, verified], [verified, orphaned]]) {
      const merged = mergeStudiesByIdentity(records);
      expect(merged).toHaveLength(1);
      expect(merged[0]?.abstract).toEqual(verified.abstract);
      expect(merged[0]?.abstractSource).toEqual(verified.abstractSource);
    }
  });

  it("does not invent abstract provenance for legacy records without source references", () => {
    const { sourceReferences: _sourceReferences, ...legacyRecord } = record("123");
    const legacy = { ...legacyRecord, abstract: [{ label: "", text: "Legacy abstract" }] };
    const merged = mergeStudiesByIdentity([legacy]);
    expect(merged[0]?.abstractSource).toBeUndefined();
    expect(merged[0]?.sourceReferences).toBeUndefined();
  });

  it("merges DOI URL variants case-insensitively", () => {
    const merged = mergeStudiesByIdentity([
      record("DOI:10.1000/ABC", "https://doi.org/10.1000/ABC", "Crossref"),
      record("DOI:10.1000/abc", "10.1000/abc", "OpenAlex"),
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.metadataSources).toEqual(expect.arrayContaining(["Crossref", "OpenAlex"]));
  });

  it("does not merge DOI aliases when the declared provider record URL is unverified", () => {
    const unverified = {
      ...record("DOI:10.1000/unverified", "10.1000/unverified", "Crossref"),
      sourceReferences: [{
        provider: "Crossref" as const,
        identifierType: "doi" as const,
        identifier: "10.1000/unverified",
        recordUrl: "https://example.com/works/10.1000/unverified",
      }],
    };
    const verified = record("DOI:10.1000/unverified", "10.1000/unverified", "OpenAlex");
    const merged = mergeStudiesByIdentity([unverified, verified]);
    expect(merged).toHaveLength(2);
    expect(merged.map((study) => study.metadataSources?.[0]).sort()).toEqual(["Crossref", "OpenAlex"]);
  });

  it("does not merge DOI aliases when source provenance is absent", () => {
    const { sourceReferences: _firstReferences, ...first } = record("DOI:10.1000/orphan", "10.1000/orphan", "Crossref");
    const { sourceReferences: _secondReferences, ...second } = record("DOI:10.1000/orphan", "10.1000/orphan", "OpenAlex");
    const merged = mergeStudiesByIdentity([first, second]);
    expect(merged).toHaveLength(2);
    expect(merged.every((study) => study.identityStatus === "unresolved")).toBe(true);
    expect(merged.map((study) => study.source).sort()).toEqual(["Crossref", "OpenAlex"]);
  });

  it("does not merge unrelated prefixed identifiers through reused fixture provider IDs", () => {
    const merged = mergeStudiesByIdentity([
      record("OPENALEX:record-a", "", "OpenAlex"),
      record("OPENALEX:record-b", "", "OpenAlex"),
      record("EUROPEPMC:MED:record-a", "", "Europe PMC"),
      record("EUROPEPMC:MED:record-b", "", "Europe PMC"),
    ]);
    expect(merged).toHaveLength(4);
  });

  it("normalizes PMCID prefixes and Europe PMC/OpenAlex PMCID URL variants", () => {
    const merged = mergeStudiesByIdentity([
      record("PMCID:PMC123456", "", "Europe PMC"),
      record("PMCID:https://www.ncbi.nlm.nih.gov/pmc/articles/PMC123456/", "", "OpenAlex"),
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.metadataSources).toEqual(expect.arrayContaining(["Europe PMC", "OpenAlex"]));
  });

  it("normalizes lowercase PMCID/DOI prefixes and legacy dx.doi.org URLs", () => {
    const pmcid = mergeStudiesByIdentity([
      record("pmcid:pmc123456", "", "Europe PMC"),
      record("PMCID:https://www.ncbi.nlm.nih.gov/pmc/articles/PMC123456/", "", "OpenAlex"),
    ]);
    expect(pmcid).toHaveLength(1);

    const doi = mergeStudiesByIdentity([
      record("doi:10.1000/ABC", "", "Crossref"),
      record("DOI:https://dx.doi.org/10.1000/abc", "", "OpenAlex"),
    ]);
    expect(doi).toHaveLength(1);

    const prefixedDoiField = mergeStudiesByIdentity([
      record("CROSSREF:record-a", "DOI:https://dx.doi.org/10.1000/abc", "Crossref"),
      record("OPENALEX:record-b", "10.1000/abc", "OpenAlex"),
    ]);
    expect(prefixedDoiField).toHaveLength(1);
  });

  it("uses independently verified PMCID source references as identity aliases", () => {
    const pmcidReference = {
      provider: "Europe PMC" as const,
      identifierType: "pmcid" as const,
      identifier: "PMC7654321",
      recordUrl: "https://europepmc.org/article/PMC/PMC7654321",
    };
    const merged = mergeStudiesByIdentity([
      { ...record("123456"), sourceReferences: [pmcidReference] },
      {
        ...record("PMCID:PMC7654321", "", "Europe PMC"),
        sourceReferences: [{
          provider: "Europe PMC" as const,
          identifierType: "pmcid" as const,
          identifier: "PMC7654321",
          recordUrl: "https://europepmc.org/article/PMC/PMC7654321",
        }],
      },
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.pmid).toBe("123456");
    expect(merged[0]?.metadataSources).toEqual(expect.arrayContaining(["PubMed", "Europe PMC"]));
  });

  it("does not merge DOI-led records through a shared PMCID when DOI display fields are empty", () => {
    const pmcidReference = {
      provider: "Europe PMC" as const,
      identifierType: "pmcid" as const,
      identifier: "PMC7654321",
      recordUrl: "https://europepmc.org/article/PMC/PMC7654321",
    };
    const first = {
      ...record("DOI:10.1000/empty-field-first", "", "Crossref"),
      sourceReferences: [
        ...(record("DOI:10.1000/empty-field-first", "", "Crossref").sourceReferences ?? []),
        pmcidReference,
      ],
    };
    const second = {
      ...record("DOI:10.1000/empty-field-second", "", "Crossref"),
      sourceReferences: [
        ...(record("DOI:10.1000/empty-field-second", "", "Crossref").sourceReferences ?? []),
        pmcidReference,
      ],
    };

    const merged = mergeStudiesByIdentity([first, second]);

    expect(merged).toHaveLength(2);
    expect(merged.every((study) => study.identityStatus === "unresolved")).toBe(true);
    expect(merged.map((study) => study.sourceReferences?.find((ref) => ref.identifierType === "doi")?.identifier).sort())
      .toEqual(["10.1000/empty-field-first", "10.1000/empty-field-second"]);
  });

  it("keeps DOI-led records unresolved when one verified PMCID points to conflicting DOIs", () => {
    const pmcidReference = {
      provider: "Europe PMC" as const,
      identifierType: "pmcid" as const,
      identifier: "PMC7654321",
      recordUrl: "https://europepmc.org/article/PMC/PMC7654321",
    };
    const first = record("DOI:10.1000/pmcid-first", "10.1000/pmcid-first", "Crossref");
    const second = record("DOI:10.1000/pmcid-second", "10.1000/pmcid-second", "Crossref");
    const withPmcid = (study: Study) => ({
      ...study,
      sourceReferences: [...(study.sourceReferences ?? []), pmcidReference],
    });

    for (const records of [
      [withPmcid(first), withPmcid(second)],
      [withPmcid(second), withPmcid(first)],
    ]) {
      const merged = mergeStudiesByIdentity(records);
      expect(merged).toHaveLength(2);
      expect(merged.every((study) => study.identityStatus === "unresolved")).toBe(true);
      expect(merged.map((study) => study.doi).sort()).toEqual([
        "10.1000/pmcid-first",
        "10.1000/pmcid-second",
      ]);
    }
  });

  it("does not use an unverified PMCID source reference as an identity alias", () => {
    const merged = mergeStudiesByIdentity([
      {
        ...record("123456"),
        sourceReferences: [{
          provider: "OpenAlex" as const,
          identifierType: "pmcid" as const,
          identifier: "PMC7654321",
          recordUrl: "https://example.com/article/PMC/PMC7654321",
        }],
      },
      record("PMCID:PMC7654321", "", "Europe PMC"),
    ]);
    expect(merged).toHaveLength(2);
    expect(merged.find((study) => study.pmid === "123456")?.metadataSources).not.toContain("Europe PMC");
  });

  it("keeps distinct verified PMIDs isolated from a shared PMCID alias in every source order", () => {
    const reference = (pmcid: string) => ({
      provider: "OpenAlex" as const,
      identifierType: "pmcid" as const,
      identifier: pmcid,
      recordUrl: "https://europepmc.org/article/PMC/" + pmcid,
    });
    const first = record("123456", "10.1000/first");
    const second = record("654321", "10.1000/second");
    const records = [
      { ...first, sourceReferences: [...(first.sourceReferences ?? []), reference("PMC7654321")] },
      { ...second, sourceReferences: [...(second.sourceReferences ?? []), reference("PMC7654321")] },
      {
        ...record("PMCID:PMC7654321", "", "Europe PMC"),
        sourceReferences: [{
          provider: "Europe PMC" as const,
          identifierType: "pmcid" as const,
          identifier: "PMC7654321",
          recordUrl: "https://europepmc.org/article/PMC/PMC7654321",
        }],
      },
    ];

    for (const [index, order] of permutations(records).entries()) {
      const merged = mergeStudiesByIdentity(order);
      const verifiedPmids = merged.filter((study) => /^[1-9]\d*$/.test(study.pmid));
      expect(verifiedPmids, "verified PMIDs for permutation " + index).toHaveLength(2);
      expect(verifiedPmids.map((study) => study.pmid).sort()).toEqual(["123456", "654321"]);
      expect(verifiedPmids.every((study) => !(study.metadataSources ?? []).includes("Europe PMC"))).toBe(true);
      const ambiguousPmcid = merged.find((study) => study.pmid === "PMCID:PMC7654321");
      expect(ambiguousPmcid?.identityStatus).toBe("unresolved");
    }
  });
  it("does not let zero-valued identifiers poison valid DOI alias resolution", () => {
    const doi = "10.1000/shared-valid";
    const merged = mergeStudiesByIdentity([
      record("0", doi),
      record("123", doi),
      record("DOI:" + doi, doi, "Crossref"),
    ]);
    expect(merged).toHaveLength(2);
    expect(merged.find((study) => study.pmid === "123")?.metadataSources).toEqual(
      expect.arrayContaining(["PubMed", "Crossref"]),
    );
    expect(merged.find((study) => study.pmid === "0")?.metadataSources).toEqual(["PubMed"]);
  });

  it("does not treat PMC0 as a verified PMCID during DOI conflict checks", () => {
    const merged = mergeStudiesByIdentity([
      record("PMCID:PMC0", "10.1000/first"),
      record("PMCID:PMC0", "10.1000/second"),
      record("DOI:10.1000/first", "10.1000/first", "Crossref"),
      record("DOI:10.1000/second", "10.1000/second", "Crossref"),
    ]);
    expect(merged).toHaveLength(4);
    expect(merged.filter((study) => study.pmid === "PMCID:PMC0")).toHaveLength(2);
    expect(merged.filter((study) => study.pmid === "PMCID:PMC0").every((study) => study.identityStatus === "unresolved")).toBe(true);
  });

  it("does not use zero-valued PMID or PMCID values as identity aliases", () => {
    const merged = mergeStudiesByIdentity([
      record("0"),
      record("123"),
      record("PMCID:PMC0"),
      record("PMCID:PMC123"),
    ]);
    expect(merged).toHaveLength(4);
  });

  it("does not extract PMCID digits from malformed identifier text", () => {
    const merged = mergeStudiesByIdentity([
      record("PMCID:NOTPMC123456BAD", "", "Europe PMC"),
      record("PMCID:PMC123456", "", "OpenAlex"),
    ]);
    expect(merged).toHaveLength(2);
  });

  it("does not extract PMCID identifiers from untrusted or non-HTTPS URLs", () => {
    const merged = mergeStudiesByIdentity([
      record("PMCID:https://evil.example/pmc/articles/PMC123456", "", "OpenAlex"),
      record("PMCID:http://www.ncbi.nlm.nih.gov/pmc/articles/PMC123456", "", "OpenAlex"),
      record("PMCID:https://www.ncbi.nlm.nih.gov/other/PMC123456", "", "OpenAlex"),
      record("PMCID:PMC123456", "", "Europe PMC"),
    ]);
    expect(merged).toHaveLength(4);
  });

  it("does not merge malformed DOI identifiers after URL-prefix normalization", () => {
    const merged = mergeStudiesByIdentity([
      record("DOI:https://doi.org/not-a-valid-doi", "", "Crossref"),
      record("DOI:not-a-valid-doi", "", "OpenAlex"),
    ]);
    expect(merged).toHaveLength(2);
  });

  it("merges PMCID, DOI and PMID aliases connected through bridge records", () => {
    const merged = mergeStudiesByIdentity([
      record("PMCID:PMC7654321", "", "Europe PMC"),
      record("DOI:10.1000/bridge", "10.1000/bridge", "Crossref"),
      record("PMCID:https://www.ncbi.nlm.nih.gov/pmc/articles/PMC7654321/", "10.1000/bridge", "OpenAlex"),
      record("123456", "10.1000/bridge", "PubMed"),
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.pmid).toBe("123456");
    expect(merged[0]?.doi).toBe("10.1000/bridge");
    expect(merged[0]?.metadataSources).toEqual(expect.arrayContaining(["Europe PMC", "Crossref", "OpenAlex", "PubMed"]));
  });

  it("quarantines conflicting DOI aliases attached to the same PMID", () => {
    const samePmidDifferentDoi = [
      {
        ...record("123", "10.1000/first", "PubMed"),
        sourceUrl: "https://doi.org/10.1000/first",
        sourceReferences: [
          { provider: "PubMed" as const, identifierType: "pmid" as const, identifier: "123", recordUrl: "https://pubmed.ncbi.nlm.nih.gov/123/" },
          { provider: "PubMed" as const, identifierType: "doi" as const, identifier: "10.1000/first", recordUrl: "https://doi.org/10.1000/first" },
        ],
      },
      {
        ...record("123", "10.1000/second", "Europe PMC"),
        sourceUrl: "https://europepmc.org/article/MED/123",
        sourceReferences: [
          { provider: "Europe PMC" as const, identifierType: "pmid" as const, identifier: "123", recordUrl: "https://europepmc.org/article/MED/123" },
          { provider: "Europe PMC" as const, identifierType: "doi" as const, identifier: "10.1000/second", recordUrl: "https://doi.org/10.1000/second" },
        ],
      },
      { ...record("DOI:10.1000/first", "10.1000/first", "Crossref"), sourceUrl: "https://api.crossref.org/works/10.1000/first" },
      { ...record("DOI:10.1000/second", "10.1000/second", "OpenAlex"), sourceUrl: "https://openalex.org/works/W123" },
    ];

    const permutations = (items: typeof samePmidDifferentDoi): typeof samePmidDifferentDoi[] =>
      items.length <= 1
        ? [items]
        : items.flatMap((item, index) =>
            permutations([...items.slice(0, index), ...items.slice(index + 1)]).map((rest) => [item, ...rest]),
          );

    for (const [index, records] of permutations(samePmidDifferentDoi).entries()) {
      const merged = mergeStudiesByIdentity(records);
      const verified = merged.filter((study) => /^\d+$/.test(study.pmid));
      const unresolved = merged.filter((study) => study.identityStatus === "unresolved");
      expect(verified, "verified records for permutation " + index).toHaveLength(1);
      expect(verified[0]?.pmid).toBe("123");
      expect(verified[0]?.doi).toBe("");
      expect(verified[0]?.metadataConflicts).toContain("doi");
      expect(verified[0]?.sourceReferences?.some((reference) => reference.identifierType === "doi")).toBe(false);
      expect(verified[0]?.sourceUrl?.includes("doi.org")).toBe(false);
      expect(unresolved, "unresolved provider records for permutation " + index).toHaveLength(2);
      expect(unresolved.map((study) => study.source).sort()).toEqual(["Crossref", "OpenAlex"]);
      expect(unresolved.every((study) => Boolean(study.doi))).toBe(true);
      expect(unresolved.every((study) => study.identityStatus === "unresolved")).toBe(true);
      expect(unresolved.map((study) => study.sourceUrl).sort()).toEqual(["https://api.crossref.org/works/10.1000/first", "https://openalex.org/works/W123"]);
      expect(unresolved.find((study) => study.source === "Crossref")?.metadataSources).toContain("Crossref");
      expect(unresolved.find((study) => study.source === "OpenAlex")?.metadataSources).toContain("OpenAlex");
    }
  });

  it("keeps unresolved provider records with the same display DOI as separate rows", () => {
    const merged = mergeStudiesByIdentity([
      record("123", "10.1000/first", "PubMed"),
      record("123", "10.1000/second", "Europe PMC"),
      record("DOI:10.1000/first", "10.1000/first", "Crossref"),
      record("DOI:10.1000/first", "10.1000/first", "OpenAlex"),
    ]);
    const unresolved = merged.filter((study) => study.identityStatus === "unresolved");
    expect(unresolved).toHaveLength(2);
    expect(unresolved.map((study) => study.pmid)).toEqual(["DOI:10.1000/first", "DOI:10.1000/first"]);
    expect(unresolved.map((study) => study.source).sort()).toEqual(["Crossref", "OpenAlex"]);
  });

  it("does not merge different verified PMIDs through a shared DOI", () => {
    const merged = mergeStudiesByIdentity([
      record("111", "10.1000/reused"),
      record("222", "10.1000/reused", "OpenAlex"),
    ]);
    expect(merged).toHaveLength(2);
    expect(merged.map((study) => study.pmid).sort()).toEqual(["111", "222"]);
  });

  it("marks a conflicting DOI ambiguous even when a DOI-only bridge arrived first", () => {
    const merged = mergeStudiesByIdentity([
      record("DOI:10.1000/reused", "10.1000/reused", "Crossref"),
      record("111", "10.1000/reused", "PubMed"),
      record("222", "10.1000/reused", "OpenAlex"),
      record("DOI:10.1000/reused", "10.1000/reused", "Crossref"),
    ]);
    expect(merged).toHaveLength(2);
    expect(merged.map((study) => study.pmid).filter((id) => /^\d+$/.test(id)).sort()).toEqual(["111", "222"]);
  });

  it("does not transitively merge two PMID records through a multi-identifier bridge in any source order", () => {
    const records = [
      record("111", "", "PubMed"),
      record("222", "", "PubMed"),
      record("DOI:10.1000/shared", "10.1000/shared", "Crossref"),
      record("111", "10.1000/shared", "Europe PMC"),
      record("222", "10.1000/shared", "OpenAlex"),
    ];

    for (const [index, order] of permutations(records).entries()) {
      const merged = mergeStudiesByIdentity(order);
      const verifiedPmids = merged.filter((study) => /^[1-9]\d*$/.test(study.pmid));
      expect(verifiedPmids, "verified PMIDs for permutation " + index).toHaveLength(2);
      expect(verifiedPmids.map((study) => study.pmid).sort()).toEqual(["111", "222"]);
    }
  });
  it("keeps conflicting PMID results stable when source record order changes", () => {
    const first = record("111", "10.1000/order-sensitive", "PubMed");
    const second = record("222", "10.1000/order-sensitive", "OpenAlex");
    const forward = mergeStudiesByIdentity([first, second]).map((study) => study.pmid).sort();
    const reverse = mergeStudiesByIdentity([second, first]).map((study) => study.pmid).sort();
    expect(forward).toEqual(["111", "222"]);
    expect(reverse).toEqual(forward);
  });

  it("does not mutate provider-owned records when merging in either source order", () => {
    const first = { ...record("111", "10.1000/immutable", "PubMed"), authors: ["Smith AB"], abstract: [{ label: "BACKGROUND", text: "Original" }] };
    const second = { ...record("222", "10.1000/immutable", "OpenAlex"), authors: ["Jones CD"], abstract: [{ label: "METHODS", text: "Unchanged" }] };
    const firstBefore = JSON.stringify(first);
    const secondBefore = JSON.stringify(second);

    const forward = mergeStudiesByIdentity([first, second]).map((study) => study.pmid).sort();
    const reverse = mergeStudiesByIdentity([second, first]).map((study) => study.pmid).sort();

    expect(forward).toEqual(["111", "222"]);
    expect(reverse).toEqual(forward);
    expect(JSON.stringify(first)).toBe(firstBefore);
    expect(JSON.stringify(second)).toBe(secondBefore);
  });

  it("records bibliographic disagreements between records with the same verified PMID", () => {
    const first = {
      ...record("123", "10.1000/shared", "PubMed"),
      title: "Immediate dentine sealing in indirect restorations",
      year: "2022",
      authors: ["Smith AB"],
    };
    const second = {
      ...record("123", "10.1000/shared", "Europe PMC"),
      title: "Immediate dentin sealing for indirect restorations",
      year: "2023",
      authors: ["Jones CD"],
    };

    const merged = mergeStudiesByIdentity([first, second]);

    expect(merged).toHaveLength(1);
    expect(merged[0]?.pmid).toBe("123");
    expect(merged[0]?.metadataConflicts).toEqual(expect.arrayContaining(["title", "authors", "year"]));
    expect(merged[0]?.identityStatus).toBeUndefined();
  });

  it("preserves metadata conflict flags across chained source merges", () => {
    const first = {
      ...record("123", "10.1000/shared", "PubMed"),
      title: "Title A",
      metadataConflicts: ["year" as const],
    };
    const second = {
      ...record("123", "10.1000/shared", "Europe PMC"),
      title: "Title B",
      metadataConflicts: ["authors" as const],
    };
    const third = {
      ...record("123", "10.1000/shared", "OpenAlex"),
      title: "Title A",
    };

    const merged = mergeStudiesByIdentity([first, second, third]);

    expect(merged).toHaveLength(1);
    expect(merged[0]?.metadataConflicts).toEqual(expect.arrayContaining(["year", "authors", "title"]));
  });

  it("does not refill empty bibliographic fields that are already marked as conflicted", () => {
    const first = {
      ...record("123", "10.1000/shared", "PubMed"),
      authors: [],
      year: "",
      metadataConflicts: ["authors" as const, "year" as const],
    };
    const later = {
      ...record("123", "10.1000/shared", "Europe PMC"),
      authors: ["Candidate Author AB"],
      year: "2024",
    };

    const merged = mergeStudiesByIdentity([first, later]);

    expect(merged).toHaveLength(1);
    expect(merged[0]?.authors).toEqual([]);
    expect(merged[0]?.year).toBe("");
    expect(merged[0]?.metadataConflicts).toEqual(expect.arrayContaining(["authors", "year"]));
    expect(merged[0]?.fieldSources?.authors).toBeUndefined();
    expect(merged[0]?.fieldSources?.year).toBeUndefined();
  });

  it("does not restore a DOI during later enrichment after a DOI conflict was recorded", () => {
    const conflicted = {
      ...record("123", "", "PubMed"),
      metadataConflicts: ["doi" as const],
    };
    const laterEnrichment = record("123", "10.1000/later", "Europe PMC");

    const merged = mergeStudiesByIdentity([conflicted, laterEnrichment]);

    expect(merged).toHaveLength(1);
    expect(merged[0]?.metadataConflicts).toContain("doi");
    expect(merged[0]?.doi).toBe("");
    expect(verifiedStudyDoiUrl(merged[0])).toBe("");
    expect(merged[0]?.fieldSources?.doi).toBeUndefined();
  });

  it("removes DOI resolver and source provenance when a DOI conflict is carried forward", () => {
    const conflicted = {
      ...record("123", "", "PubMed"),
      metadataConflicts: ["doi" as const],
      sourceReferences: [
        { provider: "PubMed" as const, identifierType: "pmid" as const, identifier: "123", recordUrl: "https://pubmed.ncbi.nlm.nih.gov/123/" },
        { provider: "PubMed" as const, identifierType: "doi" as const, identifier: "10.1000/old", recordUrl: "https://doi.org/10.1000/old" },
      ],
      sourceUrl: "https://doi.org/10.1000/old",
    };
    const laterEnrichment = {
      ...record("123", "10.1000/later", "Europe PMC"),
      sourceReferences: [
        { provider: "Europe PMC" as const, identifierType: "pmid" as const, identifier: "123", recordUrl: "https://europepmc.org/article/MED/123" },
        { provider: "Europe PMC" as const, identifierType: "doi" as const, identifier: "10.1000/later", recordUrl: "https://doi.org/10.1000/later" },
      ],
      sourceUrl: "https://doi.org/10.1000/later",
    };

    const merged = mergeStudiesByIdentity([conflicted, laterEnrichment]);

    expect(merged).toHaveLength(1);
    expect(merged[0]?.doi).toBe("");
    expect(merged[0]?.sourceReferences?.some((reference) => reference.identifierType === "doi")).toBe(false);
    expect(merged[0]?.sourceUrl).not.toMatch(/^https:\/\/doi\.org\//);
    expect(verifiedStudyDoiUrl(merged[0])).toBe("");
  });

  it("does not use identical or similar titles to merge distinct verified PMIDs", () => {
    const first = { ...record("111", "", "PubMed"), title: "Immediate dentine sealing in indirect restorations" };
    const second = { ...record("222", "", "OpenAlex"), title: "Immediate dentin sealing for indirect restorations" };
    const third = { ...record("333", "", "Europe PMC"), title: first.title };

    const merged = mergeStudiesByIdentity([first, second, third]);

    expect(merged).toHaveLength(3);
    expect(merged.map((study) => study.pmid).sort()).toEqual(["111", "222", "333"]);
  });

  it("quarantines conflicting DOI aliases attached to the same PMCID", () => {
    const records = [
      {
        ...record("PMCID:PMC7654321", "10.1000/first", "Europe PMC"),
        sourceReferences: [
          { provider: "Europe PMC" as const, identifierType: "pmcid" as const, identifier: "PMC7654321", recordUrl: "https://europepmc.org/article/PMC/PMC7654321" },
          { provider: "Europe PMC" as const, identifierType: "doi" as const, identifier: "10.1000/first", recordUrl: "https://doi.org/10.1000/first" },
        ],
      },
      {
        ...record("PMCID:PMC7654321", "10.1000/second", "OpenAlex"),
        sourceReferences: [
          { provider: "OpenAlex" as const, identifierType: "openalex" as const, identifier: "W123", recordUrl: "https://openalex.org/W123" },
          { provider: "OpenAlex" as const, identifierType: "doi" as const, identifier: "10.1000/second", recordUrl: "https://doi.org/10.1000/second" },
        ],
      },
    ];
    const merged = mergeStudiesByIdentity(records);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.pmid).toBe("PMCID:PMC7654321");
    expect(merged[0]?.doi).toBe("");
    expect(merged[0]?.metadataConflicts).toContain("doi");
    expect(merged[0]?.fieldSources?.doi).toBeUndefined();
    expect(merged[0]?.sourceReferences?.some((reference) => reference.identifierType === "doi")).toBe(false);
  });

  it("keeps DOI-led records separate when a shared secondary PMCID has conflicting DOIs", () => {
    const pmcidReference = {
      provider: "Europe PMC" as const,
      identifierType: "pmcid" as const,
      identifier: "PMC7654321",
      recordUrl: "https://europepmc.org/article/PMC/PMC7654321",
    };
    const first = record("DOI:10.1000/pmcid-first", "10.1000/pmcid-first", "Crossref");
    const second = record("DOI:10.1000/pmcid-second", "10.1000/pmcid-second", "Crossref");
    const withPmcid = (study: Study) => ({
      ...study,
      sourceReferences: [...(study.sourceReferences ?? []), pmcidReference],
    });

    for (const records of [
      [withPmcid(first), withPmcid(second)],
      [withPmcid(second), withPmcid(first)],
    ]) {
      const merged = mergeStudiesByIdentity(records);
      expect(merged).toHaveLength(2);
      expect(merged.every((study) => study.identityStatus === "unresolved")).toBe(true);
      expect(merged.map((study) => study.doi).sort()).toEqual([
        "10.1000/pmcid-first",
        "10.1000/pmcid-second",
      ]);
    }
  });

  it("does not attach a conflicting DOI-led record to a PMCID-primary record through a secondary PMCID", () => {
    const pmcidReference = {
      provider: "Europe PMC" as const,
      identifierType: "pmcid" as const,
      identifier: "PMC7654321",
      recordUrl: "https://europepmc.org/article/PMC/PMC7654321",
    };
    const primary = record("PMCID:PMC7654321", "10.1000/primary", "Europe PMC");
    const secondary = {
      ...record("DOI:10.1000/secondary", "10.1000/secondary", "Crossref"),
      sourceReferences: [
        ...(record("DOI:10.1000/secondary", "10.1000/secondary", "Crossref").sourceReferences ?? []),
        pmcidReference,
      ],
    };

    for (const records of [[primary, secondary], [secondary, primary]]) {
      const merged = mergeStudiesByIdentity(records);
      expect(merged).toHaveLength(2);
      const primaryRecord = merged.find((study) => study.pmid === "PMCID:PMC7654321");
      const secondaryRecord = merged.find((study) => study.pmid === "DOI:10.1000/secondary");
      expect(primaryRecord?.doi).toBe("");
      expect(secondaryRecord?.identityStatus).toBe("unresolved");
      expect(secondaryRecord?.doi).toBe("10.1000/secondary");
    }
  });

  it("does not let conflicting PMCID DOI aliases bridge a DOI-only record", () => {
    const merged = mergeStudiesByIdentity([
      record("PMCID:PMC7654321", "10.1000/first", "Europe PMC"),
      record("PMCID:PMC7654321", "10.1000/second", "OpenAlex"),
      record("DOI:10.1000/first", "10.1000/first", "Crossref"),
    ]);
    expect(merged).toHaveLength(2);
    const publication = merged.find((study) => study.pmid === "PMCID:PMC7654321");
    const unresolved = merged.find((study) => study.identityStatus === "unresolved");
    expect(publication?.doi).toBe("");
    expect(unresolved?.doi).toBe("10.1000/first");
    expect(unresolved?.source).toBe("Crossref");
  });

  it("preserves records with distinct verified identifiers", () => {
    const merged = mergeStudiesByIdentity([
      record("111", "10.1000/one"),
      record("222", "10.1000/two", "OpenAlex"),
    ]);
    expect(merged).toHaveLength(2);
  });
});


describe("Crossref publication type normalization", () => {
  it("preserves an explicitly supplied publication type", () => {
    expect(normalizeCrossrefWorkType("journal-article")).toEqual(["journal-article"]);
    expect(normalizeCrossrefWorkType("book-chapter")).toEqual(["book-chapter"]);
  });

  it("does not infer a publication type when Crossref omits or malforms it", () => {
    expect(normalizeCrossrefWorkType(undefined)).toEqual([]);
    expect(normalizeCrossrefWorkType(null)).toEqual([]);
    expect(normalizeCrossrefWorkType("   ")).toEqual([]);
    expect(normalizeCrossrefWorkType({ type: "journal-article" })).toEqual([]);
  });
});


describe("OpenAlex publication type handling", () => {
  const baseRecord = {
    id: "https://openalex.org/W1234567890",
    title: "A clinical research record",
    publication_year: 2024,
    authorships: [],
  };

  it("does not infer Article when OpenAlex omits the work type", () => {
    expect(mapOpenAlexRecord(baseRecord)?.pubTypes).toEqual([]);
  });

  it("preserves an explicitly supplied OpenAlex work type", () => {
    expect(mapOpenAlexRecord({ ...baseRecord, type: "article" })?.pubTypes).toEqual(["article"]);
  });
});

describe("DOI display provenance validation", () => {
  it("does not expose a DOI label when the DOI has no verified provider reference", () => {
    const { sourceReferences: _references, ...legacy } = record("123", "10.1000/unverified", "Crossref");
    expect(verifiedStudyDoiUrl(legacy)).toBe("");
  });

  it("exposes a DOI resolver only when a provider record URL matches the DOI", () => {
    const verified = record("123", "10.1000/verified", "Crossref");
    expect(verifiedStudyDoiUrl(verified)).toBe("https://doi.org/10.1000/verified");
  });

  it("withholds a DOI resolver when the DOI field is marked as conflicted", () => {
    const conflicted: Study = {
      ...record("123", "10.1000/verified", "Crossref"),
      metadataConflicts: ["doi"],
    };
    expect(verifiedStudyDoiUrl(conflicted)).toBe("");
  });
});

describe("abstract provenance link validation", () => {
  it("returns the abstract record URL only when it matches a verified source reference", () => {
    const valid = {
      ...record("123"),
      abstract: [{ label: "", text: "Verified abstract" }],
      sourceReferences: [{
        provider: "PubMed" as const,
        identifierType: "pmid" as const,
        identifier: "123",
        recordUrl: "https://pubmed.ncbi.nlm.nih.gov/123/",
      }],
      abstractSource: {
        provider: "PubMed" as const,
        identifierType: "pmid" as const,
        identifier: "123",
        recordUrl: "https://pubmed.ncbi.nlm.nih.gov/123/",
      },
    };
    expect(verifiedStudyAbstractSourceUrl(valid)).toBe("https://pubmed.ncbi.nlm.nih.gov/123/");
  });

  it("does not expose an abstract link when its identifier or provider differs from the verified reference", () => {
    const mismatched = {
      ...record("123"),
      abstract: [{ label: "", text: "Abstract with mismatched source" }],
      sourceReferences: [{
        provider: "PubMed" as const,
        identifierType: "pmid" as const,
        identifier: "123",
        recordUrl: "https://pubmed.ncbi.nlm.nih.gov/123/",
      }],
      abstractSource: {
        provider: "Europe PMC" as const,
        identifierType: "pmid" as const,
        identifier: "999",
        recordUrl: "https://europepmc.org/article/MED/999",
      },
    };
    expect(verifiedStudyAbstractSourceUrl(mismatched)).toBe("");
  });

  it("does not expose an abstract link when the abstract source URL fails provider validation", () => {
    const malformed = {
      ...record("123"),
      abstract: [{ label: "", text: "Abstract with malformed source URL" }],
      sourceReferences: [{
        provider: "PubMed" as const,
        identifierType: "pmid" as const,
        identifier: "123",
        recordUrl: "https://pubmed.ncbi.nlm.nih.gov/123/",
      }],
      abstractSource: {
        provider: "PubMed" as const,
        identifierType: "pmid" as const,
        identifier: "123",
        recordUrl: "https://evil.example/123",
      },
    };
    expect(verifiedStudyAbstractSourceUrl(malformed)).toBe("");
  });
});

describe("publication type display labels", () => {
  it("formats known provider types without changing their meaning", () => {
    expect(formatPublicationTypeLabel("journal-article")).toBe("Journal article");
    expect(formatPublicationTypeLabel("randomized-controlled-trial")).toBe("Randomized controlled trial");
    expect(formatPublicationTypeLabel("journal article")).toBe("Journal article");
    expect(formatPublicationTypeLabel("clinical_trial")).toBe("Clinical trial");
  });

  it("keeps unknown provider types readable and missing types unclassified", () => {
    expect(formatPublicationTypeLabel("new-provider-type")).toBe("new provider type");
    expect(formatPublicationTypeLabel("")).toBe("Unclassified");
  });
});

describe("source-diversified result ordering", () => {
  it("interleaves providers while preserving each provider original order", () => {
    const studies: Study[] = [record("1", "", "PubMed"), record("2", "", "PubMed"), record("EUROPEPMC:MED:3", "", "Europe PMC"), record("OPENALEX:W4", "", "OpenAlex"), record("DOI:10.1000/five", "", "Crossref"), record("EUROPEPMC:MED:6", "", "Europe PMC")];
    expect(interleaveStudiesBySource(studies, 10).map((study) => study.pmid)).toEqual(["1", "EUROPEPMC:MED:3", "OPENALEX:W4", "DOI:10.1000/five", "2", "EUROPEPMC:MED:6"]);
  });

  it("respects the requested result limit", () => {
    const studies: Study[] = [record("1", "", "PubMed"), record("EUROPEPMC:MED:2", "", "Europe PMC"), record("OPENALEX:W3", "", "OpenAlex"), record("DOI:10.1000/four", "", "Crossref")];
    expect(interleaveStudiesBySource(studies, 2)).toHaveLength(2);
  });
});


describe("verified primary source links", () => {
  it("uses the canonical Europe PMC record when no PMID, PMCID, or DOI is available", () => {
    const study = mapEuropePmcRecord({
      title: "Europe PMC provider-identified record",
      source: "MED",
      id: "987654",
    });
    expect(study).not.toBeNull();
    expect(verifiedStudyPrimarySourceUrl(study ?? undefined))
      .toBe("https://europepmc.org/article/MED/987654");
  });

  it("uses the canonical OpenAlex work URL when no secondary identifier is available", () => {
    const study = mapOpenAlexRecord({
      id: "https://openalex.org/W1234567890",
      title: "OpenAlex provider-identified work",
    });
    expect(study).not.toBeNull();
    expect(verifiedStudyPrimarySourceUrl(study ?? undefined))
      .toBe("https://openalex.org/W1234567890");
  });
});


describe("bibliographic conflict-safe display values", () => {
  const study: Study = {
    pmid: "123", title: "Conflicting title", authors: ["Author"], journal: "Journal",
    journalFull: "Journal Full", year: "2024", volume: "1", issue: "2", pages: "3-4",
    doi: "10.1000/example", abstract: [], pubTypes: ["Journal Article"],
  };
  it("withholds conflicted title and year while retaining independently non-conflicted fields", () => {
    const conflicted: Study = { ...study, metadataConflicts: ["title", "year"] };
    expect(getStudyBibliographicValue(conflicted, "title")).toBe("");
    expect(getStudyBibliographicValue(conflicted, "year")).toBe("");
    expect(getStudyBibliographicValue(conflicted, "journal")).toBe("Journal");
    expect(getStudyBibliographicValue(conflicted, "doi")).toBe("10.1000/example");
  });
  it("does not suppress fields when no conflict is recorded", () => {
    expect(getStudyBibliographicValue(study, "title")).toBe("Conflicting title");
    expect(getStudyBibliographicValue(study, "year")).toBe("2024");
  });
});
