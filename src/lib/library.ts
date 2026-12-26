import { useSyncExternalStore } from "react";
import { supabase } from "@/integrations/supabase/client";
import { normalizePubMedEditorialMetadata, verifiedSourceRecordUrl, verifiedStudyDoiUrl, type Study, type StudyField } from "./pubmed";

const listeners = new Set<() => void>();
let cache: Study[] = [];
let loaded = false;
let loadError: string | null = null;
let loading: Promise<void> | null = null;
let loadVersion = 0;
const EMPTY: Study[] = [];

const savedMutationQueues = new Map<string, Promise<void>>();

async function withSavedMutationLock<T>(key: string, operation: () => Promise<T>): Promise<T> {
  const lockName = `medresearch:saved-reference:${key}`;
  if (typeof navigator !== "undefined" && navigator.locks?.request) {
    return navigator.locks.request(lockName, { mode: "exclusive" }, operation);
  }
  const previous = savedMutationQueues.get(lockName) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const tail = previous.catch(() => undefined).then(() => gate);
  savedMutationQueues.set(lockName, tail);
  await previous.catch(() => undefined);
  try {
    return await operation();
  } finally {
    release();
    if (savedMutationQueues.get(lockName) === tail) savedMutationQueues.delete(lockName);
  }
}

function emit() { listeners.forEach((listener) => listener()); }
let authSubscription: { unsubscribe: () => void } | null = null;
function handleAuthStateChange(event: string, session: { user?: { id: string } } | null) {
  if (event === "SIGNED_OUT" || event === "SIGNED_IN" || event === "USER_UPDATED") {
    loadVersion++;
    cache = [];
    loadError = null;
    loaded = false;
    loading = null;
    emit();
    if (session?.user) {
      void Promise.resolve().then(() => ensureLoaded());
    } else if (event === "SIGNED_OUT") {
      // Resolve the signed-out state immediately; do not leave Saved References
      // waiting for a load request that cannot run without an authenticated user.
      loaded = true;
      emit();
    }
  }
}
function subscribeToAuthChanges() {
  // Keep this module-level listener alive for the app session. Otherwise an
  // auth change while Saved References is unmounted could leave a stale cache
  // visible when the route mounts again.
  if (!authSubscription) {
    const { data } = supabase.auth.onAuthStateChange(handleAuthStateChange);
    authSubscription = data.subscription;
  }
  return () => {};
}
type SavedStudyRow = { pmid: string | null; title: string; authors: string | null; journal: string | null; publication_year: string | null; abstract: string | null; notes: string | null; url?: string | null };

function normalizeStableStudyIdentifier(value: string): string | null {
  const id = value.trim();
  if (/^[1-9]\d*$/.test(id)) return id;
  const pmcid = id.match(/^PMCID:(PMC[1-9]\d*)$/i);
  if (pmcid?.[1]) return `PMCID:${pmcid[1].toUpperCase()}`;
  const doi = id.match(/^DOI:(10\.\d{4,9}\/\S+)$/i);
  if (doi?.[1]) return `DOI:${doi[1].toLowerCase()}`;
  const openAlex = id.match(/^OPENALEX:(W[1-9]\d*)$/i);
  if (openAlex?.[1]) return `OPENALEX:${openAlex[1].toUpperCase()}`;
  const europePmc = id.match(/^EUROPEPMC:([A-Z0-9_-]+):([A-Z0-9._:-]+)$/i);
  if (europePmc?.[1] && europePmc[2]) {
    return `EUROPEPMC:${europePmc[1].toUpperCase()}:${europePmc[2]}`;
  }
  return null;
}

function isStableStudyIdentifier(value: string): boolean {
  return normalizeStableStudyIdentifier(value) !== null;
}

