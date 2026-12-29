import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware.custom";
import { createServerFn } from "@tanstack/react-start";
import { getRequest, setResponseHeader } from "@tanstack/react-start/server";
import { evidenceInputSchema, verifiedEvidenceStudiesFromPubMed } from "./evidence";
import { fetchPubMedStudies } from "./pubmed";

export const analyzeEvidence = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => evidenceInputSchema.parse(input))
  .handler(async ({ data, context }) => {
    setResponseHeader("Cache-Control", "no-store");

    // Never trust client-supplied abstracts or identity flags as evidence.
    // Re-fetch each claimed PMID directly from PubMed before invoking the model.
    const pubmedIds = data.studies.map((study) => study.pmid);
    if (pubmedIds.some((id) => !/^[1-9]\d*$/.test(id)) || new Set(pubmedIds).size !== pubmedIds.length) {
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
    const verifiedStudies = verifiedEvidenceStudiesFromPubMed(data.studies, authoritative);
    if (!verifiedStudies) {
      return { ok: false as const, status: 422, message: "The selected title or abstract did not exactly match the independently retrieved PubMed record. No evidence analysis was performed." };
    }

    const apiKey = process.env["LOVABLE_API_KEY"];
    if (!apiKey) return { ok: false as const, status: 503, message: "AI Evidence Analysis is not configured. You can still compare the original source-linked study data below." };

    const { reserveAiUsage, settleAiUsage } = await import("./ai/quota.server");
    const reservation = await reserveAiUsage(context.userId, "evidence-analysis");
    if (!reservation.ok) {
      return reservation.kind === "exhausted"
        ? { ok: false as const, status: 429, message: "Daily Evidence Analysis limit reached (3 per UTC day). Try again after the daily reset." }
        : { ok: false as const, status: 503, message: "AI usage limits could not be checked. No analysis was started." };
    }

    try {
      const { runEvidenceAnalysis } = await import("./ai/evidence.server");
      const result = await runEvidenceAnalysis(apiKey, verifiedStudies, getRequest().signal);
      if (result.ok && result.runId) setResponseHeader("X-Lovable-AIG-Run-ID", result.runId);
      const settled = await settleAiUsage(reservation.reservationId, result.quotaOutcome);
      if (!settled) console.error("Evidence AI quota settlement deferred; reservation will expire safely.");
      return result;
    } catch (error) {
      // An unexpected exception may occur after provider dispatch. Leave the
      // reservation pending so expiry fails closed instead of risking a free retry.
      console.error("AI quota settlement deferred after an unexpected error; reservation will expire safely.");
      throw error;
    }
  });
