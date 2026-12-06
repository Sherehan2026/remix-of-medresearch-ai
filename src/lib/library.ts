import { useSyncExternalStore } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { Study } from "./pubmed";

const listeners = new Set<() => void>();
let cache: Study[] = [];
let loaded = false;
let loading: Promise<void> | null = null;
let loadVersion = 0;
const EMPTY: Study[] = [];

function emit() { listeners.forEach((listener) => listener()); }
type SavedStudyRow = { pmid: string | null; title: string; authors: string | null; journal: string | null; publication_year: string | null; abstract: string | null; notes: string | null };

function isStudyRecord(value: unknown): value is Study {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  const strings = ["pmid", "title", "journal", "journalFull", "year", "volume", "issue", "pages", "doi"];
  if (strings.some((key) => typeof record[key] !== "string")) return false;
  if (!Array.isArray(record.authors) || !record.authors.every((item) => typeof item === "string")) return false;
  if (!Array.isArray(record.pubTypes) || !record.pubTypes.every((item) => typeof item === "string")) return false;
  if (!Array.isArray(record.abstract) || !record.abstract.every((item) =>
    item && typeof item === "object" && typeof item.label === "string" && typeof item.text === "string")) return false;
  if (record.source !== undefined && !["PubMed", "Europe PMC", "OpenAlex", "Crossref"].includes(String(record.source))) return false;
  if (record.sourceUrl !== undefined && typeof record.sourceUrl !== "string") return false;
  if (record.metadataSources !== undefined && (!Array.isArray(record.metadataSources) || !record.metadataSources.every((item) => typeof item === "string"))) return false;
  return true;
}

export function decodeStudy(row: SavedStudyRow): Study {
  if (row.notes?.startsWith("MEDRESEARCH_STUDY_JSON:")) {
    try {
      const parsed: unknown = JSON.parse(row.notes.slice("MEDRESEARCH_STUDY_JSON:".length));
      if (isStudyRecord(parsed)) return parsed;
    } catch { /* fall back to the database columns below */ }
  }
  return {
    pmid: row.pmid ?? "", title: row.title, authors: row.authors ? row.authors.split("; ").filter(Boolean) : [],
    journal: row.journal ?? "", journalFull: row.journal ?? "", year: row.publication_year ?? "",
    volume: "", issue: "", pages: "", doi: "", abstract: row.abstract ? [{ label: "", text: row.abstract }] : [], pubTypes: [],
  };
}
async function loadSaved() {
  const version = ++loadVersion;
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError) throw authError;
  if (version !== loadVersion) return;
  if (!auth.user) { cache = []; loaded = true; emit(); return; }
  const { data, error } = await supabase.from("saved_studies").select("*").eq("user_id", auth.user.id).order("created_at", { ascending: false });
  if (error) throw error;
  // A slower response from a previous account must never overwrite the current account cache.
  if (version !== loadVersion) return;
  const { data: currentAuth, error: currentAuthError } = await supabase.auth.getUser();
  if (currentAuthError) throw currentAuthError;
  if (version !== loadVersion || currentAuth.user?.id !== auth.user.id) return;
  cache = (data ?? []).map(decodeStudy).filter((study) => study.pmid);
  loaded = true;
  emit();
}
function ensureLoaded() {
  if (!loaded && !loading) loading = loadSaved().catch((error) => { console.error("[MedResearch] Could not load saved studies:", error); }).finally(() => { loading = null; });
  return loading ?? Promise.resolve();
}
export function useSaved() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      void ensureLoaded();
      const { data } = supabase.auth.onAuthStateChange((event, session) => {
        if (event === "SIGNED_OUT" || event === "SIGNED_IN" || event === "USER_UPDATED") {
          loadVersion++;
          cache = [];
          loaded = false;
          loading = null;
          emit();
          if (session?.user) void Promise.resolve().then(() => ensureLoaded());
        }
      });
      return () => { listeners.delete(listener); data.subscription.unsubscribe(); };
    },
    () => loaded ? cache : EMPTY,
    () => EMPTY,
  );
}
export async function toggleSaved(study: Study) {
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError) throw authError;
  if (!auth.user) throw new Error("Sign in to save references to your account.");
  const { data: existing, error: findError } = await supabase.from("saved_studies").select("id").eq("user_id", auth.user.id).eq("pmid", study.pmid).maybeSingle();
  if (findError) throw findError;
  if (existing) {
    const { error } = await supabase.from("saved_studies").delete().eq("id", existing.id).eq("user_id", auth.user.id);
    if (error) throw error;
    const { data: currentAuth, error: currentAuthError } = await supabase.auth.getUser();
    if (currentAuthError) throw currentAuthError;
    if (currentAuth.user?.id !== auth.user.id) { void loadSaved().catch((cause) => console.error("[MedResearch] Could not refresh saved studies:", cause)); return; }
    cache = cache.filter((item) => item.pmid !== study.pmid);
  } else {
    const { error } = await supabase.from("saved_studies").insert({
      user_id: auth.user.id, pmid: study.pmid, title: study.title,
      authors: study.authors.join("; "), journal: study.journalFull || study.journal,
      publication_year: study.year, abstract: study.abstract.map((part) => part.text).join("\n\n"),
      url: study.sourceUrl || (/^\d+$/.test(study.pmid) ? `https://pubmed.ncbi.nlm.nih.gov/${study.pmid}/` : study.doi ? `https://doi.org/${encodeURIComponent(study.doi)}` : ""),
      notes: "MEDRESEARCH_STUDY_JSON:" + JSON.stringify(study),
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
    if (currentAuth.user?.id !== auth.user.id) { void loadSaved().catch((cause) => console.error("[MedResearch] Could not refresh saved studies:", cause)); return; }
    cache = [study, ...cache.filter((item) => item.pmid !== study.pmid)];
  }
  loaded = true;
  emit();
}
export async function removeSaved(pmid: string) {
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError) throw authError;
  if (!auth.user) throw new Error("Sign in to manage saved references.");
  const { error } = await supabase.from("saved_studies").delete().eq("user_id", auth.user.id).eq("pmid", pmid);
  if (error) throw error;
  const { data: currentAuth, error: currentAuthError } = await supabase.auth.getUser();
  if (currentAuthError) throw currentAuthError;
  if (currentAuth.user?.id !== auth.user.id) { void loadSaved().catch((cause) => console.error("[MedResearch] Could not refresh saved studies:", cause)); return; }
  cache = cache.filter((item) => item.pmid !== pmid);
  loaded = true;
  emit();
}
