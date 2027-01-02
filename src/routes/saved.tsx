import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { Copy, Check, Trash2, Download } from "lucide-react";
import { removeSaved, retrySavedLoad, useSaved, useSavedLoaded, useSavedStatus } from "@/lib/library";
import { vancouver } from "@/lib/pubmed";
import { toBibTeX, toRis } from "@/lib/citation-export";
import { PageHeader } from "@/components/AppShell";
import { useAuthLifecycle } from "@/lib/auth-lifecycle";

const UNVERIFIED_COPY_WARNING = "[UNVERIFIED SOURCE RECORD — VERIFY ORIGINAL]";

export const Route = createFileRoute("/saved")({
  head: () => ({
    meta: [
      { title: "Saved References — MedResearch AI" },
      { name: "description", content: "Your saved research references, formatted in Vancouver style." },
      { property: "og:title", content: "Saved References — MedResearch AI" },
      { property: "og:description", content: "Your saved references from multiple research databases, formatted in Vancouver style." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: SavedReferencesPage,
});

export function SavedReferencesPage() {
  const saved = useSaved();
  const loaded = useSavedLoaded();
  const loadError = useSavedStatus();
  const auth = useAuthLifecycle();
  const [copied, setCopied] = useState<string | null>(null);
  const [removeError, setRemoveError] = useState("");
  const citationForCopy = (study: (typeof saved)[number]) =>
    `${study.identityStatus === "unresolved" ? `${UNVERIFIED_COPY_WARNING} ` : ""}${vancouver(study)}`;
  const copy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(id);
      window.setTimeout(() => setCopied(null), 1500);
    } catch {
      setRemoveError("Could not copy citation. Check clipboard permissions.");
    }
  };
  const download = (filename: string, content: string, mime: string) => {
    const blob = new Blob(["\uFEFF", content], { type: mime });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const all = saved.map((s, i) => `${i + 1}. ${citationForCopy(s)}`).join("\n");
  return (
    <div>
      <PageHeader title="Saved References" sub={auth.status === "authenticated" ? "Synced to your MedResearch account. Citations use source metadata — verify before submission." : "Sign in to access references saved to your account."} />
      {removeError && <p role="alert" className="mb-3 text-sm text-destructive">{removeError}</p>}
      {auth.status === "loading" ? (
        <div role="status" className="rounded-lg border p-6 text-center text-sm text-muted-foreground">Checking your account…</div>
      ) : auth.status !== "authenticated" ? (
        <div className="rounded-lg border p-6 text-center">
          <p className="font-medium">Saved references are available with a MedResearch account.</p>
          {auth.status === "error" && <p role="alert" className="mt-2 text-sm text-destructive">We could not verify your account session. Please sign in again.</p>}
          <div className="mt-4 flex flex-wrap justify-center gap-3 text-sm">
            <Link to="/auth" className="rounded-md bg-primary px-4 py-2 font-medium text-primary-foreground">Sign in or create an account</Link>
            <Link to="/search" className="rounded-md border px-4 py-2 font-medium">Continue searching</Link>
          </div>
        </div>
      ) : loadError ? (
        <div role="alert" className="rounded-lg border border-destructive/40 p-6 text-center text-sm text-destructive">Could not load your saved references. They have not been deleted. Please retry after checking your connection. <button onClick={() => { void retrySavedLoad(); }} className="ml-1 underline">Retry</button></div>
      ) : !loaded ? (
        <div role="status" className="rounded-lg border p-6 text-center text-sm text-muted-foreground">Loading your saved references…</div>
      ) : saved.length === 0 ? (
        <div className="rounded-lg border p-6 text-center text-sm text-muted-foreground">
          No saved references yet. <Link to="/search" className="font-medium text-accent">Search research databases</Link> and tap the bookmark icon.
        </div>
      ) : (
        <>
          <div className="mb-4 flex flex-wrap justify-end gap-2">
            <button onClick={() => copy("all", all)} className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground">
              {copied === "all" ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />} Copy all (Vancouver)
            </button>
            <button onClick={() => download("medresearch-references.ris", toRis(saved), "application/x-research-info-systems;charset=utf-8")} className="inline-flex items-center gap-2 rounded-md border px-4 py-2 text-sm">
              <Download className="h-4 w-4" /> Export RIS
            </button>
            <button onClick={() => download("medresearch-references.bib", toBibTeX(saved), "application/x-bibtex;charset=utf-8")} className="inline-flex items-center gap-2 rounded-md border px-4 py-2 text-sm">
              <Download className="h-4 w-4" /> Export BibTeX
            </button>
          </div>
          <ol className="space-y-3">
            {saved.map((s, i) => (
              <li key={s.pmid} className="flex gap-3 rounded-lg border bg-card p-4 text-sm">
                <span className="font-semibold text-accent">{i + 1}.</span>
                <div className="flex-1"><p className="leading-relaxed">{vancouver(s)}</p>{s.identityStatus === "unresolved" && <p role="alert" className="mt-1 text-xs font-medium text-amber-700 dark:text-amber-300">Identity unresolved — this is a retained source record, not a verified study citation. Check the original records before use.</p>}{Boolean(s.metadataConflicts?.length) && <p role="status" className="mt-1 text-xs font-medium text-amber-700 dark:text-amber-300">Source metadata conflict ({s.metadataConflicts?.join(", ")}) — disputed citation fields are withheld. Verify the original records before use.</p>}</div>
                <div className="flex flex-col gap-1">
                  <button aria-label="Copy citation" onClick={() => copy(s.pmid, citationForCopy(s))} className="p-1 text-muted-foreground hover:text-accent">
                    {copied === s.pmid ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                  </button>
                  <button aria-label="Remove" onClick={async () => { setRemoveError(""); try { await removeSaved(s.pmid); } catch (cause) { setRemoveError(cause instanceof Error ? cause.message : "Could not remove this study."); } }} className="p-1 text-muted-foreground hover:text-destructive"><Trash2 className="h-4 w-4" /></button>
                </div>
              </li>
            ))}
          </ol>
        </>
      )}
    </div>
  );
}
