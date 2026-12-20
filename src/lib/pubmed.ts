import { SaxesParser } from "saxes";
import { getCrossrefEnrichmentStatus, getProviderResponseStatus, providerHasMoreResults } from "./search-status";
import { MAX_UNIFIED_SEARCH_WINDOW, paginateUnifiedStudyWindow } from "./unified-pagination";

// Multi-source literature search: PubMed, Europe PMC and OpenAlex, with supplementary discovery and DOI metadata enrichment from Crossref.
const BASE = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils";
const TOOL = "tool=medresearch-ai";
const EUROPE_PMC = "https://www.ebi.ac.uk/europepmc/webservices/rest";
const CROSSREF = "https://api.crossref.org/works";

export type SourceProvider = "PubMed" | "Europe PMC" | "OpenAlex" | "Crossref";
export type SourceIdentifierType = "pmid" | "pmcid" | "doi" | "openalex" | "europepmc";
export type SourceReference = {
  provider: SourceProvider;
  identifierType: SourceIdentifierType;
  identifier: string;
  recordUrl?: string;
};

export type PubMedEditorialRelationType =
  | "AssociatedDataset" | "AssociatedPublication" | "CommentIn" | "CommentOn"
  | "CorrectedandRepublishedIn" | "CorrectedandRepublishedFrom" | "ErratumIn" | "ErratumFor"
  | "ExpressionOfConcernIn" | "ExpressionOfConcernFor" | "RepublishedIn" | "RepublishedFrom"
  | "RetractedandRepublishedIn" | "RetractedandRepublishedFrom" | "RetractionIn" | "RetractionOf"
  | "UpdateIn" | "UpdateOf" | "SummaryForPatientsIn" | "OriginalReportIn" | "ReprintIn" | "ReprintOf" | "Cites";
export type PubMedEditorialFlag =
  | "retracted" | "retraction_notice" | "has_expression_of_concern"
  | "expression_of_concern_notice" | "has_correction" | "correction_notice" | "republished_version_requires_review";
export type PubMedEditorialRelation = {
  type: PubMedEditorialRelationType;
  relatedPmid?: string;
  sourceText?: string;
};

/** Interpret directional PubMed links without confusing a notice with its original article. */
export function normalizePubMedEditorialMetadata(
  publicationTypes: readonly string[],
  relations: readonly { type: string; relatedPmid?: string; sourceText?: string }[],
): { editorialFlags: PubMedEditorialFlag[]; editorialRelations: PubMedEditorialRelation[] } {
  const flags = new Set<PubMedEditorialFlag>();
  const validTypes = new Set<PubMedEditorialRelationType>([
    "AssociatedDataset", "AssociatedPublication", "CommentIn", "CommentOn",
    "CorrectedandRepublishedIn", "CorrectedandRepublishedFrom", "ErratumIn", "ErratumFor",
    "ExpressionOfConcernIn", "ExpressionOfConcernFor", "RepublishedIn", "RepublishedFrom",
    "RetractedandRepublishedIn", "RetractedandRepublishedFrom", "RetractionIn", "RetractionOf",
    "UpdateIn", "UpdateOf", "SummaryForPatientsIn", "OriginalReportIn", "ReprintIn", "ReprintOf", "Cites",
  ]);
  const normalizedTypes = publicationTypes.map((value) => value.trim().toLocaleLowerCase());
  if (normalizedTypes.includes("retracted publication")) flags.add("retracted");
  if (normalizedTypes.includes("retraction notice") || normalizedTypes.includes("retraction of publication")) flags.add("retraction_notice");
  if (normalizedTypes.includes("published erratum")) flags.add("correction_notice");
  if (normalizedTypes.includes("expression of concern")) flags.add("expression_of_concern_notice");
  const editorialRelations: PubMedEditorialRelation[] = [];
  for (const relation of relations) {
    if (!validTypes.has(relation.type as PubMedEditorialRelationType)) continue;
    const type = relation.type as PubMedEditorialRelationType;
    const relatedPmid = relation.relatedPmid && /^[1-9]\d*$/.test(relation.relatedPmid) ? relation.relatedPmid : undefined;
    editorialRelations.push({
      type,
      ...(relatedPmid ? { relatedPmid } : {}),
      ...(relation.sourceText?.trim() ? { sourceText: relation.sourceText.trim().slice(0, 1000) } : {}),
    });
    if (type === "RetractionIn") flags.add("retracted");
    if (type === "RetractionOf") flags.add("retraction_notice");
    if (type === "ExpressionOfConcernIn") flags.add("has_expression_of_concern");
    if (type === "ExpressionOfConcernFor") flags.add("expression_of_concern_notice");
    if (type === "ErratumIn") flags.add("has_correction");
    if (type === "ErratumFor") flags.add("correction_notice");
    if (["CorrectedandRepublishedIn", "CorrectedandRepublishedFrom", "RetractedandRepublishedIn", "RetractedandRepublishedFrom"].includes(type)) {
      flags.add("republished_version_requires_review");
    }
  }
  return { editorialFlags: [...flags], editorialRelations };
}

export type Study = {
  /** Stable source identifier: numeric values are real PMIDs; prefixed values identify DOI/PMCID/OpenAlex/Europe PMC records. */
  pmid: string;
  title: string;
  authors: string[];
  journal: string;
  journalFull: string;
  year: string;
  volume: string;
  issue: string;
  pages: string;
  doi: string;
  abstract: { label: string; text: string }[];
  pubTypes: string[];
  /** PubMed editorial notices and directional correction/retraction relationships. */
  editorialStatusChecked?: boolean;
  editorialFlags?: PubMedEditorialFlag[];
  editorialRelations?: PubMedEditorialRelation[];
  source?: "PubMed" | "Europe PMC" | "OpenAlex" | "Crossref";
  sourceUrl?: string;
  metadataSources?: string[];
  /** Original provider record identifiers, independent of the merged display identifier. */
  sourceReferences?: SourceReference[];
  /** Provider record supplying the retained abstract; omitted when provenance is unknown. */
  abstractSource?: SourceReference;
  /** Provider record retained separately because its DOI conflicts with a verified PMID association. */
  identityStatus?: "unresolved";
  /** Independent PubMed check for an OpenAlex-supplied PMID. */
  identityVerification?: {
    status: "identity-verified" | "identity-mismatch" | "source-record-not-found" | "source-unavailable" | "metadata-incomplete";
    candidatePmid?: string;
    reason?: string;
  };
  /** Candidate PMID is diagnostic only until PubMed independently verifies it. */
  openAlexPmidCandidate?: string;
  /** Provider-specific publication dates retained independently from the selected citation year. */
  publicationDates?: StudyPublicationDates;
  /** Bibliographic fields whose non-empty values disagree across records merged under one verified identity. */
  metadataConflicts?: StudyField[];
  /** Exact provider record responsible for each populated bibliographic field. */
  fieldSources?: Partial<Record<StudyField, SourceReference>>;
};

export type PublicationDatePart = { year: string; month?: string; day?: string; medlineDate?: string };
export type StudyPublicationDates = {
  pubmed?: { journalIssue?: PublicationDatePart; articleDates?: PublicationDatePart[] };
  crossref?: { published?: number[][]; publishedOnline?: number[][]; publishedPrint?: number[][]; issued?: number[][] };
};

function mergePublicationDateMetadata(
  existing: StudyPublicationDates | undefined,
  incoming: StudyPublicationDates | undefined,
): StudyPublicationDates {
  const existingPubMed = existing?.pubmed;
  const incomingPubMed = incoming?.pubmed;
  const articleDates = [...(existingPubMed?.articleDates ?? []), ...(incomingPubMed?.articleDates ?? [])];
  const uniqueArticleDates = [...new Map(articleDates.map((date) => [JSON.stringify(date), date])).values()];
  const journalIssue = existingPubMed?.journalIssue ?? incomingPubMed?.journalIssue;
  const pubmed = existingPubMed || incomingPubMed ? {
    ...(journalIssue ? { journalIssue } : {}),
    ...(uniqueArticleDates.length ? { articleDates: uniqueArticleDates } : {}),
  } : undefined;

  const crossref: NonNullable<StudyPublicationDates["crossref"]> = {};
  for (const field of ["published", "publishedOnline", "publishedPrint", "issued"] as const) {
    const parts = [...(existing?.crossref?.[field] ?? []), ...(incoming?.crossref?.[field] ?? [])];
    const uniqueParts = [...new Map(parts.map((part) => [JSON.stringify(part), part])).values()];
    if (uniqueParts.length) crossref[field] = uniqueParts;
  }
  return {
    ...(pubmed ? { pubmed } : {}),
    ...(Object.keys(crossref).length ? { crossref } : {}),
  };
}

export type StudyField = "title" | "authors" | "journal" | "journalFull" | "year" | "volume" | "issue" | "pages" | "doi" | "pubTypes";

const FIELD_SOURCE_PRIORITY: Record<SourceProvider, SourceIdentifierType[]> = {
  // Field attribution must link to the provider's own record, not a DOI resolver.
  // DOI URLs identify a work but do not prove which provider supplied the field.
  PubMed: ["pmid"],
  "Europe PMC": ["europepmc", "pmid", "pmcid"],
  OpenAlex: ["openalex", "pmid", "pmcid"],
  Crossref: ["doi"],
};

function buildFieldSources(
  references: SourceReference[],
  provider: SourceProvider,
  fields: StudyField[],
): Partial<Record<StudyField, SourceReference>> {
  const sourceReference = FIELD_SOURCE_PRIORITY[provider]
    .map((identifierType) => references.find((reference) =>
      reference.provider === provider && reference.identifierType === identifierType
      && Boolean(verifiedSourceRecordUrl(reference))
    ))
    .find((reference): reference is SourceReference => Boolean(reference));
  if (!sourceReference) return {};
  return Object.fromEntries(fields.map((field) => [field, { ...sourceReference }])) as Partial<Record<StudyField, SourceReference>>;
}

function buildPopulatedFieldSources(
  references: SourceReference[],
  provider: SourceProvider,
  values: Partial<Record<StudyField, unknown>>,
): Partial<Record<StudyField, SourceReference>> {
  const populated = Object.entries(values).filter(([, value]) =>
    Array.isArray(value) ? value.length > 0 : typeof value === "string" ? Boolean(value.trim()) : value !== undefined && value !== null
  ).map(([field]) => field as StudyField);
  return buildFieldSources(references, provider, populated);
}


const SOURCE_RECORD_HOSTS: Record<SourceProvider, Partial<Record<SourceIdentifierType, readonly string[]>>> = {
  PubMed: { pmid: ["pubmed.ncbi.nlm.nih.gov"] },
  "Europe PMC": {
    pmid: ["europepmc.org", "www.europepmc.org"],
    pmcid: ["europepmc.org", "www.europepmc.org"],
    europepmc: ["europepmc.org", "www.europepmc.org"],
  },
  OpenAlex: {
    pmid: ["pubmed.ncbi.nlm.nih.gov"],
    pmcid: ["europepmc.org", "www.europepmc.org"],
    openalex: ["openalex.org", "api.openalex.org"],
  },
  Crossref: { doi: ["api.crossref.org"] },
};

/** Return only HTTPS URLs whose host and record path match the supplied source identifier. */
/**
 * Formats provider-supplied publication types for display without inferring
 * a missing type or changing the raw value retained on the Study record.
 */
export function formatPublicationTypeLabel(value: string): string {
  const raw = value.trim();
  if (!raw) return "Unclassified";
  const normalized = raw.toLowerCase().replace(/[_\s]+/g, "-");
  const labels: Record<string, string> = {
    "journal-article": "Journal article",
    "article": "Article",
    "book": "Book",
    "book-chapter": "Book chapter",
    "proceedings-article": "Conference proceedings article",
    "proceedings": "Conference proceedings",
    "dataset": "Dataset",
    "preprint": "Preprint",
    "posted-content": "Posted content",
    "journal": "Journal",
    "review": "Review",
    "systematic-review": "Systematic review",
    "meta-analysis": "Meta-analysis",
    "randomized-controlled-trial": "Randomized controlled trial",
    "clinical-trial": "Clinical trial",
    "controlled-clinical-trial": "Controlled clinical trial",
    "editorial": "Editorial",
    "letter": "Letter",
    "comment": "Comment",
    "case-reports": "Case reports",
    "observational-study": "Observational study",
  };
  return labels[normalized] ?? raw.replace(/[-_]+/g, " ");
}

