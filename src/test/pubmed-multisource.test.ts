import { afterEach, describe, expect, it, vi } from "vitest";
import { applyCrossrefWorkMetadata, interleaveStudiesBySource, mapEuropePmcRecord, normalizeCrossrefSearchResponse, normalizeEuropePmcSearchResponse, normalizeOpenAlexSearchResponse, normalizePubMedSearchResponse, fetchPubMedStudies, normalizePubMedEditorialMetadata, searchStudies, studyIdentifierLabel, verifiedSourceRecordUrl, verifiedStudyFieldSourceUrl, type Study } from "@/lib/pubmed";

function study(id: string, source: NonNullable<Study["source"]>): Study {
  return {
    pmid: id, title: id, authors: [], journal: "", journalFull: "", year: "",
    volume: "", issue: "", pages: "", doi: "", abstract: [], pubTypes: [], source,
  };
}

describe("PubMed editorial relationship direction", () => {
  it("flags corrected or retracted republication relationships for manual version review", () => {
    const relations = normalizePubMedEditorialMetadata([], [
      { type: "CorrectedandRepublishedIn", relatedPmid: "301" },
      { type: "CorrectedandRepublishedFrom", relatedPmid: "302" },
      { type: "RetractedandRepublishedIn", relatedPmid: "303" },
      { type: "RetractedandRepublishedFrom", relatedPmid: "304" },
    ]);
    expect(relations.editorialFlags).toEqual(["republished_version_requires_review"]);
    expect(relations.editorialRelations.map((relation) => relation.relatedPmid)).toEqual([
      "301", "302", "303", "304",
    ]);
  });

  it("marks the linked original article, not the notice record, for directional relations", () => {
    const originalArticle = normalizePubMedEditorialMetadata([], [
      { type: "RetractionIn", relatedPmid: "200" },
      { type: "ErratumIn", relatedPmid: "201" },
      { type: "ExpressionOfConcernIn", relatedPmid: "202" },
    ]);
    expect(originalArticle.editorialFlags).toEqual(
      expect.arrayContaining(["retracted", "has_correction", "has_expression_of_concern"]),
    );
    expect(originalArticle.editorialFlags).not.toContain("retraction_notice");

    const noticeRecords = normalizePubMedEditorialMetadata([], [
      { type: "RetractionOf", relatedPmid: "123" },
      { type: "ErratumFor", relatedPmid: "124" },
      { type: "ExpressionOfConcernFor", relatedPmid: "125" },
    ]);
    expect(noticeRecords.editorialFlags).toEqual(
      expect.arrayContaining(["retraction_notice", "correction_notice", "expression_of_concern_notice"]),
    );
    expect(noticeRecords.editorialFlags).not.toContain("retracted");
    expect(noticeRecords.editorialFlags).not.toContain("has_correction");
    expect(noticeRecords.editorialFlags).not.toContain("has_expression_of_concern");
    expect(noticeRecords.editorialRelations.map((relation) => relation.relatedPmid)).toEqual(["123", "124", "125"]);
  });
});

