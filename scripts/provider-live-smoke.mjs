import { writeFile } from "node:fs/promises";
import { buildOpenAlexTitleSearchUrl, buildOpenAlexTitleAuthorSearchUrl, extractPubMedArticleBlocks, compareBibliography, uniquePubMedRecordsByPmid, findUniqueOpenAlexDoiCandidate, openAlexWorkIdentityConflicts, classifyProviderFailure, providerFailureDiagnostics, shouldRetryProviderError, extractCrossrefPublicationDates, extractPubMedPublicationDates, extractPubMedAuthors, extractPubMedDoi, isValidPmid, normalizeDoi, normalizeText, summarizeIdentityChecks, evaluateBetaProviderGate, xmlTag } from "./provider-live-smoke-helpers.mjs";

const timeoutMs = 12_000;
const maxAttempts = 2;
const maxPubMedCandidates = 6;
const maxSamplesToCrossCheck = 3;
const query = "malaria[Title/Abstract]";
const report = {
  generatedAt: new Date().toISOString(),
  query,
  limits: { timeoutMs, maxAttempts, maxPubMedCandidates, maxSamplesToCrossCheck },
  providers: {},
  rawResponses: {},
  samples: [],
  crossProviderIdentity: {},
};

function ensure(condition, message) {
  if (!condition) throw new Error(message);
}

async function request(name, url, parse, { captureRaw = false } = {}) {
  let lastError;
  const attempts = [];
  let failureStage = "fetch";
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    failureStage = "fetch";
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const startedAt = Date.now();
    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: {
          Accept: "application/json, application/xml;q=0.9, */*;q=0.8",
          "User-Agent": "MedResearchAI-provider-identity-audit/1.0 (research-integrity validation)",
        },
      });
      const raw = await response.text();
      if (captureRaw) report.rawResponses[name] = { url: String(url), httpStatus: response.status, contentType: response.headers.get("content-type") ?? "", body: raw };
      if (!response.ok) {
        const error = new Error("HTTP " + response.status);
        error.status = response.status;
        throw error;
      }
      let result;
      try {
        failureStage = "parse";
        result = await parse(raw, response.headers.get("content-type") ?? "", response.status);
      } catch (error) {
        if (error && typeof error === "object" && error.status === undefined) error.status = response.status;
        throw error;
      }
      const success = { status: "connected", httpStatus: response.status, durationMs: Date.now() - startedAt, attempt, ...result };
      attempts.push({ attempt, status: "connected", httpStatus: response.status, durationMs: success.durationMs });
      return { result, diagnostics: { status: "connected", attempts } };
    } catch (error) {
      lastError = error;
      const retryable = shouldRetryProviderError(error, failureStage, attempt, maxAttempts);
      attempts.push({
        attempt,
        ...providerFailureDiagnostics(error, failureStage),
        failureStage,
        httpStatus: error?.status ?? null,
        error: error instanceof Error ? error.message : String(error),
      });
      if (!retryable || attempt === maxAttempts) break;
    } finally {
      clearTimeout(timer);
    }
    await new Promise(resolve => setTimeout(resolve, attempt * 350));
  }
  if (lastError?.code !== "provider-record-not-found") console.error("FAIL " + name + ": " + (lastError instanceof Error ? lastError.message : String(lastError)));
  const diagnostics = {
    status: "failed",
    failureType: classifyProviderFailure(lastError, failureStage),
    failureStage,
    attempts,
    error: lastError instanceof Error ? lastError.message : String(lastError),
    httpStatus: lastError?.status ?? null,
  };
  return { result: null, diagnostics };
}

function parsePubMedArticle(article, requestedPmids) {
  const pmid = xmlTag(article, "PMID");
  const title = xmlTag(article, "ArticleTitle");
  const doi = extractPubMedDoi(article);
  const journal = xmlTag(article, "Title");
  const publicationDates = extractPubMedPublicationDates(article);
  const year = xmlTag(article, "Year") || xmlTag(article, "MedlineDate").match(/\b(?:19|20)\d{2}\b/)?.[0] || "";
  const authors = extractPubMedAuthors(article);
  if (!isValidPmid(pmid) || !requestedPmids.includes(pmid) || !title || !journal || !/^10\.\d{4,9}\/\S+$/i.test(doi)) return null;
  return { pmid, doi, title, journal, year, publicationDates, authors, recordUrl: "https://pubmed.ncbi.nlm.nih.gov/" + pmid + "/" };
}

