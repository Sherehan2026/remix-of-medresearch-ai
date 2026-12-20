export function normalizeText(value) {
  // Crossref titles may contain inline HTML (for example <i>...</i>) and
  // formatting whitespace. Remove markup before entity decoding so literal
  // escaped angle brackets in bibliographic text are not treated as tags.
  const decoded = String(value ?? "").replace(/<[^>]*>/g, " ")
    .replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'");
  return decoded.normalize("NFKC").toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}
export function normalizeDoi(value) {
  return String(value ?? "").trim().toLowerCase()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
    .replace(/^doi:/i, "");
}

/** Compare a direct OpenAlex PMID Work against the authoritative PubMed identity. */
export function openAlexWorkIdentityConflicts(work, record) {
  const conflicts = [];
  const openAlexPmid = String(work?.ids?.pmid ?? "").split("/").filter(Boolean).pop() ?? "";
  if (openAlexPmid !== String(record?.pmid ?? "")) conflicts.push("pmid");
  if (!normalizeDoi(work?.doi) || normalizeDoi(work.doi) !== normalizeDoi(record?.doi)) conflicts.push("doi");
  if (!normalizeText(work?.title) || normalizeText(work.title) !== normalizeText(record?.title)) conflicts.push("title");
  return conflicts;
}

/** Return a candidate only when exactly one OpenAlex result carries the requested DOI. */
export function findUniqueOpenAlexDoiCandidate(records, doi) {
  if (!Array.isArray(records)) return null;
  const requested = normalizeDoi(doi);
  if (!requested) return null;
  const matches = records.filter(record => record && typeof record === "object"
    && typeof record.doi === "string" && normalizeDoi(record.doi) === requested);
  return matches.length === 1 ? matches[0] : null;
}

export function isValidPmid(value) {
  return /^[1-9]\d*$/.test(String(value));
}

export function classifyProviderFailure(error, stage = "fetch") {
  if (error?.name === "AbortError" || Number(error?.status ?? error?.httpStatus) === 408) return "timeout";
  if (error?.code === "provider-record-not-found") return "provider-no-result";
  const status = Number(error?.status ?? error?.httpStatus);
  if (status === 429) return "rate-limited";
  if (status === 404) return "http-not-found";
  if (status >= 500 && status <= 599) return "server-error";
  if (stage === "fetch" && error instanceof TypeError) return "connection-error";
  return "request-failed";
}

export function providerFailureDiagnostics(error, stage = "fetch") {
  const failureType = classifyProviderFailure(error, stage);
  return { status: failureType, failureType };
}

export function shouldRetryHttpStatus(status, attempt, maxAttempts) {
  return (status === 429 || status >= 500) && attempt < maxAttempts;
}

export function shouldRetryProviderError(error, stage, attempt, maxAttempts) {
  if (attempt >= maxAttempts) return false;
  if (error?.name === "AbortError" || Number(error?.status ?? error?.httpStatus) === 408) return true;
  if (stage === "fetch" && error instanceof TypeError) return true;
  return shouldRetryHttpStatus(Number(error?.status ?? error?.httpStatus), attempt, maxAttempts);
}

function decodeXmlCodePoint(value, radix) {
  const point = Number.parseInt(value, radix);
  if (!Number.isInteger(point) || point < 0 || point > 0x10ffff || (point >= 0xd800 && point <= 0xdfff)) {
    return "\uFFFD";
  }
  return String.fromCodePoint(point);
}

export function xmlText(value) {
  return String(value ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => decodeXmlCodePoint(n, 10))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => decodeXmlCodePoint(n, 16))
    .replace(/\s+/g, " ").trim();
}

export function xmlTag(xml, tag) {
  if (!/^[A-Za-z][A-Za-z0-9]*$/.test(tag)) return "";
  const pattern = "<" + tag + "\\b[^>]*>([\\s\\S]*?)<\\/" + tag + ">";
  const match = String(xml).match(new RegExp(pattern, "i"));
  return match ? xmlText(match[1]) : "";
}