export function verifiedSourceRecordUrl(reference: SourceReference | undefined): string {
  if (!reference?.recordUrl || !reference.identifier.trim()) return "";
  const allowedHosts = SOURCE_RECORD_HOSTS[reference.provider]?.[reference.identifierType];
  if (!allowedHosts) return "";
  try {
    const url = new URL(reference.recordUrl);
    if (url.protocol !== "https:" || url.username || url.password || url.port || url.search || url.hash) return "";
    const host = url.hostname.toLowerCase();
    if (!allowedHosts.includes(host)) return "";

    const rawPath = url.pathname.replace(/\/+$/, "");
    // Only Crossref DOI paths intentionally encode the DOI's structural slash.
    // Other provider identifiers have canonical path segments; decoding an
    // encoded slash there could turn a non-canonical URL into a trusted record URL.
    const path = reference.identifierType === "doi" ? decodeURIComponent(rawPath) : rawPath;
    const identifier = reference.identifier.trim();
    switch (reference.identifierType) {
      case "pmid": {
        if (!/^[1-9]\d*$/.test(identifier)) return "";
        const expectedPath = reference.provider === "Europe PMC"
          ? "/article/MED/" + identifier
          : "/" + identifier;
        return path.toLowerCase() === expectedPath.toLowerCase() ? url.toString() : "";
      }
      case "pmcid": {
        const expectedId = normalizedPmcid(identifier);
        return /^PMC[1-9]\d*$/i.test(expectedId) && path.toLowerCase() === ("/article/pmc/" + expectedId).toLowerCase()
          ? url.toString()
          : "";
      }
      case "doi": {
        const rawPath = path.replace(/^\/works\//i, "").replace(/^\//, "");
        return isValidNormalizedDoi(normalizedDoi(identifier))
          && normalizedDoi(rawPath) === normalizedDoi(identifier) ? url.toString() : "";
      }
      case "openalex": {
        const expected = identifier.match(/(?:^|\/)(W[1-9]\d*)$/i)?.[1]?.toUpperCase();
        if (!expected) return "";
        const expectedPath = host === "api.openalex.org" ? "/works/" + expected : "/" + expected;
        return path.toUpperCase() === expectedPath.toUpperCase() ? url.toString() : "";
      }
      case "europepmc": {
        const [source, ...idParts] = identifier.split(":");
        const actual = path.match(/^\/article\/([^/]+)\/([^/]+)$/i);
        return actual && source && idParts.length > 0 && actual[1]?.toUpperCase() === source.toUpperCase()
          && actual[2] === idParts.join(":") ? url.toString() : "";
      }
    }
  } catch {
    return "";
  }
  return "";
}

/** Return a DOI resolver only for a syntactically valid, non-conflicted DOI. */
export function verifiedStudyDoiUrl(study: Study | undefined): string {
  if (!study || study.identityStatus === "unresolved" || study.metadataConflicts?.includes("doi")) return "";
  const doi = normalizedDoi(study.doi);
  if (!isValidNormalizedDoi(doi)) return "";
  const explicitReference = study.sourceReferences?.find((candidate) =>
    candidate.identifierType === "doi" && normalizedDoi(candidate.identifier) === doi
  );
  if (explicitReference) {
    return hasVerifiedDoiReference(study, doi) ? buildDoiResolverUrl(doi) : "";
  }

  // Legacy records may predate sourceReferences. A DOI resolver alone
  // cannot establish provider provenance; recover it only from that provider's
  // canonical record URL and the study's independently valid primary ID.
  const providers = [...new Set([
    ...(study.metadataSources ?? []),
    ...(study.source ? [study.source] : []),
  ])].filter((provider): provider is SourceProvider =>
    provider === "PubMed" || provider === "Europe PMC" || provider === "OpenAlex" || provider === "Crossref"
  );
  const primaryId = study.pmid.trim();
  for (const provider of providers) {
    if (!study.sourceUrl) continue;
    let reference: SourceReference | undefined;
    if (provider === "Crossref") {
      reference = { provider, identifierType: "doi", identifier: doi, recordUrl: study.sourceUrl };
    } else if (/^[1-9]\d*$/.test(primaryId)) {
      reference = { provider, identifierType: "pmid", identifier: primaryId, recordUrl: study.sourceUrl };
    } else if (/^PMCID:PMC[1-9]\d*$/i.test(primaryId) && (provider === "Europe PMC" || provider === "OpenAlex")) {
      reference = { provider, identifierType: "pmcid", identifier: primaryId.slice(6), recordUrl: study.sourceUrl };
    } else if (/^OPENALEX:W[1-9]\d*$/i.test(primaryId) && provider === "OpenAlex") {
      reference = { provider, identifierType: "openalex", identifier: primaryId.slice(9), recordUrl: study.sourceUrl };
    } else if (/^EUROPEPMC:[^:]+:.+$/i.test(primaryId) && provider === "Europe PMC") {
      reference = { provider, identifierType: "europepmc", identifier: primaryId.slice("EUROPEPMC:".length), recordUrl: study.sourceUrl };
    }
    if (reference && verifiedSourceRecordUrl(reference)) return buildDoiResolverUrl(doi);
  }
  return "";
}

/** Resolve the primary source link without promoting conflicted identities to verified records. */
export function verifiedStudyPrimarySourceUrl(study: Study | undefined): string {
  if (!study || study.identityStatus === "unresolved") return "";
  const references = study.sourceReferences ?? [];
  const abstractSourceUrl = verifiedStudyAbstractSourceUrl(study);
  if (/^[1-9]\d*$/.test(study.pmid)) {
    const pmidReference = references.find((reference) =>
      reference.identifierType === "pmid" && reference.identifier === study.pmid
    );
    return verifiedSourceRecordUrl(pmidReference) || abstractSourceUrl;
  }
  if (/^PMCID:/i.test(study.pmid)) {
    const primaryPmcid = normalizedPmcid(study.pmid.slice(6));
    const pmcidReference = references.find((reference) =>
      reference.identifierType === "pmcid" && normalizedPmcid(reference.identifier) === primaryPmcid
    );
    return verifiedSourceRecordUrl(pmcidReference) || abstractSourceUrl;
  }
  if (/^OPENALEX:/i.test(study.pmid)) {
    const primaryOpenAlexId = study.pmid.slice("OPENALEX:".length).trim().toUpperCase();
    const openAlexReference = references.find((reference) => {
      if (reference.provider !== "OpenAlex" || reference.identifierType !== "openalex") return false;
      const referenceId = reference.identifier.trim().match(/(?:^|\/)(W[1-9]\d*)$/i)?.[1]?.toUpperCase();
      return referenceId === primaryOpenAlexId;
    });
    return verifiedSourceRecordUrl(openAlexReference) || abstractSourceUrl;
  }
  if (/^EUROPEPMC:/i.test(study.pmid)) {
    const primaryEuropePmcId = study.pmid.slice("EUROPEPMC:".length).trim().toLowerCase();
    const europePmcReference = references.find((reference) =>
      reference.provider === "Europe PMC" &&
      reference.identifierType === "europepmc" &&
      reference.identifier.trim().toLowerCase() === primaryEuropePmcId
    );
    return verifiedSourceRecordUrl(europePmcReference) || abstractSourceUrl;
  }
  return verifiedStudyDoiUrl(study) || abstractSourceUrl;
}

/** Return only bibliographic values that have no recorded cross-source conflict. */
export function getStudyBibliographicValue(study: Study, field: StudyField): string {
  if ((study.metadataConflicts ?? []).includes(field)) return "";
  if (field === "authors") return study.authors.join(", ");
  if (field === "pubTypes") return study.pubTypes.join(", ");
  return study[field];
}

export function studyIdentifierLabel(study: Study): string {
  if (study.identityStatus === "unresolved") return `Unresolved source ID: ${study.pmid}`;
  return /^[1-9]\d*$/.test(study.pmid) ? `PMID ${study.pmid}` : study.pmid;
}

export type SearchResult = {
  total: number;
  studies: Study[];
  uniqueCount: number;
  page: number;
  pageSize: number;
  hasNextPage: boolean;
  windowTruncated: boolean;
  usedTerm?: string;
  broadened?: boolean;
  pubmedTotal: number;
  europePmcTotal: number;
  openAlexTotal: number;
  crossrefTotal: number;
  sourceStatus: { pubmed: "ok" | "partial" | "error"; europePmc: "ok" | "partial" | "error"; openAlex: "ok" | "partial" | "error"; crossrefSearch: "ok" | "partial" | "error"; crossref: "ok" | "partial" | "unavailable" | "not-needed" };
  sourceErrors?: { pubmed?: string; europePmc?: string; openAlex?: string; crossrefSearch?: string };
  sourceDiagnostics: {
    pubmed: { fetchedIds: number; requestedIds: number; rejectedIds: number; returnedDetails: number; missingDetails: number };
    europePmc: { fetchedRecords: number; acceptedRecords: number; rejectedRecords: number };
    openAlex: { fetchedRecords: number; acceptedRecords: number; rejectedRecords: number; identityDiagnostics?: OpenAlexIdentityDiagnostics };
    crossrefSearch: { fetchedRecords: number; acceptedRecords: number; rejectedRecords: number };
  };
};

const OPENALEX = "https://api.openalex.org/works";

const REQUEST_TIMEOUT_MS = 15_000;

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw signal.reason ?? new DOMException("Request cancelled", "AbortError");
}

function abortableDelay(ms: number, signal?: AbortSignal): Promise<void> {
  throwIfAborted(signal);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { signal?.removeEventListener("abort", onAbort); resolve(); }, ms);
    const onAbort = () => { clearTimeout(timer); signal?.removeEventListener("abort", onAbort); reject(signal?.reason ?? new DOMException("Request cancelled", "AbortError")); };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function fetchWithTimeout(input: RequestInfo | URL, init: RequestInit = {}, timeoutMs = REQUEST_TIMEOUT_MS): Promise<Response> {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signal = init.signal ? AbortSignal.any([init.signal, timeoutSignal]) : timeoutSignal;
  return fetch(input, { ...init, signal });
}

/** Preserve the user's query verbatim for supplementary providers; flattening Boolean syntax can reverse exclusions. */
function providerSearchTerm(term: string): string {
  return term.trim();
}

const STOP = new Set(["the", "a", "an", "of", "in", "on", "for", "and", "or", "not", "with", "to", "by", "vs", "versus", "is", "are", "does", "do", "what", "how"]);

export function broaderQueries(term: string): string[] {
  // Never broaden a query whose Boolean, field, phrase, or wildcard syntax
  // carries search semantics that cannot be preserved by the fallback builder.
  if (/[^\p{L}\p{N}\s-]/u.test(term) || /\b(?:AND|OR|NOT)\b/i.test(term)) return [];
  const plain = term.replace(/[^\p{L}\p{N}\s-]/gu, " ").replace(/\s+/g, " ").trim();
  const words = plain.split(" ").filter((w) => w.length > 1 && !STOP.has(w.toLowerCase()));
  const out: string[] = [];
  const normalizedOriginal = term.trim().replace(/\s+/g, " ");
  const add = (q: string) => { if (q && q !== normalizedOriginal && !out.includes(q)) out.push(q); };
  // Removing trailing terms can make a fallback narrower, not broader.
  // Keep only candidates that relax the original free-text query.
  add(words.join(" "));
  if (words.length > 1) add(words.map((w) => `${w}[tiab]`).join(" OR "));
  return out;
}

/** Validate the ESearch payload before allowing provider IDs or totals into search state. */
export function normalizePubMedSearchResponse(payload: unknown): { ids: string[]; total: number; fetchedCount: number; rejectedCount: number } {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("PubMed returned an invalid search response.");
  }
  const result = (payload as { esearchresult?: unknown }).esearchresult;
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    throw new Error("PubMed returned an invalid search response.");
  }
  const { idlist, count } = result as { idlist?: unknown; count?: unknown };
  if (!Array.isArray(idlist)) {
    throw new Error("PubMed returned an invalid identifier list.");
  }
  const parsedTotal = typeof count === "number"
    ? count
    : typeof count === "string" && /^\d+$/.test(count) ? Number(count) : Number.NaN;
  if (!Number.isSafeInteger(parsedTotal) || parsedTotal < 0) {
    throw new Error("PubMed returned an invalid result count.");
  }
  // Only real positive numeric PMIDs may proceed to the EFetch request.
  const ids = idlist.filter((id): id is string => typeof id === "string" && /^[1-9]\d*$/.test(id));
  if (new Set(ids).size !== ids.length || parsedTotal < ids.length) {
    throw new Error("PubMed returned an inconsistent identifier list or result count.");
  }
  return { ids, total: parsedTotal, fetchedCount: idlist.length, rejectedCount: idlist.length - ids.length };
}

async function esearch(term: string, start: number, max: number, signal?: AbortSignal) {
  const q = new URLSearchParams({ db: "pubmed", term, retmode: "json", retstart: String(start), retmax: String(max), sort: "relevance" });
  const res = await fetchWithTimeout(`${BASE}/esearch.fcgi?${q}&${TOOL}`, signal ? { signal } : {});
  if (!res.ok) throw new Error(`PubMed search failed (HTTP ${res.status}).`);
  return normalizePubMedSearchResponse(await res.json());
}

/** Rejects ambiguous EFetch payloads that contain more than one detail record for a requested PMID. */
export function assertUniquePubMedDetailRecords(studies: readonly Study[]): Study[] {
  const seen = new Set<string>();
  for (const study of studies) {
    if (!/^[1-9]\d*$/.test(study.pmid) || seen.has(study.pmid)) {
      throw new Error("PubMed returned duplicate or invalid study details.");
    }
    seen.add(study.pmid);
  }
  return [...studies];
}

/** Retains only PubMed detail records whose PMID was requested in the current fetch. */
export function filterRequestedPubMedStudies(expectedIds: readonly string[], studies: readonly Study[]): Study[] {
  const requested = new Set(expectedIds.filter((id) => /^[1-9]\d*$/.test(id)));
  return studies.filter((study) => /^[1-9]\d*$/.test(study.pmid) && requested.has(study.pmid));
}

/** Counts requested PubMed IDs whose individual records were absent from the XML response. */
export function countMissingPubMedDetails(expectedIds: readonly string[], studies: readonly Study[]): number {
  const returnedIds = new Set(filterRequestedPubMedStudies(expectedIds, studies).map((study) => study.pmid));
  return new Set(expectedIds).size - [...new Set(expectedIds)].filter((id) => returnedIds.has(id)).length;
}

/** Accept a PubMed publication year only when its source value starts with a valid four-digit year. */
export function normalizePubMedPublicationYear(yearValue: unknown, medlineDate: unknown): string {
  const parseYear = (value: unknown): string => {
    if (typeof value !== "string" && typeof value !== "number") return "";
    const raw = String(value).trim();
    const match = raw.match(/^(\d{4})(?:$|[\s-])/);
    if (!match) return "";
    const year = Number(match[1]);
    return year >= 1000 && year <= 9999 ? String(year) : "";
  };
  return parseYear(yearValue) || parseYear(medlineDate);
}

/** Validates requested PubMed identifiers before they are interpolated into an EFetch URL. */
export function assertValidRequestedPubMedIds(ids: readonly string[]): string[] {
  if (ids.some((id) => !/^[1-9]\d*$/.test(id)) || new Set(ids).size !== ids.length) {
    throw new Error("PubMed detail requests require distinct positive numeric identifiers.");
  }
  return [...ids];
}

type PubMedXmlNode = {
  name: string;
  attributes: Record<string, string>;
  children: Array<PubMedXmlNode | string>;
};

/** Parse PubMed XML without browser-only DOM APIs; this also runs in Cloudflare Workers. */
function parsePubMedXml(xml: string): PubMedXmlNode {
  const document: PubMedXmlNode = { name: "#document", attributes: {}, children: [] };
  const stack: PubMedXmlNode[] = [document];
  let parseError: Error | null = null;
  const parser = new SaxesParser({ xmlns: false });
  parser.on("error", (error) => { parseError ??= error; });
  parser.on("opentag", (tag) => {
    const node: PubMedXmlNode = {
      name: tag.name,
      attributes: tag.attributes as Record<string, string>,
      children: [],
    };
    stack[stack.length - 1]!.children.push(node);
    stack.push(node);
  });
  parser.on("text", (value) => {
    // XML permits formatting whitespace outside the single document element.
    if (stack.length > 1) stack[stack.length - 1]!.children.push(value);
  });
  parser.on("cdata", (value) => { stack[stack.length - 1]!.children.push(value); });
  parser.on("closetag", () => {
    if (stack.length > 1) stack.pop();
  });
  parser.write(xml).close();
  if (parseError) throw new Error("PubMed returned malformed study details.");
  const root = document.children[0];
  if (
    stack.length !== 1 ||
    document.children.length !== 1 ||
    !root ||
    typeof root === "string" ||
    root.name !== "PubmedArticleSet"
  ) {
    throw new Error("PubMed returned malformed study details.");
  }
  return document;
}

function xmlDescendants(node: PubMedXmlNode, name: string): PubMedXmlNode[] {
  const matches: PubMedXmlNode[] = [];
  for (const child of node.children) {
    if (typeof child === "string") continue;
    if (child.name === name) matches.push(child);
    matches.push(...xmlDescendants(child, name));
  }
  return matches;
}

function selectPubMedXml(node: PubMedXmlNode | null | undefined, selector: string): PubMedXmlNode[] {
  if (!node) return [];
  const names = selector.trim().split(/\s+/).filter(Boolean);
  let current = [node];
  for (const name of names) {
    current = current.flatMap((parent) => xmlDescendants(parent, name));
  }
  return current;
}

function pubMedXmlText(node: PubMedXmlNode | undefined): string {
  if (!node) return "";
  return node.children.map((child) => typeof child === "string" ? child : pubMedXmlText(child)).join("");
}

export type PubMedResponseCapture = { httpStatus?: number; rawResponse?: string; returnedPmids?: string[] };

