import { useSyncExternalStore } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { Study } from "./pubmed";

const listeners = new Set<() => void>();
let cache: Study[] = [];
let loaded = false;
let loading: Promise<void> | null = null;
const EMPTY: Study[] = [];

function emit() { listeners.forEach((listener) => listener()); }
export function savedStudyUrl(study: Study): string {
  if ("url" in study && typeof study.url === "string" && study.url.trim()) return study.url;
  return /^\d+$/.test(study.pmid) ? "https://pubmed.ncbi.nlm.nih.gov/" + study.pmid + "/" : "";
}
export function decodeSavedStudy(row: { pmid: string | null; title: string; authors: string | null; journal: string | null; publication_year: string | null; abstract: string | null; notes: string | null }): Study {
  if (row.notes?.startsWith("MEDRESEARCH_STUDY_JSON:")) {
    try { return JSON.parse(row.notes.slice("MEDRESEARCH_STUDY_JSON:".length)) as Study; } catch { /* use columns below */ }
  }
  return {
    pmid: row.pmid ?? "", title: row.title, authors: row.authors ? row.authors.split("; ").filter(Boolean) : [],
    journal: row.journal ?? "", journalFull: row.journal ?? "", year: row.publication_year ?? "",
    volume: "", issue: "", pages: "", doi: "", abstract: row.abstract ? [{ label: "", text: row.abstract }] : [], pubTypes: [],
  };
}
async function loadSaved() {
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) { cache = []; loaded = true; emit(); return; }
  const { data, error } = await supabase.from("saved_studies").select("*").eq("user_id", auth.user.id).order("created_at", { ascending: false });
  if (error) throw error;
  cache = (data ?? []).map(decodeSavedStudy).filter((study) => study.pmid);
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
    cache = cache.filter((item) => item.pmid !== study.pmid);
  } else {
    const { error } = await supabase.from("saved_studies").insert({
      user_id: auth.user.id, pmid: study.pmid, title: study.title,
      authors: study.authors.join("; "), journal: study.journalFull || study.journal,
      publication_year: study.year, abstract: study.abstract.map((part) => part.text).join("\n\n"),
      url: savedStudyUrl(study),
      notes: "MEDRESEARCH_STUDY_JSON:" + JSON.stringify(study),
    });
    if (error) throw error;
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
  cache = cache.filter((item) => item.pmid !== pmid);
  loaded = true;
  emit();
}