const esearch = new URL("https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi");
esearch.search = new URLSearchParams({
  db: "pubmed", term: query, retmode: "json", retmax: String(maxPubMedCandidates), tool: "medresearch-ai",
}).toString();
const searchResponse = await request("PubMed ESearch", esearch, raw => {
  const payload = JSON.parse(raw);
  const data = payload?.esearchresult;
  const ids = data?.idlist;
  ensure(Array.isArray(ids) && ids.length > 0 && ids.every(isValidPmid), "ESearch returned no valid positive numeric PMIDs");
  return { count: Number(data.count), pmids: ids.map(String), queryTranslation: data.querytranslation ?? null };
});
report.providers["PubMed ESearch"] = searchResponse.diagnostics;

let pubmedCandidates = [];
if (searchResponse.result) {
  const efetch = new URL("https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi");
  efetch.search = new URLSearchParams({
    db: "pubmed", id: searchResponse.result.pmids.join(","), retmode: "xml", tool: "medresearch-ai",
  }).toString();
  const detailResponse = await request("PubMed EFetch", efetch, raw => {
  const articles = extractPubMedArticleBlocks(raw);
    const records = articles.map(article => parsePubMedArticle(article, searchResponse.result.pmids)).filter(Boolean);
    ensure(records.length > 0, "EFetch returned no requested records with a valid PMID, DOI, title and journal");
    ensure(new Set(records.map(record => record.pmid)).size === records.length, "EFetch returned duplicate PMIDs");
    return { requestedRecords: searchResponse.result.pmids.length, returnedArticles: articles.length, validDoiRecords: records.length, records };
  });
  report.providers["PubMed EFetch"] = detailResponse.diagnostics;
  pubmedCandidates = detailResponse.result?.records ?? [];
} else {
  report.providers["PubMed EFetch"] = { status: "not-run", reason: "ESearch failed" };
}

