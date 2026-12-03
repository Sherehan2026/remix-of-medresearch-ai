import { useSyncExternalStore } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { Study } from "./pubmed";
import { studyIdentity } from "./study-identity";

const listeners = new Set<() => void>();
let cache: Study[] = [];
let loaded = false;
let loading: Promise<void> | null = null;
let loadGeneration = 0;
const EMPTY: Study[] = [];
function emit() { listeners.forEach((listener) => listener()); }

async function fetchAllSavedRows(userId: string) {
  const pageSize = 500;
  const rows: Awaited<ReturnType<typeof fetchSavedRowsPage>> = [];
  for (let offset = 0; ; offset += pageSize) {
    const page = await fetchSavedRowsPage(userId, offset, pageSize);
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
}
async function fetchSavedRowsPage(userId: string, offset: number, pageSize: number) {
  const { data, error } = await supabase.from("saved_studies").select("*")
    .eq("user_id", userId).order("created_at", { ascending: false })
    .range(offset, offset + pageSize - 1);
  if (error) throw error;
  return data ?? [];
}

function decodeStudy(row: { pmid: string | null; title: string; authors: string | null; journal: string | null; publication_year: string | null; abstract: string | null; url?: string | null; notes: string | null }): Study {
  if (row.notes?.startsWith("MEDRESEARCH_STUDY_JSON:")) {
    try { return JSON.parse(row.notes.slice("MEDRESEARCH_STUDY_JSON:".length)) as Study; } catch { /* use columns below */ }
  }
  return {
    pmid: row.pmid ?? "", title: row.title, authors: row.authors ? row.authors.split("; ").filter(Boolean) : [],
    journal: row.journal ?? "", journalFull: row.journal ?? "", year: row.publication_year ?? "",
    volume: "", issue: "", pages: "", doi: "", abstract: row.abstract ? [{ label: "", text: row.abstract }] : [], pubTypes: [],
    source: row.pmid ? "PubMed" : "Unknown", sourceId: row.pmid ?? "", url: row.url ?? "",
  };
}
async function loadSaved() {
  const generation = loadGeneration;
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) {
    if (generation !== loadGeneration) return;
    cache = []; loaded = true; emit(); return;
  }
  const userId = auth.user.id;
  const data = await fetchAllSavedRows(userId);

  // A sign-out or account switch may happen while the database request is in flight.
  // Never publish one account's result into another account's in-memory cache.
  const { data: currentAuth } = await supabase.auth.getUser();
  if (generation !== loadGeneration || currentAuth.user?.id !== userId) return;

  cache = (data ?? []).map(decodeStudy).filter((study) => Boolean(study.pmid || study.doi || study.sourceId));
  loaded = true; emit();
}
function ensureLoaded() {
  if (!loaded && !loading) loading = loadSaved().catch((error) => { console.error("[MedResearch] Could not load saved studies:", error); }).finally(() => { loading = null; });
  return loading ?? Promise.resolve();
}
export function useSaved() {
  return useSyncExternalStore((listener) => {
    listeners.add(listener); void ensureLoaded();
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT" || event === "SIGNED_IN" || event === "USER_UPDATED") {
        loadGeneration += 1;
        cache = []; loaded = false; loading = null; emit();
        if (session?.user) void Promise.resolve().then(() => ensureLoaded());
      }
    });
    return () => { listeners.delete(listener); data.subscription.unsubscribe(); };
  }, () => loaded ? cache : EMPTY, () => EMPTY);
}
export async function toggleSaved(study: Study) {
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError) throw authError;
  if (!auth.user) throw new Error("Sign in to save references to your account.");
  const identity = studyIdentity(study);
  if (identity.endsWith(":")) throw new Error("This record has no verifiable source identifier and cannot be saved.");
  const rows = await fetchAllSavedRows(auth.user.id);
  const existing = (rows ?? []).find((row) => {
    if (row.notes?.startsWith("MEDRESEARCH_STUDY_JSON:")) {
      try { return studyIdentity(JSON.parse(row.notes.slice("MEDRESEARCH_STUDY_JSON:".length)) as Study) === identity; } catch { /* fall through */ }
    }
    return study.pmid ? row.pmid === study.pmid : false;
  });
  if (existing) {
    const { error } = await supabase.from("saved_studies").delete().eq("id", existing.id).eq("user_id", auth.user.id);
    if (error) throw error;
    cache = cache.filter((item) => studyIdentity(item) !== identity);
  } else {
    const { error } = await supabase.from("saved_studies").insert({
      user_id: auth.user.id, pmid: study.pmid || null, title: study.title,
      authors: study.authors.join("; "), journal: study.journalFull || study.journal,
      publication_year: study.year, abstract: study.abstract.map((part) => part.text).join("\n\n"),
      url: study.url || (study.pmid ? `https://pubmed.ncbi.nlm.nih.gov/${study.pmid}/` : study.doi ? `https://doi.org/${study.doi}` : null),
      notes: "MEDRESEARCH_STUDY_JSON:" + JSON.stringify(study),
    });
    if (error) throw error;
    cache = [study, ...cache.filter((item) => studyIdentity(item) !== identity)];
  }
  loaded = true; emit();
}
export async function removeSaved(identity: string) {
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError) throw authError;
  if (!auth.user) throw new Error("Sign in to manage saved references.");
  const { data: rows, error: findError } = await supabase.from("saved_studies").select("id,notes,pmid").eq("user_id", auth.user.id).limit(500);
  if (findError) throw findError;
  const matches = (rows ?? []).filter((row) => {
    if (row.notes?.startsWith("MEDRESEARCH_STUDY_JSON:")) {
      try { return studyIdentity(JSON.parse(row.notes.slice("MEDRESEARCH_STUDY_JSON:".length)) as Study) === identity; } catch { /* fall through */ }
    }
    return identity.startsWith("pmid:") && row.pmid === identity.slice(5);
  });
  for (const row of matches) {
    const { error } = await supabase.from("saved_studies").delete().eq("id", row.id).eq("user_id", auth.user.id);
    if (error) throw error;
  }
  cache = cache.filter((item) => studyIdentity(item) !== identity);
  loaded = true; emit();
}
