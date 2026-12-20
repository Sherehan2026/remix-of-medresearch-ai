import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { uniquePubMedRecordsByPmid, classifyProviderFailure, providerFailureDiagnostics, buildOpenAlexTitleSearchUrl, buildOpenAlexTitleAuthorSearchUrl, extractPubMedArticleBlocks, compareBibliography, findUniqueOpenAlexDoiCandidate, openAlexWorkIdentityConflicts, extractCrossrefPublicationDates, extractPubMedPublicationDates, extractPubMedAuthors, extractPubMedDoi, isValidPmid, normalizeDoi, normalizeText, shouldRetryHttpStatus, shouldRetryProviderError, summarizeIdentityChecks, isNonBlockingProviderOutcome, evaluateBetaProviderGate, xmlTag, xmlText } from "./provider-live-smoke-helpers.mjs";

describe("provider live smoke parsing helpers", () => {
  it("extracts every complete PubMedArticle block from targeted EFetch XML", () => {
    const xml = '<?xml version="1.0"?><PubmedArticleSet>'
      + '<PubmedArticle><MedlineCitation><PMID>43200610</PMID></MedlineCitation></PubmedArticle>'
      + '<PubmedArticle><MedlineCitation><PMID>43200230</PMID></MedlineCitation></PubmedArticle>'
      + '</PubmedArticleSet>';
    const articles = extractPubMedArticleBlocks(xml);
    assert.equal(articles.length, 2);
    assert.ok(articles[0].includes("<PMID>43200610</PMID>"));
    assert.ok(articles[1].includes("<PMID>43200230</PMID>"));
    assert.deepEqual(extractPubMedArticleBlocks(""), []);
  });

  it("deduplicates repeated PubMed records by PMID without hiding conflicting identities", () => {
    const first = { pmid: "43200610", doi: "10.1017/s0950268826102647", title: "Malaria test positivity", journal: "Epidemiology and Infection", year: "2026", authors: ["Jane Doe"] };
    const duplicate = { ...first, doi: "https://doi.org/10.1017/S0950268826102647" };
    assert.deepEqual(uniquePubMedRecordsByPmid([first, duplicate]), [first]);
    assert.deepEqual(uniquePubMedRecordsByPmid(null), []);
    assert.throws(() => uniquePubMedRecordsByPmid([first, { ...first, doi: "10.1177/different" }]), /Conflicting PubMed metadata for PMID 43200610: doi/);
  });
  it("deduplicates equivalent DOI resolver forms for the same PMID", () => {
    const canonical = { pmid: "43200610", doi: "10.1017/s0950268826102647", title: "A verified study" };
    const resolverForm = { ...canonical, doi: "https://doi.org/10.1017/S0950268826102647" };
    assert.deepEqual(uniquePubMedRecordsByPmid([canonical, resolverForm]), [canonical]);
  });

  it("rejects duplicate PMID records when any populated bibliographic identity field conflicts", () => {
    const anchor = { pmid: "43200610", doi: "10.1017/s0950268826102647", title: "A verified study", journal: "Journal A", year: "2026", authors: ["Jane Doe"] };
    const conflicts = [
      ["title", "A different study"],
      ["authors", ["John Doe"]],
      ["year", "2025"],
      ["journal", "Journal B"],
    ];
    for (const [field, value] of conflicts) {
      assert.throws(
        () => uniquePubMedRecordsByPmid([anchor, { ...anchor, [field]: value }]),
        new RegExp("Conflicting PubMed metadata for PMID 43200610: " + field),
      );
    }
  });

  it("does not merge different PMIDs even when their bibliographic metadata is identical", () => {
    const record = { pmid: "43200610", doi: "10.1017/s0950268826102647", title: "Same title" };
    assert.deepEqual(uniquePubMedRecordsByPmid([record, { ...record, pmid: "43200230" }]), [
      record, { ...record, pmid: "43200230" },
    ]);
  });

  it("keeps provider no-result and no-exact-match distinct from transport or identity failures", () => {
    assert.equal(isNonBlockingProviderOutcome("identity-verified"), true);
    assert.equal(isNonBlockingProviderOutcome("no-result"), true);
    assert.equal(isNonBlockingProviderOutcome("no-exact-match"), true);
    for (const status of ["failed", "timeout", "identity-mismatch", "request-failed"]) {
      assert.equal(isNonBlockingProviderOutcome(status), false);
    }
  });

  it("marks mixed exact-match and failed provider checks as partial instead of fully verified", () => {
    assert.deepEqual(summarizeIdentityChecks(["identity-verified", "failed", "no-exact-match"]), {
      status: "partial",
      successfulIdentityMatches: 1,
      failedOrUnverifiedChecks: 2,
    });
  });

  it("keeps timeout, HTTP failure and identity mismatch outcomes unverified", () => {
    assert.deepEqual(summarizeIdentityChecks(["timeout", "failed", "identity-mismatch"]), {
      status: "not-verified",
      successfulIdentityMatches: 0,
      failedOrUnverifiedChecks: 3,
    });
  });

  it("does not treat an empty set of provider checks as verified", () => {
    assert.deepEqual(summarizeIdentityChecks([]), {
      status: "not-verified",
      successfulIdentityMatches: 0,
      failedOrUnverifiedChecks: 1,
    });
  });

  it("classifies provider outages separately from record lookup misses", () => {
    assert.equal(classifyProviderFailure({ status: 404 }), "http-not-found");
    assert.equal(classifyProviderFailure(Object.assign(new Error("No Europe PMC result"), { code: "provider-record-not-found" })), "provider-no-result");
    assert.equal(classifyProviderFailure({ status: 429 }), "rate-limited");
    assert.equal(classifyProviderFailure({ status: 503 }), "server-error");
    assert.equal(classifyProviderFailure({ status: 408 }), "timeout");
    assert.equal(classifyProviderFailure({ name: "AbortError" }), "timeout");
    assert.equal(classifyProviderFailure(new TypeError("fetch failed")), "connection-error");
    assert.equal(classifyProviderFailure(new Error("No exact DOI match"), "identity"), "request-failed");
  });

  it("does not misclassify or retry parser TypeErrors as network failures", () => {
    const parseError = new TypeError("malformed provider payload");
    assert.equal(classifyProviderFailure(parseError, "parse"), "request-failed");
    assert.equal(classifyProviderFailure(parseError, "fetch"), "connection-error");
    assert.equal(shouldRetryProviderError(parseError, "parse", 1, 2), false);
    assert.equal(shouldRetryProviderError(new TypeError("fetch failed"), "fetch", 1, 2), true);
  });

  it("uses the actual failure stage when building attempt diagnostics", () => {
    const parseError = new TypeError("malformed provider payload");
    assert.deepEqual(providerFailureDiagnostics(parseError, "parse"), { status: "request-failed", failureType: "request-failed" });
    const fetchError = new TypeError("fetch failed");
    assert.deepEqual(providerFailureDiagnostics(fetchError, "fetch"), { status: "connection-error", failureType: "connection-error" });
  });

  it("retries timeout and server failures only while attempts remain", () => {
    assert.equal(shouldRetryProviderError({ name: "AbortError" }, "fetch", 1, 2), true);
    assert.equal(shouldRetryProviderError({ status: 503 }, "fetch", 1, 2), true);
    assert.equal(shouldRetryProviderError({ status: 503 }, "fetch", 2, 2), false);
  });

  it("retries HTTP 429 and 503 only while attempts remain", () => {
    for (const status of [429, 503]) {
      assert.equal(shouldRetryHttpStatus(status, 1, 2), true, `HTTP ${status} should retry before the final attempt`);
      assert.equal(shouldRetryHttpStatus(status, 2, 2), false, `HTTP ${status} must stop at the attempt limit`);
    }
  });

  it("retries other server errors but not ordinary client errors", () => {
    for (const status of [500, 502, 599]) assert.equal(shouldRetryHttpStatus(status, 1, 2), true);
    for (const status of [400, 401, 404, 422]) assert.equal(shouldRetryHttpStatus(status, 1, 2), false);
  });

  it("accepts only positive numeric PMIDs", () => {
    assert.equal(isValidPmid("43198728"), true);
    for (const value of ["0", "-1", " 123", "123x", "1,2", ""]) assert.equal(isValidPmid(value), false);
  });

  it("normalizes DOI resolver and doi: prefixes without changing the DOI", () => {
    assert.equal(normalizeDoi("https://doi.org/10.1000/ABC"), "10.1000/abc");
    assert.equal(normalizeDoi("doi:10.1000/ABC"), "10.1000/abc");
  });

  it("verifies direct OpenAlex PMID lookups against PMID, DOI and normalized title", () => {
    const record = { pmid: "43212725", doi: "10.1111/tmi.70271", title: "A Brazil study" };
    const work = { ids: { pmid: "https://pubmed.ncbi.nlm.nih.gov/43212725/" }, doi: "https://doi.org/10.1111/TMI.70271", title: "A Brazil study" };
    assert.deepEqual(openAlexWorkIdentityConflicts(work, record), []);
    assert.deepEqual(openAlexWorkIdentityConflicts({ ...work, doi: "10.1111/other" }, record), ["doi"]);
    assert.deepEqual(openAlexWorkIdentityConflicts({ ...work, ids: { pmid: "https://pubmed.ncbi.nlm.nih.gov/999/" } }, record), ["pmid"]);
    assert.deepEqual(openAlexWorkIdentityConflicts({ ...work, title: "A different study" }, record), ["title"]);
    assert.deepEqual(openAlexWorkIdentityConflicts({ ...work, ids: {}, doi: null, title: "" }, record), ["pmid", "doi", "title"]);
  });

  it("selects an OpenAlex text-search candidate only by exact normalized DOI", () => {
    const requested = "10.1017/s0950268826102647";
    const exact = { id: "https://openalex.org/W123", doi: "https://doi.org/10.1017/S0950268826102647" };
    const similar = { id: "https://openalex.org/W124", doi: "10.1017/s09502688261026470" };
    assert.equal(findUniqueOpenAlexDoiCandidate([similar, exact], requested), exact);
    assert.equal(findUniqueOpenAlexDoiCandidate([similar], requested), null);
  });

  it("rejects ambiguous OpenAlex text-search results with duplicate exact DOI identities", () => {
    const first = { id: "https://openalex.org/W123", doi: "10.1000/example" };
    const second = { id: "https://openalex.org/W124", doi: "https://doi.org/10.1000/example" };
    assert.equal(findUniqueOpenAlexDoiCandidate([first, second], "10.1000/example"), null);
    assert.equal(findUniqueOpenAlexDoiCandidate([], "10.1000/example"), null);
    assert.equal(findUniqueOpenAlexDoiCandidate([first], ""), null);
  });

  it("extracts nested PubMed XML text and decodes named and numeric entities", () => {
    assert.equal(xmlTag("<ArticleTitle>Study <i>in vitro</i> &amp; ex vivo &#x2014; test</ArticleTitle>", "ArticleTitle"),
      "Study in vitro & ex vivo — test");
  });

  it("matches a requested XML tag boundary and rejects unsafe tag names", () => {
    assert.equal(xmlTag("<ArticleTitleExtra>Wrong</ArticleTitleExtra>", "ArticleTitle"), "");
    assert.equal(xmlTag("<ArticleTitle>Right</ArticleTitle>", "ArticleTitle"), "Right");
    assert.equal(xmlTag("<ArticleTitle>Wrong</ArticleTitle>", "ArticleTitle>"), "");
  });

  it("extracts personal author names from nested PubMed Author XML blocks", () => {
    const xml = "<AuthorList><Author><LastName>Smith</LastName><ForeName>Jane</ForeName></Author><Author><LastName>Jones</LastName><ForeName>John</ForeName></Author></AuthorList>";
    assert.deepEqual(extractPubMedAuthors(xml), ["Jane Smith", "John Jones"]);
  });

  it("formats PubMed given names before family names for OpenAlex byline discovery", () => {
    const xml = "<AuthorList><Author><LastName>Emmanuel</LastName><ForeName>Chibuzor P</ForeName></Author></AuthorList>";
    const [firstAuthor] = extractPubMedAuthors(xml);
    assert.equal(firstAuthor, "Chibuzor P Emmanuel");
    const url = buildOpenAlexTitleAuthorSearchUrl("Malaria test positivity", firstAuthor);
    assert.equal(url.searchParams.get("filter"), 'title.search:"Malaria test positivity",raw_author_name.search:"Chibuzor P Emmanuel"');
  });

  it("extracts DOI regardless of attribute order and ignores non-DOI ArticleId values", () => {
    const xml = '<ArticleId IdType="pubmed">123</ArticleId><ArticleId Version="1" IdType="doi">10.1000/ABC</ArticleId>';
    assert.equal(extractPubMedDoi(xml), "10.1000/abc");
  });

  it("does not crash on invalid numeric XML character references", () => {
    assert.equal(xmlText("bad &#x110000; value"), "bad � value");
  });

  it("decodes XML entities before comparing Crossref and PubMed titles", () => {
    assert.equal(normalizeText("Intermediation by product development partnerships, and the progression of drug R&amp;D projects for neglected diseases."),
      normalizeText("Intermediation by product development partnerships, and the progression of drug R&D projects for neglected diseases"));
  });

  it("does not report Crossref inline HTML and typographic punctuation as a title conflict", () => {
    const pubmedTitle = "Multivariate Spatiotemporal Clustering of Socially Determined Diseases in Brazil: Nationwide Evidence to Inform Programa Brasil Saudável, 2014-2023.";
    const crossrefTitle = `Multivariate Spatiotemporal Clustering of Socially Determined Diseases in Brazil: Nationwide Evidence to Inform
                    <i>Programa Brasil Saudável</i>
                    , 2014–2023`;
    assert.equal(normalizeText(crossrefTitle), normalizeText(pubmedTitle));
    assert.deepEqual(compareBibliography({ title: pubmedTitle }, { title: crossrefTitle }), []);
  });

  it("preserves Unicode letters while normalizing title punctuation", () => {
    assert.equal(normalizeText("Étude clinique — β-cells"), "étude clinique β cells");
  });

  it("preserves collective author names that are explicitly present in PubMed XML", () => {
    const xml = "<AuthorList><Author><CollectiveName>Global Research Group</CollectiveName></Author></AuthorList>";
    assert.deepEqual(extractPubMedAuthors(xml), ["Global Research Group"]);
  });

  it("extracts the complete PubMed author list instead of truncating after eight names", () => {
    const authors = Array.from({ length: 12 }, (_, index) =>
      "<Author><LastName>Family" + index + "</LastName><ForeName>Given" + index + "</ForeName></Author>"
    ).join("");
    assert.equal(extractPubMedAuthors("<AuthorList>" + authors + "</AuthorList>").length, 12);
  });

  it("does not invent author names when PubMed author fields are absent", () => {
    const xml = "<AuthorList><Author><LastName>Smith</LastName></Author><Author><ForeName>Jane</ForeName></Author><Author></Author><Author><LastName>Jones</LastName><ForeName>John</ForeName></Author></AuthorList>";
    assert.deepEqual(extractPubMedAuthors(xml), ["Smith", "Jane", "John Jones"]);
  });
  it("reports each Crossref bibliographic disagreement without hiding identity conflicts", () => {
    const anchor = { doi: "10.1000/one", title: "Verified R&D study", authors: ["Jane Smith", "John Jones"], year: "2024", journal: "Journal of Medicine" };
    const other = { doi: "10.1000/two", title: "Different title", authors: ["Jane Smyth"], year: "2023", journal: "Other Journal" };
    assert.deepEqual(compareBibliography(anchor, other), ["doi", "title", "authors", "year", "journal"]);
  });

  it("does not invent conflicts when secondary bibliographic fields are unavailable", () => {
    assert.deepEqual(compareBibliography({ doi: "10.1000/one", title: "Study", authors: [], year: "", journal: "" },
      { doi: "10.1000/one", title: "Study", authors: [], year: "", journal: "" }), []);
  });

  it("normalizes encoded Crossref title entities before conflict comparison", () => {
    assert.deepEqual(compareBibliography({ title: "Drug R&D projects" }, { title: "Drug R&amp;D projects" }), []);
  });
  it("does not report a false author conflict when PubMed's complete list matches Crossref", () => {
    const authors = Array.from({ length: 12 }, (_, index) => "Given" + index + " Family" + index);
    assert.deepEqual(compareBibliography(
      { authors },
      { authors: authors.map(name => name) },
    ), []);
  });

  it("normalizes the NLM TM & IH journal abbreviation without hiding a different journal", () => {
    const pubmedJournal = "Tropical medicine & international health : TM & IH";
    assert.deepEqual(compareBibliography(
      { journal: pubmedJournal },
      { journal: "Tropical Medicine &amp; International Health" },
    ), []);
    assert.deepEqual(compareBibliography(
      { journal: pubmedJournal },
      { journal: "Tropical Medicine & Global Health" },
    ), ["journal"]);
  });

  it("treats the NLM parenthesized journal year as a journal-title qualifier", () => {
    assert.deepEqual(compareBibliography(
      { journal: "Social science & medicine (1982)" },
      { journal: "Social Science &amp; Medicine" },
    ), []);
  });

  it("treats the NLM city and state journal qualifier as a location, not a title conflict", () => {
    assert.deepEqual(compareBibliography(
      { journal: "Vector borne and zoonotic diseases (Larchmont, N.Y.)" },
      { journal: "Vector-Borne and Zoonotic Diseases" },
    ), []);
  });

  it("removes only a terminal parenthesized geographic qualifier from journal names", () => {
    assert.deepEqual(compareBibliography(
      { journal: "Journal of Clinical Research (London, UK)" },
      { journal: "Journal of Clinical Research" },
    ), []);
    assert.deepEqual(compareBibliography(
      { journal: "Journal of Clinical Research (special issue)" },
      { journal: "Journal of Clinical Research" },
    ), ["journal"]);
  });

  it("normalizes titles without collapsing distinct word boundaries", () => {
    assert.equal(normalizeText("Immediate dentine-sealing"), "immediate dentine sealing");
    assert.notEqual(normalizeText("AB C"), normalizeText("A BC"));
  });
  it("preserves PubMed journal and article publication date fields separately", () => {
    const xml = "<Article><Journal><JournalIssue><PubDate><Year>2026</Year><Month>Dec</Month></PubDate></JournalIssue></Journal><ArticleDate DateType=\"Electronic\"><Year>2026</Year><Month>11</Month><Day>30</Day></ArticleDate></Article>";
    assert.deepEqual(extractPubMedPublicationDates(xml), {
      pubDate: { year: "2026", month: "Dec", day: "", medlineDate: "" },
      articleDates: [{ year: "2026", month: "11", day: "30", medlineDate: "" }],
    });
  });

  it("preserves Crossref published, print, online and issued date-parts independently", () => {
    assert.deepEqual(extractCrossrefPublicationDates({
      published: { "date-parts": [[2027, 1, 1]] },
      "published-print": { "date-parts": [[2027, 2]] },
      "published-online": { "date-parts": [[2026, 12, 15]] },
      issued: { "date-parts": [[2027]] },
    }), {
      published: [[2027, 1, 1]],
      publishedPrint: [[2027, 2]],
      publishedOnline: [[2026, 12, 15]],
      issued: [[2027]],
    });
  });
  it("builds a title-only exact unstemmed OpenAlex fallback query with safe URL encoding", () => {
    const title = 'A study of "R&D" \ in clinical medicine';
    const url = buildOpenAlexTitleSearchUrl(title);
    assert.equal(url.origin, "https://api.openalex.org");
    assert.equal(url.pathname, "/works");
    assert.equal(url.searchParams.get("filter"), 'title.search.exact:"' + title.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"');
    assert.equal(url.searchParams.get("per_page"), "100");
    assert.equal(url.searchParams.has("search"), false);
  });

  it("builds a title-plus-published-author OpenAlex discovery filter", () => {
    const title = 'Malaria test positivity, reported fever and socioeconomic inequalities';
    const author = 'Chibuzor P Emmanuel';
    const url = buildOpenAlexTitleAuthorSearchUrl(title, author);
    assert.equal(url.origin, "https://api.openalex.org");
    assert.equal(url.pathname, "/works");
    assert.equal(url.searchParams.get("filter"), 'title.search:"' + title + '",raw_author_name.search:"' + author + '"');
    assert.equal(url.searchParams.get("per_page"), "100");
  });

  it("allows a limited beta with explicit degraded secondary providers when PubMed and a secondary identity path work", () => {
    const gate = evaluateBetaProviderGate({
      pubmedSearch: { status: "connected" },
      pubmedFetch: { status: "connected" },
      pubmedCandidates: 6,
      openAlexSummary: { status: "partial", successfulIdentityMatches: 5 },
      europePmcSummary: { status: "not-verified", successfulIdentityMatches: 0 },
      crossrefSummary: { status: "identity-verified", successfulIdentityMatches: 8 },
    });
    assert.equal(gate.status, "pass-with-degraded-providers");
    assert.equal(gate.allowed, true);
    assert.deepEqual(gate.blockers, []);
    assert.deepEqual(gate.degradedProviders, ["OpenAlex", "Europe PMC"]);
    assert.equal(gate.verifiedSecondaryIdentityChecks, 13);
  });

  it("blocks beta when the primary PubMed search or fetch path is unavailable", () => {
    const gate = evaluateBetaProviderGate({
      pubmedSearch: { status: "failed" },
      pubmedFetch: { status: "connected" },
      pubmedCandidates: 4,
      openAlexSummary: { status: "identity-verified", successfulIdentityMatches: 2 },
    });
    assert.equal(gate.status, "blocked");
    assert.equal(gate.allowed, false);
    assert.ok(gate.blockers.includes("pubmed-search-unavailable"));
  });

  it("blocks beta when no valid PubMed candidate or secondary identity can be verified", () => {
    const gate = evaluateBetaProviderGate({
      pubmedSearch: { status: "connected" },
      pubmedFetch: { status: "connected" },
      pubmedCandidates: 0,
      openAlexSummary: { status: "not-verified", successfulIdentityMatches: 0 },
      europePmcSummary: { status: "not-verified", successfulIdentityMatches: 0 },
      crossrefSummary: { status: "not-verified", successfulIdentityMatches: 0 },
    });
    assert.equal(gate.status, "blocked");
    assert.ok(gate.blockers.includes("no-valid-pubmed-candidates"));
    assert.ok(gate.blockers.includes("no-secondary-identity-verification"));
  });

  it("does not treat a failed or mismatched secondary provider as identity-verified", () => {
    const gate = evaluateBetaProviderGate({
      pubmedSearch: { status: "connected" },
      pubmedFetch: { status: "connected" },
      pubmedCandidates: 2,
      openAlexSummary: { status: "not-verified", successfulIdentityMatches: 0 },
      europePmcSummary: { status: "not-verified", successfulIdentityMatches: 0 },
      crossrefSummary: { status: "not-verified", successfulIdentityMatches: 0 },
    });
    assert.equal(gate.allowed, false);
    assert.equal(gate.verifiedSecondaryIdentityChecks, 0);
  });

  it("does not count stale success counters from failed or unverified provider summaries", () => {
    const gate = evaluateBetaProviderGate({
      pubmedSearch: { status: "connected" },
      pubmedFetch: { status: "connected" },
      pubmedCandidates: 2,
      openAlexSummary: { status: "not-verified", successfulIdentityMatches: 1 },
      europePmcSummary: { status: "failed", successfulIdentityMatches: 4 },
      crossrefSummary: { status: "timeout", successfulIdentityMatches: 2 },
    });
    assert.equal(gate.status, "blocked");
    assert.equal(gate.allowed, false);
    assert.equal(gate.verifiedSecondaryIdentityChecks, 0);
    assert.ok(gate.blockers.includes("no-secondary-identity-verification"));
  });

  it("reports a full pass only when every secondary provider identity check is verified", () => {
    const gate = evaluateBetaProviderGate({
      pubmedSearch: { status: "connected" },
      pubmedFetch: { status: "connected" },
      pubmedCandidates: 3,
      openAlexSummary: { status: "identity-verified", successfulIdentityMatches: 3 },
      europePmcSummary: { status: "identity-verified", successfulIdentityMatches: 3 },
      crossrefSummary: { status: "identity-verified", successfulIdentityMatches: 3 },
    });
    assert.equal(gate.status, "pass");
    assert.equal(gate.allowed, true);
    assert.deepEqual(gate.degradedProviders, []);
  });

});
