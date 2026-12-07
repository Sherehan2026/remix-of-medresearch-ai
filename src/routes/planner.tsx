import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Plus, X, Save, FolderOpen, Loader2 } from "lucide-react";
import { PageHeader } from "@/components/AppShell";
import { PicoRefinement } from "@/components/PicoRefinement";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/planner")({ component: Planner });

const KEY = "medresearch.plan.v1";
function validPlan(value: unknown): value is Plan {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  return ["p", "i", "c", "o"].every((key) => typeof item[key] === "string" && (item[key] as string).length <= 2000)
    && Array.isArray(item["objectives"]) && item["objectives"].length >= 1 && item["objectives"].length <= 30
    && item["objectives"].every((objective) => typeof objective === "string" && objective.length <= 1000);
}
type Plan = { p: string; i: string; c: string; o: string; objectives: string[] };
type Project = { id: string; title: string; description: string | null; query: string | null; created_at: string | null };
const empty: Plan = { p: "", i: "", c: "", o: "", objectives: [""] };
const fields = [
  ["p", "Population / Problem", "e.g. adults with type 2 diabetes"],
  ["i", "Intervention / Exposure", "e.g. SGLT2 inhibitors"],
  ["c", "Comparison", "e.g. DPP-4 inhibitors"],
  ["o", "Outcome", "e.g. hospitalization for heart failure"],
] as const;
const MARKER = "MEDRESEARCH_PICO_V1:";
let projectLoadVersion = 0;

