import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { createServerFn } from "@tanstack/react-start";
import { getRequest, setResponseHeader } from "@tanstack/react-start/server";
import { evidenceInputSchema, hasExactPubMedRecordSet, hasVerifiableAbstract, matchesAuthoritativePubMedStudy, toEvidenceStudy } from "./evidence";
import { fetchPubMedStudies } from "./pubmed";

export const analyzeEvidence = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => evidenceInputSchema.parse(input))
  .handler(async ({ data }) => {
    setResponseHeader("Cache-Control", "no-store");

    // Never trust client-supplied abstracts or identity flags as evidence.
    // Re-fetch each claimed PMID directly from PubMed before invoking the model.
    const pubmedIds = data.studies.map((study) => study.pmid);
    if (pubmedIds.some((id) => !/^\d+$/.test(id)) || new Set(pubmedIds).size !== pubmedIds.length) {
      return { ok: false as const, status: 422, message: "The selected records do not have distinct, verifiable PubMed identifiers. No evidence analysis was performed." };
    }
    let authoritative: Awaited<ReturnType<typeof fetchPubMedStudies>>;
    const requestSignal = getRequest().signal;
    try {
      authoritative = await fetchPubMedStudies(pubmedIds, requestSignal);
    } catch {
      if (requestSignal.aborted) {
        return { ok: false as const, status: 499, message: "Analysis stopped. Saved studies are unchanged." };
      }
      return { ok: false as const, status: 503, message: "PubMed could not independently verify the selected records. No evidence analysis was performed." };
    }
    const byPmid = new Map(authoritative.map((study) => [study.pmid, study]));
    const verified = data.studies.every((candidate, index) => {
      const source = byPmid.get(pubmedIds[index] ?? "");
      return Boolean(source && hasVerifiableAbstract(source) && matchesAuthoritativePubMedStudy(candidate, source));
    });
    if (!verified || !hasExactPubMedRecordSet(pubmedIds, authoritative)) {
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