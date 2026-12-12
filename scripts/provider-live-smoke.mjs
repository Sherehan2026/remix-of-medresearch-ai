const timeoutMs = 30_000;
const query = "malaria";

async function requestJson(name, url, validate) {
  const maxAttempts = 3;
  let lastError;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: {
          Accept: "application/json",
          "User-Agent": "MedResearchAI-provider-smoke/1.0",
        },
      });
      if (!response.ok) {
        const error = new Error(`HTTP ${response.status}`);
        error.retryable = response.status === 429 || response.status >= 500;
        throw error;
      }
      const payload = await response.json();
      const result = validate(payload);
      if (!result.ok) throw new Error(result.reason);
      if (attempt > 1) console.log(`RECOVERED ${name}: valid response on attempt ${attempt}/${maxAttempts}.`);
      console.log(`PASS ${name}: ${result.count} matching records reported; response envelope valid.`);
      return { name, count: result.count };
    } catch (error) {
      lastError = error;
      const retryable = error?.name === "AbortError" || error instanceof TypeError || error?.retryable === true;
      if (!retryable || attempt === maxAttempts) break;
      console.warn(`RETRY ${name}: transient request failure on attempt ${attempt}/${maxAttempts}; retrying.`);
    } finally {
      clearTimeout(timeout);
    }
    await new Promise((resolve) => setTimeout(resolve, attempt * 1_000));
  }
  const reason = lastError instanceof Error ? lastError.message : String(lastError);
  console.error(`FAIL ${name}: ${reason}`);
  throw new Error(`${name}: ${reason}`);
}

const params = new URLSearchParams({ db: "pubmed", term: query, retmode: "json", retmax: "1", tool: "medresearch-ai" });
const europeParams = new URLSearchParams({ query, format: "json", pageSize: "1" });
const openAlexParams = new URLSearchParams({ search: query, per_page: "1", select: "id,title" });
const crossrefParams = new URLSearchParams({ "query.bibliographic": query, rows: "1", select: "DOI,title" });

const checks = [
  requestJson("PubMed", `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?${params}`, (data) => {
    const result = data?.esearchresult;
    const count = Number(result?.count);
    return Array.isArray(result?.idlist) && result.idlist.length > 0
      && result.idlist.every((id) => /^[1-9]\d*$/.test(String(id)))
      && Number.isSafeInteger(count) && count > 0
      ? { ok: true, count }
      : { ok: false, reason: "Invalid ESearch envelope or no matching records" };
  }),
  requestJson("Europe PMC", `https://www.ebi.ac.uk/europepmc/webservices/rest/search?${europeParams}`, (data) => {
    const count = Number(data?.hitCount);
    return Array.isArray(data?.resultList?.result) && data.resultList.result.length > 0
      && data.resultList.result.every((record) => typeof record?.id === "string" && record.id.trim() && typeof record?.source === "string" && record.source.trim())
      && Number.isSafeInteger(count) && count > 0
      ? { ok: true, count }
      : { ok: false, reason: "Invalid search envelope or no matching records" };
  }),
  requestJson("OpenAlex", `https://api.openalex.org/works?${openAlexParams}`, (data) => {
    const count = Number(data?.meta?.count);
    return Array.isArray(data?.results) && data.results.length > 0
      && data.results.every((work) => typeof work?.id === "string" && work.id.startsWith("https://openalex.org/W") && /^[1-9]\d*$/i.test(work.id.slice("https://openalex.org/W".length)) && typeof work?.title === "string" && work.title.trim())
      && Number.isSafeInteger(count) && count > 0
      ? { ok: true, count }
      : { ok: false, reason: "Invalid works envelope or no matching records" };
  }),
  requestJson("Crossref", `https://api.crossref.org/works?${crossrefParams}`, (data) => {
    const count = Number(data?.message?.["total-results"]);
    return Array.isArray(data?.message?.items) && data.message.items.length > 0
      && data.message.items.every((work) => typeof work?.DOI === "string" && /^10\.\d{4,9}\/\S+$/i.test(work.DOI) && Array.isArray(work.title) && typeof work.title[0] === "string" && work.title[0].trim())
      && Number.isSafeInteger(count) && count > 0
      ? { ok: true, count }
      : { ok: false, reason: "Invalid works envelope or no matching records" };
  }),
];

const results = await Promise.allSettled(checks);
const failed = results.filter((result) => result.status === "rejected");
console.log(`Provider smoke summary: ${results.length - failed.length}/${results.length} passed.`);
if (failed.length) process.exitCode = 1;
