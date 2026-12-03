/**
 * Crossref DOI metadata lookup.
 * This is a metadata-enrichment adapter, not a literature-search source.
 * Returned fields remain source-attributed and are never treated as verified
 * clinical evidence by themselves.
 */
const CROSSREF_API = "https://api.crossref.org/works/";

type CrossrefWork = {
  DOI?: string;
  title?: string[];
  author?: { given?: string; family?: string; name?: string }[];
  "container-title"?: string[];
  publisher?: string;
  published?: { "date-parts"?: number[][] };
  "published-print"?: { "date-parts"?: number[][] };
  "published-online"?: { "date-parts"?: number[][] };
  volume?: string;
  issue?: string;
  page?: string;
  type?: string;
  URL?: string;
};

type CrossrefResponse = { status?: string; message?: CrossrefWork };

export type CrossrefMetadata = {
  doi: string;
  title?: string;
  authors: string[];
  journal?: string;
  publisher?: string;
  publicationDate?: string;
  year?: string;
  volume?: string;
  issue?: string;
  pages?: string;
  type?: string;
  source: "Crossref";
  sourceUrl: string;
};

export function normalizeDoi(value: string): string {
  const doi = value.trim().replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "").replace(/^doi:\s*/i, "");
  if (!/^10\.\d{4,9}\/\S+$/i.test(doi)) {
    throw new Error("A valid DOI is required.");
  }
  return doi;
}

function dateString(work: CrossrefWork): string | undefined {
  const parts = work.published?.["date-parts"]?.[0]
    ?? work["published-print"]?.["date-parts"]?.[0]
    ?? work["published-online"]?.["date-parts"]?.[0];
  if (!parts?.length || !Number.isInteger(parts[0])) return undefined;
  return parts.map((part) => String(part).padStart(2, "0")).join("-");
}

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const metadataCache = new Map<string, { expiresAt: number; value: CrossrefMetadata }>();
const pendingLookups = new Map<string, Promise<CrossrefMetadata>>();

async function fetchCrossrefMetadata(doi: string): Promise<CrossrefMetadata> {
  const sourceUrl = `${CROSSREF_API}${encodeURIComponent(doi)}`;
  const response = await fetch(sourceUrl, { headers: { Accept: "application/json" } });
  if (response.status === 404) throw new Error("Crossref has no metadata record for this DOI.");
  if (response.status === 429) throw new Error("Crossref rate limit reached. Please wait before checking this DOI again.");
  if (response.status === 403) throw new Error("Crossref temporarily denied this request. Please try again later.");
  if (!response.ok) throw new Error(`Crossref DOI lookup failed (HTTP ${response.status}).`);

  let payload: CrossrefResponse;
  try {
    payload = await response.json() as CrossrefResponse;
  } catch {
    throw new Error("Crossref returned an unreadable response; no metadata was accepted.");
  }
  const work = payload.message;
  if (!work?.DOI) throw new Error("Crossref returned no verifiable DOI metadata.");
  const returnedDoi = normalizeDoi(work.DOI);
  if (returnedDoi.toLowerCase() !== doi.toLowerCase()) {
    throw new Error("Crossref returned metadata for a different DOI; the record was rejected.");
  }

  const date = dateString(work);
  const authors = (work.author ?? [])
    .map((author) => author.name || [author.given, author.family].filter(Boolean).join(" "))
    .map((name) => name.trim())
    .filter(Boolean);

  return {
    doi: returnedDoi,
    title: work.title?.[0]?.trim() || undefined,
    authors,
    journal: work["container-title"]?.[0] || undefined,
    publisher: work.publisher || undefined,
    publicationDate: date,
    year: date?.slice(0, 4),
    volume: work.volume,
    issue: work.issue,
    pages: work.page,
    type: work.type,
    source: "Crossref",
    sourceUrl,
  };
}

export async function lookupCrossrefDoi(value: string): Promise<CrossrefMetadata> {
  const doi = normalizeDoi(value);
  const key = doi.toLowerCase();
  const cached = metadataCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  if (cached) metadataCache.delete(key);

  const pending = pendingLookups.get(key);
  if (pending) return pending;

  const request = fetchCrossrefMetadata(doi)
    .then((metadata) => {
      metadataCache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, value: metadata });
      return metadata;
    })
    .finally(() => pendingLookups.delete(key));
  pendingLookups.set(key, request);
  return request;
}
