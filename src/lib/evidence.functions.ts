import { createServerFn } from "@tanstack/react-start";
import { getRequest, setResponseHeader } from "@tanstack/react-start/server";
import { evidenceInputSchema } from "./evidence";

export const analyzeEvidence = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => evidenceInputSchema.parse(input))
  .handler(async ({ data }) => {
    setResponseHeader("Cache-Control", "no-store");
    const apiKey = process.env["LOVABLE_API_KEY"];
    if (!apiKey) return { ok: false as const, status: 401, message: "AI Evidence Analysis is not configured. You can still compare the original PubMed data below." };

    const request = getRequest();
    const { consumeAnonymousAiRequestLimit } = await import("./ai/rate-limit.server");
    const limit = await consumeAnonymousAiRequestLimit(request);
    if (!limit.ok) {
      if (limit.status === 429) setResponseHeader("Retry-After", String(limit.retryAfterSeconds));
      return { ok: false as const, status: limit.status, message: limit.message };
    }

    const { runEvidenceAnalysis } = await import("./ai/evidence.server");
    const result = await runEvidenceAnalysis(apiKey, data.studies, request.signal);
    if (result.ok && result.runId) setResponseHeader("X-Lovable-AIG-Run-ID", result.runId);
    return result;
  });