async function verifyOpenAlex(record) {
  const url = new URL("https://api.openalex.org/works");
  url.search = new URLSearchParams({ filter: "doi:" + record.doi, per_page: "5" }).toString();
  const captureTargetedRaw = true;
  // Resolve the PubMed identifier directly before DOI/title discovery. A
  // direct PMID hit is still checked against PubMed's DOI and normalized title.
  const pmidUrl = new URL("https://api.openalex.org/works");
  pmidUrl.search = new URLSearchParams({ filter: "ids.pmid:" + record.pmid, per_page: "5" }).toString();
  const pmidLookup = await request("OpenAlex PMID lookup " + record.pmid, pmidUrl, raw => {
    const data = JSON.parse(raw);
    const rows = Array.isArray(data?.results) ? data.results : [];
    const exactRows = rows.filter(item => String(item?.ids?.pmid ?? "").split("/").filter(Boolean).pop() === record.pmid);
    if (!exactRows.length) {
      const error = new Error("OpenAlex returned no Work for the exact PubMed PMID");
      error.code = "provider-record-not-found";
      throw error;
    }
    ensure(exactRows.length === 1, "OpenAlex PMID filter returned ambiguous duplicate Work records");
    const item = exactRows[0];
    const conflicts = openAlexWorkIdentityConflicts(item, record);
    return {
      resultCount: rows.length,
      id: item.id,
      pmid: String(item.ids.pmid).split("/").filter(Boolean).pop(),
      doi: normalizeDoi(item.doi),
      title: item.title ?? "",
      authors: item.authorships?.map(entry => entry.author?.display_name).filter(Boolean) ?? [],
      authorshipCount: Array.isArray(item.authorships) ? item.authorships.length : 0,
      journal: item.primary_location?.source?.display_name ?? "",
      identityConflicts: conflicts,
    };
  }, { captureRaw: captureTargetedRaw });
  const pmidLookupStatus = pmidLookup.result
    ? (pmidLookup.result.identityConflicts.length ? "identity-mismatch" : "identity-verified")
    : pmidLookup.diagnostics.failureType === "http-not-found" ? "no-result" : "failed";
  if (pmidLookupStatus === "identity-mismatch") {
    return {
      status: "identity-mismatch",
      pmidLookup: { status: pmidLookupStatus, record: pmidLookup.result, diagnostics: pmidLookup.diagnostics },
      diagnostics: pmidLookup.diagnostics,
    };
  }

  const doiSearch = await request("OpenAlex DOI search " + record.doi, url, raw => {
    const data = JSON.parse(raw);
    const candidates = Array.isArray(data?.results) ? data.results : [];
    const exact = findUniqueOpenAlexDoiCandidate(candidates, record.doi);
    return {
      lookupMethod: "doi-filter",
      resultCount: candidates.length,
      candidates: candidates.slice(0, 5).map(item => ({ id: item.id, doi: item.doi, title: item.title })),
      exact: exact ? { id: exact.id, doi: normalizeDoi(exact.doi), title: exact.title } : null,
    };
  }, { captureRaw: captureTargetedRaw });

  let search = doiSearch;
  // If the direct PMID lookup found an exact record, retain it as an
  // independent identity path; DOI and title searches below remain diagnostic.
  if (pmidLookup.result && !doiSearch.result?.exact) {
    search = {
      ...doiSearch,
      result: {
        ...(doiSearch.result ?? {}),
        lookupMethod: "pmid-direct+doi-filter",
        exact: { id: pmidLookup.result.id, doi: pmidLookup.result.doi, title: pmidLookup.result.title },
      },
    };
  }
  if (doiSearch.result && !doiSearch.result.exact) {
    // A DOI-filter miss is not proof that the title is absent from OpenAlex.
    // Search by the PubMed title, but still require a unique exact DOI and then
    // independently verify the fetched Work ID, DOI and normalized title.
    const titleUrl = buildOpenAlexTitleSearchUrl(record.title);
    const titleSearch = await request("OpenAlex exact title fallback " + record.pmid, titleUrl, raw => {
      const data = JSON.parse(raw);
      const candidates = Array.isArray(data?.results) ? data.results : [];
      ensure(data?.meta?.timed_out !== true, "OpenAlex exact title search timed out; result set is incomplete");
      const exact = findUniqueOpenAlexDoiCandidate(candidates, record.doi);
      return {
        lookupMethod: "title.search.exact-filter-exact-doi-fallback",
        resultCount: candidates.length,
        totalMatchingResults: Number(data?.meta?.count ?? candidates.length),
        timedOut: Boolean(data?.meta?.timed_out),
        candidates: candidates.map(item => ({ id: item.id, doi: item.doi, title: item.title })),
        exact: exact ? { id: exact.id, doi: normalizeDoi(exact.doi), title: exact.title } : null,
      };
    }, { captureRaw: captureTargetedRaw });
    if (!titleSearch.result) {
      return { status: "failed", search: { doiFilter: doiSearch.result, titleFallback: null },
        diagnostics: { doiFilter: doiSearch.diagnostics, titleFallback: titleSearch.diagnostics } };
    }
    search = { ...titleSearch,
      diagnostics: { doiFilter: doiSearch.diagnostics, titleFallback: titleSearch.diagnostics },
      result: titleSearch.result };

    // Broader discovery is deliberately limited to the two requested studies.
    // A title/byline candidate is never accepted without exact DOI + Work detail.
    if (!search.result.exact && captureTargetedRaw) {
      const broadTitleUrl = new URL("https://api.openalex.org/works");
      broadTitleUrl.search = new URLSearchParams({
        filter: 'title.search:"' + record.title.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"',
        per_page: "100",
      }).toString();
      const broadTitle = await request("OpenAlex broad title search " + record.pmid, broadTitleUrl, raw => {
        const data = JSON.parse(raw);
        ensure(data?.meta?.timed_out !== true, "OpenAlex broad title search timed out; result set is incomplete");
        const candidates = Array.isArray(data?.results) ? data.results : [];
        return { lookupMethod: "title.search", totalMatchingResults: Number(data?.meta?.count ?? candidates.length),
          candidates: candidates.map(item => ({ id: item.id, doi: item.doi, title: item.title,
            authors: item.authorships?.map(entry => entry.author?.display_name).filter(Boolean) ?? [] })) };
      }, { captureRaw: true });

      const titleAuthorUrl = buildOpenAlexTitleAuthorSearchUrl(record.title, record.authors?.[0] ?? "");
      const titleAuthor = await request("OpenAlex title and author search " + record.pmid, titleAuthorUrl, raw => {
        const data = JSON.parse(raw);
        ensure(data?.meta?.timed_out !== true, "OpenAlex title+author search timed out; result set is incomplete");
        const candidates = Array.isArray(data?.results) ? data.results : [];
        return { lookupMethod: "title.search+raw_author_name.search",
          totalMatchingResults: Number(data?.meta?.count ?? candidates.length),
          candidates: candidates.map(item => ({ id: item.id, doi: item.doi, title: item.title,
            authors: item.authorships?.map(entry => entry.author?.display_name).filter(Boolean) ?? [] })) };
      }, { captureRaw: true });

      const discovered = [...(broadTitle.result?.candidates ?? []), ...(titleAuthor.result?.candidates ?? [])];
      const uniqueById = [...new Map(discovered.filter(item => item?.id).map(item => [item.id, item])).values()];
      const exact = findUniqueOpenAlexDoiCandidate(uniqueById, record.doi);
      search = { result: { lookupMethod: "doi-filter.title.search.exact.title.search.title+author",
        resultCount: uniqueById.length, totalMatchingResults: discovered.length, timedOut: false,
        candidates: uniqueById, exact: exact ? { id: exact.id, doi: normalizeDoi(exact.doi), title: exact.title } : null },
        diagnostics: { doiFilter: doiSearch.diagnostics, exactTitle: titleSearch.diagnostics,
          broadTitle: broadTitle.diagnostics, titleAndAuthor: titleAuthor.diagnostics } };
    }
  }

  if (!search.result?.exact?.id || !search.result.exact.title) {
    return {
      status: search.diagnostics?.status === "connected" || doiSearch.diagnostics.status === "connected" || pmidLookupStatus === "no-result" ? "no-exact-match" : "failed",
      diagnostics: { pmidLookup: pmidLookup.diagnostics, doiSearch: search.diagnostics ?? doiSearch.diagnostics },
      pmidLookup: { status: pmidLookupStatus, record: pmidLookup.result },
      search: search.result ?? doiSearch.result,
    };
  }
  const workId = search.result.exact.id.split("/").pop();
  const detailUrl = "https://api.openalex.org/works/" + encodeURIComponent(workId);
  const detail = await request("OpenAlex Work detail " + record.doi, detailUrl, raw => {
    const item = JSON.parse(raw);
    const identityConflicts = [];
    if (item.id !== search.result.exact.id) identityConflicts.push("work_id");
    if (normalizeDoi(item.doi) !== record.doi) identityConflicts.push("doi");
    if (normalizeText(item.title) !== normalizeText(record.title)) identityConflicts.push("title");
    return {
      id: item.id, doi: normalizeDoi(item.doi), title: item.title, publicationYear: item.publication_year,
      authors: item.authorships?.map(author => author.author?.display_name).filter(Boolean) ?? [],
      authorshipCount: Array.isArray(item.authorships) ? item.authorships.length : 0,
      journal: item.primary_location?.source?.display_name ?? "",
      identityConflicts,
      identityMatch: identityConflicts.length ? null : "exact DOI + work ID + normalized title",
    };
  }, { captureRaw: captureTargetedRaw });
  if (!detail.result) {
    return { status: "failed", search: search.result, diagnostics: { search: search.diagnostics, detail: detail.diagnostics } };
  }
  if (detail.result.identityConflicts.length) {
    return {
      status: "identity-mismatch",
      pmidLookup: { status: pmidLookupStatus, record: pmidLookup.result, diagnostics: pmidLookup.diagnostics },
      search: search.result,
      detail: detail.result,
      diagnostics: { pmidLookup: pmidLookup.diagnostics, search: search.diagnostics, detail: detail.diagnostics },
    };
  }
  return {
    status: "identity-verified",
    pmidLookup: { status: pmidLookupStatus, record: pmidLookup.result, diagnostics: pmidLookup.diagnostics },
    search: search.result,
    detail: detail.result,
    diagnostics: { pmidLookup: pmidLookup.diagnostics, search: search.diagnostics, detail: detail.diagnostics },
  };
}

