import { createServerFn } from "@tanstack/react-start";
import { getRequest, setResponseHeader } from "@tanstack/react-start/server";
import { draftSchema } from "./pico";

export const refinePico = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => draftSchema.parse(input))
  .handler(async ({ data }) => {
    setResponseHeader("Cache-Control", "no-store");
    const apiKey = process.env["LOVABLE_API_KEY"];
    if (!apiKey) return { ok: false as const, status: 401, message: "AI is not configured. Your draft is unchanged." };

    const request = getRequest();
    const { consumeAnonymousAiRequestLimit } = await import("./ai/rate-limit.server");
    const limit = await consumeAnonymousAiRequestLimit(request);
    if (!limit.ok) {
      if (limit.status === 429) setResponseHeader("Retry-After", String(limit.retryAfterSeconds));
      return { ok: false as const, status: limit.status, message: limit.message };
    }

    const { runPicoRefinement } = await import("./ai/pico.server");
    const result = await runPicoRefinement(apiKey, data.draft, request.signal);
    if (result.ok && result.runId) setResponseHeader("X-Lovable-AIG-Run-ID", result.runId);
    return result;
  });