export async function fetchPubMedStudies(ids: string[], signal?: AbortSignal, capture?: PubMedResponseCapture): Promise<Study[]> {
  if (!ids.length) return [];
  assertValidRequestedPubMedIds(ids);
  const res = await fetchWithTimeout(`${BASE}/efetch.fcgi?db=pubmed&retmode=xml&id=${ids.join(",")}&${TOOL}`, signal ? { signal } : {});
  if (capture) capture.httpStatus = res.status;
  const rawResponse = await res.text();
  if (capture) capture.rawResponse = rawResponse;
  if (!res.ok) throw new Error(`Could not load PubMed study details (HTTP ${res.status}).`);
  const doc = parsePubMedXml(rawResponse);
  const txt = (el: PubMedXmlNode | null | undefined, sel: string) => pubMedXmlText(selectPubMedXml(el, sel)[0]).trim();
  const requestedIds = new Set(ids);
  const parsedStudies = selectPubMedXml(doc, "PubmedArticle").map((a) => {
    const citation = selectPubMedXml(a, "MedlineCitation")[0];
    const pmid = txt(citation, "PMID");
    const art = selectPubMedXml(a, "Article")[0];
    const titleNode = selectPubMedXml(art, "ArticleTitle")[0];
    if (!/^[1-9]\d*$/.test(pmid) || !art || !titleNode || !pubMedXmlText(titleNode).trim()) {
      throw new Error("PubMed returned malformed study details.");
    }
    const pd = selectPubMedXml(art, "JournalIssue PubDate")[0];
    const pubDatePart = (node: PubMedXmlNode | null | undefined): PublicationDatePart | undefined => {
      if (!node) return undefined;
      const value = {
        year: txt(node, "Year"),
        month: txt(node, "Month"),
        day: txt(node, "Day"),
        medlineDate: txt(node, "MedlineDate"),
      };
      return Object.values(value).some(Boolean) ? value : undefined;
    };
    const journalIssueDate = pubDatePart(pd);
    const articleDates = selectPubMedXml(art, "ArticleDate").map(pubDatePart).filter((value): value is PublicationDatePart => Boolean(value));
    const publicationDates: StudyPublicationDates | undefined = journalIssueDate || articleDates.length
      ? { pubmed: { ...(journalIssueDate ? { journalIssue: journalIssueDate } : {}), ...(articleDates.length ? { articleDates } : {}) } }
      : undefined;
    const year = normalizePubMedPublicationYear(txt(pd, "Year"), txt(pd, "MedlineDate"));
    const authors = selectPubMedXml(art, "AuthorList Author").map((au) => {
      const coll = txt(au, "CollectiveName");
      return coll || `${txt(au, "LastName")} ${txt(au, "Initials")}`.trim();
    }).filter(Boolean);
    const doi = selectPubMedXml(a, "PubmedData ArticleIdList ArticleId").find((entry) => entry.attributes["IdType"] === "doi")
      ? pubMedXmlText(selectPubMedXml(a, "PubmedData ArticleIdList ArticleId").find((entry) => entry.attributes["IdType"] === "doi")).trim()
      : selectPubMedXml(art, "ELocationID").find((entry) => entry.attributes["EIdType"] === "doi")
        ? pubMedXmlText(selectPubMedXml(art, "ELocationID").find((entry) => entry.attributes["EIdType"] === "doi")).trim()
        : "";
    const title = pubMedXmlText(titleNode).trim();
    const journal = txt(art, "Journal ISOAbbreviation") || txt(art, "Journal Title");
    const journalFull = txt(art, "Journal Title");
    const volume = txt(art, "JournalIssue Volume");
    const issue = txt(art, "JournalIssue Issue");
    const pages = txt(art, "Pagination MedlinePgn");
    const pubTypes = selectPubMedXml(art, "PublicationTypeList PublicationType").map((entry) => pubMedXmlText(entry)).filter(Boolean);
    const editorialRelations = selectPubMedXml(a, "PubmedData CommentsCorrectionsList CommentsCorrections").map((entry) => ({
      type: entry.attributes["RefType"] ?? "",
      relatedPmid: txt(entry, "PMID"),
      sourceText: txt(entry, "RefSource"),
    }));
    const editorialMetadata = normalizePubMedEditorialMetadata(pubTypes, editorialRelations);
    const editorialStatusChecked = Boolean(selectPubMedXml(a, "PubmedData")[0]);
    const abstractParagraphs = selectPubMedXml(art, "Abstract AbstractText");
    const abstract = abstractParagraphs.map((entry) => ({
      label: entry.attributes["Label"] ?? "",
      text: pubMedXmlText(entry).trim(),
    }));
    const sourceReferences: SourceReference[] = [
      { provider: "PubMed", identifierType: "pmid", identifier: pmid, recordUrl: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/` },
      ...(doi ? [{ provider: "PubMed" as const, identifierType: "doi" as const, identifier: doi, recordUrl: buildDoiResolverUrl(doi) }] : []),
    ];
    const fieldSources = buildPopulatedFieldSources(sourceReferences, "PubMed", { title, authors, journal, journalFull, year, volume, issue, pages, doi, pubTypes });
    return {
      pmid, title, authors, journal, journalFull, year, volume, issue, pages, doi,
      abstract, pubTypes, editorialStatusChecked, ...editorialMetadata,
      ...(publicationDates ? { publicationDates } : {}),
      source: "PubMed" as const, sourceUrl: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`, metadataSources: ["PubMed"],
      sourceReferences, fieldSources,
      ...(abstractParagraphs.some((entry) => Boolean(pubMedXmlText(entry).trim()))
        ? { abstractSource: { provider: "PubMed" as const, identifierType: "pmid" as const, identifier: pmid, recordUrl: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/` } }
        : {}),
    };
  });
  // EFetch should return only requested PMIDs. Treat any unrelated response
  // record as out-of-scope rather than allowing it into cross-provider dedup.
  const requestedStudies = parsedStudies.filter((study) => /^[1-9]\d*$/.test(study.pmid) && requestedIds.has(study.pmid));
  const uniqueStudies = assertUniquePubMedDetailRecords(requestedStudies);
  if (capture) capture.returnedPmids = uniqueStudies.map((study) => study.pmid);
  return uniqueStudies;
}

export type EuropePmcRetryOptions = {
  timeoutMs?: number;
  maxAttempts?: number;
  signal?: AbortSignal;
};

export async function fetchEuropePmcWithRetry(
  url: string,
  options: EuropePmcRetryOptions = {},
): Promise<Response> {
  // Keep this provider's total failure time bounded so a slow optional source
  // cannot hold up the PubMed, OpenAlex and Crossref results.
  const timeoutMs = options.timeoutMs ?? 5_000;
  const maxAttempts = Math.max(1, Math.min(2, Math.floor(options.maxAttempts ?? 2)));
  const retryable = new Set([408, 429, 500, 502, 503, 504]);
  let lastError: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      throwIfAborted(options.signal);
      const response = await fetchWithTimeout(url, options.signal ? { signal: options.signal } : {}, timeoutMs);
      if (!retryable.has(response.status) || attempt === maxAttempts - 1) return response;
      const retryAfter = Number(response.headers.get("Retry-After"));
      const delayMs = Number.isFinite(retryAfter) && retryAfter > 0
        ? Math.min(retryAfter * 1000, 1_000)
        : 500;
      await abortableDelay(delayMs, options.signal);
    } catch (error) {
      if (options.signal?.aborted) throw options.signal.reason ?? error;
      lastError = error;
      if (attempt === maxAttempts - 1) {
        const detail = error instanceof Error ? error.message : String(error);
        throw new Error(`Europe PMC request failed after ${maxAttempts} attempt(s): ${detail}`);
      }
      await abortableDelay(500, options.signal);
    }
  }
  if (lastError) throw lastError;
  throw new Error("Europe PMC search failed after retries.");
}

export type OpenAlexRetryOptions = {
  timeoutMs?: number;
  maxAttempts?: number;
  signal?: AbortSignal;
};

/** Retry only transient OpenAlex failures, keeping optional-source latency bounded. */
export async function fetchOpenAlexWithRetry(
  url: string,
  options: OpenAlexRetryOptions = {},
): Promise<Response> {
  const timeoutMs = options.timeoutMs ?? 5_000;
  const maxAttempts = Math.max(1, Math.min(2, Math.floor(options.maxAttempts ?? 2)));
  const retryable = new Set([408, 429, 500, 502, 503, 504]);
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      throwIfAborted(options.signal);
      const response = await fetchWithTimeout(url, options.signal ? { signal: options.signal } : {}, timeoutMs);
      if (!retryable.has(response.status) || attempt === maxAttempts - 1) return response;
      const retryAfterHeader = response.headers.get("Retry-After");
      const retryAfterSeconds = retryAfterHeader ? Number(retryAfterHeader) : Number.NaN;
      const retryAfterDate = retryAfterHeader ? Date.parse(retryAfterHeader) : Number.NaN;
      const delayMs = Number.isFinite(retryAfterSeconds) && retryAfterSeconds >= 0
        ? Math.min(retryAfterSeconds * 1000, 2_000)
        : Number.isFinite(retryAfterDate)
          ? Math.min(Math.max(0, retryAfterDate - Date.now()), 2_000)
          : 500;
      await abortableDelay(delayMs, options.signal);
    } catch (error) {
      if (options.signal?.aborted) throw options.signal.reason ?? error;
      if (attempt === maxAttempts - 1) {
        const detail = error instanceof Error ? error.message : String(error);
        throw new Error(`OpenAlex request failed after ${maxAttempts} attempt(s): ${detail}`);
      }
      await abortableDelay(500, options.signal);
    }
  }
  throw new Error("OpenAlex search failed after retries.");
}

export function hasEuropePmcSourceIdentity(record: Pick<EuropePmcRecord, "pmid" | "doi" | "pmcid" | "source" | "id">): boolean {
  const hasValidPmid = typeof record.pmid === "string" && /^[1-9]\d*$/.test(record.pmid.trim());
  const hasValidPmcid = typeof record.pmcid === "string" && /^PMC[1-9]\d*$/i.test(normalizedPmcid(record.pmcid));
  const hasValidDoi = typeof record.doi === "string" && isValidNormalizedDoi(normalizedDoi(record.doi));
  // Generic Europe PMC identifiers become trusted aliases only when both
  // components are single canonical path segments. Encoding a slash or other
  // delimiter would produce a URL that cannot pass verifiedSourceRecordUrl.
  const source = typeof record.source === "string" ? record.source.trim() : "";
  const id = typeof record.id === "string" ? record.id.trim() : "";
  const hasProviderRecordId = /^[A-Z][A-Z0-9]{0,7}$/i.test(source)
    && /^[A-Z0-9][A-Z0-9._-]{0,119}$/i.test(id);
  return hasValidPmid || hasValidPmcid || hasValidDoi || hasProviderRecordId;
}

export type EuropePmcRecord = {
  title?: string;
  pmid?: string;
  doi?: string;
  pmcid?: string;
  id?: string;
  source?: string;
  authorString?: string;
  journalTitle?: string;
  firstPublicationDate?: string;
  pageInfo?: string;
  abstractText?: string;
  journalInfo?: { journal?: { medlineAbbreviation?: string; title?: string }; yearOfPublication?: string | number; volume?: string; issue?: string };
  pubTypeList?: { pubType?: string[] };
};
type CrossrefRecord = {
  DOI?: string;
  title?: string[];
  author?: Array<{ family?: string; given?: string }>;
  "container-title"?: string[];
  published?: { "date-parts"?: number[][] };
  "published-print"?: { "date-parts"?: number[][] };
  "published-online"?: { "date-parts"?: number[][] };
  volume?: string;
  issue?: string;
  page?: string;
  "article-number"?: string;
  abstract?: string;
  type?: string;
  URL?: string;
};
export function hasValidOpenAlexWorkIdentity(record: Pick<OpenAlexRecord, "id">): boolean {
  return typeof record.id === "string" && /^https:\/\/openalex\.org\/W[1-9]\d*$/i.test(record.id);
}

export function hasValidCrossrefWorkIdentity(record: Pick<CrossrefRecord, "DOI">): boolean {
  return typeof record.DOI === "string" && isValidNormalizedDoi(normalizedDoi(record.DOI));
}

/** Preserve a Crossref work type only when the provider actually supplies one. */
export function normalizeCrossrefWorkType(value: unknown): string[] {
  if (typeof value !== "string") return [];
  const normalized = value.trim();
  return normalized ? [normalized] : [];
}

/** Crossref publication dates are accepted only as valid four-digit integer years. */
export function normalizeCrossrefPublicationYear(...candidates: unknown[]): string {
  const validYear = candidates.find((value) =>
    typeof value === "number" && Number.isInteger(value) && value >= 1000 && value <= 9999
  );
  return typeof validYear === "number" ? String(validYear) : "";
}

export type OpenAlexRecord = {
  id?: string;
  doi?: string;
  title?: string;
  publication_year?: number;
  ids?: { pmid?: string; pmcid?: string };
  authorships?: Array<{ author?: { display_name?: string } }>;
  primary_location?: { source?: { display_name?: string; host_organization_name?: string } };
  biblio?: { volume?: string; issue?: string; first_page?: string };
  abstract_inverted_index?: Record<string, number[]>;
  type?: string;
};

export function mapEuropePmcRecord(r: EuropePmcRecord): Study | null {
  const title = typeof r.title === "string" ? r.title.trim() : "";
  if (!title || !hasEuropePmcSourceIdentity(r)) return null;
  const safeField = (value: unknown): string => {
    if (typeof value !== "string" && typeof value !== "number") return "";
    const normalized = String(value).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
    return normalized.length > 120 ? "" : normalized;
  };
  const rawDoi = typeof r.doi === "string" ? r.doi.replace(/^https?:\/\/doi\.org\//i, "") : "";
  const doi = isValidNormalizedDoi(normalizedDoi(rawDoi)) ? normalizedDoi(rawDoi) : "";
  const pmid = typeof r.pmid === "string" && /^[1-9]\d*$/.test(r.pmid.trim()) ? r.pmid.trim() : "";
  const pmcid = typeof r.pmcid === "string" && /^PMC[1-9]\d*$/i.test(normalizedPmcid(r.pmcid)) ? normalizedPmcid(r.pmcid) : "";
  const source = safeField(r.source);
  const providerId = safeField(r.id);
  const hasProviderRecordId = hasEuropePmcSourceIdentity({ source, id: providerId });
  const recordId = pmid ? pmid : pmcid ? "PMCID:" + pmcid : doi ? "DOI:" + doi : "EUROPEPMC:" + source + ":" + providerId;
  const providerRecordUrl = "https://europepmc.org/article/" + encodeURIComponent(source) + "/" + encodeURIComponent(providerId);
  const recordUrl = pmid ? "https://europepmc.org/article/MED/" + pmid : pmcid ? "https://europepmc.org/article/PMC/" + pmcid : doi ? buildDoiResolverUrl(doi) : providerRecordUrl;
  const sourceReferences: SourceReference[] = [
    ...(hasProviderRecordId ? [{
      provider: "Europe PMC" as const,
      identifierType: "europepmc" as const,
      identifier: source + ":" + providerId,
      recordUrl: providerRecordUrl,
    }] : []),
    ...(pmid ? [{
      provider: "Europe PMC" as const,
      identifierType: "pmid" as const,
      identifier: pmid,
      recordUrl: "https://europepmc.org/article/MED/" + encodeURIComponent(pmid),
    }] : []),
    ...(pmcid ? [{
      provider: "Europe PMC" as const,
      identifierType: "pmcid" as const,
      identifier: pmcid,
      recordUrl: "https://europepmc.org/article/PMC/" + encodeURIComponent(pmcid),
    }] : []),
    ...(doi ? [{
      provider: "Europe PMC" as const,
      identifierType: "doi" as const,
      identifier: doi,
      recordUrl: buildDoiResolverUrl(doi),
    }] : []),
  ];
  const journal = safeField(r.journalInfo?.journal?.medlineAbbreviation)
    || safeField(r.journalInfo?.journal?.title) || safeField(r.journalTitle);
  const journalFull = safeField(r.journalTitle) || safeField(r.journalInfo?.journal?.title);
  const verifiedAbstractSource = sourceReferences.find((reference) =>
    reference.identifierType !== "doi" && Boolean(verifiedSourceRecordUrl(reference))
  );
  const authorString = typeof r.authorString === "string" ? r.authorString : "";
  const rawYear = typeof r.firstPublicationDate === "string" || typeof r.firstPublicationDate === "number"
    ? String(r.firstPublicationDate)
    : safeField(r.journalInfo?.yearOfPublication);
  const yearMatch = rawYear.match(/^(\d{4})(?:-|$)/);
  const yearCandidate = yearMatch?.[1] ?? "";
  const year = yearCandidate && Number(yearCandidate) >= 1000 && Number(yearCandidate) <= 9999
    ? yearCandidate
    : "";
  const abstractText = typeof r.abstractText === "string"
    ? r.abstractText.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim()
    : "";
  const pubTypes = Array.isArray(r.pubTypeList?.pubType)
    ? r.pubTypeList.pubType.filter((value): value is string => typeof value === "string" && Boolean(value.trim())).map((value) => value.trim())
    : [];
  const authors = authorString.split(",").map((author) => author.trim()).filter(Boolean);
  const fieldSources = buildPopulatedFieldSources(sourceReferences, "Europe PMC", {
    title, authors, journal, journalFull, year, volume: safeField(r.journalInfo?.volume),
    issue: safeField(r.journalInfo?.issue), pages: safeField(r.pageInfo), doi, pubTypes,
  });
  return {
    pmid: recordId, title, authors, journal, journalFull, year,
    volume: safeField(r.journalInfo?.volume), issue: safeField(r.journalInfo?.issue),
    pages: safeField(r.pageInfo), doi,
    abstract: abstractText ? [{ label: "", text: abstractText }] : [],
    pubTypes,
    source: "Europe PMC" as const, sourceUrl: recordUrl, metadataSources: ["Europe PMC"], sourceReferences, fieldSources,
    ...(abstractText && verifiedAbstractSource ? { abstractSource: verifiedAbstractSource } : {}),
  };
}

function parseProviderCount(value: unknown, provider: string, returnedRecords: number): number {
  const count = typeof value === "number"
    ? value
    : typeof value === "string" && /^\d+$/.test(value) ? Number(value) : Number.NaN;
  if (!Number.isSafeInteger(count) || count < 0 || count < returnedRecords) {
    throw new Error(`${provider} returned an invalid result count.`);
  }
  return count;
}

export function normalizeEuropePmcSearchResponse(payload: unknown): { records: EuropePmcRecord[]; total: number } {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("Europe PMC returned an invalid search response.");
  }
  const data = payload as { resultList?: unknown; hitCount?: unknown };
  if (!data.resultList || typeof data.resultList !== "object" || Array.isArray(data.resultList)) {
    throw new Error("Europe PMC returned an invalid result list.");
  }
  const rawRecords = (data.resultList as { result?: unknown }).result;
  if (!Array.isArray(rawRecords) || rawRecords.some((record) => !record || typeof record !== "object" || Array.isArray(record))) {
    throw new Error("Europe PMC returned an invalid record collection.");
  }
  return { records: rawRecords as EuropePmcRecord[], total: parseProviderCount(data.hitCount, "Europe PMC", rawRecords.length) };
}

export function normalizeOpenAlexSearchResponse(payload: unknown): { records: OpenAlexRecord[]; total: number } {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("OpenAlex returned an invalid search response.");
  }
  const data = payload as { results?: unknown; meta?: unknown };
  if (!Array.isArray(data.results) || data.results.some((record) => !record || typeof record !== "object" || Array.isArray(record))) {
    throw new Error("OpenAlex returned an invalid result collection.");
  }
  if (!data.meta || typeof data.meta !== "object" || Array.isArray(data.meta)) {
    throw new Error("OpenAlex returned invalid result metadata.");
  }
  return {
    records: data.results as OpenAlexRecord[],
    total: parseProviderCount((data.meta as { count?: unknown }).count, "OpenAlex", data.results.length),
  };
}

export function normalizeCrossrefSearchResponse(payload: unknown): { records: CrossrefRecord[]; total: number } {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("Crossref returned an invalid search response.");
  }
  const message = (payload as { message?: unknown }).message;
  if (!message || typeof message !== "object" || Array.isArray(message)) {
    throw new Error("Crossref returned an invalid message envelope.");
  }
  const data = message as { items?: unknown; "total-results"?: unknown };
  if (!Array.isArray(data.items) || data.items.some((record) => !record || typeof record !== "object" || Array.isArray(record))) {
    throw new Error("Crossref returned an invalid work collection.");
  }
  return {
    records: data.items as CrossrefRecord[],
    total: parseProviderCount(data["total-results"], "Crossref", data.items.length),
  };
}

async function searchEuropePmc(term: string, start: number, max: number, signal?: AbortSignal) {
  const q = new URLSearchParams({ query: providerSearchTerm(term), format: "json", resultType: "core", pageSize: String(max), page: String(Math.floor(start / max) + 1), sort: "RELEVANCE" });
  const res = await fetchEuropePmcWithRetry(`${EUROPE_PMC}/search?${q}`, signal ? { signal } : {});
  if (!res.ok) throw new Error(`Europe PMC search failed (HTTP ${res.status}).`);
  const { records: rawRecords, total } = normalizeEuropePmcSearchResponse(await res.json());
  const mapped = rawRecords.map(mapEuropePmcRecord);
  const studies = mapped.filter((study): study is Study => study !== null);
  return { total, fetchedRecords: rawRecords.length, rejectedRecords: rawRecords.length - studies.length, studies };
}

async function searchCrossref(term: string, start: number, max: number, signal?: AbortSignal) {
  const q = new URLSearchParams({
    "query.bibliographic": providerSearchTerm(term),
    rows: String(Math.min(max, 50)),
    offset: String(start),
    select: "DOI,title,author,container-title,published,published-print,published-online,volume,issue,page,article-number,abstract,type,URL",
  });
  const res = await fetchWithTimeout(`${CROSSREF}?${q}`, { headers: { Accept: "application/json" }, ...(signal ? { signal } : {}) });
  if (!res.ok) throw new Error(`Crossref search failed (HTTP ${res.status}).`);
  const { records: rawRecords, total } = normalizeCrossrefSearchResponse(await res.json());
  const safeCrossrefText = (value: unknown): string =>
    (typeof value === "string" || typeof value === "number")
      ? (() => { const normalized = String(value).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim(); return normalized.length <= 120 ? normalized : ""; })()
      : "";
  const studies: Study[] = rawRecords
    // Crossref JSON is external input: reject malformed titles rather than stringify objects as publication titles.
    .filter((r) => hasValidCrossrefWorkIdentity(r) && Array.isArray(r.title) && typeof r.title[0] === "string" && Boolean(r.title[0].trim()))
    .map((r) => {
      const doi = normalizedDoi(r.DOI ?? "");
      const authors = (Array.isArray(r.author) ? r.author : []).flatMap((author) => {
        if (!author || typeof author !== "object") return [];
        const family = safeCrossrefText(author.family);
        const given = safeCrossrefText(author.given);
        const name = family && given ? family + ", " + given : family || given;
        return name ? [name] : [];
      });
      const abstract = typeof r.abstract === "string" ? r.abstract.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim() : "";
      const journal = Array.isArray(r["container-title"]) ? safeCrossrefText(r["container-title"][0]) : "";
      const page = safeCrossrefText(r.page);
      const year = normalizeCrossrefPublicationYear(
        r.published?.["date-parts"]?.[0]?.[0],
        r["published-print"]?.["date-parts"]?.[0]?.[0],
        r["published-online"]?.["date-parts"]?.[0]?.[0],
      );
      const pubTypes = normalizeCrossrefWorkType(r.type);
      const sourceReferences: SourceReference[] = [{ provider: "Crossref", identifierType: "doi", identifier: doi, recordUrl: CROSSREF + "/" + encodeURIComponent(doi) }];
      const fieldSources = buildPopulatedFieldSources(sourceReferences, "Crossref", {
        title: typeof r.title?.[0] === "string" ? r.title[0].trim() : "", authors, journal, journalFull: journal, year,
        volume: safeCrossrefText(r.volume), issue: safeCrossrefText(r.issue), pages: page, doi, pubTypes,
      });
      return {
        pmid: "DOI:" + doi, title: typeof r.title?.[0] === "string" ? r.title[0].trim() : "", authors,
        journal, journalFull: journal,
        year, volume: safeCrossrefText(r.volume), issue: safeCrossrefText(r.issue),
        pages: page, doi,
        abstract: abstract ? [{ label: "", text: abstract }] : [],
        pubTypes, source: "Crossref" as const,
        sourceUrl: buildDoiResolverUrl(doi), metadataSources: ["Crossref"],
        sourceReferences, fieldSources,
        ...(abstract ? { abstractSource: { provider: "Crossref" as const, identifierType: "doi" as const, identifier: doi, recordUrl: CROSSREF + "/" + encodeURIComponent(doi) } } : {}),
      };
    });
  return { total, fetchedRecords: rawRecords.length, rejectedRecords: rawRecords.length - studies.length, studies };
}

/**
 * Reconstruct an OpenAlex abstract only when every token position is present
 * exactly once. Gaps or collisions make the original word order unverifiable,
 * so return an empty string rather than silently shifting or overwriting words.
 */
export function reconstructOpenAlexAbstract(
  inverted: Record<string, number[]> | undefined,
): string {
  if (!inverted || typeof inverted !== "object" || Array.isArray(inverted)) return "";
  const tokens = new Map<number, string>();
  let maxPosition = -1;
  for (const [word, positions] of Object.entries(inverted)) {
    if (!word.trim() || !Array.isArray(positions) || positions.length === 0) return "";
    for (const position of positions) {
      if (!Number.isSafeInteger(position) || position < 0 || position > 100_000 || tokens.has(position)) return "";
      tokens.set(position, word);
      maxPosition = Math.max(maxPosition, position);
    }
  }
  if (maxPosition < 0 || tokens.size !== maxPosition + 1) return "";
  const words: string[] = [];
  for (let position = 0; position <= maxPosition; position++) {
    const word = tokens.get(position);
    if (word === undefined) return "";
    words.push(word);
  }
  return words.join(" ");
}

export function mapOpenAlexRecord(r: OpenAlexRecord): Study | null {
  const openAlexId = typeof r.id === "string" ? r.id.trim() : "";
  const title = typeof r.title === "string" ? r.title.trim() : "";
  if (!title || !hasValidOpenAlexWorkIdentity({ id: openAlexId })) return null;

  const safeText = (value: unknown): string => {
    if (typeof value !== "string" && typeof value !== "number") return "";
    const normalized = String(value).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
    return normalized.length > 120 ? "" : normalized;
  };
  const rawPmidValue = typeof r.ids?.pmid === "string" ? r.ids.pmid.trim() : "";
  const rawPmid = /^[1-9]\d*$/.test(rawPmidValue)
    ? rawPmidValue
    : rawPmidValue.match(/^https:\/\/pubmed\.ncbi\.nlm\.nih\.gov\/([1-9]\d*)\/?$/i)?.[1] ?? "";
  const rawPmcid = typeof r.ids?.pmcid === "string" ? normalizedPmcid(r.ids.pmcid) : "";
  const pmcid = /^PMC[1-9]\d*$/i.test(rawPmcid) ? rawPmcid : "";
  const rawDoi = typeof r.doi === "string" ? normalizedDoi(r.doi) : "";
  const doi = isValidNormalizedDoi(rawDoi) ? rawDoi : "";
  // OpenAlex's PMID is only a candidate. Never promote it to the canonical
  // study identity until an independent PubMed EFetch confirms PMID + DOI + title.
  const pmid = pmcid ? "PMCID:" + pmcid : doi ? "DOI:" + doi : "OPENALEX:" + openAlexId.split("/").pop();

  const authors = (Array.isArray(r.authorships) ? r.authorships : [])
    .map((a) => a && typeof a === "object" ? a.author?.display_name : undefined)
    .filter((name): name is string => typeof name === "string" && Boolean(name.trim()))
    .map((name) => name.trim());
  const abstractText = reconstructOpenAlexAbstract(r.abstract_inverted_index);
  const journal = safeText(r.primary_location?.source?.display_name)
    || safeText(r.primary_location?.source?.host_organization_name);
  const rawYear = r.publication_year;
  const year = typeof rawYear === "number" && Number.isInteger(rawYear) && rawYear >= 1000 && rawYear <= 9999
    ? String(rawYear) : "";
  const volume = safeText(r.biblio?.volume);
  const issue = safeText(r.biblio?.issue);
  const pages = safeText(r.biblio?.first_page);
  const pubType = safeText(r.type);
  const sourceReferences: SourceReference[] = [
    { provider: "OpenAlex", identifierType: "openalex", identifier: openAlexId, recordUrl: openAlexId },
    ...(pmcid ? [{ provider: "OpenAlex" as const, identifierType: "pmcid" as const, identifier: pmcid, recordUrl: "https://europepmc.org/article/PMC/" + pmcid }] : []),
    ...(doi ? [{ provider: "OpenAlex" as const, identifierType: "doi" as const, identifier: doi, recordUrl: buildDoiResolverUrl(doi) }] : []),
  ];
  const openAlexReference = sourceReferences[0];
  const fieldSources = buildPopulatedFieldSources(sourceReferences, "OpenAlex", {
    title, authors, journal, journalFull: journal, year, volume, issue, pages, doi,
    pubTypes: pubType ? [pubType] : [],
  });
  return {
    pmid, title, authors, journal, journalFull: journal,
    year, volume, issue, pages,
    doi, abstract: abstractText ? [{ label: "", text: abstractText }] : [],
    pubTypes: pubType ? [pubType] : [],
    source: "OpenAlex" as const,
    sourceUrl: doi ? buildDoiResolverUrl(doi) : openAlexId,
    metadataSources: ["OpenAlex"], sourceReferences, fieldSources,
    ...(rawPmid ? { openAlexPmidCandidate: rawPmid } : {}),
    ...(abstractText ? { abstractSource: openAlexReference } : {}),
  };
}

export type OpenAlexIdentityCheck = {
  pmid: string;
  status: "identity-verified" | "identity-mismatch" | "source-record-not-found" | "source-unavailable" | "metadata-incomplete";
  reason?: string;
};
export type OpenAlexIdentityDiagnostics = {
  checks: OpenAlexIdentityCheck[];
  httpStatus?: number;
  rawPubMedResponse?: string;
  rawOpenAlexResponse?: string;
};

function normalizeIdentityTitle(value: string): string {
  return value.normalize("NFKC").toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, " ");
}

/** Cross-check OpenAlex PMID candidates against PubMed before they enter the identity merge. */
export async function verifyOpenAlexStudyIdentities(
  studies: Study[],
  fetcher: typeof fetchPubMedStudies = fetchPubMedStudies,
  signal?: AbortSignal,
): Promise<{ studies: Study[]; diagnostics: OpenAlexIdentityDiagnostics }> {
  const candidates = [...new Set(studies.map((study) => study.openAlexPmidCandidate).filter((pmid): pmid is string => Boolean(pmid)))];
  const capture: PubMedResponseCapture = {};
  let pubmedRecords: Study[] = [];
  let unavailableReason = "";
  if (candidates.length) {
    try {
      pubmedRecords = await fetcher(candidates, signal, capture);
    } catch (error) {
      if (signal?.aborted) throw signal.reason ?? error;
      unavailableReason = error instanceof Error ? error.message : "PubMed identity verification request failed.";
    }
  }
  const pubmedById = new Map(pubmedRecords.map((record) => [record.pmid, record]));
  const checks: OpenAlexIdentityCheck[] = [];
  const verifiedStudies = studies.map((inputStudy) => {
    // Verification must be pure with respect to caller-owned records. Search
    // results and diagnostics may reuse provider objects across checks.
    const study: Study = {
      ...inputStudy,
      sourceReferences: [...(inputStudy.sourceReferences ?? [])],
      ...(inputStudy.fieldSources ? { fieldSources: { ...inputStudy.fieldSources } } : {}),
    };
    const pmid = study.openAlexPmidCandidate;
    if (!pmid) {
      const check: OpenAlexIdentityCheck = { pmid: "", status: "metadata-incomplete", reason: "OpenAlex did not provide a valid PMID; no independent PMID check was possible." };
      study.identityVerification = check;
      checks.push(check);
      return study;
    }
    if (unavailableReason) {
      const check: OpenAlexIdentityCheck = { pmid, status: "source-unavailable", reason: unavailableReason };
      study.identityVerification = check;
      checks.push(check);
      return study;
    }
    const pubmed = pubmedById.get(pmid);
    if (!pubmed) {
      const check: OpenAlexIdentityCheck = { pmid, status: "source-record-not-found", reason: "PubMed responded successfully but did not return the requested PMID." };
      study.identityVerification = check;
      checks.push(check);
      return study;
    }
    const openAlexDoi = normalizedDoi(study.doi);
    const pubmedDoi = normalizedDoi(pubmed.doi);
    const openAlexTitle = normalizeIdentityTitle(study.title);
    const pubmedTitle = normalizeIdentityTitle(pubmed.title);
    if (!openAlexDoi || !pubmedDoi || !openAlexTitle || !pubmedTitle) {
      const check: OpenAlexIdentityCheck = { pmid, status: "metadata-incomplete", reason: "Both provider records must contain a DOI and title before identity can be verified." };
      study.identityVerification = check;
      checks.push(check);
      return study;
    }
    if (openAlexDoi !== pubmedDoi || openAlexTitle !== pubmedTitle) {
      const conflicts = [
        ...(openAlexDoi !== pubmedDoi ? ["DOI"] : []),
        ...(openAlexTitle !== pubmedTitle ? ["title"] : []),
      ];
      const check: OpenAlexIdentityCheck = { pmid, status: "identity-mismatch", reason: "PubMed and OpenAlex disagree on " + conflicts.join(" and ") + "." };
      // The OpenAlex work remains visible under its own source ID, but its
      // disputed DOI/PMID aliases and abstract provenance are quarantined.
      study.identityStatus = "unresolved";
      study.identityVerification = check;
      checks.push(check);
      return study;
    }
    study.pmid = pmid;
    study.sourceReferences = mergeSourceReferences(study.sourceReferences, [{
      provider: "OpenAlex", identifierType: "pmid", identifier: pmid,
      recordUrl: "https://pubmed.ncbi.nlm.nih.gov/" + pmid + "/",
    }]);
    study.sourceUrl = "https://pubmed.ncbi.nlm.nih.gov/" + pmid + "/";
    const check: OpenAlexIdentityCheck = { pmid, status: "identity-verified" };
    study.identityVerification = check;
    checks.push(check);
    return study;
  });
  return {
    studies: verifiedStudies,
    diagnostics: {
      checks,
      ...(capture.httpStatus !== undefined ? { httpStatus: capture.httpStatus } : {}),
      ...(capture.rawResponse !== undefined ? { rawPubMedResponse: capture.rawResponse } : {}),
    },
  };
}

async function searchOpenAlex(term: string, start: number, max: number, signal?: AbortSignal) {
  const q = new URLSearchParams({ search: providerSearchTerm(term), per_page: String(Math.min(max, 25)), page: String(Math.floor(start / Math.min(max, 25)) + 1),
    select: "id,doi,title,publication_year,authorships,primary_location,ids,biblio,abstract_inverted_index,type" });
  const res = await fetchOpenAlexWithRetry(`${OPENALEX}?${q}`, signal ? { signal } : {});
  const rawOpenAlexResponse = await res.clone().text();
  if (!res.ok) throw new Error(`OpenAlex search failed (HTTP ${res.status}).`);
  const { records: rawRecords, total } = normalizeOpenAlexSearchResponse(JSON.parse(rawOpenAlexResponse));
  const mapped = rawRecords.map(mapOpenAlexRecord);
  const studies = mapped.filter((study): study is Study => study !== null);
  const verified = await verifyOpenAlexStudyIdentities(studies, fetchPubMedStudies, signal);
  return {
    total, fetchedRecords: rawRecords.length, rejectedRecords: rawRecords.length - studies.length,
    studies: verified.studies,
    identityDiagnostics: {
      ...verified.diagnostics,
      httpStatus: res.status,
      rawOpenAlexResponse,
    },
  };
}

/** Accept Crossref enrichment only when both the requested DOI and publication title match. */
export function isMatchingCrossrefWork(
  study: Pick<Study, "doi" | "title">,
  work: { DOI?: unknown; title?: unknown },
): boolean {
  if (typeof work.DOI !== "string" || typeof work.title !== "string") return false;
  const requestedDoi = normalizedDoi(study.doi);
  const returnedDoi = normalizedDoi(work.DOI);
  if (!isValidNormalizedDoi(requestedDoi) || !isValidNormalizedDoi(returnedDoi) || returnedDoi !== requestedDoi) return false;
  const normalizeTitle = (value: string) =>
    value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, " ");
  return Boolean(normalizeTitle(study.title)) && normalizeTitle(work.title) === normalizeTitle(study.title);
}

/** Mutates only missing bibliographic fields after DOI and title identity both match. */
export function applyCrossrefWorkMetadata(
  study: Study,
  work: {
    DOI?: unknown;
    title?: unknown;
    volume?: unknown;
    issue?: unknown;
    page?: unknown;
    "article-number"?: unknown;
    "container-title"?: unknown;
    published?: { "date-parts"?: unknown };
    "published-print"?: { "date-parts"?: unknown };
    "published-online"?: { "date-parts"?: unknown };
    issued?: { "date-parts"?: unknown };
  },
): boolean {
  // Do not use a disputed DOI or title as the identity anchor for enrichment.
  // A syntactically matching Crossref response cannot resolve an upstream conflict.
  if (study.metadataConflicts?.includes("doi") || study.metadataConflicts?.includes("title")) return false;
  if (typeof work.title !== "string" || !isMatchingCrossrefWork(study, { DOI: work.DOI, title: work.title })) return false;
  const requestedDoi = normalizedDoi(study.doi);
  if (!requestedDoi) return false;
  const safeField = (value: unknown): string => {
    if (typeof value !== "string" && typeof value !== "number") return "";
    const normalized = String(value).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
    return normalized.length > 120 ? "" : normalized;
  };
  const journal = Array.isArray(work["container-title"]) ? safeField(work["container-title"][0]) : "";
  const yearFromDate = (date: unknown): string => {
    if (!date || typeof date !== "object" || !("date-parts" in date)) return "";
    const parts = (date as { "date-parts"?: unknown })["date-parts"];
    const raw = Array.isArray(parts) && Array.isArray(parts[0]) ? parts[0][0] : undefined;
    return normalizeCrossrefPublicationYear(raw);
  };
  const crossrefYears = [
    yearFromDate(work.published),
    yearFromDate(work["published-print"]),
    yearFromDate(work["published-online"]),
    yearFromDate((work as { issued?: unknown }).issued),
  ].filter(Boolean);
  const distinctCrossrefYears = [...new Set(crossrefYears)];
  const year = distinctCrossrefYears[0] ?? "";
  const dateParts = (date: unknown): number[][] => {
    if (!date || typeof date !== "object" || !("date-parts" in date)) return [];
    const parts = (date as { "date-parts"?: unknown })["date-parts"];
    if (!Array.isArray(parts)) return [];
    return parts.filter((part): part is number[] => Array.isArray(part)
      && part.length >= 1 && part.length <= 3
      && part.every((value) => typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 9999)
      && part[0]! >= 1000 && part[0]! <= 9999
      && (part[1] === undefined || (part[1] >= 1 && part[1] <= 12))
      && (part[2] === undefined || (part[2] >= 1 && part[2] <= 31))
    ).map((part) => [...part]);
  };
  const crossrefPublicationDates: NonNullable<StudyPublicationDates["crossref"]> = {
    ...(dateParts(work.published).length ? { published: dateParts(work.published) } : {}),
    ...(dateParts(work["published-online"]).length ? { publishedOnline: dateParts(work["published-online"]) } : {}),
    ...(dateParts(work["published-print"]).length ? { publishedPrint: dateParts(work["published-print"]) } : {}),
    ...(dateParts((work as { issued?: unknown }).issued).length ? { issued: dateParts((work as { issued?: unknown }).issued) } : {}),
  };
  if (Object.keys(crossrefPublicationDates).length) {
    study.publicationDates = mergePublicationDateMetadata(study.publicationDates, { crossref: crossrefPublicationDates });
  }
  const yearConflict = Boolean(study.year && distinctCrossrefYears.some((candidate) => candidate !== study.year))
    || distinctCrossrefYears.length > 1;
  const volume = safeField(work.volume);
  const issue = safeField(work.issue);
  // An article number is not a page range. Keep it out of the pages field until the Study model has a dedicated article-number field.
  const pages = safeField(work.page);
  let enriched = false;
  const crossrefReference: SourceReference = {
    provider: "Crossref",
    identifierType: "doi",
    identifier: requestedDoi,
    recordUrl: `${CROSSREF}/${encodeURIComponent(requestedDoi)}`,
  };
  if (yearConflict) {
    study.metadataConflicts = [...new Set<StudyField>([...(study.metadataConflicts ?? []), "year"])];
    if (study.fieldSources) delete study.fieldSources.year;
    enriched = true;
  }
  // Preserve the source-specific date record even when the selected year does not change.
  if (Object.keys(crossrefPublicationDates).length) enriched = true;
  const assignCrossrefField = (field: StudyField, value: string) => {
    if (value && !study.metadataConflicts?.includes(field) && !String(study[field] ?? "").trim()) {
      (study as unknown as Record<StudyField, unknown>)[field] = value;
      study.fieldSources = { ...(study.fieldSources ?? {}), [field]: { ...crossrefReference } };
      enriched = true;
    }
  };
  assignCrossrefField("volume", volume);
  assignCrossrefField("issue", issue);
  assignCrossrefField("pages", pages);
  assignCrossrefField("journalFull", journal);
  if (!study.journal && study.journalFull) {
    // The abbreviated journal is copied from journalFull; it keeps that field's original provenance.
    study.journal = study.journalFull;
    const source = study.fieldSources?.journalFull;
    if (source) study.fieldSources = { ...(study.fieldSources ?? {}), journal: { ...source } };
  }
  assignCrossrefField("year", year);
  if (enriched) {
    study.metadataSources = [...new Set([...(study.metadataSources ?? [study.source ?? "Unknown"]), "Crossref"])];
    const references = study.sourceReferences ?? [];
    const alreadyRecorded = references.some((reference) =>
      reference.provider === crossrefReference.provider
      && reference.identifierType === crossrefReference.identifierType
      && normalizedDoi(reference.identifier) === requestedDoi
      && reference.recordUrl === crossrefReference.recordUrl
    );
    if (!alreadyRecorded) study.sourceReferences = [...references, crossrefReference];
  }
  return true;
}

async function enrichFromCrossref(studies: Study[], signal?: AbortSignal) {
  const doiCandidates = studies.filter((study) => isValidNormalizedDoi(normalizedDoi(study.doi)));
  const candidates = doiCandidates.slice(0, 10);
  let success = 0;
  await Promise.all(candidates.map(async (study) => {
    try {
      throwIfAborted(signal);
      const res = await fetchWithTimeout(`${CROSSREF}/${encodeURIComponent(normalizedDoi(study.doi))}`, { headers: { Accept: "application/json" }, ...(signal ? { signal } : {}) });
      if (!res.ok) return;
      const work = (await res.json())?.message;
      if (!work || !Array.isArray(work.title) || typeof work.title[0] !== "string") return;
      if (!applyCrossrefWorkMetadata(study, {
        DOI: work.DOI,
        title: work.title[0],
        volume: work.volume,
        issue: work.issue,
        page: work.page,
        "article-number": work["article-number"],
        "container-title": work["container-title"],
        published: work.published,
        "published-print": work["published-print"],
        "published-online": work["published-online"],
        issued: work.issued,
      })) return;
      // Count a verified DOI+title match as a successful lookup even when no fields
      // needed filling; status must describe lookup availability, not mutation count.
      success++;
    } catch (error) {
      if (signal?.aborted) throw signal.reason ?? error;
      /* Crossref is enrichment only; preserve source records if it is unavailable. */
    }
  }));
  return { success, attempted: candidates.length, totalCandidates: doiCandidates.length };
}

/** Keeps the merged page representative across sources without duplicating records. */
export function interleaveStudiesBySource(studies: Study[], max: number): Study[] {
  const sourceOrder: NonNullable<Study["source"]>[] = ["PubMed", "Europe PMC", "OpenAlex", "Crossref"];
  const buckets = new Map(sourceOrder.map((source) => [source, [] as Study[]]));
  const other: Study[] = [];
  for (const study of studies) {
    const bucket = study.source ? buckets.get(study.source) : undefined;
    if (bucket) bucket.push(study);
    else other.push(study);
  }
  const result: Study[] = [];
  let index = 0;
  while (result.length < max) {
    let added = false;
    for (const source of sourceOrder) {
      const study = buckets.get(source)?.[index];
      if (study) {
        result.push(study);
        added = true;
        if (result.length >= max) break;
      }
    }
    if (!added) break;
    index++;
  }
  for (const study of other) {
    if (result.length >= max) break;
    result.push(study);
  }
  return result;
}

function sourceReferenceKey(reference: SourceReference): string {
  const identifier = reference.identifier.trim();
  const normalizedIdentifier = reference.identifierType === "doi"
    ? normalizedDoi(identifier)
    : reference.identifierType === "pmcid"
      ? normalizedPmcid(identifier)
      : identifier.toLowerCase();
  return [reference.provider, reference.identifierType, normalizedIdentifier].join(":");
}

function mergeSourceReferences(...groups: Array<SourceReference[] | undefined>): SourceReference[] {
  const unique = new Map<string, SourceReference>();
  for (const reference of groups.flatMap((group) => group ?? [])) {
    const identifier = reference.identifier.trim();
    if (!identifier) continue;
    const key = sourceReferenceKey(reference);
    const existing = unique.get(key);
    // Keep only provider URLs that independently validate against this exact
    // identifier. A later malformed URL must never replace an earlier valid one.
    const recordUrl = verifiedSourceRecordUrl(reference)
      || (existing ? verifiedSourceRecordUrl(existing) : "");
    unique.set(key, {
      provider: reference.provider,
      identifierType: reference.identifierType,
      identifier,
      ...(recordUrl ? { recordUrl } : {}),
    });
  }
  return [...unique.values()];
}

function hasMatchingFieldSource(study: Study, field: StudyField): boolean {
  // An unresolved identity or a field-level disagreement must not expose
  // any candidate value as verified, even when its provider URL is valid.
  if (study.identityStatus === "unresolved" || study.metadataConflicts?.includes(field)) return false;
  const source = study.fieldSources?.[field];
  if (!source || !verifiedSourceRecordUrl(source)) return false;
  if (!study.sourceReferences?.some((reference) =>
    sourceReferenceKey(reference) === sourceReferenceKey(source) && Boolean(verifiedSourceRecordUrl(reference))
  )) return false;
  const value = study[field];
  return Array.isArray(value) ? value.length > 0 : typeof value === "string" && Boolean(value.trim());
}

function hasMatchingAbstractSource(study: Study): boolean {
  if (study.identityStatus === "unresolved") return false;
  if (study.metadataConflicts?.includes("doi") && study.abstractSource?.identifierType === "doi") return false;
  if (!study.abstract.length || !study.abstractSource) return false;
  // Matching labels/IDs alone are not enough: the abstract's own record URL
  // must resolve to the official provider record for the declared identifier.
  if (!verifiedSourceRecordUrl(study.abstractSource)) return false;
  return Boolean(study.sourceReferences?.some((reference) =>
    sourceReferenceKey(reference) === sourceReferenceKey(study.abstractSource!)
  ));
}

/** Return an abstract link only when its provenance matches a verified source reference on this study. */
/** Return a field source URL only when it matches a verified source reference on this exact study and the field is populated. */
export function verifiedStudyFieldSourceUrl(study: Study | undefined, field: StudyField): string {
  return study && hasMatchingFieldSource(study, field)
    ? verifiedSourceRecordUrl(study.fieldSources?.[field])
    : "";
}

export function verifiedStudyAbstractSourceUrl(study: Study | undefined): string {
  return study && hasMatchingAbstractSource(study)
    ? verifiedSourceRecordUrl(study.abstractSource)
    : "";
}

function normalizedDoi(doi: string): string {
  return doi.trim().toLowerCase().replace(/^doi:/i, "").replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "");
}

/** Build a DOI resolver URL while preserving the DOI's structural slash separators. */
export function buildDoiResolverUrl(doi: string): string {
  return "https://doi.org/" + encodeURIComponent(normalizedDoi(doi)).replace(/%2F/gi, "/");
}

function normalizedPmcid(value: string): string {
  const trimmed = value.trim().replace(/\/+$/, "");
  const bare = trimmed.match(/^PMC[1-9]\d*$/i);
  if (bare) return bare[0].toUpperCase();

  // OpenAlex may provide the canonical NCBI PMCID URL. Do not extract an
  // identifier from arbitrary hosts, schemes, or unrelated URL paths.
  try {
    const url = new URL(trimmed);
    if (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      !url.search &&
      !url.hash &&
      ["ncbi.nlm.nih.gov", "www.ncbi.nlm.nih.gov"].includes(url.hostname.toLowerCase())
    ) {
      const match = url.pathname.match(/^\/pmc\/articles\/(PMC[1-9]\d*)\/?$/i);
      if (match) return match[1]!.toUpperCase();
    }
  } catch {
    // Non-URL identifiers remain untrusted and fail the caller's PMCID check.
  }
  return trimmed.toUpperCase();
}

function isValidNormalizedDoi(value: string): boolean {
  return /^10\.\d{4,9}\/\S+$/i.test(value);
}

function isExactDoiResolverUrl(recordUrl: string | undefined, doiValue: string): boolean {
  if (!recordUrl) return false;
  try {
    const url = new URL(recordUrl);
    if (
      url.protocol !== "https:" ||
      !["doi.org", "dx.doi.org"].includes(url.hostname.toLowerCase()) ||
      url.username || url.password || url.port || url.search || url.hash
    ) return false;
    const pathDoi = decodeURIComponent(url.pathname.startsWith("/") ? url.pathname.slice(1) : url.pathname);
    return normalizedDoi(pathDoi) === normalizedDoi(doiValue);
  } catch {
    return false;
  }
}

function hasVerifiedDoiReference(study: Study, doiValue: string): boolean {
  // A provider record whose candidate PMID conflicts with PubMed must not
  // contribute DOI aliases to cross-provider identity merging.
  if (study.identityStatus === "unresolved") return false;
  const doi = normalizedDoi(doiValue);
  if (!isValidNormalizedDoi(doi)) return false;
  const references = study.sourceReferences ?? [];
  const matchingDoiReferences = references.filter((reference) =>
    reference.identifierType === "doi" && normalizedDoi(reference.identifier) === doi
  );
  return matchingDoiReferences.some((doiReference) => {
    // Crossref's DOI API endpoint is itself an authoritative provider record.
    if (verifiedSourceRecordUrl(doiReference)) return true;
    // A DOI resolver identifies a work, but proves provider provenance only
    // when that same provider also supplies a separately verified record URL.
    if (!isExactDoiResolverUrl(doiReference.recordUrl, doi)) return false;
    return references.some((recordReference) =>
      recordReference.provider === doiReference.provider &&
      recordReference.identifierType !== "doi" &&
      Boolean(verifiedSourceRecordUrl(recordReference))
    );
  });
}

function studyIdentityKeys(study: Study): string[] {
  // Preserve quarantined records under their provider-native identifier only;
  // never merge them through a disputed PMID/DOI/PMCID alias.
  if (study.identityStatus === "unresolved") {
    const providerKey = study.sourceReferences?.find((reference) =>
      reference.provider === "OpenAlex" && reference.identifierType === "openalex" && verifiedSourceRecordUrl(reference)
    );
    const match = providerKey?.identifier.match(/(?:^|\/)(W[1-9]\d*)$/i);
    return match?.[1] ? ["openalex:" + match[1].toUpperCase()] : [];
  }
  const keys: string[] = [];
  const id = study.pmid.trim();
  if (/^[1-9]\d*$/.test(id)) keys.push("pmid:" + id);
  else if (/^PMCID:/i.test(id)) {
    const pmcid = normalizedPmcid(id.slice(6));
    if (/^PMC[1-9]\d*$/.test(pmcid)) keys.push("pmcid:" + pmcid);
  }
  else if (/^DOI:/i.test(id)) {
    const doi = normalizedDoi(id.slice(4));
    if (hasVerifiedDoiReference(study, doi)) keys.push("doi:" + doi);
    // An unverified DOI-shaped identifier is not a safe fallback identity key.
  }
  const doi = normalizedDoi(study.doi);
  if (hasVerifiedDoiReference(study, doi)) keys.push("doi:" + doi);

  // Secondary identifiers are aliases only when their original provider URL
  // independently validates against the declared provider and identifier.
  // This lets PMID-backed records safely contribute PMCID aliases without
  // trusting malformed or merely well-shaped metadata fields.
  for (const reference of study.sourceReferences ?? []) {
    if (reference.identifierType === "doi") {
      const referenceDoi = normalizedDoi(reference.identifier);
      if (hasVerifiedDoiReference(study, referenceDoi)) keys.push("doi:" + referenceDoi);
      continue;
    }
    if (!verifiedSourceRecordUrl(reference)) continue;
    if (reference.identifierType === "pmid" && /^[1-9]\d*$/.test(reference.identifier.trim())) {
      keys.push("pmid:" + reference.identifier.trim());
    } else if (reference.identifierType === "pmcid") {
      const pmcid = normalizedPmcid(reference.identifier);
      if (/^PMC[1-9]\d*$/.test(pmcid)) keys.push("pmcid:" + pmcid);
    } else if (reference.provider === "OpenAlex" && reference.identifierType === "openalex") {
      const match = reference.identifier.trim().match(/(?:^|\/)(W[1-9]\d*)$/i);
      if (match?.[1]) keys.push("openalex:" + match[1].toUpperCase());
    } else if (reference.provider === "Europe PMC" && reference.identifierType === "europepmc") {
      keys.push("europepmc:" + reference.identifier.trim().toUpperCase());
    }
  }
  return [...new Set(keys)];
}

function mergeStudyMetadata(target: Study, incoming: Study): void {
  // Same-identity records can still disagree on bibliographic metadata.
  // Keep the canonical value and record the discrepancy instead of silently
  // presenting it as uncontested. This is not an identity conflict.
  const comparableFields: StudyField[] = [
    "title", "authors", "journal", "journalFull", "year", "volume", "issue", "pages", "pubTypes",
  ];
  const normalizedFieldValue = (field: StudyField, value: unknown): string => {
    if (Array.isArray(value)) {
      const values = value.map((item) => String(item).trim().toLocaleLowerCase());
      return (field === "pubTypes" ? values.sort() : values).join("|");
    }
    return typeof value === "string" ? value.trim().replace(/\s+/g, " ").toLocaleLowerCase() : "";
  };
  const conflicts = new Set(target.metadataConflicts ?? []);
  for (const field of incoming.metadataConflicts ?? []) conflicts.add(field);
  for (const field of comparableFields) {
    const existingValue = target[field];
    const incomingValue = incoming[field];
    const existingNormalized = normalizedFieldValue(field, existingValue);
    const incomingNormalized = normalizedFieldValue(field, incomingValue);
    if (existingNormalized && incomingNormalized && existingNormalized !== incomingNormalized) conflicts.add(field);
  }
  if (conflicts.size) target.metadataConflicts = [...conflicts];

  // Validate provenance against each record before combining references; a
  // different record must not retroactively legitimize an orphaned source tag.
  const targetHasVerifiedAbstract = hasMatchingAbstractSource(target);
  const incomingHasVerifiedAbstract = hasMatchingAbstractSource(incoming);
  if (!targetHasVerifiedAbstract) delete target.abstractSource;
  // A DOI field is display metadata, not proof. A previously detected DOI
  // conflict is stronger than any later enrichment: never repopulate the field
  // or its resolver/source link during a chained merge.
  if (conflicts.has("doi")) {
    target.doi = "";
    if (target.sourceUrl && /^https?:\/\/doi\.org\//i.test(target.sourceUrl)) target.sourceUrl = "";
    if (target.fieldSources) delete target.fieldSources.doi;
  } else {
    if (target.doi && !hasVerifiedDoiReference(target, target.doi)) {
      target.doi = "";
      if (target.sourceUrl && /^https?:\/\/doi\.org\//i.test(target.sourceUrl)) target.sourceUrl = "";
      if (target.fieldSources) delete target.fieldSources.doi;
    }
    if (!target.doi && incoming.doi && hasVerifiedDoiReference(incoming, incoming.doi)) {
      target.doi = incoming.doi;
      if (hasMatchingFieldSource(incoming, "doi")) {
        target.fieldSources = { ...(target.fieldSources ?? {}), doi: { ...incoming.fieldSources!.doi! } };
      } else if (target.fieldSources) {
        delete target.fieldSources.doi;
      }
    }
  }
  // Prefer source-backed abstract text over an existing abstract whose
  // provenance is missing or mismatched. Never attach the incoming source to
  // the target's old text: replace both together as one provenance unit.
  if (incomingHasVerifiedAbstract && (!targetHasVerifiedAbstract || !target.abstract.length)) {
    target.abstract = incoming.abstract.map((part) => ({ ...part }));
    target.abstractSource = { ...incoming.abstractSource! };
  } else if (!target.abstract.length && incoming.abstract.length) {
    target.abstract = incoming.abstract.map((part) => ({ ...part }));
    delete target.abstractSource;
  }
  target.editorialStatusChecked = target.editorialStatusChecked === true || incoming.editorialStatusChecked === true;
  target.editorialFlags = [...new Set([...(target.editorialFlags ?? []), ...(incoming.editorialFlags ?? [])])];
  const relationKeys = new Set((target.editorialRelations ?? []).map((relation) => JSON.stringify(relation)));
  for (const relation of incoming.editorialRelations ?? []) {
    const key = JSON.stringify(relation);
    if (!relationKeys.has(key)) {
      relationKeys.add(key);
      (target.editorialRelations ??= []).push(relation);
    }
  }
  const mergedPublicationDates = mergePublicationDateMetadata(target.publicationDates, incoming.publicationDates);
  if (Object.keys(mergedPublicationDates).length) target.publicationDates = mergedPublicationDates;
  else delete target.publicationDates;
  target.sourceReferences = mergeSourceReferences(target.sourceReferences, incoming.sourceReferences);
  if (conflicts.has("doi")) {
    // A conflicted DOI must not re-enter through generic provenance or URL
    // enrichment after the display field itself has been quarantined.
    target.sourceReferences = target.sourceReferences.filter((reference) => reference.identifierType !== "doi");
    if (target.abstractSource?.identifierType === "doi") delete target.abstractSource;
    if (target.sourceUrl && /^https?:\/\/doi\.org\//i.test(target.sourceUrl)) target.sourceUrl = "";
  }
  if (!hasMatchingAbstractSource(target)) delete target.abstractSource;
  for (const field of Object.keys(target.fieldSources ?? {}) as StudyField[]) {
    if (!hasMatchingFieldSource(target, field)) delete target.fieldSources![field];
  }
  const mergeField = (field: StudyField, isEmpty: (value: unknown) => boolean) => {
    const targetValue = target[field];
    const incomingValue = incoming[field];
    // A recorded disagreement is a quarantine, not a missing-value fallback.
    // Never repopulate a conflicted field from a later provider record.
    if (conflicts.has(field) || !isEmpty(targetValue) || isEmpty(incomingValue)) return;
    (target as unknown as Record<StudyField, unknown>)[field] = Array.isArray(incomingValue) ? [...incomingValue] : incomingValue;
    if (hasMatchingFieldSource(incoming, field)) {
      target.fieldSources = { ...(target.fieldSources ?? {}), [field]: { ...incoming.fieldSources![field]! } };
    }
  };
  mergeField("authors", (value) => !Array.isArray(value) || value.length === 0);
  mergeField("journal", (value) => typeof value !== "string" || !value.trim());
  mergeField("journalFull", (value) => typeof value !== "string" || !value.trim());
  mergeField("year", (value) => typeof value !== "string" || !value.trim());
  mergeField("volume", (value) => typeof value !== "string" || !value.trim());
  mergeField("issue", (value) => typeof value !== "string" || !value.trim());
  mergeField("pages", (value) => typeof value !== "string" || !value.trim());
  mergeField("pubTypes", (value) => !Array.isArray(value) || value.length === 0);
  if (
    !target.sourceUrl &&
    incoming.sourceUrl &&
    !(conflicts.has("doi") && /^https?:\/\/doi\.org\//i.test(incoming.sourceUrl))
  ) {
    target.sourceUrl = incoming.sourceUrl;
  }
  target.metadataSources = [...new Set([...(target.metadataSources ?? [target.source ?? "Unknown"]), ...(incoming.metadataSources ?? [incoming.source ?? "Unknown"])])];
  if (!/^[1-9]\d*$/.test(target.pmid) && /^[1-9]\d*$/.test(incoming.pmid)) target.pmid = incoming.pmid;
}

/** Merges records connected by any verified PMID, DOI or PMCID alias, including bridge records. */
export function mergeStudiesByIdentity(records: Study[]): Study[] {
  const merged = new Map<string, Study>();
  const aliases = new Map<string, string>();
  // A secondary identifier is unsafe when records for the same verified
  // PMID disagree about its value. Detect this across the full input before
  // merging so source order cannot decide which DOI/PMCID survives.
  const ambiguousAliases = new Set<string>();
  const secondaryAliasesByPmid = new Map<string, Map<string, Set<string>>>();
  for (const record of records) {
    if (!/^[1-9]\d*$/.test(record.pmid)) continue;
    const byPrefix = secondaryAliasesByPmid.get(record.pmid) ?? new Map<string, Set<string>>();
    for (const key of studyIdentityKeys(record)) {
      const prefix = key.startsWith("doi:") ? "doi:" : key.startsWith("pmcid:") ? "pmcid:" : "";
      if (!prefix) continue;
      const values = byPrefix.get(prefix) ?? new Set<string>();
      values.add(key);
      byPrefix.set(prefix, values);
    }
    secondaryAliasesByPmid.set(record.pmid, byPrefix);
  }
  const conflictingDoisByPmid = new Map<string, Set<string>>();
  for (const record of records) {
    if (!/^[1-9]\d*$/.test(record.pmid)) continue;
    const doi = normalizedDoi(record.doi);
    if (!hasVerifiedDoiReference(record, doi)) continue;
    const values = conflictingDoisByPmid.get(record.pmid) ?? new Set<string>();
    values.add(doi);
    conflictingDoisByPmid.set(record.pmid, values);
  }
  const conflictingDoisByPmcid = new Map<string, Set<string>>();
  const primaryPmcidIdentities = new Set<string>();
  for (const record of records) {
    const id = record.pmid.trim();
    if (/^PMCID:/i.test(id)) {
      const primaryPmcid = normalizedPmcid(id.slice(6));
      if (/^PMC[1-9]\d*$/i.test(primaryPmcid)) primaryPmcidIdentities.add(primaryPmcid);
    }
    // Read DOI aliases from the validated identity keys, not only the
    // display DOI field. A source record may carry a verified DOI reference
    // while its display field is empty; ignoring that alias could let a shared
    // PMCID silently bridge two different DOI-led publications.
    const verifiedDoiAliases = studyIdentityKeys(record).filter((key) => key.startsWith("doi:"));
    const verifiedPmcidAliases = studyIdentityKeys(record).filter((key) => key.startsWith("pmcid:"));
    for (const doiKey of verifiedDoiAliases) {
      const doi = doiKey.slice("doi:".length);
      for (const pmcidKey of verifiedPmcidAliases) {
        const pmcid = pmcidKey.slice("pmcid:".length);
        const values = conflictingDoisByPmcid.get(pmcid) ?? new Set<string>();
        values.add(doi);
        conflictingDoisByPmcid.set(pmcid, values);
      }
    }
  }
  const conflictingDoiAliases = new Set<string>();
  // A DOI shared by distinct verified PMIDs is globally ambiguous. It must
  // never act as a bridge between those publications or survive as a DOI-only record.
  const pmidsByDoi = new Map<string, Set<string>>();
  for (const record of records) {
    if (!/^[1-9]\d*$/.test(record.pmid)) continue;
    const doi = normalizedDoi(record.doi);
    if (!hasVerifiedDoiReference(record, doi)) continue;
    const pmids = pmidsByDoi.get(doi) ?? new Set<string>();
    pmids.add(record.pmid);
    pmidsByDoi.set(doi, pmids);
  }
  const sharedDoiAliases = new Set<string>();
  for (const [doi, pmids] of pmidsByDoi) {
    if (pmids.size > 1) {
      const key = "doi:" + doi;
      sharedDoiAliases.add(key);
      ambiguousAliases.add(key);
    }
  }
  // A PMCID associated with multiple verified PMIDs is just as ambiguous as
  // a DOI shared by distinct publications. Do not let it bridge those records.
  const pmidsByPmcid = new Map<string, Set<string>>();
  for (const record of records) {
    if (!/^[1-9]\d*$/.test(record.pmid)) continue;
    for (const key of studyIdentityKeys(record)) {
      if (!key.startsWith("pmcid:")) continue;
      const pmcid = key.slice("pmcid:".length);
      const pmids = pmidsByPmcid.get(pmcid) ?? new Set<string>();
      pmids.add(record.pmid);
      pmidsByPmcid.set(pmcid, pmids);
    }
  }
  for (const [pmcid, pmids] of pmidsByPmcid) {
    if (pmids.size > 1) ambiguousAliases.add("pmcid:" + pmcid);
  }
  for (const values of conflictingDoisByPmid.values()) {
    if (values.size > 1) {
      for (const doi of values) {
        const key = "doi:" + doi;
        ambiguousAliases.add(key);
        conflictingDoiAliases.add(key);
      }
    }
  }
  // A PMCID is a stable publication identifier too. If records for the
  // same PMCID disagree on DOI, quarantine every candidate DOI alias.
  for (const [pmcid, values] of conflictingDoisByPmcid) {
    if (values.size > 1) {
      // Quarantine every conflicting DOI. Keep a PMCID-primary identity
      // mergeable, but do not let conflicting DOI-led records use that same
      // PMCID merely as a secondary bridge to one another.
      if (!primaryPmcidIdentities.has(pmcid)) ambiguousAliases.add("pmcid:" + pmcid);
      for (const doi of values) ambiguousAliases.add("doi:" + doi);
    }
  }
  for (const byPrefix of secondaryAliasesByPmid.values()) {
    for (const values of byPrefix.values()) {
      if (values.size > 1) for (const value of values) ambiguousAliases.add(value);
    }
  }

  // Work on isolated records: identity merging mutates canonical metadata, but
  // must never mutate provider-owned input objects or affect a later merge pass.
  // Clone nested arrays as well because metadata enrichment updates these fields.
  const recordsToMerge = records.map((record): Study => {
    const cloned: Study = {
      ...record,
      authors: [...record.authors],
      abstract: [...record.abstract],
      pubTypes: [...record.pubTypes],
      ...(record.editorialStatusChecked === true ? { editorialStatusChecked: true } : {}),
      ...(record.editorialFlags ? { editorialFlags: [...record.editorialFlags] } : {}),
      ...(record.editorialRelations ? { editorialRelations: record.editorialRelations.map((relation) => ({ ...relation })) } : {}),
      ...(record.metadataSources ? { metadataSources: [...record.metadataSources] } : {}),
      ...(record.sourceReferences ? { sourceReferences: record.sourceReferences.map((reference) => ({ ...reference })) } : {}),
      ...(record.fieldSources ? { fieldSources: Object.fromEntries(Object.entries(record.fieldSources).filter((entry): entry is [string, SourceReference] => Boolean(entry[1])).map(([field, reference]) => [field, { ...reference }])) as NonNullable<Study["fieldSources"]> } : {}),
      ...(record.abstractSource ? { abstractSource: { ...record.abstractSource } } : {}),
      ...(record.metadataConflicts ? { metadataConflicts: [...record.metadataConflicts] } : {}),
    };
    for (const field of Object.keys(cloned.fieldSources ?? {}) as StudyField[]) {
      if (!hasMatchingFieldSource(cloned, field)) delete cloned.fieldSources![field];
    }
    return cloned;
  });

  // Process verified PMID records first. DOI/PMCID-only records are then
  // attached only when their aliases resolve unambiguously, making results
  // independent of source response order.
  const orderedRecords = [...recordsToMerge].sort((a, b) =>
    Number(!/^[1-9]\d*$/.test(a.pmid)) - Number(!/^[1-9]\d*$/.test(b.pmid))
  );
  for (const incoming of orderedRecords) {
    const incomingIdentityKeys = studyIdentityKeys(incoming);
    // If a PMCID is the primary identity of one record but is attached to
    // conflicting DOI identities elsewhere, retain it for the PMCID-primary
    // record only. A DOI-led record must not attach itself through that
    // ambiguous secondary PMCID bridge.
    const keys = incomingIdentityKeys.filter((key) => {
      if (!key.startsWith("pmcid:")) return true;
      const pmcid = key.slice("pmcid:".length);
      const conflictingDois = conflictingDoisByPmcid.get(pmcid);
      const isPrimaryPmcidRecord =
        /^PMCID:/i.test(incoming.pmid) &&
        normalizedPmcid(incoming.pmid.trim().slice(6)) === pmcid;
      return !(primaryPmcidIdentities.has(pmcid) && conflictingDois && conflictingDois.size > 1 && !isPrimaryPmcidRecord);
    });
    const incomingPmid = /^[1-9]\d*$/.test(incoming.pmid) ? incoming.pmid : "";
    // A DOI/PMCID-only bridge whose every identity key is already known
    // to conflict cannot safely be retained as a separate publication.
    const doiOnlyIdentifier = /^DOI:/i.test(incoming.pmid)
      ? "doi:" + normalizedDoi(incoming.pmid.slice(4))
      : "";
    // Malformed or zero-valued primary identifiers must not become map keys
    // merely because their raw text is identical. Preserve each such provider
    // row independently until a valid source-backed identity is available.
    if (!incomingPmid && !doiOnlyIdentifier && keys.length === 0) {
      incoming.identityStatus = "unresolved";
      const baseKey = "unresolved:" + (incoming.source ?? "Unknown") + ":" + incoming.pmid + ":" + incoming.title;
      let uniqueKey = baseKey;
      let suffix = 2;
      while (merged.has(uniqueKey)) uniqueKey = baseKey + ":" + suffix++;
      merged.set(uniqueKey, incoming);
      continue;
    }
    // A DOI-shaped identifier without a verified provider reference cannot
    // serve as a canonical map key. Preserve it as a separate unresolved
    // audit record instead of merging records by their raw DOI string.
    if (!incomingPmid && doiOnlyIdentifier && keys.length === 0) {
      incoming.identityStatus = "unresolved";
      const baseKey = "unresolved:" + (incoming.source ?? "Unknown") + ":" + doiOnlyIdentifier + ":" + incoming.title;
      let uniqueKey = baseKey;
      let suffix = 2;
      while (merged.has(uniqueKey)) uniqueKey = baseKey + ":" + suffix++;
      merged.set(uniqueKey, incoming);
      continue;
    }
    // A DOI-only bridge with no independent identifier is not a publication
    // identity and is discarded. If it has another identifier, retain it only
    // as unresolved audit data; never register its aliases for future merging.
    if (!incomingPmid && keys.some((key) => sharedDoiAliases.has(key))) {
      const hasIndependentAlias = keys.some((key) =>
        !sharedDoiAliases.has(key) && !ambiguousAliases.has(key)
      );
      if (!hasIndependentAlias) continue;
      incoming.identityStatus = "unresolved";
      const baseKey = "unresolved:" + (incoming.source ?? "Unknown") + ":" + keys.join("|") + ":" + incoming.title;
      let uniqueKey = baseKey;
      let suffix = 2;
      while (merged.has(uniqueKey)) uniqueKey = baseKey + ":" + suffix++;
      merged.set(uniqueKey, incoming);
      continue;
    }
    if (
      !incomingPmid &&
      (
        (doiOnlyIdentifier && conflictingDoiAliases.has(doiOnlyIdentifier)) ||
        keys.some((key) => conflictingDoiAliases.has(key)) ||
        (keys.length > 0 && keys.every((key) => ambiguousAliases.has(key)))
      )
    ) {
      incoming.identityStatus = "unresolved";
      const baseKey = "unresolved:" + (incoming.source ?? "Unknown") + ":" + (doiOnlyIdentifier || keys.join("|")) + ":" + incoming.title;
      let uniqueKey = baseKey;
      let suffix = 2;
      while (merged.has(uniqueKey)) uniqueKey = baseKey + ":" + suffix++;
      merged.set(uniqueKey, incoming);
      continue;
    }
    let matches = [...new Set(keys
      .filter((key) => !ambiguousAliases.has(key))
      .map((key) => aliases.get(key))
      .filter((key): key is string => Boolean(key)))];

    // PMID is the primary identity. Even when all secondary identifiers are
    // ambiguous, records carrying the same PMID must update the same canonical
    // publication rather than overwrite it in the result map.
    if (incomingPmid && merged.has(incomingPmid) && !matches.includes(incomingPmid)) {
      matches.push(incomingPmid);
    }

    // A stable PMID can still arrive with conflicting secondary identifiers.
    // Keep the PMID record, but quarantine conflicting DOI/PMCID aliases so a
    // later identifier-only record cannot be attached to the wrong publication.
    if (incomingPmid) {
      for (const match of matches) {
        const existing = merged.get(match);
        if (!existing || existing.pmid !== incomingPmid) continue;
        const existingDoi = normalizedDoi(existing.doi);
        const incomingDoi = normalizedDoi(incoming.doi);
        if (
          isValidNormalizedDoi(existingDoi) &&
          isValidNormalizedDoi(incomingDoi) &&
          existingDoi !== incomingDoi
        ) {
          // Keep the conflicting DOI values out of the canonical publication,
          // but preserve an explicit audit warning so the UI does not hide why.
          existing.metadataConflicts = [...new Set<StudyField>([...(existing.metadataConflicts ?? []), "doi"])];
          incoming.metadataConflicts = [...new Set<StudyField>([...(incoming.metadataConflicts ?? []), "doi"])];
          existing.doi = "";
          incoming.doi = "";
          if (existing.sourceUrl && /^https?:\/\/doi\.org\//i.test(existing.sourceUrl)) existing.sourceUrl = "";
          if (incoming.sourceUrl && /^https?:\/\/doi\.org\//i.test(incoming.sourceUrl)) incoming.sourceUrl = "";
        }
        const existingKeys = [...aliases.entries()]
          .filter(([, owner]) => owner === match)
          .map(([key]) => key);
        for (const prefix of ["doi:", "pmcid:"]) {
          const existingAliases = existingKeys.filter((key) => key.startsWith(prefix));
          const incomingAliases = keys.filter((key) => key.startsWith(prefix));
          if (
            existingAliases.length &&
            incomingAliases.length &&
            !incomingAliases.some((key) => existingAliases.includes(key))
          ) {
            for (const key of [...existingAliases, ...incomingAliases]) {
              ambiguousAliases.add(key);
              aliases.delete(key);
            }
            if (prefix === "doi:") {
              existing.doi = "";
              if (existing.sourceUrl && /^https?:\/\/doi\.org\//i.test(existing.sourceUrl)) {
                existing.sourceUrl = "";
              }
            }
          }
        }
      }
    }

    const matchedPmids = new Set(matches
      .map((match) => merged.get(match)?.pmid ?? "")
      .filter((pmid) => /^[1-9]\d*$/.test(pmid)));
    if (incomingPmid) matchedPmids.add(incomingPmid);

    // Never collapse two already-verified PMID identities through a DOI,
    // PMCID, or a multi-identifier bridge record.
    const hasPmidConflict = matchedPmids.size > 1;
    const conflictingMatches = new Set<string>();
    if (hasPmidConflict) {
      for (const match of matches) conflictingMatches.add(match);
    } else if (incomingPmid) {
      for (const match of matches) {
        const existing = merged.get(match);
        if (existing && /^[1-9]\d*$/.test(existing.pmid) && existing.pmid !== incomingPmid) {
          conflictingMatches.add(match);
        }
      }
    }
    if (hasPmidConflict || conflictingMatches.size) {
      for (const key of keys) {
        const owner = aliases.get(key);
        if (owner && (hasPmidConflict || conflictingMatches.has(owner))) {
          ambiguousAliases.add(key);
          aliases.delete(key);
        }
      }
      matches = matches.filter((match) => !conflictingMatches.has(match));
    }

    let canonicalKey = matches[0] ?? keys[0] ?? incoming.pmid;
    let target = matches.length ? merged.get(canonicalKey) : undefined;

    for (const duplicateKey of matches.slice(1)) {
      const duplicate = merged.get(duplicateKey);
      if (!duplicate || duplicate === target) continue;
      if (target) mergeStudyMetadata(target, duplicate);
      else { target = duplicate; canonicalKey = duplicateKey; }
      for (const [alias, value] of aliases) if (value === duplicateKey) aliases.set(alias, canonicalKey);
      merged.delete(duplicateKey);
    }

    if (target) mergeStudyMetadata(target, incoming);
    else { target = incoming; canonicalKey = keys[0] ?? incoming.pmid; }
    const resolvedTarget: Study = target ?? incoming;

    // Metadata merging must not re-introduce a DOI that was quarantined above.
    // Keep the publication record, but expose no resolver link for an ambiguous DOI.
    const targetDoiKey = normalizedDoi(resolvedTarget.doi);
    const targetPmidDois = /^[1-9]\d*$/.test(resolvedTarget.pmid)
      ? conflictingDoisByPmid.get(resolvedTarget.pmid)
      : undefined;
    if (
      targetDoiKey &&
      (
        ambiguousAliases.has("doi:" + targetDoiKey) ||
        conflictingDoiAliases.has("doi:" + targetDoiKey) ||
        Boolean(targetPmidDois && targetPmidDois.size > 1)
      )
    ) {
      resolvedTarget.doi = "";
      if (resolvedTarget.sourceUrl && /^https?:\/\/doi\.org\//i.test(resolvedTarget.sourceUrl)) {
        resolvedTarget.sourceUrl = "";
      }
    }

    if (/^[1-9]\d*$/.test(resolvedTarget.pmid)) canonicalKey = resolvedTarget.pmid;
    for (const [alias, value] of aliases) if (matches.includes(value)) aliases.set(alias, canonicalKey);
    for (const [key, value] of merged) {
      if (value === resolvedTarget && key !== canonicalKey) merged.delete(key);
    }
    merged.set(canonicalKey, resolvedTarget);
    for (const key of keys) if (!ambiguousAliases.has(key)) aliases.set(key, canonicalKey);
    for (const key of studyIdentityKeys(resolvedTarget)) if (!ambiguousAliases.has(key)) aliases.set(key, canonicalKey);
  }
  // Final order-independent quarantine pass: a later metadata merge must
  // never restore a DOI when any records for this PMID disagree on its value.
  for (const study of merged.values()) {
    if (!/^[1-9]\d*$/.test(study.pmid)) continue;
    const doiValues = conflictingDoisByPmid.get(study.pmid);
    if (doiValues && doiValues.size > 1) {
      // More than one DOI was attributed to this verified PMID. None can be
      // selected as authoritative from this input set, even if the current
      // value happens to match one of the candidates. Quarantine the matching
      // DOI provenance too, and retain a visible field-level review warning.
      study.metadataConflicts = [...new Set<StudyField>([...(study.metadataConflicts ?? []), "doi"])];
      study.doi = "";
      if (study.fieldSources) delete study.fieldSources.doi;
      study.sourceReferences = (study.sourceReferences ?? []).filter((reference) =>
        reference.identifierType !== "doi" || !doiValues.has(normalizedDoi(reference.identifier))
      );
      if (study.abstractSource?.identifierType === "doi" && doiValues.has(normalizedDoi(study.abstractSource.identifier))) {
        delete study.abstractSource;
      }
      if (study.sourceUrl && /^https?:\/\/doi\.org\//i.test(study.sourceUrl)) {
        study.sourceUrl = "";
      }
    }
  }
  for (const study of merged.values()) {
    const id = study.pmid.trim();
    if (!/^PMCID:/i.test(id)) continue;
    const pmcid = normalizedPmcid(id.slice(6));
    const doiValues = conflictingDoisByPmcid.get(pmcid);
    if (doiValues && doiValues.size > 1) {
      // Keep the PMCID-primary publication, but make the DOI disagreement
      // explicit to users and remove any DOI field-level provenance that
      // could otherwise imply that one candidate was selected as authoritative.
      study.metadataConflicts = [...new Set<StudyField>([...(study.metadataConflicts ?? []), "doi"])];
      study.doi = "";
      if (study.fieldSources) delete study.fieldSources.doi;
      study.sourceReferences = (study.sourceReferences ?? []).filter((reference) =>
        reference.identifierType !== "doi" || !doiValues.has(normalizedDoi(reference.identifier))
      );
      if (study.abstractSource?.identifierType === "doi" && doiValues.has(normalizedDoi(study.abstractSource.identifier))) {
        delete study.abstractSource;
      }
      if (study.sourceUrl && /^https?:\/\/doi\.org\//i.test(study.sourceUrl)) {
        study.sourceUrl = "";
      }
    }
  }
  // Validate provenance for every canonical record, including records that
  // never entered a merge path (single-provider and legacy singleton results).
  for (const study of merged.values()) {
    if (!hasMatchingAbstractSource(study)) delete study.abstractSource;
  }
  return [...merged.values()];
}

export async function searchStudies(term: string, start = 0, max = 10, signal?: AbortSignal): Promise<SearchResult> {
  throwIfAborted(signal);
  const pageSize = Math.max(1, Math.min(MAX_UNIFIED_SEARCH_WINDOW, Math.floor(max) || 10));
  const page = Math.floor(Math.max(0, start) / pageSize) + 1;
  const windowLimit = MAX_UNIFIED_SEARCH_WINDOW;
  // Start all provider pipelines together. PubMed still performs its ID lookup
  // before fetching details, but that sequence must not delay the other providers.
  const pubmedPromise = (async () => {
    let used = term;
    let pubmed: { ids: string[]; total: number; fetchedCount: number; rejectedCount: number };
    let pubmedError: string | undefined;
    try {
      pubmed = await esearch(term, 0, windowLimit, signal);
      if (pubmed.total === 0) {
        for (const alt of broaderQueries(term)) {
          await abortableDelay(400, signal);
          try {
            const broader = await esearch(alt, 0, windowLimit, signal);
            if (broader.total > 0) { pubmed = broader; used = alt; break; }
          } catch (error) {
            if (signal?.aborted) throw signal.reason ?? error;
            // A failed optional broadening attempt must not overwrite a successful exact zero-result response.
            break;
          }
        }
      }
    } catch (error) {
      if (signal?.aborted) throw signal.reason ?? error;
      pubmed = { ids: [], total: 0, fetchedCount: 0, rejectedCount: 0 };
      pubmedError = "PubMed search request failed.";
    }

    let pubmedStudies: Study[] = [];
    if (pubmed.ids.length > 0) {
      try {
        pubmedStudies = await fetchPubMedStudies(pubmed.ids, signal);
      } catch (error) {
        if (signal?.aborted) throw signal.reason ?? error;
        pubmedError = error instanceof Error ? error.message : "PubMed details request failed.";
      }
    }
    const missingPubMedDetails = countMissingPubMedDetails(pubmed.ids, pubmedStudies);
    if (pubmed.rejectedCount > 0 && !pubmedError) {
      pubmedError = `PubMed returned ${pubmed.rejectedCount} malformed identifier(s); ${pubmed.ids.length} valid identifier(s) were retained.`;
    }
    if (missingPubMedDetails > 0) {
      const detailWarning = `PubMed returned details for ${pubmedStudies.length} of ${new Set(pubmed.ids).size} requested records; ${missingPubMedDetails} record(s) were unavailable.`;
      pubmedError = pubmedError ? `${pubmedError} ${detailWarning}` : detailWarning;
    }
    return { pubmed, pubmedStudies, pubmedError, missingPubMedDetails, used };
  })();

  let europePmcError: string | undefined;
  let openAlexError: string | undefined;
  let crossrefSearchError: string | undefined;
  const [pubmedResult, europeResult, openAlexResult, crossrefResult] = await Promise.all([
    pubmedPromise,
    searchEuropePmc(term, 0, windowLimit, signal).catch((error) => { if (signal?.aborted) throw signal.reason ?? error; europePmcError = error instanceof Error ? error.message : "Europe PMC request failed."; return null; }),
    searchOpenAlex(term, 0, windowLimit, signal).catch((error) => { if (signal?.aborted) throw signal.reason ?? error; openAlexError = error instanceof Error ? error.message : "OpenAlex request failed."; return null; }),
    searchCrossref(term, 0, windowLimit, signal).catch((error) => { if (signal?.aborted) throw signal.reason ?? error; crossrefSearchError = error instanceof Error ? error.message : "Crossref request failed."; return null; }),
  ]);
  const { pubmed, pubmedStudies, pubmedError, missingPubMedDetails, used } = pubmedResult;
  throwIfAborted(signal);
  const sourceWindows = [
    pubmedStudies,
    europeResult?.studies ?? [],
    openAlexResult?.studies ?? [],
    crossrefResult?.studies ?? [],
  ];
  const sourceWindowMayHaveMore = Boolean(
    providerHasMoreResults(pubmed.total, pubmed.fetchedCount)
    || (europeResult && providerHasMoreResults(europeResult.total, europeResult.fetchedRecords))
    || (openAlexResult && providerHasMoreResults(openAlexResult.total, openAlexResult.fetchedRecords))
    || (crossrefResult && providerHasMoreResults(crossrefResult.total, crossrefResult.fetchedRecords)),
  );
  const pageResult = paginateUnifiedStudyWindow(
    sourceWindows,
    page,
    pageSize,
    windowLimit,
    sourceWindowMayHaveMore,
  );
  const studies = pageResult.studies;
  const crossref = await enrichFromCrossref(studies, signal);
  throwIfAborted(signal);
  return {
    total: pageResult.uniqueCount,
    uniqueCount: pageResult.uniqueCount,
    page: pageResult.page,
    pageSize: pageResult.pageSize,
    hasNextPage: pageResult.hasNextPage,
    windowTruncated: pageResult.windowTruncated,
    studies,
    usedTerm: used,
    broadened: used !== term,
    pubmedTotal: pubmed.total,
    europePmcTotal: europeResult?.total ?? 0,
    openAlexTotal: openAlexResult?.total ?? 0,
    crossrefTotal: crossrefResult?.total ?? 0,
    sourceStatus: {
      // A failed PubMed detail fetch after a successful ID search is partial availability,
      // not a total provider outage. A failed ID search remains an error.
      pubmed: pubmedError ? (pubmed.ids.length > 0 || pubmed.rejectedCount > 0 ? "partial" : "error") : getProviderResponseStatus(true, pubmed.ids.length, pubmedStudies.length, pubmed.total, windowLimit),
      europePmc: getProviderResponseStatus(Boolean(europeResult), europeResult?.fetchedRecords ?? 0, europeResult?.studies.length ?? 0, europeResult?.total ?? 0, windowLimit),
      openAlex: getProviderResponseStatus(Boolean(openAlexResult), openAlexResult?.fetchedRecords ?? 0, openAlexResult?.studies.length ?? 0, openAlexResult?.total ?? 0, 25),
      crossrefSearch: getProviderResponseStatus(Boolean(crossrefResult), crossrefResult?.fetchedRecords ?? 0, crossrefResult?.studies.length ?? 0, crossrefResult?.total ?? 0, 50),
      crossref: getCrossrefEnrichmentStatus(crossref.success, crossref.attempted, crossref.totalCandidates),
    },
    sourceErrors: {
      ...(pubmedError ? { pubmed: pubmedError } : {}),
      ...(europePmcError ? { europePmc: europePmcError } : {}),
      ...(openAlexError ? { openAlex: openAlexError } : {}),
      ...(crossrefSearchError ? { crossrefSearch: crossrefSearchError } : {}),
    },
    sourceDiagnostics: {
      pubmed: { fetchedIds: pubmed.fetchedCount, requestedIds: new Set(pubmed.ids).size, rejectedIds: pubmed.rejectedCount, returnedDetails: new Set(pubmed.ids).size - missingPubMedDetails, missingDetails: missingPubMedDetails },
      europePmc: { fetchedRecords: europeResult?.fetchedRecords ?? 0, acceptedRecords: europeResult?.studies.length ?? 0, rejectedRecords: europeResult?.rejectedRecords ?? 0 },
      openAlex: {
        fetchedRecords: openAlexResult?.fetchedRecords ?? 0,
        acceptedRecords: openAlexResult?.studies.length ?? 0,
        rejectedRecords: openAlexResult?.rejectedRecords ?? 0,
        ...(openAlexResult?.identityDiagnostics ? { identityDiagnostics: openAlexResult.identityDiagnostics } : {}),
      },
      crossrefSearch: { fetchedRecords: crossrefResult?.fetchedRecords ?? 0, acceptedRecords: crossrefResult?.studies.length ?? 0, rejectedRecords: crossrefResult?.rejectedRecords ?? 0 },
    },
  };
}

// Backwards-compatible alias for existing internal consumers.
export const searchPubMed = searchStudies;

export function fetchStudies(ids: string[]): Promise<Study[]> { return fetchPubMedStudies(ids); }

function vancouverAuthor(author: string): string {
  const separator = author.indexOf(",");
  if (separator < 0) return author;
  const family = author.slice(0, separator).trim();
  const given = author.slice(separator + 1).trim();
  if (!family || !given) return author;
  const initials = given.split(/\s+/).map((part) =>
    part.split("-").map((segment) => segment[0] ?? "").join("")
  ).join("");
  return initials ? `${family} ${initials}` : family;
}

export function vancouver(s: Study): string {
  const conflicts = new Set(s.metadataConflicts ?? []);
  const authors = conflicts.has("authors") ? [] : s.authors.map(vancouverAuthor);
  const au = authors.length > 6 ? `${authors.slice(0, 6).join(", ")}, et al.` : authors.join(", ");
  const title = conflicts.has("title") ? "" : s.title.replace(/\.$/, "");
  const journal = conflicts.has("journal") || conflicts.has("journalFull") ? "" : s.journal.replace(/\.$/, "");
  const year = conflicts.has("year") ? "" : s.year;
  let publication = [journal, year].filter(Boolean).join(". ");
  if (!conflicts.has("volume") && s.volume) publication += `;${s.volume}`;
  if (!conflicts.has("issue") && s.issue) publication += `(${s.issue})`;
  if (!conflicts.has("pages") && s.pages) publication += `:${s.pages}`;
  const sourceId = s.identityStatus !== "unresolved" && /^[1-9]\d*$/.test(s.pmid) ? `PMID: ${s.pmid}.` : s.pmid ? `Source ID: ${s.pmid}.` : "";
  const verifiedDoi = !conflicts.has("doi") && verifiedStudyDoiUrl(s) ? `doi:${normalizedDoi(s.doi)}.` : "";
  const identityWarning = s.identityStatus === "unresolved" ? "[IDENTITY UNRESOLVED — VERIFY BEFORE CITATION]" : "";
  return [...(au ? [au + "."] : []), ...(title ? [title + "."] : []), ...(publication ? [publication + "."] : []), verifiedDoi, sourceId, identityWarning].filter(Boolean).join(" ");
}