async function verifyEuropePmc(record) {
  const url = new URL("https://www.ebi.ac.uk/europepmc/webservices/rest/search");
  url.search = new URLSearchParams({ query: "EXT_ID:" + record.pmid, format: "json", pageSize: "5" }).toString();
  const result = await request("Europe PMC PMID " + record.pmid, url, raw => {
    const data = JSON.parse(raw);
    const rows = data?.resultList?.result;
    if (!Array.isArray(rows) || rows.length === 0) {
      const error = new Error("No Europe PMC result for PubMed PMID");
      error.code = "provider-record-not-found";
      throw error;
    }
    const exact = rows.find(row => String(row.pmid ?? "") === record.pmid && normalizeDoi(row.doi) === record.doi);
    ensure(exact, "Europe PMC response did not contain the exact PMID + DOI pair");
    ensure(normalizeText(exact.title) === normalizeText(record.title), "Europe PMC title differs from PubMed");
    return { id: exact.id, source: exact.source, pmid: String(exact.pmid), doi: normalizeDoi(exact.doi), title: exact.title, identityMatch: "PMID + DOI + normalized title" };
  }, { captureRaw: true });
  const status = result.result ? "identity-verified"
    : result.diagnostics.failureType === "provider-no-result" ? "no-result" : "failed";
  return { status, record: result.result, diagnostics: result.diagnostics };
}