describe("PubMed EFetch editorial metadata parsing", () => {
  it("reads directional correction and retraction links from the returned PubmedData XML", async () => {
    // The server runtime must not depend on the browser-only DOMParser global.
    vi.stubGlobal("DOMParser", undefined);
    const xml = `<?xml version="1.0"?>
      <PubmedArticleSet>
        <PubmedArticle>
          <MedlineCitation><PMID Version="1">123</PMID><Article>
            <Journal><JournalIssue><PubDate><Year>2024</Year></PubDate></JournalIssue><Title>Test Journal</Title></Journal>
            <ArticleTitle>Original research article</ArticleTitle>
            <AuthorList><Author><LastName>Smith</LastName><Initials>AB</Initials></Author></AuthorList>
            <PublicationTypeList><PublicationType>Journal Article</PublicationType></PublicationTypeList>
            <Abstract><AbstractText Label="RESULTS">Test abstract.</AbstractText></Abstract>
          </Article></MedlineCitation>
          <PubmedData><PublicationStatus>entrez</PublicationStatus><ArticleIdList>
            <ArticleId IdType="pubmed">123</ArticleId>
          </ArticleIdList><CommentsCorrectionsList>
            <CommentsCorrections RefType="RetractionIn"><RefSource>Retraction notice.</RefSource><PMID Version="1">200</PMID></CommentsCorrections>
            <CommentsCorrections RefType="ErratumIn"><RefSource>Correction notice.</RefSource><PMID Version="1">201</PMID></CommentsCorrections>
          </CommentsCorrectionsList></PubmedData>
        </PubmedArticle>
      </PubmedArticleSet>`;
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(xml, { status: 200, headers: { "Content-Type": "text/xml" } })));
    const [study] = await fetchPubMedStudies(["123"]);
    expect(study?.editorialStatusChecked).toBe(true);
    expect(study?.editorialFlags).toEqual(expect.arrayContaining(["retracted", "has_correction"]));
    expect(study?.editorialRelations).toEqual(expect.arrayContaining([
      { type: "RetractionIn", relatedPmid: "200", sourceText: "Retraction notice." },
      { type: "ErratumIn", relatedPmid: "201", sourceText: "Correction notice." },
    ]));
  });

  it("preserves the complete PubMed bibliographic and abstract mapping", async () => {
    const xml = `<?xml version="1.0"?>
      <PubmedArticleSet>
        <PubmedArticle>
          <MedlineCitation><PMID Version="1">456</PMID><Article>
            <Journal><ISSN>1234-5678</ISSN><JournalIssue><Volume>18</Volume><Issue>4</Issue><PubDate><Year>2025</Year></PubDate></JournalIssue><Title>Journal of Evidence</Title><ISOAbbreviation>J Evid</ISOAbbreviation></Journal>
            <ArticleTitle>Evidence &amp; clinical outcomes</ArticleTitle>
            <AuthorList><Author><LastName>Smith</LastName><Initials>AB</Initials></Author><Author><CollectiveName>Research Group</CollectiveName></Author></AuthorList>
            <Pagination><MedlinePgn>101-109</MedlinePgn></Pagination>
            <PublicationTypeList><PublicationType>Journal Article</PublicationType><PublicationType>Randomized Controlled Trial</PublicationType></PublicationTypeList>
            <Abstract><AbstractText Label="BACKGROUND">First paragraph.</AbstractText><AbstractText Label="RESULTS">Second paragraph.</AbstractText></Abstract>
          </Article></MedlineCitation>
          <PubmedData><ArticleIdList><ArticleId IdType="pubmed">456</ArticleId><ArticleId IdType="doi">10.1000/evidence.456</ArticleId></ArticleIdList></PubmedData>
        </PubmedArticle>
      </PubmedArticleSet>`;
    vi.stubGlobal("DOMParser", undefined);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(xml, { status: 200 })));

    const [study] = await fetchPubMedStudies(["456"]);

    expect(study).toMatchObject({
      pmid: "456",
      title: "Evidence & clinical outcomes",
      authors: ["Smith AB", "Research Group"],
      journal: "J Evid",
      journalFull: "Journal of Evidence",
      year: "2025",
      volume: "18",
      issue: "4",
      pages: "101-109",
      doi: "10.1000/evidence.456",
      pubTypes: ["Journal Article", "Randomized Controlled Trial"],
      abstract: [
        { label: "BACKGROUND", text: "First paragraph." },
        { label: "RESULTS", text: "Second paragraph." },
      ],
    });
  });

  it("rejects a well-formed XML document with a non-PubMed root", async () => {
    vi.stubGlobal("DOMParser", undefined);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(
      "<UnexpectedRoot><PubmedArticleSet /></UnexpectedRoot>",
      { status: 200 },
    )));

    await expect(fetchPubMedStudies(["123"])).rejects.toThrow("malformed study details");
  });

  it("rejects a PubMed article with a missing PMID or article title", async () => {
    const xml = `<PubmedArticleSet>
      <PubmedArticle><MedlineCitation><PMID>0</PMID><Article><ArticleTitle>Title</ArticleTitle></Article></MedlineCitation></PubmedArticle>
    </PubmedArticleSet>`;
    vi.stubGlobal("DOMParser", undefined);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(xml, { status: 200 })));

    await expect(fetchPubMedStudies(["123"])).rejects.toThrow("malformed study details");
  });

  it("rejects malformed XML instead of returning a partial study record", async () => {
    vi.stubGlobal("DOMParser", undefined);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(
      "<PubmedArticleSet><PubmedArticle><MedlineCitation>",
      { status: 200 },
    )));

    await expect(fetchPubMedStudies(["123"])).rejects.toThrow("malformed study details");
  });
});
describe("study identifier display labels", () => {
  it("does not present an unresolved numeric source identifier as a verified PMID", () => {
    const unresolved: Study = {
      ...study("123456", "OpenAlex"),
      identityStatus: "unresolved",
    };
    expect(studyIdentifierLabel(unresolved)).toBe("Unresolved source ID: 123456");
  });

  it("labels a resolved numeric PubMed identifier as PMID", () => {
    expect(studyIdentifierLabel(study("123456", "PubMed"))).toBe("PMID 123456");
  });
});

describe("PubMed ESearch response validation", () => {
  it("accepts a valid response and filters malformed PMID values", () => {
    expect(normalizePubMedSearchResponse({
      esearchresult: { idlist: ["123", "0", "bad", 456, "789"], count: "12" },
    })).toEqual({ ids: ["123", "789"], total: 12, fetchedCount: 5, rejectedCount: 3 });
  });

  it("rejects a total smaller than the returned identifier page", () => {
    expect(() => normalizePubMedSearchResponse({
      esearchresult: { idlist: ["123", "456"], count: "1" },
    })).toThrow("PubMed returned an inconsistent identifier list or result count.");
  });

  it("rejects duplicate valid identifiers even when the reported total is large enough", () => {
    expect(() => normalizePubMedSearchResponse({
      esearchresult: { idlist: ["123", "123"], count: "2" },
    })).toThrow("PubMed returned an inconsistent identifier list or result count.");
  });

  it("compares the total with valid identifiers after filtering malformed values", () => {
    expect(normalizePubMedSearchResponse({
      esearchresult: { idlist: ["123", "bad", 456], count: "1" },
    })).toEqual({ ids: ["123"], total: 1, fetchedCount: 3, rejectedCount: 2 });
  });

  it("accepts a numeric non-negative result count", () => {
    expect(normalizePubMedSearchResponse({
      esearchresult: { idlist: [], count: 0 },
    })).toEqual({ ids: [], total: 0, fetchedCount: 0, rejectedCount: 0 });
  });

  it.each([
    null,
    [],
    {},
    { esearchresult: null },
    { esearchresult: { count: "0" } },
    { esearchresult: { idlist: [], count: "not-a-number" } },
    { esearchresult: { idlist: [], count: -1 } },
    { esearchresult: { idlist: [], count: 1.5 } },
  ])("rejects malformed search payloads: %j", (payload) => {
    expect(() => normalizePubMedSearchResponse(payload)).toThrow();
  });
});