function isStudyRecord(value: unknown): value is Study {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  const strings = ["pmid", "title", "journal", "journalFull", "year", "volume", "issue", "pages", "doi"];
  if (strings.some((key) => typeof record[key] !== "string")) return false;
  if (record["pmid"] !== "" && !isStableStudyIdentifier(record["pmid"] as string)) return false;
  if (!Array.isArray(record["authors"]) || !record["authors"].every((item) => typeof item === "string")) return false;
  if (!Array.isArray(record["pubTypes"]) || !record["pubTypes"].every((item) => typeof item === "string")) return false;
  if (!Array.isArray(record["abstract"]) || !record["abstract"].every((item) =>
    item && typeof item === "object" && typeof item.label === "string" && typeof item.text === "string")) return false;
  if (record["source"] !== undefined && !["PubMed", "Europe PMC", "OpenAlex", "Crossref"].includes(String(record["source"]))) return false;
  if (record["sourceUrl"] !== undefined && typeof record["sourceUrl"] !== "string") return false;
  const providers = ["PubMed", "Europe PMC", "OpenAlex", "Crossref"];
  if (record["metadataSources"] !== undefined
    && (!Array.isArray(record["metadataSources"]) || !record["metadataSources"].every((item) => providers.includes(String(item))))) return false;
  const identifierTypes = ["pmid", "pmcid", "doi", "openalex", "europepmc"];
  const isSourceReference = (item: unknown): boolean => {
    if (!item || typeof item !== "object") return false;
    const reference = item as Record<string, unknown>;
    return providers.includes(String(reference["provider"]))
      && identifierTypes.includes(String(reference["identifierType"]))
      && typeof reference["identifier"] === "string"
      && reference["identifier"].trim().length > 0
      && (reference["recordUrl"] === undefined || typeof reference["recordUrl"] === "string");
  };
  if (record["sourceReferences"] !== undefined
    && (!Array.isArray(record["sourceReferences"]) || !record["sourceReferences"].every(isSourceReference))) return false;
  if (record["abstractSource"] !== undefined && !isSourceReference(record["abstractSource"])) return false;
  if (record["abstractSource"] !== undefined
    && !verifiedSourceRecordUrl(record["abstractSource"] as Study["abstractSource"])) return false;
  if (record["abstractSource"] !== undefined
    && !(record["abstract"] as Array<{ text: string }>).some((part) => part.text.trim().length > 0)) return false;
  if (record["abstractSource"] !== undefined) {
    const abstractSource = record["abstractSource"] as Record<string, unknown>;
    const hasMatchingSourceReference = Array.isArray(record["sourceReferences"])
      && record["sourceReferences"].some((item) => {
        if (!item || typeof item !== "object") return false;
        const reference = item as Record<string, unknown>;
        return reference["provider"] === abstractSource["provider"]
          && reference["identifierType"] === abstractSource["identifierType"]
          && reference["identifier"] === abstractSource["identifier"]
          && reference["recordUrl"] === abstractSource["recordUrl"];
      });
    if (!hasMatchingSourceReference) return false;
  }
  if (record["identityStatus"] !== undefined && record["identityStatus"] !== "unresolved") return false;
  return true;
}

function recoverStableIdentifier(pmid: string | null | undefined, doi: string, sourceUrl: string, allowDoiUrl = true): string {
  const storedIdentifier = pmid?.trim() ?? "";
  const normalizedDoi = doi.trim().replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "").replace(/^doi:/i, "");
  const hasValidDoi = /^10\.\d{4,9}\/\S+$/i.test(normalizedDoi);
  if (storedIdentifier) {
    if (/^DOI:/i.test(storedIdentifier)) {
      const storedDoi = storedIdentifier.replace(/^DOI:/i, "");
      if (!hasValidDoi || storedDoi.toLowerCase() !== normalizedDoi.toLowerCase()) return "";
      return "DOI:" + normalizedDoi;
    }
    if (isStableStudyIdentifier(storedIdentifier)) return storedIdentifier;
  }
  if (hasValidDoi) return "DOI:" + normalizedDoi;
  try {
    const url = new URL(sourceUrl);
    if (url.protocol !== "https:" || url.username || url.password || url.port || url.search || url.hash) return "";
    const host = url.hostname.toLowerCase();
    const pubmedMatch = url.pathname.match(/^\/([1-9]\d*)\/?$/);
    if (host === "pubmed.ncbi.nlm.nih.gov" && pubmedMatch) {
      const candidate = pubmedMatch[1] ?? "";
      return isStableStudyIdentifier(candidate) ? candidate : "";
    }
    const pmcMatch = url.pathname.match(/^\/(?:pmc\/)?articles\/(PMC[1-9]\d*)\/?$/i);
    if (["ncbi.nlm.nih.gov", "www.ncbi.nlm.nih.gov", "pmc.ncbi.nlm.nih.gov"].includes(host) && pmcMatch) {
      const candidate = "PMCID:" + (pmcMatch[1] ?? "").toUpperCase();
      return isStableStudyIdentifier(candidate) ? candidate : "";
    }
    const doiMatch = host === "doi.org" || host === "dx.doi.org"
      ? url.pathname.replace(/^\/+|\/+$/g, "")
      : "";
    if (doiMatch && allowDoiUrl) {
      let decodedDoi = "";
      try { decodedDoi = decodeURIComponent(doiMatch); } catch { decodedDoi = ""; }
      if (/^10\.\d{4,9}\/\S+$/i.test(decodedDoi)) return "DOI:" + decodedDoi;
    }
  } catch { /* Invalid or relative URLs cannot establish an identifier. */ }
  return "";
}

