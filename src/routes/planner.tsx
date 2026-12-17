import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Plus, X, Save, FolderOpen, Loader2 } from "lucide-react";
import { PageHeader } from "@/components/AppShell";
import { PicoRefinement } from "@/components/PicoRefinement";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/planner")({ component: Planner });

const KEY = "medresearch.plan.v1";
function validPlan(value: unknown): value is Plan {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  const allowedKeys = ["p", "i", "c", "o", "objectives"];
  if (Object.keys(item).length !== allowedKeys.length || Object.keys(item).some((key) => !allowedKeys.includes(key))) return false;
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
export function Planner() {
  const [plan, setPlan] = useState<Plan>(empty);
  const [loaded, setLoaded] = useState(false);
  const [authResolved, setAuthResolved] = useState(false);
  const [activeStorageKey, setActiveStorageKey] = useState<string | null>(null);
  const [localDraftReady, setLocalDraftReady] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const projectLoadVersion = useRef(0);
  const activeUserId = useRef<string | null>(null);

  async function refreshProjects(uid: string, expectedVersion?: number) {
    const version = expectedVersion ?? ++projectLoadVersion.current;
    const { data, error } = await supabase.from("research_projects").select("id,title,description,query,created_at").eq("user_id", uid).order("created_at", { ascending: false });
    if (error) throw error;
    if (version !== projectLoadVersion.current || activeUserId.current !== uid) return;
    const { data: auth, error: authError } = await supabase.auth.getUser();
    if (authError) throw authError;
    if (version !== projectLoadVersion.current || activeUserId.current !== uid || auth.user?.id !== uid) return;
    setProjects(data ?? []);
  }

  useEffect(() => {
    let alive = true;
    let authEventVersion = 0;
    const activateAccount = (uid: string | null) => {
      const changed = activeUserId.current !== uid;
      activeUserId.current = uid;
      const version = ++projectLoadVersion.current;
      setLoaded(false);
      setAuthResolved(true);
      setUserId(uid);
      if (changed) {
        setPlan(empty);
        setActiveStorageKey(null);
        setProjects([]);
        setSelectedId(null);
        setNotice("");
        setError("");
        setBusy(false);
      }
      if (!uid) {
        setProjects([]);
        setSelectedId(null);
        setLoaded(true);
        return;
      }
      // Defer network work until after Supabase's synchronous auth callback returns.
      void Promise.resolve().then(() => {
        if (!alive || version !== projectLoadVersion.current || activeUserId.current !== uid) return;
        return refreshProjects(uid, version);
      }).then(() => {
        if (alive && version === projectLoadVersion.current && activeUserId.current === uid) setLoaded(true);
      }).catch((cause) => {
        if (alive && version === projectLoadVersion.current && activeUserId.current === uid) {
          setError(cause instanceof Error ? cause.message : "Could not load your research projects.");
          setLoaded(true);
        }
      });
    };
    const initialAuthEventVersion = authEventVersion;
    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      authEventVersion += 1;
      if (alive) activateAccount(session?.user.id ?? null);
    });
    void supabase.auth.getUser().then(({ data, error }) => {
      if (error) throw error;
      if (alive && authEventVersion === initialAuthEventVersion) activateAccount(data.user?.id ?? null);
    }).catch((cause) => {
      if (alive && authEventVersion === initialAuthEventVersion) {
        activeUserId.current = null;
        projectLoadVersion.current += 1;
        setUserId(null);
        setAuthResolved(false);
        setProjects([]);
        setSelectedId(null);
        setPlan(empty);
        setActiveStorageKey(null);
        setError(cause instanceof Error ? cause.message : "Could not load your account.");
        setLoaded(true);
      }
    });
    return () => {
      alive = false;
      projectLoadVersion.current += 1;
      activeUserId.current = null;
      listener.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!authResolved) return;
    const scopedKey = `${KEY}.${userId ?? "anonymous"}`;
    setActiveStorageKey(null);
    setLocalDraftReady(false);
    try {
      const draft = localStorage.getItem(scopedKey);
      if (draft) {
        const parsed: unknown = JSON.parse(draft);
        if (!validPlan(parsed)) throw new Error("Invalid saved PICO draft");
        setPlan(parsed);
      } else setPlan(empty);
      setActiveStorageKey(scopedKey);
      setLocalDraftReady(true);
    } catch {
      // A failed read must never authorize writing the empty fallback over the
      // existing draft. Keep persistence disabled until a later successful read.
      setError("The local research draft could not be read or has an invalid format. It was preserved and not overwritten; your cloud projects are unchanged.");
      setPlan(empty);
    }
  }, [userId, authResolved]);

  useEffect(() => {
    const expectedStorageKey = `${KEY}.${userId ?? "anonymous"}`;
    if (!authResolved || !localDraftReady || !activeStorageKey || activeStorageKey !== expectedStorageKey) return;
    try { localStorage.setItem(activeStorageKey, JSON.stringify(plan)); }
    catch { setError("Could not save this local draft. Your cloud projects are unchanged."); }
  }, [plan, activeStorageKey, authResolved, localDraftReady, userId]);

  const question = plan.p && plan.i && plan.o
    ? `In ${plan.p}, does ${plan.i}${plan.c ? ` compared with ${plan.c}` : ""} affect ${plan.o}?` : "";
  const searchTerm = [plan.p, plan.i, plan.c, plan.o].filter(Boolean).join(" AND ");
  const setObj = (idx: number, value: string) => setPlan((current) => ({ ...current, objectives: current.objectives.map((objective, i) => i === idx ? value : objective) }));

  async function saveProject() {
    const savingUserId = userId;
    if (!savingUserId || !loaded || activeUserId.current !== savingUserId) { setError("Wait until your signed-in account is ready before saving a research project."); return; }
    setBusy(true); setError(""); setNotice("");
    const title = (question || plan.objectives.find(Boolean) || "Untitled research project").slice(0, 180);
    const description = MARKER + JSON.stringify(plan);
    try {
      if (selectedId) {
        const { data, error } = await supabase.from("research_projects").update({ title, description, query: searchTerm, status: "active" }).eq("id", selectedId).eq("user_id", savingUserId).select("id").maybeSingle();
        if (error) throw error;
        if (!data) throw new Error("The project was not updated. It may have been deleted or is no longer accessible to this account.");
        if (activeUserId.current !== savingUserId) return;
        setNotice("Research project updated in your account.");
      } else {
        const { data, error } = await supabase.from("research_projects").insert({ user_id: savingUserId, title, description, query: searchTerm, status: "active" }).select("id").single();
        if (error) throw error;
        if (activeUserId.current !== savingUserId) return;
        setSelectedId(data.id);
        setNotice("Research project saved to your account.");
      }
      if (activeUserId.current === savingUserId) await refreshProjects(savingUserId);
    } catch (cause) {
      if (activeUserId.current === savingUserId) setError(cause instanceof Error ? cause.message : "Could not save this project.");
    } finally {
      if (activeUserId.current === savingUserId) setBusy(false);
    }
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
          <select aria-label="Saved research projects" disabled={!loaded} value={selectedId ?? ""} onChange={(e) => { const project = projects.find((item) => item.id === e.target.value); if (project) openProject(project); else setSelectedId(null); }} className="min-w-0 flex-1 rounded-md border bg-background px-3 py-2 text-sm">
            <option value="">New project</option>{projects.map((project) => <option key={project.id} value={project.id}>{project.title}</option>)}
          </select>
          <button onClick={saveProject} disabled={!loaded || busy} className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground disabled:opacity-60">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}{selectedId ? "Update project" : "Save project"}</button>
        </div>}
        {notice && <p role="status" className="mt-3 text-sm text-accent">{notice}</p>}
        {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
      </div>
      <div className="mt-6 grid gap-6 md:grid-cols-2">
        <section className="space-y-4">
          {fields.map(([key, label, placeholder]) => (
            <label key={key} className="block text-sm font-medium">{label}
              <input disabled={!loaded} maxLength={2000} value={plan[key]} placeholder={placeholder} onChange={(e) => setPlan({ ...plan, [key]: e.target.value })} className="mt-1 h-10 w-full rounded-md border px-3 font-normal outline-none focus:ring-2 focus:ring-ring" />
            </label>
          ))}
          <div>
            <p className="text-sm font-medium">Research objectives</p>
            {plan.objectives.map((objective, i) => (
              <div key={i} className="mt-2 flex gap-2">
                <input disabled={!loaded} maxLength={1000} value={objective} placeholder={i === 0 ? "Primary objective" : "Secondary objective"} onChange={(e) => setObj(i, e.target.value)} className="h-10 flex-1 rounded-md border px-3 text-sm outline-none focus:ring-2 focus:ring-ring" />
                {plan.objectives.length > 1 && <button aria-label="Remove objective" disabled={!loaded} onClick={() => setPlan({ ...plan, objectives: plan.objectives.filter((_, j) => j !== i) })} className="text-muted-foreground"><X className="h-4 w-4" /></button>}
              </div>
            ))}
            <button disabled={!loaded || plan.objectives.length >= 30} onClick={() => setPlan({ ...plan, objectives: [...plan.objectives, ""] })} className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-accent"><Plus className="h-4 w-4" /> Add objective</button>
          </div>
        </section>
        <section className="h-fit rounded-lg border bg-secondary p-5">
          <h2 className="text-lg font-semibold">Your outline</h2>
          <p className="mt-3 text-xs uppercase tracking-wide text-muted-foreground">Research question</p>
          <p className="mt-1 font-serif text-lg">{question || "Fill in Population, Intervention and Outcome to build your question."}</p>
          <p className="mt-4 text-xs uppercase tracking-wide text-muted-foreground">Objectives</p>
          <ol className="mt-1 list-decimal pl-5 text-sm">{plan.objectives.filter(Boolean).map((objective, i) => <li key={i}>{objective}</li>)}</ol>
          {searchTerm && <Link to="/search" search={{ q: searchTerm, page: 1 }} className="mt-5 inline-block rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground">Search research databases</Link>}
        </section>
      </div>
      {loaded && <PicoRefinement question={question} onUseObjectives={(objectives) => setPlan({ ...plan, objectives })} />}
    </div>
  );
}
