import { writeFile } from "node:fs/promises";

const timeoutMs = 30_000;
const query = "malaria[Title/Abstract]";
const maxAttempts = 3;
const report = {
  generatedAt: new Date().toISOString(),
  query,
  providers: {},
  crossProviderIdentity: {},
};

function normalizeText(value) {
  return String(value ?? "").normalize("NFKC").toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}
function normalizeDoi(value) {
  return String(value ?? "").trim().toLowerCase().replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "").replace(/^doi:/i, "");
}
function xmlText(value) {
  return value
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/\s+/g, " ").trim();
}
function xmlTag(xml, tag) {
  const match = xml.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, "i"));
  return match ? xmlText(match[1]) : "";
}
function xmlAttribute(xml, tag, attribute) {
  const match = xml.match(new RegExp(`<${tag}\\b[^>]*\\b${attribute}=["']([^"']+)["']`, "i"));
  return match?.[1] ?? "";
}
function ensure(condition, message) {
  if (!condition) throw new Error(message);
}
async function request(name, url, parse) {
  let lastError;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: { Accept: "application/json, application/xml;q=0.9, */*;q=0.8", "User-Agent": "MedResearchAI-provider-identity-audit/1.0 (research-integrity validation)" },
      });
      if (!response.ok) {
        const error = new Error(`HTTP ${response.status}`);
        error.status = response.status;
        error.retryable = response.status === 429 || response.status >= 500;
        throw error;
      }
      const raw = await response.text();
      const result = await parse(raw, response.headers.get("content-type") ?? "", response.status);
      report.providers[name] = { status: "verified", httpStatus: response.status, ...result };
      console.log(`PASS ${name}: ${JSON.stringify(report.providers[name])}`);
      return result;
    } catch (error) {
      lastError = error;
      const retryable = error?.name === "AbortError" || error instanceof TypeError || error?.retryable === true;
      if (!retryable || attempt === maxAttempts) break;
      console.warn(`RETRY ${name}: attempt ${attempt}/${maxAttempts}; ${error.message}`);
    } finally {
      clearTimeout(timer);
    }
    await new Promise(resolve => setTimeout(resolve, attempt * 1000));
  }
  const message = lastError instanceof Error ? lastError.message : String(lastError);
  report.providers[name] = { status: "failed", error: message, httpStatus: lastError?.status ?? null };
  console.error(`FAIL ${name}: ${message}`);
  throw new Error(`${name}: ${message}`);
}

const esearch = new URL("https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi");
esearch.search = new URLSearchParams({ db: "pubmed", term: query, retmode: "json", retmax: "20", tool: "medresearch-ai" }).toString();

