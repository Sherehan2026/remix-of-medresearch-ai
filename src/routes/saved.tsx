import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { Copy, Check, Trash2 } from "lucide-react";
import { removeSaved, savedStudyIdentity, useSaved } from "@/lib/library";
import { vancouver } from "@/lib/pubmed";
import { toBibTeX, toRis, type ExportableStudy } from "@/lib/reference-export";
import { PageHeader } from "@/components/AppShell";

export const Route = createFileRoute("/saved")({
  head: () => ({
    meta: [
      { title: "Saved References — MedResearch AI" },
      { name: "description", content: "Your saved research records and citations from supported scientific sources." },
      { property: "og:title", content: "Saved References — MedResearch AI" },
      { property: "og:description", content: "Your saved research records and citations from supported scientific sources." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Saved,
});

function Saved() {
  const saved = useSaved();
  const [copied, setCopied] = useState<string | null>(null);
  const [removeError, setRemoveError] = useState("");
  const copy = (id: string, text: string) => {
    navigator.clipboard.writeText(text);
    setCopied(id);
    setTimeout(() => setCopied(null), 1500);
  };
  const all = saved.map((s, i) => `${i + 1}. ${vancouver(s)}`).join("\n");
  const exportStudies = saved as ExportableStudy[];
  const download = (filename: string, content: string, mime: string) => {
    const blob = new Blob([content], { type: `${mime};charset=utf-8` });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div>
      <PageHeader title="Saved References" sub="Synced to your MedResearch account. Citations are formatted from available source metadata. Verify each reference against its original record before submission." />
      {removeError && <p role="alert" className="mb-3 text-sm text-destructive">{removeError}</p>}
      {saved.length === 0 ? (
        <div className="rounded-lg border p-6 text-center text-sm text-muted-foreground">
          No saved references yet. <Link to="/search" className="font-medium text-accent">Search scientific sources</Link> and tap the bookmark icon.
        </div>
      ) : (
        <>
          <div className="mb-4 flex flex-wrap justify-end gap-2">
            <button onClick={() => download("medresearch-references.ris", toRis(exportStudies), "application/x-research-info-systems")} className="rounded-md border px-3 py-2 text-sm">Export RIS</button>
            <button onClick={() => download("medresearch-references.bib", toBibTeX(exportStudies), "application/x-bibtex")} className="rounded-md border px-3 py-2 text-sm">Export BibTeX</button>
            <button onClick={() => copy("all", all)} className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground">
              {copied === "all" ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />} Copy all citations
            </button>
          </div>
          <ol className="space-y-3">
            {saved.map((s, i) => (
              <li key={savedStudyIdentity(s)} className="flex gap-3 rounded-lg border bg-card p-4 text-sm">
                <span className="font-semibold text-accent">{i + 1}.</span>
                <p className="flex-1 leading-relaxed">{vancouver(s)}</p>
                <div className="flex flex-col gap-1">
                  <button aria-label="Copy citation" onClick={() => copy(s.pmid, vancouver(s))} className="p-1 text-muted-foreground hover:text-accent">
                    {copied === s.pmid ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                  </button>
                  <button aria-label="Remove" onClick={async () => { setRemoveError(""); try { await removeSaved(s); } catch (cause) { setRemoveError(cause instanceof Error ? cause.message : "Could not remove this study."); } }} className="p-1 text-muted-foreground hover:text-destructive"><Trash2 className="h-4 w-4" /></button>
                </div>
              </li>
            ))}
          </ol>
        </>
      )}
    </div>
  );
}
