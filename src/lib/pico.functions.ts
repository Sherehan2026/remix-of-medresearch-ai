import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware.custom";
import { createServerFn } from "@tanstack/react-start";
import { getRequest, setResponseHeader } from "@tanstack/react-start/server";
import { draftSchema } from "./pico";

export const refinePico = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => draftSchema.parse(input))
  .handler(async ({ data, context }) => {
    setResponseHeader("Cache-Control", "no-store");
    const apiKey = process.env["LOVABLE_API_KEY"];
    if (!apiKey) return { ok: false as const, status: 503, message: "AI is not configured. Your draft is unchanged." };

    const { reserveAiUsage, settleAiUsage } = await import("./ai/quota.server");
    const reservation = await reserveAiUsage(context.userId, "pico");
    if (!reservation.ok) {
      return reservation.kind === "exhausted"
        ? { ok: false as const, status: 429, message: "Daily PICO limit reached (5 per UTC day). Try again after the daily reset." }
        : { ok: false as const, status: 503, message: "AI usage limits could not be checked. Your draft is unchanged." };
    }

    try {
      const { runPicoRefinement } = await import("./ai/pico.server");
      const result = await runPicoRefinement(apiKey, data.draft, getRequest().signal);
      if (result.ok && result.runId) setResponseHeader("X-Lovable-AIG-Run-ID", result.runId);
      const settled = await settleAiUsage(reservation.reservationId, result.quotaOutcome);
      if (!settled) console.error("PICO AI quota settlement deferred; reservation will expire safely.");
      return result;
    } catch (error) {
      // An unexpected exception may occur after provider dispatch. Leave the
      // reservation pending so expiry fails closed instead of risking a free retry.
      console.error("AI quota settlement deferred after an unexpected error; reservation will expire safely.");
      throw error;
    }
  });
