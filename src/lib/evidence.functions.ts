import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { createServerFn } from "@tanstack/react-start";
import { getRequest, setResponseHeader } from "@tanstack/react-start/server";
import { evidenceInputSchema, toEvidenceStudy } from "./evidence";
import { fetchPubMedStudies } from "./pubmed";

export const analyzeEvidence = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => evidenceInputSchema.parse(input))
  .handler(async ({ data }) => {
    setResponseHeader("Cache-Control", "no-store");

    // Never trust client-supplied abstracts or identity flags as evidence.
    // Re-fetch each claimed PMID directly from PubMed before invoking the model.
    const pubmedIds = data.studies.map((study) => study.sourceReferences.find(
      (reference) => reference.provider === "PubMed" && reference.identifierType === "pmid",
    )?.identifier ?? "");
    if (pubmedIds.some((id) => !/^\d+$/.test(id)) || new Set(pubmedIds).size !== pubmedIds.length) {
      return { ok: false as const, status: 422, message: "The selected records do not have distinct, verifiable PubMed identifiers. No evidence analysis was performed." };
    }
    let authoritative: Awaited<ReturnType<typeof fetchPubMedStudies>>;
    try {
      authoritative = await fetchPubMedStudies(pubmedIds);
    } catch {
      return { ok: false as const, status: 503, message: "PubMed could not independently verify the selected records. No evidence analysis was performed." };
    }
    const byPmid = new Map(authoritative.map((study) => [study.pmid, study]));
    const normalize = (value: string) => value.replace(/\s+/g, " ").trim();
    const matchesAbstract = (candidate: typeof data.studies[number], source: NonNullable<typeof authoritative[number]>) => {
      if (candidate.abstract.length === 0) return true;
      const candidateText = candidate.abstract.map((part) => normalize(part.text)).filter(Boolean);
      const sourceText = source.abstract.map((part) => normalize(part.text)).filter(Boolean);
      return candidateText.length === sourceText.length && candidateText.every((part, index) => part === sourceText[index]);
    };
    const verified = data.studies.every((candidate, index) => {
      const source = byPmid.get(pubmedIds[index] ?? "");
      if (!source || candidate.abstract.length > 0 && (
        candidate.abstractSource?.provider !== "PubMed"
        || candidate.abstractSource.identifierType !== "pmid"
        || candidate.abstractSource.identifier !== source.pmid
      )) return false;
      if (candidate.pmid !== source.pmid) return false;
      if (normalize(candidate.title).toLocaleLowerCase() !== normalize(source.title).toLocaleLowerCase()) return false;
      if (normalize(candidate.doi).toLowerCase() !== normalize(source.doi).toLowerCase()) return false;
      if (normalize(candidate.year) !== normalize(source.year)) return false;
      if (normalize(candidate.journal).toLocaleLowerCase() !== normalize(source.journalFull || source.journal).toLocaleLowerCase()) return false;
      if (JSON.stringify(candidate.pubTypes) !== JSON.stringify(source.pubTypes)) return false;
      return matchesAbstract(candidate, source);
    });
    if (!verified || byPmid.size !== data.studies.length) {
      return { ok: false as const, status: 422, message: "The selected title or abstract did not exactly match the independently retrieved PubMed record. No evidence analysis was performed." };
    }

    const apiKey = process.env["LOVABLE_API_KEY"];
    if (!apiKey) return { ok: false as const, status: 503, message: "AI Evidence Analysis is not configured. You can still compare the original source-linked study data below." };
    const { runEvidenceAnalysis } = await import("./ai/evidence.server");
    const verifiedStudies = authoritative.map(toEvidenceStudy);
    const result = await runEvidenceAnalysis(apiKey, verifiedStudies, getRequest().signal);
    if (result.ok && result.runId) setResponseHeader("X-Lovable-AIG-Run-ID", result.runId);
    return result;
  });