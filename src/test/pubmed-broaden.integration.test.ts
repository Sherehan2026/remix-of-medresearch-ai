import { afterEach, describe, expect, it, vi } from "vitest";
import { searchStudies } from "@/lib/pubmed";

describe("PubMed broadening integration", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reports the exact fallback query only after PubMed successfully returns and fetches its record", async () => {
    const requestedPubMedTerms: string[] = [];
    const requestedSupplementaryTerms: Record<string, string> = {};
    const originalQuery = "metformin colorectal";
    const fetchMock = vi.fn<typeof fetch>((input) => {
      const url = new URL(String(input));

      if (url.hostname === "eutils.ncbi.nlm.nih.gov" && url.pathname.endsWith("/esearch.fcgi")) {
        const term = url.searchParams.get("term") ?? "";
        requestedPubMedTerms.push(term);
        const hasFallbackMatch = term === "metformin[tiab] OR colorectal[tiab]";
        return Promise.resolve(new Response(JSON.stringify({
          esearchresult: {
            idlist: hasFallbackMatch ? ["123"] : [],
            count: hasFallbackMatch ? "1" : "0",
          },
        }), { status: 200, headers: { "Content-Type": "application/json" } }));
      }

      if (url.hostname === "eutils.ncbi.nlm.nih.gov" && url.pathname.endsWith("/efetch.fcgi")) {
        const xml = `<?xml version="1.0"?>
          <PubmedArticleSet>
            <PubmedArticle>
              <MedlineCitation><PMID Version="1">123</PMID><Article>
                <Journal><JournalIssue><PubDate><Year>2025</Year></PubDate></JournalIssue><Title>Test Journal</Title><ISOAbbreviation>Test J</ISOAbbreviation></Journal>
                <ArticleTitle>Metformin and colorectal outcomes</ArticleTitle>
                <AuthorList><Author><LastName>Smith</LastName><Initials>AB</Initials></Author></AuthorList>
                <PublicationTypeList><PublicationType>Journal Article</PublicationType></PublicationTypeList>
                <Abstract><AbstractText>Study abstract text.</AbstractText></Abstract>
              </Article></MedlineCitation>
              <PubmedData><ArticleIdList><ArticleId IdType="pubmed">123</ArticleId></ArticleIdList></PubmedData>
            </PubmedArticle>
          </PubmedArticleSet>`;
        return Promise.resolve(new Response(xml, { status: 200, headers: { "Content-Type": "text/xml" } }));
      }

      if (url.hostname === "www.ebi.ac.uk") {
        requestedSupplementaryTerms["europePmc"] = url.searchParams.get("query") ?? "";
        return Promise.resolve(new Response(JSON.stringify({ resultList: { result: [] }, hitCount: 0 }), { status: 200 }));
      }
      if (url.hostname === "api.openalex.org") {
        requestedSupplementaryTerms["openAlex"] = url.searchParams.get("search") ?? "";
        return Promise.resolve(new Response(JSON.stringify({ results: [], meta: { count: 0 } }), { status: 200 }));
      }
      if (url.hostname === "api.crossref.org") {
        requestedSupplementaryTerms["crossref"] = url.searchParams.get("query.bibliographic") ?? "";
        return Promise.resolve(new Response(JSON.stringify({ message: { items: [], "total-results": 0 } }), { status: 200 }));
      }
      throw new Error("Unexpected provider URL: " + url.toString());
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await searchStudies(originalQuery, 0, 10);

    expect(requestedPubMedTerms).toEqual([
      "metformin colorectal",
      "metformin[tiab] OR colorectal[tiab]",
    ]);
    expect(result.broadened).toBe(true);
    expect(result.usedTerm).toBe("metformin[tiab] OR colorectal[tiab]");
    expect(requestedSupplementaryTerms).toEqual({
      europePmc: originalQuery,
      openAlex: originalQuery,
      crossref: originalQuery,
    });
    expect(result.studies.map((record) => record.pmid)).toContain("123");
    expect(result.studies.find((record) => record.pmid === "123")?.source).toBe("PubMed");
  });
});