let pubmedRecord;
try {
  const search = await request("PubMed ESearch", esearch, (raw, _contentType, httpStatus) => {
    const payload = JSON.parse(raw);
    const data = payload?.esearchresult;
    const ids = data?.idlist;
    report.providers["PubMed ESearch response"] = {
      status: "received", httpStatus, topLevelKeys: Object.keys(payload ?? {}),
      count: data?.count ?? null, idlist: Array.isArray(ids) ? ids : null,
      errorlist: data?.errorlist ?? null, querytranslation: data?.querytranslation ?? null,
    };
    ensure(Array.isArray(ids) && ids.length > 0 && ids.every(id => /^[1-9]\d*$/.test(String(id))), `ESearch returned no valid PMID; HTTP=${httpStatus}; count=${data?.count ?? "missing"}; idlist=${JSON.stringify(ids ?? null)}; queryTranslation=${data?.querytranslation ?? "missing"}; errors=${JSON.stringify(data?.errorlist ?? null)}`);
    return { count: Number(data.count), pmids: ids.map(String) };
  });
  const efetch = new URL("https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi");
  efetch.search = new URLSearchParams({ db: "pubmed", id: search.pmids.join(","), retmode: "xml", tool: "medresearch-ai" }).toString();
  const detail = await request("PubMed EFetch", efetch, raw => {
    const articles = [...raw.matchAll(/<PubmedArticle\b[\s\S]*?<\/PubmedArticle>/gi)].map(match => match[0]);
    ensure(articles.length > 0, "EFetch did not return any PubmedArticle");
    const candidates = articles.map(article => {
      const pmid = xmlTag(article, "PMID");
      const title = xmlTag(article, "ArticleTitle");
      const doiMatch = article.match(/<ArticleId\b[^>]*IdType=["']doi["'][^>]*>([\s\S]*?)<\/ArticleId>/i);
      const doi = doiMatch ? xmlText(doiMatch[1]) : "";
      const journal = xmlTag(article, "Title");
      const year = xmlTag(article, "Year") || xmlTag(article, "MedlineDate").match(/\b(?:19|20)\d{2}\b/)?.[0] || "";
      const authors = [...article.matchAll(/<Author\b[^>]*>([\s\S]*?)<\/Author>/gi)].slice(0, 3).map(([, block]) => [xmlTag(block, "LastName"), xmlTag(block, "ForeName")].filter(Boolean).join(" "));
      return { pmid, title, doi: normalizeDoi(doi), journal, year, authors };
    });
    const selected = candidates.find(record => record.pmid && search.pmids.includes(record.pmid) && record.title && record.journal && /^10\.\d{4,9}\/\S+$/i.test(record.doi));
    ensure(selected, "EFetch returned no record with a valid PMID, title, journal, and DOI among ESearch IDs");
    return { ...selected, recordUrl: `https://pubmed.ncbi.nlm.nih.gov/${selected.pmid}/`, efetchRecords: articles.length };
  });
  pubmedRecord = detail;
  report.sample = { ...detail };
} catch (error) {
  report.providers.pubmedIdentity = { status: "failed", error: error.message };
  console.error(`FAIL PubMed identity chain: ${error.message}`);
}

const identity = pubmedRecord;
if (identity) {
  const doiPath = encodeURIComponent(identity.doi);
  const checks = [
    request("Europe PMC", `https://www.ebi.ac.uk/europepmc/webservices/rest/search?${new URLSearchParams({ query: `EXT_ID:${identity.pmid}`, format: "json", pageSize: "5" })}`, raw => {
      const data = JSON.parse(raw);
      const rows = data?.resultList?.result;
      ensure(Array.isArray(rows) && rows.length > 0, "No Europe PMC record found for PubMed PMID");
      const exact = rows.find(row => String(row.pmid ?? "") === identity.pmid || normalizeDoi(row.doi) === identity.doi);
      ensure(exact, "Europe PMC results did not contain the matching PMID or DOI");
      ensure(normalizeText(exact.title) === normalizeText(identity.title), "Europe PMC title differs from PubMed anchor");
      ensure(normalizeDoi(exact.doi) === identity.doi, "Europe PMC DOI differs from PubMed anchor");
      return { id: exact.id, source: exact.source, pmid: String(exact.pmid ?? ""), doi: normalizeDoi(exact.doi), title: exact.title, identityMatch: "PMID + DOI + normalized title" };
    }),
    request("OpenAlex search/detail", `https://api.openalex.org/works?${new URLSearchParams({ filter: `doi:${identity.doi}`, per_page: "5" })}`, async raw => {
      const data = JSON.parse(raw);
      const candidates = Array.isArray(data?.results) ? data.results : [];
      const work = candidates.find(item => normalizeDoi(item.doi) === identity.doi);
      ensure(work?.id && work.title, `OpenAlex returned no exact DOI match; HTTP=200; resultCount=${candidates.length}; candidates=${JSON.stringify(candidates.slice(0, 5).map(item => ({ id: item.id, doi: item.doi, title: item.title }))) }`);
      const workId = work.id.split("/").pop();
      const detailResponse = await fetch(`https://api.openalex.org/works/${workId}`, { headers: { Accept: "application/json", "User-Agent": "MedResearchAI-provider-identity-audit/1.0" }, signal: AbortSignal.timeout(timeoutMs) });
      ensure(detailResponse.ok, `OpenAlex detail lookup returned HTTP ${detailResponse.status}`);
      const detail = await detailResponse.json();
      ensure(detail.id === work.id && normalizeDoi(detail.doi) === identity.doi, "OpenAlex detail identity does not match search record / DOI");
      ensure(normalizeText(detail.title) === normalizeText(identity.title), "OpenAlex title differs from PubMed anchor");
      return { id: detail.id, doi: normalizeDoi(detail.doi), title: detail.title, publicationYear: detail.publication_year, authorships: detail.authorships?.slice(0, 3).map(a => a.author?.display_name) ?? [], identityMatch: "DOI + work ID + normalized title" };
    }),
    request("Crossref DOI lookup", `https://api.crossref.org/works/${doiPath}`, raw => {
      const item = JSON.parse(raw)?.message;
      ensure(item?.DOI && normalizeDoi(item.DOI) === identity.doi, "Crossref returned a different DOI");
      const title = item.title?.[0] ?? "";
      ensure(title && normalizeText(title) === normalizeText(identity.title), "Crossref title differs from PubMed anchor");
      return { doi: normalizeDoi(item.DOI), title, publisher: item.publisher ?? "", journal: item["container-title"]?.[0] ?? "", year: item.published?.["date-parts"]?.[0]?.[0] ?? null, authors: item.author?.slice(0, 3).map(a => [a.family, a.given].filter(Boolean).join(" ")) ?? [], identityMatch: "exact DOI + normalized title", role: "supplemental bibliographic registry; not a medical-specialty database" };
    }),
  ];
  const settled = await Promise.allSettled(checks);
  for (let i = 0; i < settled.length; i += 1) {
    if (settled[i].status === "rejected") {
      const name = ["Europe PMC", "OpenAlex search/detail", "Crossref DOI lookup"][i];
      report.providers[name] = { status: "failed", error: settled[i].reason instanceof Error ? settled[i].reason.message : String(settled[i].reason) };
      console.error(`FAIL ${name}: ${report.providers[name].error}`);
    }
  }
  report.crossProviderIdentity = {
    anchor: { pmid: identity.pmid, doi: identity.doi, title: identity.title },
    checks: Object.fromEntries(Object.entries(report.providers).filter(([name]) => ["Europe PMC", "OpenAlex search/detail", "Crossref DOI lookup"].includes(name)).map(([name, value]) => [name, value.status === "verified" ? value.identityMatch : "not verified"])),
    rule: "Only exact DOI plus normalized title (and PMID when supplied) is treated as a cross-provider identity match; failures are never inferred as matches."
  };
}

await writeFile("provider-identity-report.json", JSON.stringify(report, null, 2) + "\n");
const failed = Object.values(report.providers).filter(value => value.status === "failed").length;
const passed = Object.values(report.providers).filter(value => value.status === "verified").length;
console.log(`Provider identity audit summary: ${passed} verified checks, ${failed} failed checks.`);
if (failed || !identity) process.exitCode = 1;