function sanitizeSavedProvenance(study: Study): Study {
  const knownFlags = new Set(["retracted", "retraction_notice", "has_expression_of_concern", "expression_of_concern_notice", "has_correction", "correction_notice", "republished_version_requires_review"]);
  const explicitFlags = Array.isArray(study.editorialFlags)
    ? study.editorialFlags.filter((flag): flag is NonNullable<Study["editorialFlags"]>[number] => typeof flag === "string" && knownFlags.has(flag))
    : [];
  const normalizedEditorial = normalizePubMedEditorialMetadata([], Array.isArray(study.editorialRelations)
    ? study.editorialRelations.filter((relation) =>
      relation && typeof relation === "object"
      && typeof relation.type === "string"
      && (relation.relatedPmid === undefined || typeof relation.relatedPmid === "string")
      && (relation.sourceText === undefined || typeof relation.sourceText === "string")
    )
    : []);
  const editorialFlags = [...new Set([...explicitFlags, ...normalizedEditorial.editorialFlags])];
  const hasVerifiedDoi = Boolean(verifiedStudyDoiUrl(study));
  const allowedFields: StudyField[] = ["title", "authors", "journal", "journalFull", "year", "volume", "issue", "pages", "doi", "pubTypes"];
  const metadataConflicts = Array.isArray(study.metadataConflicts)
    ? [...new Set(study.metadataConflicts.filter((field): field is StudyField =>
      typeof field === "string" && allowedFields.includes(field as StudyField)
    ))]
    : [];
  const doiConflicted = metadataConflicts.includes("doi");
  const sourceReferences = (study.sourceReferences ?? []).filter((reference) =>
    !(doiConflicted && reference.identifierType === "doi")
    && (Boolean(verifiedSourceRecordUrl(reference))
      || (hasVerifiedDoi && reference.identifierType === "doi"
        && reference.identifier.trim().toLowerCase() === study.doi.trim().toLowerCase()))
  );
  const identityUnresolved = study.identityStatus === "unresolved";
  const abstractSource = !identityUnresolved
    && study.abstractSource
    && sourceReferences.some((reference) =>
      reference.provider === study.abstractSource?.provider
      && reference.identifierType === study.abstractSource?.identifierType
      && reference.identifier === study.abstractSource?.identifier
      && reference.recordUrl === study.abstractSource?.recordUrl
    )
    && study.abstract.some((part) => part.text.trim())
    ? study.abstractSource
    : undefined;
  const fieldSources = Object.fromEntries(
    Object.entries(study.fieldSources ?? {}).filter(([field, reference]) =>
      !identityUnresolved
      && allowedFields.includes(field as StudyField)
      && !metadataConflicts.includes(field as StudyField)
      && Boolean(reference && verifiedSourceRecordUrl(reference))
      && sourceReferences.some((candidate) =>
        candidate.provider === reference?.provider
        && candidate.identifierType === reference?.identifierType
        && candidate.identifier === reference?.identifier
        && candidate.recordUrl === reference?.recordUrl
      )
      && (Array.isArray(study[field as StudyField])
        ? (study[field as StudyField] as string[]).length > 0
        : typeof study[field as StudyField] === "string" && Boolean((study[field as StudyField] as string).trim()))
    )
  ) as NonNullable<Study["fieldSources"]>;
  const { sourceReferences: _savedReferences, abstractSource: _savedAbstractSource, fieldSources: _savedFieldSources, ...base } = study;
  const verifiedIndependentSourceUrl = sourceReferences.find((reference) =>
    reference.identifierType !== "doi" && Boolean(verifiedSourceRecordUrl(reference))
  )?.recordUrl;
  const sourceUrl = identityUnresolved
    ? ""
    : doiConflicted && /^https?:\/\/(?:dx\.)?doi\.org\//i.test(study.sourceUrl ?? "")
      ? verifiedIndependentSourceUrl ?? ""
      : study.sourceUrl;
  return {
    ...base,
    // Saved payloads are historical snapshots, never proof of current PubMed editorial status.
    editorialStatusChecked: false,
    ...(editorialFlags.length ? { editorialFlags } : {}),
    ...(normalizedEditorial.editorialRelations.length ? { editorialRelations: normalizedEditorial.editorialRelations } : {}),
    ...(sourceUrl !== undefined ? { sourceUrl } : {}),
    doi: hasVerifiedDoi ? study.doi : "",
    ...(sourceReferences.length ? { sourceReferences } : {}),
    ...(abstractSource ? { abstractSource } : {}),
    ...(Object.keys(fieldSources).length ? { fieldSources } : {}),
    ...(metadataConflicts.length ? { metadataConflicts } : {}),
  };
}