export function extractPubMedDoi(article) {
  const match = String(article).match(/<ArticleId\b(?=[^>]*\bIdType=["']doi["'])[^>]*>([\s\S]*?)<\/ArticleId>/i);
  return match ? normalizeDoi(xmlText(match[1])) : "";
}

export function extractPubMedAuthors(article, limit = Number.MAX_SAFE_INTEGER) {
  return [...String(article).matchAll(/<Author\b[^>]*>([\s\S]*?)<\/Author>/gi)]
    .slice(0, limit)
    .map(([, block]) => xmlTag(block, "CollectiveName") || [xmlTag(block, "ForeName"), xmlTag(block, "LastName")].filter(Boolean).join(" "))
    .filter(Boolean);
}

/** Deduplicate repeated PubMed fetches by PMID and fail on conflicting identity metadata. */
export function uniquePubMedRecordsByPmid(records) {
  const unique = new Map();
  for (const record of Array.isArray(records) ? records : []) {
    const pmid = String(record?.pmid ?? "");
    if (!isValidPmid(pmid)) continue;
    const existing = unique.get(pmid);
    if (!existing) {
      unique.set(pmid, record);
      continue;
    }
    const conflicts = compareBibliography(existing, record);
    if (conflicts.length) {
      throw new Error("Conflicting PubMed metadata for PMID " + pmid + ": " + conflicts.join(", "));
    }
  }
  return [...unique.values()];
}
export function compareBibliography(anchor, other) {
  const conflicts = [];
  if (anchor.doi && other.doi && normalizeDoi(anchor.doi) !== normalizeDoi(other.doi)) conflicts.push("doi");
  if (anchor.title && other.title && normalizeText(anchor.title) !== normalizeText(other.title)) conflicts.push("title");
  if (anchor.authors?.length && other.authors?.length) {
    const normalizeAuthorList = names => names.map(name => normalizeText(name).split(" ").sort().join(" ")).join("|");
    if (normalizeAuthorList(anchor.authors) !== normalizeAuthorList(other.authors)) conflicts.push("authors");
  }
  if (anchor.year && other.year && String(anchor.year) !== String(other.year)) conflicts.push("year");
  const normalizeJournal = value => normalizeText(String(value)
    // NLM appends some journal-title abbreviations after a colon. This exact
    // NLM suffix is an alias, not a different journal title.
    .replace(/\s*:\s*TM\s*&\s*IH\s*$/i, "")
    // NLM also appends parenthesized city/state and journal-year qualifiers.
    // Strip only these known forms; retain other parenthetical title text.
    .replace(/\s*\([^(),]+,\s*(?:[A-Z]{2}|(?:[A-Z]\.){2,3})\)\s*$/, "")
    .replace(/\s*\((?:19|20)\d{2}\)\s*$/ , ""));
  if (anchor.journal && other.journal && normalizeJournal(anchor.journal) !== normalizeJournal(other.journal)) conflicts.push("journal");
  return conflicts;
}

export function extractPubMedPublicationDates(article) {
  const blocks = (tag) => [...String(article).matchAll(new RegExp("<" + tag + "\\b[^>]*>([\\s\\S]*?)<\\/" + tag + ">", "gi"))]
    .map(([, block]) => ({
      year: xmlTag(block, "Year"),
      month: xmlTag(block, "Month"),
      day: xmlTag(block, "Day"),
      medlineDate: xmlTag(block, "MedlineDate"),
    }));
  return { pubDate: blocks("PubDate")[0] ?? null, articleDates: blocks("ArticleDate") };
}

export function extractCrossrefPublicationDates(item) {
  const read = (value) => Array.isArray(value?.["date-parts"])
    ? value["date-parts"].filter(Array.isArray).map(parts => parts.slice(0, 3))
    : [];
  return {
    published: read(item?.published),
    publishedPrint: read(item?.["published-print"]),
    publishedOnline: read(item?.["published-online"]),
    issued: read(item?.issued),
  };
}


export function isNonBlockingProviderOutcome(status) {
  return ["identity-verified", "no-result", "no-exact-match"].includes(status);
}

export function summarizeIdentityChecks(statuses) {
  const checks = Array.isArray(statuses) ? statuses : [];
  const successfulIdentityMatches = checks.filter(status => status === "identity-verified").length;
  // A provider is fully verified only when every attempted record check matched.
  // Timeouts, HTTP failures, malformed/mismatched responses and no-exact-match
  // outcomes remain unverified even if another record from the same provider matched.
  const failedOrUnverifiedChecks = checks.length
    ? checks.length - successfulIdentityMatches
    : 1;
  const status = successfulIdentityMatches === checks.length && checks.length > 0
    ? "identity-verified"
    : successfulIdentityMatches > 0
      ? "partial"
      : "not-verified";
  return { status, successfulIdentityMatches, failedOrUnverifiedChecks };
}


/**
 * Decide whether the live provider check blocks a limited beta.
 * A working PubMed primary path is mandatory. Secondary outages remain visible
 * as degraded; at least one independent secondary identity check must verify.
 * No failed or mismatched identity is ever promoted to verified.
 */
export function evaluateBetaProviderGate({
  pubmedSearch,
  pubmedFetch,
  pubmedCandidates = 0,
  openAlexSummary,
  europePmcSummary,
  crossrefSummary,
} = {}) {
  const blockers = [];
  if (pubmedSearch?.status !== "connected") blockers.push("pubmed-search-unavailable");
  if (pubmedFetch?.status !== "connected") blockers.push("pubmed-fetch-unavailable");
  if (!Number.isInteger(pubmedCandidates) || pubmedCandidates < 1) {
    blockers.push("no-valid-pubmed-candidates");
  }

  const secondaryProviders = [
    { name: "OpenAlex", summary: openAlexSummary },
    { name: "Europe PMC", summary: europePmcSummary },
    { name: "Crossref", summary: crossrefSummary },
  ];
  const verifiedSecondaryIdentityChecks = secondaryProviders.reduce((total, provider) => {
    const summary = provider.summary;
    // A positive counter is not proof by itself: only summaries produced as
    // identity-verified or partial may contribute exact, successful record checks.
    if (!["identity-verified", "partial"].includes(summary?.status)) return total;
    const count = summary.successfulIdentityMatches;
    return total + (Number.isInteger(count) && count > 0 ? count : 0);
  }, 0);
  if (verifiedSecondaryIdentityChecks === 0) {
    blockers.push("no-secondary-identity-verification");
  }

  const degradedProviders = secondaryProviders
    .filter(({ summary }) => summary?.status !== "identity-verified")
    .map(({ name }) => name);
  const status = blockers.length > 0
    ? "blocked"
    : degradedProviders.length > 0
      ? "pass-with-degraded-providers"
      : "pass";
  return {
    status,
    allowed: blockers.length === 0,
    blockers,
    degradedProviders,
    verifiedSecondaryIdentityChecks,
  };
}

/** Build a title-scoped, unstemmed OpenAlex fallback query. Identity is still
 * accepted only after unique exact DOI selection and independent Work detail checks.
 */
export function buildOpenAlexTitleSearchUrl(title) {
  const url = new URL("https://api.openalex.org/works");
  const escapedTitle = String(title ?? "").replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  url.searchParams.set("filter", 'title.search.exact:"' + escapedTitle + '"');
  url.searchParams.set("per_page", "100");
  return url;
}

/** Extract complete PubMedArticle XML elements from an EFetch response. */
export function extractPubMedArticleBlocks(xml) {
  return [...String(xml ?? "").matchAll(/<PubmedArticle\b[\s\S]*?<\/PubmedArticle>/gi)]
    .map(match => match[0]);
}

/** OpenAlex discovery by title phrase plus exact published first-author byline.
 * This is diagnostic only; callers must still require unique DOI and Work detail.
 */
export function buildOpenAlexTitleAuthorSearchUrl(title, authorName = "") {
  const url = new URL("https://api.openalex.org/works");
  const escapePhrase = value => String(value ?? "").replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  const filters = ['title.search:"' + escapePhrase(title) + '"'];
  if (String(authorName ?? "").trim()) filters.push('raw_author_name.search:"' + escapePhrase(authorName) + '"');
  url.searchParams.set("filter", filters.join(","));
  url.searchParams.set("per_page", "100");
  return url;
}
