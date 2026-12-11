import { useEffect, useRef, useState, type FormEvent } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Check, Copy, Loader2, Sparkles, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { draftSchema, type PlanningSuggestion } from "@/lib/pico";
import { refinePico } from "@/lib/pico.functions";

export function PicoRefinement({ question, onUseObjectives }: { question: string; onUseObjectives: (objectives: string[]) => void }) {
  const refine = useServerFn(refinePico);
  const [draft, setDraft] = useState("");
  const [suggestion, setSuggestion] = useState<PlanningSuggestion | null>(null);
  const [submittedDraft, setSubmittedDraft] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);
  const [adopted, setAdopted] = useState(false);
  const controller = useRef<AbortController | null>(null);

  // Abort an in-flight request when the planner context unmounts on account switch.
  useEffect(() => () => {
    controller.current?.abort();
    controller.current = null;
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = draftSchema.safeParse({ draft });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? "Enter a draft research question."); return; }
    setError(""); setSuggestion(null); setCopied(false); setAdopted(false); setLoading(true);
    const abort = new AbortController();
    controller.current = abort;
    setSubmittedDraft(parsed.data.draft);
    try {
      const result = await refine({ data: parsed.data, signal: abort.signal });
      if (abort.signal.aborted) return;
      if (result.ok) setSuggestion(result.suggestion);
      else { setError(result.message); }
    } catch (cause) {
      if (!abort.signal.aborted) setError(cause instanceof Error ? cause.message : "AI suggestions are unavailable. Your draft is unchanged.");
    } finally {
      if (controller.current === abort) { setLoading(false); controller.current = null; }
    }
  }

  const stale = Boolean(suggestion && draft.trim() !== submittedDraft);
  return (
    <section className="mt-8 border-t pt-6" aria-labelledby="refinement-title">
      <h2 id="refinement-title" className="flex items-center gap-2 text-xl font-semibold"><Sparkles className="h-5 w-5 text-accent" /> PICO refinement</h2>
      <p className="mt-2 text-sm text-muted-foreground">AI-generated planning suggestions — not published evidence, clinical advice, or a completed paper. Review all wording and verify evidence separately.</p>
      <form onSubmit={submit} className="mt-4 space-y-3">
        <label htmlFor="pico-draft" className="block text-sm font-medium">Draft PICO question</label>
        <textarea id="pico-draft" value={draft} onChange={(e) => { setDraft(e.target.value); setCopied(false); }} disabled={loading} maxLength={4000} rows={4}
          placeholder="In adults with type 2 diabetes, do SGLT2 inhibitors compared with DPP-4 inhibitors affect hospitalization for heart failure?"
          className="w-full resize-y rounded-md border bg-background p-3 text-sm outline-none focus:ring-2 focus:ring-ring disabled:opacity-60" />
        <p className="text-xs text-muted-foreground">Do not include patient names, identifiers, or other confidential information. Your draft is sent to AI for refinement.</p>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={loading || !draft.trim()}>{loading ? <Loader2 className="animate-spin motion-reduce:animate-none" /> : <Sparkles />} {loading ? "Refining…" : "Suggest question & objectives"}</Button>
          {question && <Button type="button" variant="outline" disabled={loading} onClick={() => { setDraft(question); setSuggestion(null); setError(""); }}>Use my PICO outline</Button>}
          {loading && <Button type="button" variant="outline" onClick={() => { controller.current?.abort(); setLoading(false); setError("Suggestion stopped. Your draft is unchanged."); }}><Square /> Stop</Button>}
        </div>
      </form>
      {error && <p role="alert" className="mt-4 rounded-md border border-destructive/30 p-3 text-sm text-destructive">{error}</p>}
      {loading && <p role="status" className="mt-4 text-sm text-muted-foreground">Preparing planning suggestions…</p>}
      {suggestion && (
        <div className="mt-5 space-y-4 border-l-2 border-accent pl-4" aria-label="AI planning suggestions">
          <p className="text-sm font-semibold text-accent">AI-generated suggestion · Not evidence</p>
          {stale && <p role="status" className="text-sm text-muted-foreground">Your draft has changed. These suggestions refer to the previous draft.</p>}
          {suggestion.question && <div><h3 className="text-sm font-semibold">Suggested research question</h3><p className="mt-1 leading-relaxed">{suggestion.question}</p></div>}
          {suggestion.objectives.length > 0 && <div><h3 className="text-sm font-semibold">Focused objectives</h3><ol className="mt-2 list-decimal space-y-1 pl-5 text-sm">{suggestion.objectives.map((objective, i) => <li key={i}>{objective}</li>)}</ol></div>}
          {suggestion.clarifications.length > 0 && <div><h3 className="text-sm font-semibold">Details to clarify</h3><ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">{suggestion.clarifications.map((item, i) => <li key={i}>{item}</li>)}</ul></div>}
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" disabled={stale} onClick={async () => { try { await navigator.clipboard.writeText(`AI-generated planning suggestion — not evidence\n\n${suggestion.question}\n\nObjectives:\n${suggestion.objectives.map((o, i) => `${i + 1}. ${o}`).join("\n")}\n\nDetails to clarify:\n${suggestion.clarifications.join("\n")}`); setCopied(true); } catch { setError("Couldn't copy the suggestion. Please select and copy the text."); } }}>{copied ? <Check /> : <Copy />}{copied ? "Copied" : "Copy suggestions"}</Button>
            <Button variant="secondary" disabled={stale || adopted || suggestion.objectives.length === 0} onClick={() => { onUseObjectives(suggestion.objectives); setAdopted(true); }}><Check />{adopted ? "Objectives added" : "Use reviewed objectives"}</Button>
          </div>
        </div>
      )}
    </section>
  );
}