async function verifyCrossref(record) {
  const url = "https://api.crossref.org/works/" + encodeURIComponent(record.doi);
  const result = await request("Crossref DOI " + record.doi, url, raw => {
    const item = JSON.parse(raw)?.message;
    ensure(item?.DOI && normalizeDoi(item.DOI) === record.doi, "Crossref returned a different DOI");
    const other = {
      doi: normalizeDoi(item.DOI),
      title: item.title?.[0] ?? "",
      authors: item.author?.map(author => [author.given, author.family].filter(Boolean).join(" ")).filter(Boolean) ?? [],
      year: item.published?.["date-parts"]?.[0]?.[0] ?? item["published-print"]?.["date-parts"]?.[0]?.[0] ?? item["published-online"]?.["date-parts"]?.[0]?.[0] ?? "",
      publicationDates: extractCrossrefPublicationDates(item),
      journal: item["container-title"]?.[0] ?? "",
    };
    ensure(other.title && normalizeText(other.title) === normalizeText(record.title),
      "Crossref title differs from PubMed anchor; DOI=" + other.doi + "; Crossref title=" + JSON.stringify(other.title)
      + "; PubMed title=" + JSON.stringify(record.title) + "; potential metadata conflict=title");
    const metadataConflicts = compareBibliography(record, other);
    return {
      ...other,
      publisher: item.publisher ?? "",
      identityMatch: "exact DOI + normalized title",
      metadataConflicts,
      role: "supplemental bibliographic registry; not a medical-specialty database",
    };
  }, { captureRaw: true });
  return { status: result.result ? "identity-verified" : "failed", record: result.result, diagnostics: result.diagnostics };
}

const targetedStudies = [
  "43212725",
  "43212500",
  "43212311",
  "43200610",
  "43200230",
].map(pmid => ({ pmid }));
const targetedEfetch = new URL("https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi");
targetedEfetch.search = new URLSearchParams({
  db: "pubmed", id: targetedStudies.map(study => study.pmid).join(","), retmode: "xml", tool: "medresearch-ai",
}).toString();
const targetedResponse = await request("PubMed targeted EFetch", targetedEfetch, raw => {
  const articles = extractPubMedArticleBlocks(raw);
  const records = articles.map(article => parsePubMedArticle(article, targetedStudies.map(study => study.pmid))).filter(Boolean);
  const recordChecks = targetedStudies.map(study => {
    const matches = records.filter(record => record.pmid === study.pmid);
    return { pmid: study.pmid, status: matches.length === 1 ? "identity-verified" : "metadata-incomplete",
      returnedCount: matches.length, doi: matches[0]?.doi ?? "", title: matches[0]?.title ?? "",
      journal: matches[0]?.journal ?? "", year: matches[0]?.year ?? "",
      authors: matches[0]?.authors ?? [], authorsCount: matches[0]?.authors?.length ?? 0 };
  });
  return { requestedRecords: targetedStudies.length, returnedArticles: articles.length, records, recordChecks };
}, { captureRaw: true });
report.providers["PubMed targeted EFetch"] = targetedResponse.diagnostics;
const targetedRecords = targetedResponse.result?.records ?? [];