export function decodeStudy(row: SavedStudyRow): Study {
  const sourceUrl = row.url ?? "";
  const hasStoredStudyPayload = row.notes?.startsWith("MEDRESEARCH_STUDY_JSON:") ?? false;
  if (hasStoredStudyPayload) {
    try {
      const parsed: unknown = JSON.parse((row.notes ?? "").slice("MEDRESEARCH_STUDY_JSON:".length));
      if (isStudyRecord(parsed)) {
        const verifiedDoi = verifiedStudyDoiUrl(parsed) ? parsed.doi : "";
        // Keep a syntactically stable source ID for unresolved records so they
        // remain reviewable; this does not verify the DOI or its study identity.
        const recoveredPmid = parsed.identityStatus === "unresolved"
          ? normalizeStableStudyIdentifier(parsed.pmid) ?? ""
          : recoverStableIdentifier(parsed.pmid, verifiedDoi, parsed.sourceUrl ?? sourceUrl, !parsed.metadataConflicts?.includes("doi"));
        if (recoveredPmid) return sanitizeSavedProvenance({ ...parsed, pmid: recoveredPmid });
      }
    } catch { /* fall back to the database columns below */ }
  }
  let doi = "";
  try {
    const parsedUrl = new URL(sourceUrl);
    if (
      parsedUrl.protocol === "https:"
      && ["doi.org", "dx.doi.org"].includes(parsedUrl.hostname.toLowerCase())
      && !parsedUrl.username && !parsedUrl.password && !parsedUrl.port
      && !parsedUrl.search && !parsedUrl.hash
      && !hasStoredStudyPayload
    ) {
      const encodedDoi = parsedUrl.pathname.replace(/^\/+|\/+$/g, "");
      let decodedDoi = "";
      try { decodedDoi = decodeURIComponent(encodedDoi); } catch { decodedDoi = ""; }
      if (/^10\.\d{4,9}\/\S+$/i.test(decodedDoi)) doi = decodedDoi;
    }
  } catch { /* Keep DOI empty when the stored source URL is not a valid DOI URL. */ }
  return {
    pmid: recoverStableIdentifier(row.pmid, doi, sourceUrl, !hasStoredStudyPayload), title: row.title, authors: row.authors ? row.authors.split("; ").filter(Boolean) : [],
    journal: row.journal ?? "", journalFull: row.journal ?? "", year: row.publication_year ?? "",
    volume: "", issue: "", pages: "", doi, abstract: row.abstract ? [{ label: "", text: row.abstract }] : [], pubTypes: [], editorialStatusChecked: false,
    ...(sourceUrl ? { sourceUrl } : {}),
  };
}
async function loadSaved() {
  const version = ++loadVersion;
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError) {
    // Supabase reports a missing local session as AuthSessionMissingError.
    // After sign-out this is an unauthenticated state, not a network failure.
    if (authError.name === "AuthSessionMissingError") {
      if (version !== loadVersion) return;
      cache = [];
      loadError = null;
      loaded = true;
      emit();
      return;
    }
    throw authError;
  }
  if (version !== loadVersion) return;
  if (!auth.user || auth.user.is_anonymous) { cache = []; loadError = null; loaded = true; emit(); return; }
  const { data, error } = await supabase.from("saved_studies").select("*").eq("user_id", auth.user.id).order("created_at", { ascending: false });
  if (error) throw error;
  // A slower response from a previous account must never overwrite the current account cache.
  if (version !== loadVersion) return;
  const { data: currentAuth, error: currentAuthError } = await supabase.auth.getUser();
  if (currentAuthError) {
    if (currentAuthError.name === "AuthSessionMissingError") {
      if (version !== loadVersion) return;
      cache = [];
      loadError = null;
      loaded = true;
      emit();
      return;
    }
    throw currentAuthError;
  }
  if (version !== loadVersion || currentAuth.user?.id !== auth.user.id) return;
  cache = (data ?? []).map(decodeStudy).filter((study) => study.pmid);
  loadError = null;
  loaded = true;
  emit();
}
export function retrySavedLoad() {
  if (loaded) return Promise.resolve();
  loadError = null;
  emit();
  return ensureLoaded();
}