describe("PubMed malformed identifier accounting", () => {
  it("marks filtered identifiers as partial without inventing another result page", async () => {
    const fetchMock = vi.fn<typeof fetch>((input) => {
      const url = String(input);
      if (url.includes("esearch.fcgi")) {
        return Promise.resolve(new Response(JSON.stringify({
          esearchresult: { idlist: ["malformed-id"], count: "1" },
        }), { status: 200, headers: { "Content-Type": "application/json" } }));
      }
      if (url.includes("ebi.ac.uk/europepmc")) {
        return Promise.resolve(new Response(JSON.stringify({ resultList: { result: [] }, hitCount: 0 }), { status: 200 }));
      }
      if (url.includes("api.openalex.org")) {
        return Promise.resolve(new Response(JSON.stringify({ results: [], meta: { count: 0 } }), { status: 200 }));
      }
      if (url.includes("api.crossref.org")) {
        return Promise.resolve(new Response(JSON.stringify({ message: { items: [], "total-results": 0 } }), { status: 200 }));
      }
      throw new Error("Unexpected provider URL: " + url);
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await searchStudies("malformed identifier", 0, 10);

    expect(result.sourceStatus.pubmed).toBe("partial");
    expect(result.sourceErrors?.pubmed).toContain("1 malformed identifier");
    expect(result.sourceDiagnostics.pubmed).toMatchObject({
      fetchedIds: 1, requestedIds: 0, rejectedIds: 1, returnedDetails: 0, missingDetails: 0,
    });
    expect(result.windowTruncated).toBe(false);
    expect(result.hasNextPage).toBe(false);
    expect(result.studies).toHaveLength(0);
  });
});

describe("external provider search response validation", () => {
  it("accepts structurally valid Europe PMC responses", () => {
    expect(normalizeEuropePmcSearchResponse({ resultList: { result: [{ title: "T" }] }, hitCount: 1 }))
      .toEqual({ records: [{ title: "T" }], total: 1 });
  });
  it.each([
    null,
    {},
    { resultList: {} },
    { resultList: { result: "not-an-array" }, hitCount: 1 },
    { resultList: { result: [null] }, hitCount: 1 },
    { resultList: { result: [] }, hitCount: -1 },
  ])("rejects malformed Europe PMC responses: %j", (payload) => {
    expect(() => normalizeEuropePmcSearchResponse(payload)).toThrow();
  });

  it("accepts structurally valid OpenAlex responses", () => {
    expect(normalizeOpenAlexSearchResponse({ results: [{ id: "https://openalex.org/W1" }], meta: { count: 1 } }))
      .toEqual({ records: [{ id: "https://openalex.org/W1" }], total: 1 });
  });
  it.each([
    null,
    {},
    { results: "not-an-array", meta: { count: 0 } },
    { results: [null], meta: { count: 1 } },
    { results: [], meta: null },
    { results: [], meta: { count: "unknown" } },
  ])("rejects malformed OpenAlex responses: %j", (payload) => {
    expect(() => normalizeOpenAlexSearchResponse(payload)).toThrow();
  });

  it("accepts structurally valid Crossref responses", () => {
    expect(normalizeCrossrefSearchResponse({ message: { items: [{ DOI: "10.1000/x" },], "total-results": 1 } }))
      .toEqual({ records: [{ DOI: "10.1000/x" }], total: 1 });
  });
  it.each([
    null,
    {},
    { message: null },
    { message: { items: "not-an-array", "total-results": 0 } },
    { message: { items: [null], "total-results": 1 } },
    { message: { items: [], "total-results": -1 } },
  ])("rejects malformed Crossref responses: %j", (payload) => {
    expect(() => normalizeCrossrefSearchResponse(payload)).toThrow();
  });
});

describe("supplementary provider query preservation", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("does not issue a broadened PubMed retry for a Boolean exclusion query", async () => {
    const query = "diabetes NOT pregnancy[tiab]";
    const fetchMock = vi.fn<typeof fetch>((input) => {
      const url = new URL(String(input));
      if (url.hostname === "eutils.ncbi.nlm.nih.gov") {
        return Promise.resolve(new Response(JSON.stringify({
          esearchresult: { idlist: [], count: "0" },
        }), { status: 200, headers: { "Content-Type": "application/json" } }));
      }
      if (url.hostname === "www.ebi.ac.uk") {
        return Promise.resolve(new Response(JSON.stringify({
          resultList: { result: [] }, hitCount: 0,
        }), { status: 200, headers: { "Content-Type": "application/json" } }));
      }
      if (url.hostname === "api.openalex.org") {
        return Promise.resolve(new Response(JSON.stringify({
          results: [], meta: { count: 0 },
        }), { status: 200, headers: { "Content-Type": "application/json" } }));
      }
      if (url.hostname === "api.crossref.org") {
        return Promise.resolve(new Response(JSON.stringify({
          message: { items: [], "total-results": 0 },
        }), { status: 200, headers: { "Content-Type": "application/json" } }));
      }
      throw new Error("Unexpected provider URL: " + url.toString());
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await searchStudies(query, 0, 10);
    const pubmedSearches = fetchMock.mock.calls.filter(([input]) =>
      new URL(String(input)).hostname === "eutils.ncbi.nlm.nih.gov"
    );

    expect(pubmedSearches).toHaveLength(1);
    expect(new URL(String(pubmedSearches[0]?.[0])).searchParams.get("term")).toBe(query);
    expect(result.usedTerm).toBe(query);
    expect(result.broadened).toBe(false);
  });

  it("does not strip NOT or PubMed field tags before sending the query to other providers", async () => {
    const fetchMock = vi.fn<typeof fetch>((input) => {
      const url = new URL(String(input));
      if (url.hostname === "eutils.ncbi.nlm.nih.gov") {
        return Promise.resolve(new Response(JSON.stringify({
          esearchresult: { idlist: [], count: "0" },
        }), { status: 200, headers: { "Content-Type": "application/json" } }));
      }
      if (url.hostname === "www.ebi.ac.uk") {
        return Promise.resolve(new Response(JSON.stringify({
          resultList: { result: [] }, hitCount: 0,
        }), { status: 200, headers: { "Content-Type": "application/json" } }));
      }
      if (url.hostname === "api.openalex.org") {
        return Promise.resolve(new Response(JSON.stringify({
          results: [], meta: { count: 0 },
        }), { status: 200, headers: { "Content-Type": "application/json" } }));
      }
      if (url.hostname === "api.crossref.org") {
        return Promise.resolve(new Response(JSON.stringify({
          message: { items: [], "total-results": 0 },
        }), { status: 200, headers: { "Content-Type": "application/json" } }));
      }
      throw new Error("Unexpected provider URL: " + url.toString());
    });
    vi.stubGlobal("fetch", fetchMock);

    const query = "diabetes NOT pregnancy[tiab]";
    await searchStudies(query, 0, 10);

    const requestedUrls = fetchMock.mock.calls.map(([input]) => new URL(String(input)));
    expect(requestedUrls.find((url) => url.hostname === "www.ebi.ac.uk")?.searchParams.get("query")).toBe(query);
    expect(requestedUrls.find((url) => url.hostname === "api.openalex.org")?.searchParams.get("search")).toBe(query);
    expect(requestedUrls.find((url) => url.hostname === "api.crossref.org")?.searchParams.get("query.bibliographic")).toBe(query);
  });
});

describe("Crossref record provenance validation", () => {
  it("rejects a DOI resolver URL as proof of a Crossref source record", () => {
    expect(verifiedSourceRecordUrl({
      provider: "Crossref",
      identifierType: "doi",
      identifier: "10.1000/provenance-check",
      recordUrl: "https://doi.org/10.1000/provenance-check",
    })).toBe("");
  });


  it.each([
    ["PubMed", "pmid"],
    ["Europe PMC", "europepmc"],
    ["OpenAlex", "openalex"],
  ] as const)("does not treat a DOI resolver as a %s source record", (provider, identifierType) => {
    expect(verifiedSourceRecordUrl({
      provider,
      identifierType: "doi",
      identifier: "10.1000/provenance-check",
      recordUrl: "https://doi.org/10.1000/provenance-check",
    })).toBe("");
  });

  it("accepts the matching Crossref API work record", () => {
    expect(verifiedSourceRecordUrl({
      provider: "Crossref",
      identifierType: "doi",
      identifier: "10.1000/provenance-check",
      recordUrl: "https://api.crossref.org/works/10.1000%2Fprovenance-check",
    })).toBe("https://api.crossref.org/works/10.1000%2Fprovenance-check");
  });
});

describe("Europe PMC bibliographic field provenance", () => {
  it("does not attribute fields to Europe PMC through a DOI resolver alone", () => {
    const mapped = mapEuropePmcRecord({
      title: "DOI-only Europe PMC record",
      doi: "10.1000/doi-only-record",
      journalTitle: "Example Journal",
      firstPublicationDate: "2024-01-01",
    });
    expect(mapped).not.toBeNull();
    expect(mapped?.fieldSources?.title).toBeUndefined();
    expect(mapped && verifiedStudyFieldSourceUrl(mapped, "title")).toBe("");
  });

  it("uses the exact Europe PMC MED record when a PMID is available", () => {
    const mapped = mapEuropePmcRecord({
      source: "MED",
      id: "123456",
      pmid: "123456",
      title: "Europe PMC record with PMID",
      doi: "10.1000/with-pmid",
    });
    expect(mapped?.fieldSources?.title).toEqual({
      provider: "Europe PMC",
      identifierType: "europepmc",
      identifier: "MED:123456",
      recordUrl: "https://europepmc.org/article/MED/123456",
    });
    expect(mapped && verifiedStudyFieldSourceUrl(mapped, "title")).toBe(
      "https://europepmc.org/article/MED/123456",
    );
  });
});

describe("Crossref metadata enrichment provenance", () => {
  it("records the exact Crossref work when missing metadata fields are enriched", () => {
    const original = {
      ...study("123", "PubMed"),
      doi: "10.1000/enrichment-check",
      title: "Verified enrichment title",
      sourceReferences: [{
        provider: "PubMed" as const,
        identifierType: "pmid" as const,
        identifier: "123",
        recordUrl: "https://pubmed.ncbi.nlm.nih.gov/123/",
      }],
    };

    const enriched = applyCrossrefWorkMetadata(original, {
      DOI: "10.1000/enrichment-check",
      title: "Verified enrichment title",
      volume: "12",
      "container-title": ["Verified Journal"],
      published: { "date-parts": [[2024]] },
    });

    expect(enriched).toBe(true);
    expect(original.metadataSources).toContain("Crossref");
    expect(original.sourceReferences).toContainEqual({
      provider: "Crossref",
      identifierType: "doi",
      identifier: "10.1000/enrichment-check",
      recordUrl: "https://api.crossref.org/works/10.1000%2Fenrichment-check",
    });
  });

  it("rejects enrichment when the returned DOI differs, without mutating the study", () => {
    const original = {
      ...study("124", "PubMed"),
      doi: "10.1000/expected-work",
      title: "Expected publication title",
    };
    const before = structuredClone(original);

    const enriched = applyCrossrefWorkMetadata(original, {
      DOI: "10.1000/different-work",
      title: "Expected publication title",
      volume: "99",
      "container-title": ["Unrelated Journal"],
      published: { "date-parts": [[2025]] },
    });

    expect(enriched).toBe(false);
    expect(original).toEqual(before);
  });

  it("rejects enrichment when the DOI matches but the returned title identifies another work", () => {
    const original = {
      ...study("125", "PubMed"),
      doi: "10.1000/shared-doi",
      title: "Original indexed publication",
    };
    const before = structuredClone(original);

    const enriched = applyCrossrefWorkMetadata(original, {
      DOI: "10.1000/shared-doi",
      title: "Different publication under a conflicting DOI record",
      volume: "7",
      "container-title": ["Conflicting Journal"],
    });

    expect(enriched).toBe(false);
    expect(original).toEqual(before);
  });

  it.each(["doi", "title"] as const)(
    "rejects Crossref enrichment when the study %s is already marked as conflicted",
    (conflictedField) => {
      const original = {
        ...study("127", "PubMed"),
        doi: "10.1000/conflicted-identity",
        title: "Candidate publication title",
        metadataConflicts: [conflictedField],
      };
      const before = structuredClone(original);

      const enriched = applyCrossrefWorkMetadata(original, {
        DOI: "10.1000/conflicted-identity",
        title: "Candidate publication title",
        volume: "8",
        "container-title": ["Candidate Journal"],
        published: { "date-parts": [[2025]] },
      });

      expect(enriched).toBe(false);
      expect(original).toEqual(before);
    },
  );

  it("never overwrites existing bibliographic fields or treats an article number as pages", () => {
    const original = {
      ...study("126", "PubMed"),
      doi: "10.1000/no-overwrite",
      title: "Verified publication title",
      volume: "3",
      pages: "10-18",
      journalFull: "Indexed Journal",
      year: "2022",
    };

    const enriched = applyCrossrefWorkMetadata(original, {
      DOI: "10.1000/no-overwrite",
      title: "Verified publication title",
      volume: "99",
      page: "",
      "article-number": "e12345",
      "container-title": ["Different Journal"],
      published: { "date-parts": [[2025]] },
    });

    expect(enriched).toBe(true);
    expect(original).toMatchObject({
      volume: "3",
      pages: "10-18",
      journalFull: "Indexed Journal",
      year: "2022",
    });
    expect(original.metadataSources).toEqual(expect.arrayContaining(["PubMed", "Crossref"]));
    expect(original.metadataConflicts).toContain("year");
    expect(original.sourceReferences?.some((reference) => reference.provider === "Crossref")).toBe(true);
    expect(original.fieldSources?.year).toBeUndefined();
  });
});

describe("multi-source result ordering", () => {
  it("interleaves sources so one large database cannot fill the whole first page", () => {
    const input = [
      study("p1", "PubMed"), study("p2", "PubMed"), study("p3", "PubMed"),
      study("e1", "Europe PMC"), study("e2", "Europe PMC"),
      study("o1", "OpenAlex"), study("c1", "Crossref"),
    ];
    expect(interleaveStudiesBySource(input, 6).map((item) => item.pmid))
      .toEqual(["p1", "e1", "o1", "c1", "p2", "e2"]);
  });

  it("respects the requested page limit", () => {
    expect(interleaveStudiesBySource([study("p1", "PubMed"), study("e1", "Europe PMC")], 1))
      .toHaveLength(1);
  });

  it("returns an empty list when the requested limit is zero", () => {
    expect(interleaveStudiesBySource([study("p1", "PubMed")], 0)).toEqual([]);
  });
  it("retains the Crossref work record as the abstract provenance, not only its DOI resolver", async () => {
    const fetchMock = vi.fn<typeof fetch>((input) => {
      const url = String(input);
      if (url.includes("esearch.fcgi")) {
        return Promise.resolve(new Response(JSON.stringify({
          esearchresult: { idlist: [], count: "0" },
        }), { status: 200, headers: { "Content-Type": "application/json" } }));
      }
      if (url.includes("ebi.ac.uk/europepmc")) {
        return Promise.resolve(new Response(JSON.stringify({
          resultList: { result: [] }, hitCount: 0,
        }), { status: 200, headers: { "Content-Type": "application/json" } }));
      }
      if (url.includes("api.openalex.org")) {
        return Promise.resolve(new Response(JSON.stringify({
          results: [], meta: { count: 0 },
        }), { status: 200, headers: { "Content-Type": "application/json" } }));
      }
      if (url.includes("api.crossref.org")) {
        return Promise.resolve(new Response(JSON.stringify({
          message: {
            items: [{
              DOI: "10.1000/provenance-check",
              title: ["Crossref provenance test"],
              abstract: "<jats:p>Abstract from the Crossref work record.</jats:p>",
              type: "journal-article",
            }],
            "total-results": 1,
          },
        }), { status: 200, headers: { "Content-Type": "application/json" } }));
      }
      throw new Error("Unexpected provider URL: " + url);
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await searchStudies("provenance check", 0, 10);
    const crossrefStudy = result.studies.find((item) => item.title === "Crossref provenance test");

    expect(crossrefStudy?.abstract).toEqual([{ label: "", text: "Abstract from the Crossref work record." }]);
    expect(crossrefStudy?.abstractSource).toEqual({
      provider: "Crossref",
      identifierType: "doi",
      identifier: "10.1000/provenance-check",
      recordUrl: "https://api.crossref.org/works/10.1000%2Fprovenance-check",
    });
    expect(crossrefStudy?.sourceReferences).toContainEqual({
      provider: "Crossref",
      identifierType: "doi",
      identifier: "10.1000/provenance-check",
      recordUrl: "https://api.crossref.org/works/10.1000%2Fprovenance-check",
    });
    expect(verifiedSourceRecordUrl(crossrefStudy?.sourceReferences?.[0])).toBe(
      "https://api.crossref.org/works/10.1000%2Fprovenance-check",
    );
  });

});


afterEach(() => {
  vi.unstubAllGlobals();
});

describe("parallel provider search orchestration", () => {
  it("starts Europe PMC, OpenAlex and Crossref while the PubMed ID request is still pending", async () => {
    let resolvePubMedSearch!: (response: Response) => void;
    const pendingPubMedSearch = new Promise<Response>((resolve) => {
      resolvePubMedSearch = resolve;
    });
    const started = new Set<string>();
    const fetchMock = vi.fn<typeof fetch>((input) => {
      const url = String(input);
      if (url.includes("esearch.fcgi")) return pendingPubMedSearch;
      if (url.includes("ebi.ac.uk/europepmc")) {
        started.add("Europe PMC");
        return Promise.resolve(new Response(JSON.stringify({
          resultList: { result: [] },
          hitCount: 0,
        }), { status: 200, headers: { "Content-Type": "application/json" } }));
      }
      if (url.includes("api.openalex.org")) {
        started.add("OpenAlex");
        return Promise.resolve(new Response(JSON.stringify({
          results: [],
          meta: { count: 0 },
        }), { status: 200, headers: { "Content-Type": "application/json" } }));
      }
      if (url.includes("api.crossref.org")) {
        started.add("Crossref");
        return Promise.resolve(new Response(JSON.stringify({
          message: { items: [], "total-results": 0 },
        }), { status: 200, headers: { "Content-Type": "application/json" } }));
      }
      throw new Error("Unexpected provider URL: " + url);
    });
    vi.stubGlobal("fetch", fetchMock);

    const pendingSearch = searchStudies("malaria", 0, 10);
    await vi.waitFor(() => {
      expect(started).toEqual(new Set(["Europe PMC", "OpenAlex", "Crossref"]));
    });

    // If the orchestration regresses to sequential startup, this assertion
    // times out because the PubMed response has not been released yet.
    expect(fetchMock).toHaveBeenCalled();
    resolvePubMedSearch(new Response(JSON.stringify({
      esearchresult: { idlist: [], count: "0" },
    }), { status: 200, headers: { "Content-Type": "application/json" } }));

    const result = await pendingSearch;
    expect(result.sourceStatus.europePmc).toBe("ok");
    expect(result.sourceStatus.openAlex).toBe("ok");
    expect(result.sourceStatus.crossrefSearch).toBe("ok");
  });

  it("rejects malformed Crossref title and bibliographic fields without stringifying objects", async () => {
    const fetchMock = vi.fn<typeof fetch>((input) => {
      const url = String(input);
      if (url.includes("esearch.fcgi")) return Promise.resolve(new Response(JSON.stringify({ esearchresult: { idlist: [], count: "0" } }), { status: 200 }));
      if (url.includes("ebi.ac.uk/europepmc")) return Promise.resolve(new Response(JSON.stringify({ resultList: { result: [] }, hitCount: 0 }), { status: 200 }));
      if (url.includes("api.openalex.org")) return Promise.resolve(new Response(JSON.stringify({ results: [], meta: { count: 0 } }), { status: 200 }));
      if (url.includes("api.crossref.org")) return Promise.resolve(new Response(JSON.stringify({ message: { "total-results": 2, items: [
        { DOI: "10.1000/malformed-title", title: [{ value: "not a title string" }] },
        { DOI: "10.1000/safe-title", title: ["Valid Crossref title"], author: [null, { family: { value: "invalid" }, given: "A. Researcher" }], volume: { value: "spoofed" }, issue: ["bad"], page: { range: "1-5" }, "container-title": [{ title: "not a journal string" }] },
      ] } }), { status: 200 }));
      throw new Error("Unexpected provider URL: " + url);
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await searchStudies("crossref validation", 0, 10);
    const crossrefStudies = result.studies.filter((item) => item.source === "Crossref");
    expect(crossrefStudies).toHaveLength(1);
    const crossrefStudy = crossrefStudies[0];
    if (!crossrefStudy) throw new Error("Expected one valid Crossref study");
    expect(crossrefStudy.title).toBe("Valid Crossref title");
    expect(crossrefStudy.authors).toEqual(["A. Researcher"]);
    expect(crossrefStudy.volume).toBe("");
    expect(crossrefStudy.issue).toBe("");
    expect(crossrefStudy.pages).toBe("");
    expect(crossrefStudy.journal).toBe("");
  });
  it("keeps healthy provider results available when one provider fails", async () => {
    const fetchMock = vi.fn<typeof fetch>((input) => {
      const url = String(input);
      if (url.includes("esearch.fcgi")) {
        return Promise.resolve(new Response(JSON.stringify({
          esearchresult: { idlist: [], count: "0" },
        }), { status: 200, headers: { "Content-Type": "application/json" } }));
      }
      if (url.includes("ebi.ac.uk/europepmc")) {
        return Promise.resolve(new Response(JSON.stringify({
          resultList: { result: [{
            source: "MED",
            id: "40000001",
            pmid: "40000001",
            title: "Verified Europe PMC test record",
            authorString: "Test Author",
            firstPublicationDate: "2026-01-01",
          }] },
          hitCount: 1,
        }), { status: 200, headers: { "Content-Type": "application/json" } }));
      }
      if (url.includes("api.openalex.org")) {
        return Promise.reject(new Error("OpenAlex temporarily unavailable"));
      }
      if (url.includes("api.crossref.org")) {
        return Promise.resolve(new Response(JSON.stringify({
          message: { items: [], "total-results": 0 },
        }), { status: 200, headers: { "Content-Type": "application/json" } }));
      }
      throw new Error("Unexpected provider URL: " + url);
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await searchStudies("malaria", 0, 10);

    expect(result.sourceStatus.pubmed).toBe("ok");
    expect(result.sourceStatus.europePmc).toBe("ok");
    expect(result.sourceStatus.openAlex).toBe("error");
    expect(result.sourceStatus.crossrefSearch).toBe("ok");
    expect(result.sourceErrors?.openAlex).toContain("OpenAlex");
    expect(result.studies.some((study) => study.title === "Verified Europe PMC test record")).toBe(true);
  });

  it("keeps healthy search results available and marks Europe PMC unavailable when its live request fails", async () => {
    const fetchMock = vi.fn<typeof fetch>((input) => {
      const url = String(input);
      if (url.includes("esearch.fcgi")) {
        return Promise.resolve(new Response(JSON.stringify({
          esearchresult: { idlist: [], count: "0" },
        }), { status: 200, headers: { "Content-Type": "application/json" } }));
      }
      if (url.includes("ebi.ac.uk/europepmc/webservices/rest/search")) {
        return Promise.reject(new Error("Europe PMC network timeout"));
      }
      if (url.includes("api.openalex.org/works")) {
        return Promise.resolve(new Response(JSON.stringify({
          results: [], meta: { count: 0 },
        }), { status: 200, headers: { "Content-Type": "application/json" } }));
      }
      if (url.includes("api.crossref.org/works")) {
        return Promise.resolve(new Response(JSON.stringify({
          message: { items: [], "total-results": 0 },
        }), { status: 200, headers: { "Content-Type": "application/json" } }));
      }
      throw new Error("Unexpected provider URL: " + url);
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await searchStudies("malaria", 0, 10);

    expect(result.sourceStatus).toMatchObject({
      pubmed: "ok",
      europePmc: "error",
      openAlex: "ok",
      crossrefSearch: "ok",
    });
    expect(result.sourceErrors?.europePmc).toContain("Europe PMC");
    expect(result.sourceErrors?.europePmc).toContain("2 attempt(s)");
    expect(result.studies).toEqual([]);
  });

  it("retains overlapping verified records and reports a PubMed outage across the four-source search", async () => {
    const doi = "10.1000/shared-work";
    const fetchMock = vi.fn<typeof fetch>((input) => {
      const url = String(input);
      if (url.includes("esearch.fcgi")) {
        return Promise.reject(new Error("PubMed temporarily unavailable"));
      }
      if (url.includes("ebi.ac.uk/europepmc/webservices/rest/search")) {
        return Promise.resolve(new Response(JSON.stringify({
          resultList: { result: [{
            source: "MED",
            id: "EPMC-1",
            title: "Europe PMC version of the shared study",
            doi,
            journalTitle: "Example Journal",
            authorString: "A Researcher",
            firstPublicationDate: "2024-01-01",
          }] },
          hitCount: 1,
        }), { status: 200, headers: { "Content-Type": "application/json" } }));
      }
      if (url.includes("api.openalex.org/works")) {
        return Promise.resolve(new Response(JSON.stringify({
          results: [{
            id: "https://openalex.org/W123456789",
            doi: "https://doi.org/" + doi,
            title: "OpenAlex alternate title for the same DOI",
            publication_year: 2024,
            authorships: [],
            primary_location: { source: { display_name: "Example Journal" } },
          }],
          meta: { count: 1 },
        }), { status: 200, headers: { "Content-Type": "application/json" } }));
      }
      if (url.startsWith("https://api.crossref.org/works?")) {
        return Promise.resolve(new Response(JSON.stringify({
          message: {
            items: [{
              DOI: doi,
              title: ["Crossref version of the shared study"],
              author: [],
              "container-title": ["Example Journal"],
              published: { "date-parts": [[2024]] },
              type: "journal-article",
            }],
            "total-results": 1,
          },
        }), { status: 200, headers: { "Content-Type": "application/json" } }));
      }
      if (url === "https://api.crossref.org/works/" + encodeURIComponent(doi)) {
        return Promise.resolve(new Response(JSON.stringify({
          message: {
            DOI: doi,
            title: ["Crossref version of the shared study"],
            "container-title": ["Example Journal"],
            published: { "date-parts": [[2024]] },
          },
        }), { status: 200, headers: { "Content-Type": "application/json" } }));
      }
      throw new Error("Unexpected provider URL: " + url);
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await searchStudies("shared study", 0, 10);

    expect(result.sourceStatus).toMatchObject({
      pubmed: "error",
      europePmc: "ok",
      openAlex: "ok",
      crossrefSearch: "ok",
      crossref: "unavailable",
    });
    expect(result.sourceErrors?.pubmed).toContain("PubMed");
    expect(result.pubmedTotal).toBe(0);
    expect(result.europePmcTotal).toBe(1);
    expect(result.openAlexTotal).toBe(1);
    expect(result.crossrefTotal).toBe(1);
    expect(result.uniqueCount).toBe(1);
    expect(result.studies).toHaveLength(1);

    const [merged] = result.studies;
    expect(merged?.doi).toBe(doi);
    expect(merged?.metadataSources).toEqual(expect.arrayContaining(["Europe PMC", "OpenAlex", "Crossref"]));
    expect(merged?.sourceReferences?.map((reference) => reference.provider)).toEqual(
      expect.arrayContaining(["Europe PMC", "OpenAlex", "Crossref"]),
    );
    expect(merged?.metadataConflicts).toContain("title");
    expect(merged?.title).toBe("Europe PMC version of the shared study");
  });

  it("does not map a Crossref article number to the pages field in search results", async () => {
    const doi = "10.1000/article-number-search";
    const fetchMock = vi.fn<typeof fetch>((input) => {
      const url = String(input);
      if (url.includes("esearch.fcgi")) {
        return Promise.resolve(new Response(JSON.stringify({
          esearchresult: { idlist: [], count: "0" },
        }), { status: 200, headers: { "Content-Type": "application/json" } }));
      }
      if (url.includes("ebi.ac.uk/europepmc/webservices/rest/search")) {
        return Promise.resolve(new Response(JSON.stringify({
          resultList: { result: [] }, hitCount: 0,
        }), { status: 200, headers: { "Content-Type": "application/json" } }));
      }
      if (url.includes("api.openalex.org/works")) {
        return Promise.resolve(new Response(JSON.stringify({
          results: [], meta: { count: 0 },
        }), { status: 200, headers: { "Content-Type": "application/json" } }));
      }
      if (url.startsWith("https://api.crossref.org/works?")) {
        return Promise.resolve(new Response(JSON.stringify({
          message: {
            items: [{
              DOI: doi,
              title: ["A work with an article number"],
              "article-number": "e12345",
            }],
            "total-results": 1,
          },
        }), { status: 200, headers: { "Content-Type": "application/json" } }));
      }
      throw new Error("Unexpected provider URL: " + url);
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await searchStudies("article number search", 0, 10);
    const crossrefStudy = result.studies.find((item) => item.doi === doi);

    expect(crossrefStudy).toBeDefined();
    expect(crossrefStudy?.pages).toBe("");
    expect(crossrefStudy?.fieldSources?.pages).toBeUndefined();
  });



});