const openAlexChecks = [];
const sampleCandidates = uniquePubMedRecordsByPmid([...pubmedCandidates.slice(0, maxPubMedCandidates), ...targetedRecords]);
const crossProviderPmids = new Set([
  ...pubmedCandidates.slice(0, maxSamplesToCrossCheck).map(record => record.pmid),
  ...targetedRecords.map(record => record.pmid),
]);
for (let index = 0; index < sampleCandidates.length; index += 1) {
  const candidate = sampleCandidates[index];
  const openAlexResult = await verifyOpenAlex(candidate);
  openAlexChecks.push({ pmid: candidate.pmid, doi: candidate.doi, status: openAlexResult.status, result: openAlexResult });
  if (crossProviderPmids.has(candidate.pmid)) {
    const crossProvider = await Promise.all([verifyCrossref(candidate), verifyEuropePmc(candidate)]);
    report.samples.push({ pubmed: candidate, openAlex: openAlexResult, crossref: crossProvider[0], europePmc: crossProvider[1] });
  }
}
const openAlexSummary = summarizeIdentityChecks(openAlexChecks.map(check => check.status));
const europePmcChecks = report.samples.map(sample => ({
  pmid: sample.pubmed.pmid,
  status: sample.europePmc.status,
  diagnostics: sample.europePmc.diagnostics,
}));
const europePmcSummary = summarizeIdentityChecks(europePmcChecks.map(check => check.status));
const crossrefChecks = report.samples.map(sample => ({
  pmid: sample.pubmed.pmid,
  doi: sample.pubmed.doi,
  status: sample.crossref.status,
  metadataConflicts: sample.crossref.record?.metadataConflicts ?? [],
}));
const crossrefSummary = summarizeIdentityChecks(crossrefChecks.map(check => check.status));

report.providers.OpenAlex = {
  ...openAlexSummary,
  candidatesTested: openAlexChecks.length,
  exactIdentityMatches: openAlexSummary.successfulIdentityMatches,
  checks: openAlexChecks,
};
report.providers["Europe PMC"] = {
  ...europePmcSummary,
  attempts: report.samples.map(sample => ({ pmid: sample.pubmed.pmid, ...sample.europePmc.diagnostics })),
  checks: europePmcChecks,
};
report.providers.Crossref = {
  ...crossrefSummary,
  checks: crossrefChecks,
  metadataConflicts: crossrefChecks.flatMap(check => check.metadataConflicts.map(field => ({ pmid: check.pmid, doi: check.doi, field }))),
};
report.crossProviderIdentity = {
  rule: "Provider connection is not identity verification. Identity requires exact DOI and normalized title; OpenAlex additionally requires a fetched Work detail whose ID and DOI match. Crossref bibliographic disagreements are reported as conflicts and never overwrite PubMed values.",
  samples: report.samples.map(sample => ({
    pmid: sample.pubmed.pmid, doi: sample.pubmed.doi, title: sample.pubmed.title,
    openAlex: sample.openAlex.status,
    europePmc: sample.europePmc.status,
    crossref: sample.crossref.status,
    crossrefMetadataConflicts: sample.crossref.record?.metadataConflicts ?? [],
  })),
};

const pubmedRequestChecks = [report.providers["PubMed ESearch"], report.providers["PubMed EFetch"]];
const connected = pubmedRequestChecks.filter(check => check.status === "connected").length;
const identityProviderSummaries = [openAlexSummary, europePmcSummary, crossrefSummary];
const identityVerified = identityProviderSummaries.reduce((total, summary) => total + summary.successfulIdentityMatches, 0);
const failed = pubmedRequestChecks.filter(check => check.status !== "connected").length
  + openAlexChecks.filter(check => !["identity-verified", "no-exact-match"].includes(check.status)).length
  + europePmcChecks.filter(check => !["identity-verified", "no-result"].includes(check.status)).length
  + crossrefChecks.filter(check => check.status !== "identity-verified").length;
const betaGate = evaluateBetaProviderGate({
  pubmedSearch: report.providers["PubMed ESearch"],
  pubmedFetch: report.providers["PubMed EFetch"],
  pubmedCandidates: pubmedCandidates.length,
  openAlexSummary,
  europePmcSummary,
  crossrefSummary,
});
report.betaGate = betaGate;
await writeFile("provider-identity-report.json", JSON.stringify(report, null, 2) + "\n");
console.log("Provider smoke summary: " + JSON.stringify({
  connectedProviderChecks: connected,
  identityVerifiedProviderChecks: identityVerified,
  failedOrUnverifiedProviderChecks: failed,
  betaGateStatus: betaGate.status,
  betaGateAllowed: betaGate.allowed,
  betaGateBlockers: betaGate.blockers,
  degradedProviders: betaGate.degradedProviders,
  partialProviders: Object.entries(report.providers).filter(([, provider]) => provider.status === "partial").map(([name]) => name),
  PubMedDoiCandidates: pubmedCandidates.length,
  OpenAlexCandidatesTested: openAlexChecks.length,
  OpenAlexExactIdentityMatches: report.providers.OpenAlex.exactIdentityMatches,
  verifiedSamples: report.samples.length,
}));
if (!betaGate.allowed) process.exitCode = 1;