function ensureLoaded() {
  if (!loaded && !loading) {
    const request = loadSaved()
      .catch((error) => {
        // Ignore failures from requests invalidated by sign-out or account switching.
        if (loading !== request) return;
        loadError = "Could not load saved references. Please check your connection and retry.";
        console.error("[MedResearch] Could not load saved studies:", error);
        emit();
      })
      .finally(() => {
        // An older request must not clear a newer account's in-flight load.
        if (loading === request) loading = null;
      });
    loading = request;
  }
  return loading ?? Promise.resolve();
}
export function useSavedLoaded() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      void ensureLoaded();
      const unsubscribeAuth = subscribeToAuthChanges();
      return () => { listeners.delete(listener); unsubscribeAuth(); };
    },
    () => loaded,
    () => false,
  );
}

export function useSavedStatus() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      void ensureLoaded();
      const unsubscribeAuth = subscribeToAuthChanges();
      return () => { listeners.delete(listener); unsubscribeAuth(); };
    },
    () => loadError,
    () => null,
  );
}

export function useSaved() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      void ensureLoaded();
      const unsubscribeAuth = subscribeToAuthChanges();
      return () => { listeners.delete(listener); unsubscribeAuth(); };
    },
    () => loaded ? cache : EMPTY,
    () => EMPTY,
  );
}
async function toggleSavedUnlocked(study: Study, expectedUserId: string) {
  const normalizedPmid = normalizeStableStudyIdentifier(study.pmid);
  if (!normalizedPmid) {
    throw new Error("This study does not have a valid stable source identifier and cannot be saved.");
  }
  study = { ...study, pmid: normalizedPmid };
  if (study.identityStatus === "unresolved") {
    throw new Error("This source record has an unresolved identity conflict and cannot be saved as a verified study.");
  }
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError) throw authError;
  if (!auth.user || auth.user.is_anonymous) throw new Error("Sign in with a registered account to save references.");
  if (auth.user.id !== expectedUserId) throw new Error("Your account changed before this save completed. Please retry.");
  const { data: existing, error: findError } = await supabase.from("saved_studies").select("id").eq("user_id", auth.user.id).eq("pmid", study.pmid).maybeSingle();
  if (findError) throw findError;
  if (existing) {
    const { error } = await supabase.from("saved_studies").delete().eq("id", existing.id).eq("user_id", auth.user.id);
    if (error) throw error;
    const { data: currentAuth, error: currentAuthError } = await supabase.auth.getUser();
    if (currentAuthError) throw currentAuthError;
    if (currentAuth.user?.id !== auth.user.id) { void ensureLoaded(); return; }
    // Invalidate any older in-flight read before it can restore the deleted row.
    loadVersion++;
    cache = cache.filter((item) => item.pmid !== study.pmid);
  } else {
    const savedStudy = sanitizeSavedProvenance(study);
    const conflicts = new Set(savedStudy.metadataConflicts ?? []);
    // Legacy columns are a fallback when the structured payload cannot be read.
    // Never place disputed bibliographic values there, where fallback decoding
    // would otherwise lose their conflict flags and make them look authoritative.
    const { error } = await supabase.from("saved_studies").insert({
      user_id: auth.user.id, pmid: study.pmid,
      title: conflicts.has("title") ? "" : study.title,
      authors: conflicts.has("authors") ? "" : study.authors.join("; "),
      journal: conflicts.has("journal") || conflicts.has("journalFull") ? "" : study.journalFull || study.journal,
      publication_year: conflicts.has("year") ? "" : study.year,
      abstract: study.abstract.map((part) => part.text).join("\n\n"),
      url: savedStudy.sourceUrl || (/^\d+$/.test(study.pmid) ? `https://pubmed.ncbi.nlm.nih.gov/${study.pmid}/` : savedStudy.doi ? `https://doi.org/${encodeURIComponent(savedStudy.doi)}` : ""),
      notes: "MEDRESEARCH_STUDY_JSON:" + JSON.stringify(savedStudy),
    });
    if (error && error.code === "23505") {
      // Another tab may have saved this same identifier concurrently.
      const { data: currentAuth, error: currentAuthError } = await supabase.auth.getUser();
      if (currentAuthError) throw currentAuthError;
      if (currentAuth.user?.id === auth.user.id) await loadSaved();
      return;
    }
    if (error) throw error;
    const { data: currentAuth, error: currentAuthError } = await supabase.auth.getUser();
    if (currentAuthError) throw currentAuthError;
    if (currentAuth.user?.id !== auth.user.id) { void ensureLoaded(); return; }
    // Invalidate any older in-flight read before it can overwrite this successful save.
    loadVersion++;
    cache = [savedStudy, ...cache.filter((item) => item.pmid !== study.pmid)];
  }
  loaded = true;
  emit();
}
async function removeSavedUnlocked(pmid: string, expectedUserId: string) {
  const normalizedPmid = normalizeStableStudyIdentifier(pmid);
  if (!normalizedPmid) throw new Error("This study does not have a valid stable source identifier and cannot be removed.");
  pmid = normalizedPmid;
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError) throw authError;
  if (!auth.user || auth.user.is_anonymous) throw new Error("Sign in with a registered account to manage saved references.");
  if (auth.user.id !== expectedUserId) throw new Error("Your account changed before this removal completed. Please retry.");
  const { error } = await supabase.from("saved_studies").delete().eq("user_id", auth.user.id).eq("pmid", pmid);
  if (error) throw error;
  const { data: currentAuth, error: currentAuthError } = await supabase.auth.getUser();
  if (currentAuthError) throw currentAuthError;
  if (currentAuth.user?.id !== auth.user.id) { void ensureLoaded(); return; }
  // Invalidate any older in-flight read before it can restore the deleted row.
  loadVersion++;
  cache = cache.filter((item) => item.pmid !== pmid);
  loaded = true;
  emit();
}

