import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware.custom";
import { createServerFn } from "@tanstack/react-start";
import { getRequest, setResponseHeader } from "@tanstack/react-start/server";
import { draftSchema } from "./pico";

export const refinePico = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => draftSchema.parse(input))
  .handler(async ({ data }) => {
    setResponseHeader("Cache-Control", "no-store");
    const apiKey = process.env["LOVABLE_API_KEY"];
    if (!apiKey) return { ok: false as const, status: 503, message: "AI is not configured. Your draft is unchanged." };
    const { runPicoRefinement } = await import("./ai/pico.server");
    const result = await runPicoRefinement(apiKey, data.draft, getRequest().signal);
    setResponseHeader("Cache-Control", "no-store");
    if (result.ok && result.runId) setResponseHeader("X-Lovable-AIG-Run-ID", result.runId);
    return result;
  });