function Planner() {
  const [plan, setPlan] = useState<Plan>(empty);
  const [loaded, setLoaded] = useState(false);
  const [activeStorageKey, setActiveStorageKey] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  async function refreshProjects(uid: string) {
    const version = ++projectLoadVersion;
    const { data, error } = await supabase.from("research_projects").select("id,title,description,query,created_at").eq("user_id", uid).order("created_at", { ascending: false });
    if (error) throw error;
    if (version !== projectLoadVersion) return;
    const { data: auth, error: authError } = await supabase.auth.getUser();
    if (authError) throw authError;
    if (version !== projectLoadVersion || auth.user?.id !== uid) return;
    setProjects(data ?? []);
  }

  useEffect(() => {
    let alive = true;
    void supabase.auth.getUser().then(async ({ data, error }) => {
      if (error) throw error;
      if (!alive) return;
      setUserId(data.user?.id ?? null);
      if (data.user) await refreshProjects(data.user.id);
    }).catch((cause) => { if (alive) setError(cause instanceof Error ? cause.message : "Could not load your account."); }).finally(() => { if (alive) setLoaded(true); });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!alive) return;
      setUserId(session?.user.id ?? null);
      if (session?.user) void refreshProjects(session.user.id).catch((cause) => setError(cause.message));
      else { projectLoadVersion++; setProjects([]); setSelectedId(null); }
    });
    return () => { alive = false; listener.subscription.unsubscribe(); };
  }, []);

  useEffect(() => {
    const scopedKey = `${KEY}.${userId ?? "anonymous"}`;
    setActiveStorageKey(null);
    try {
      const draft = localStorage.getItem(scopedKey);
      if (draft) {
        const parsed: unknown = JSON.parse(draft);
        if (validPlan(parsed)) setPlan(parsed);
        else { localStorage.removeItem(scopedKey); setPlan(empty); }
      } else setPlan(empty);
    } catch { setError("The local research draft could not be read. Your cloud projects are unchanged."); setPlan(empty); }
    setActiveStorageKey(scopedKey);
  }, [userId]);

  useEffect(() => {
    if (!activeStorageKey) return;
    try { localStorage.setItem(activeStorageKey, JSON.stringify(plan)); }
    catch { setError("Could not save this local draft. Your cloud projects are unchanged."); }
  }, [plan, activeStorageKey]);

  const question = plan.p && plan.i && plan.o
    ? `In ${plan.p}, does ${plan.i}${plan.c ? ` compared with ${plan.c}` : ""} affect ${plan.o}?` : "";
  const searchTerm = [plan.p, plan.i, plan.c, plan.o].filter(Boolean).join(" AND ");
  const setObj = (idx: number, value: string) => setPlan((current) => ({ ...current, objectives: current.objectives.map((objective, i) => i === idx ? value : objective) }));

  async function saveProject() {
    if (!userId) { setError("Sign in before saving a research project."); return; }
    setBusy(true); setError(""); setNotice("");
    const title = (question || plan.objectives.find(Boolean) || "Untitled research project").slice(0, 180);
    const description = MARKER + JSON.stringify(plan);
    try {
      if (selectedId) {
        const { error } = await supabase.from("research_projects").update({ title, description, query: searchTerm, status: "active" }).eq("id", selectedId).eq("user_id", userId);
        if (error) throw error;
        setNotice("Research project updated in your account.");
      } else {
        const { data, error } = await supabase.from("research_projects").insert({ user_id: userId, title, description, query: searchTerm, status: "active" }).select("id").single();
        if (error) throw error;
        setSelectedId(data.id);
        setNotice("Research project saved to your account.");
      }
      await refreshProjects(userId);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save this project."); }
    finally { setBusy(false); }
  }

  function openProject(project: Project) {
    if (!project.description?.startsWith(MARKER)) { setError("This project does not contain a MedResearch PICO outline."); return; }
    try {
      const parsed: unknown = JSON.parse(project.description.slice(MARKER.length));
      if (!validPlan(parsed)) throw new Error("Invalid project data");
      setPlan(parsed); setSelectedId(project.id); setError(""); setNotice("Research project loaded.");
    } catch { setError("This saved project could not be read. Your current outline has not been changed."); }
  }

  return (
    <div>
      <PageHeader title="Research Planner" sub="Frame your research question with PICO and save project outlines securely to your account." />
      <div className="mb-6 rounded-lg border p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><h2 className="font-semibold">Your research projects</h2><p className="text-sm text-muted-foreground">{userId ? "Projects are private to your signed-in account." : "Sign in to save and retrieve projects across devices."}</p></div>
          <Link to="/auth" className="rounded-md border px-3 py-2 text-sm">{userId ? "Account" : "Sign in / Create account"}</Link>
        </div>
        {userId && <div className="mt-3 flex flex-wrap gap-2">
          <select aria-label="Saved research projects" value={selectedId ?? ""} onChange={(e) => { const project = projects.find((item) => item.id === e.target.value); if (project) openProject(project); else setSelectedId(null); }} className="min-w-0 flex-1 rounded-md border bg-background px-3 py-2 text-sm">
            <option value="">New project</option>{projects.map((project) => <option key={project.id} value={project.id}>{project.title}</option>)}
          </select>
          <button onClick={saveProject} disabled={busy} className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground disabled:opacity-60">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}{selectedId ? "Update project" : "Save project"}</button>
        </div>}
        {notice && <p role="status" className="mt-3 text-sm text-accent">{notice}</p>}
        {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
      </div>
      <div className="mt-6 grid gap-6 md:grid-cols-2">
        <section className="space-y-4">
          {fields.map(([key, label, placeholder]) => (
            <label key={key} className="block text-sm font-medium">{label}
              <input value={plan[key]} placeholder={placeholder} onChange={(e) => setPlan({ ...plan, [key]: e.target.value })} className="mt-1 h-10 w-full rounded-md border px-3 font-normal outline-none focus:ring-2 focus:ring-ring" />
            </label>
          ))}
          <div>
            <p className="text-sm font-medium">Research objectives</p>
            {plan.objectives.map((objective, i) => (
              <div key={i} className="mt-2 flex gap-2">
                <input value={objective} placeholder={i === 0 ? "Primary objective" : "Secondary objective"} onChange={(e) => setObj(i, e.target.value)} className="h-10 flex-1 rounded-md border px-3 text-sm outline-none focus:ring-2 focus:ring-ring" />
                {plan.objectives.length > 1 && <button aria-label="Remove objective" onClick={() => setPlan({ ...plan, objectives: plan.objectives.filter((_, j) => j !== i) })} className="text-muted-foreground"><X className="h-4 w-4" /></button>}
              </div>
            ))}
            <button onClick={() => setPlan({ ...plan, objectives: [...plan.objectives, ""] })} className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-accent"><Plus className="h-4 w-4" /> Add objective</button>
          </div>
        </section>
        <section className="h-fit rounded-lg border bg-secondary p-5">
          <h2 className="text-lg font-semibold">Your outline</h2>
          <p className="mt-3 text-xs uppercase tracking-wide text-muted-foreground">Research question</p>
          <p className="mt-1 font-serif text-lg">{question || "Fill in Population, Intervention and Outcome to build your question."}</p>
          <p className="mt-4 text-xs uppercase tracking-wide text-muted-foreground">Objectives</p>
          <ol className="mt-1 list-decimal pl-5 text-sm">{plan.objectives.filter(Boolean).map((objective, i) => <li key={i}>{objective}</li>)}</ol>
          {searchTerm && <Link to="/search" search={{ q: searchTerm, page: 1 }} className="mt-5 inline-block rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground">Search PubMed for this</Link>}
        </section>
      </div>
      <PicoRefinement question={question} onUseObjectives={(objectives) => setPlan({ ...plan, objectives })} />
    </div>
  );
}