export async function toggleSaved(study: Study) {
  const normalizedPmid = normalizeStableStudyIdentifier(study.pmid);
  if (!normalizedPmid) {
    throw new Error("This study does not have a valid stable source identifier and cannot be saved.");
  }
  study = { ...study, pmid: normalizedPmid };
  if (study.identityStatus === "unresolved") {
    throw new Error("This source record has an unresolved identity conflict and cannot be saved as a verified study.");
  }
  const { data: auth, error } = await supabase.auth.getUser();
  if (error) throw error;
  if (!auth.user) throw new Error("Sign in to save references to your account.");
  return withSavedMutationLock(`${auth.user.id}:${normalizedPmid}`, async () => {
    const { data: currentAuth, error: currentAuthError } = await supabase.auth.getUser();
    if (currentAuthError) throw currentAuthError;
    if (currentAuth.user?.id !== auth.user.id) throw new Error("Your account changed before this save completed. Please retry.");
    return toggleSavedUnlocked(study, auth.user.id);
  });
}

export async function removeSaved(pmid: string) {
  const normalizedPmid = normalizeStableStudyIdentifier(pmid);
  if (!normalizedPmid) throw new Error("This study does not have a valid stable source identifier and cannot be removed.");
  pmid = normalizedPmid;
  const { data: auth, error } = await supabase.auth.getUser();
  if (error) throw error;
  if (!auth.user) throw new Error("Sign in to manage saved references.");
  return withSavedMutationLock(`${auth.user.id}:${normalizedPmid}`, async () => {
    const { data: currentAuth, error: currentAuthError } = await supabase.auth.getUser();
    if (currentAuthError) throw currentAuthError;
    if (currentAuth.user?.id !== auth.user.id) throw new Error("Your account changed before this removal completed. Please retry.");
    return removeSavedUnlocked(pmid, auth.user.id);
  });
}
