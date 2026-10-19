import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { useSaved } from "@/lib/library";
import { NotYet, PageHeader } from "@/components/AppShell";

export const Route = createFileRoute("/compare")({
  head: () => ({
    meta: [
      { title: "Compare Evidence — MedResearch AI" },
      { name: "description", content: "Compare saved PubMed studies side by side." },
      { property: "og:title", content: "Compare Evidence — MedResearch AI" },
      { property: "og:description", content: "Compare saved PubMed studies side by side." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: Compare,
});

function Compare() {
  const saved = useSaved();
  const [sel, setSel] = useState<string[]>([]);
  const chosen = saved.filter((s) => sel.includes(s.pmid));
  const toggle = (id: string) => setSel((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id].slice(-4)));
  return (
    <div>
      <PageHeader title="Compare Evidence" sub="Select up to 4 saved studies to view their published details side by side." />
      <NotYet>AI-generated comparison and evidence synthesis. This view shows only the original PubMed data — the appraisal is yours.</NotYet>
      {saved.length < 2 ? (
        <p className="mt-6 rounded-lg border p-6 text-center text-sm text-muted-foreground">
          Save at least two studies from <Link to="/search" className="font-medium text-accent">Search</Link> to compare them.
        </p>
      ) : (
        <>
          <div className="mt-6 space-y-2">
            {saved.map((s) => (
              <label key={s.pmid} className="flex cursor-pointer gap-3 rounded-md border p-3 text-sm has-[:checked]:border-accent">
                <input type="checkbox" checked={sel.includes(s.pmid)} onChange={() => toggle(s.pmid)} className="mt-1 accent-[var(--accent)]" />
                <span><span className="font-medium">{s.title}</span> <span className="text-muted-foreground">({s.year})</span></span>
              </label>
            ))}
          </div>
          {chosen.length > 0 && (
            <div className="mt-6 overflow-x-auto">
              <table className="w-full min-w-[640px] border-collapse text-sm">
                <tbody>
                  {([
                    ["Title", (s) => s.title],
                    ["Year", (s) => s.year],
                    ["Journal", (s) => s.journalFull || s.journal],
                    ["Study type", (s) => s.pubTypes.join(", ")],
                    ["Authors", (s) => s.authors.slice(0, 3).join(", ") + (s.authors.length > 3 ? ", et al." : "")],
                    ["Abstract", (s) => s.abstract.map((a) => (a.label ? `${a.label}: ` : "") + a.text).join(" ") || "Not available"],
                  ] as [string, (s: (typeof chosen)[number]) => string][]).map(([label, fn]) => (
                    <tr key={label} className="border-b align-top">
                      <th className="w-28 bg-muted p-3 text-left font-medium">{label}</th>
                      {chosen.map((s) => <td key={s.pmid} className="p-3 leading-relaxed">{fn(s)}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
