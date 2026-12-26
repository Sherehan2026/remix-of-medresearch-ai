export type AiQuotaFeature = "pico" | "evidence-analysis";
export type AiQuotaReservation =
  | { ok: true; reservationId: string; used: number; remaining: number; resetsAt: string }
  | { ok: false; kind: "exhausted"; used: number; remaining: 0; resetsAt: string }
  | { ok: false; kind: "unavailable" };

type ReserveRow = {
  allowed: boolean;
  reservation_id: string | null;
  used: number;
  remaining: number;
  resets_at: string;
};

type QuotaRpcClient = {
  rpc: (name: string, args: Record<string, unknown>) => Promise<{
    data: ReserveRow[] | boolean | null;
    error: { code?: string } | null;
  }>;
};

export async function reserveAiUsage(userId: string, feature: AiQuotaFeature): Promise<AiQuotaReservation> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const client = supabaseAdmin as unknown as QuotaRpcClient;
    const { data, error } = await client.rpc("reserve_ai_usage", {
      p_user_id: userId,
      p_feature: feature,
    });
    if (error || !Array.isArray(data) || !data[0]) {
      if (error) console.error("AI quota reservation failed", error.code);
      return { ok: false, kind: "unavailable" };
    }
    const row = data[0];
    if (!row.allowed) {
      return { ok: false, kind: "exhausted", used: row.used, remaining: 0, resetsAt: row.resets_at };
    }
    if (!row.reservation_id) return { ok: false, kind: "unavailable" };
    return {
      ok: true,
      reservationId: row.reservation_id,
      used: row.used,
      remaining: row.remaining,
      resetsAt: row.resets_at,
    };
  } catch (error) {
    console.error("AI quota reservation unavailable", error instanceof Error ? error.name : "unknown");
    return { ok: false, kind: "unavailable" };
  }
}

export async function settleAiUsage(reservationId: string, outcome: "consume" | "refund"): Promise<boolean> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const client = supabaseAdmin as unknown as QuotaRpcClient;
    const { data, error } = await client.rpc("settle_ai_usage", {
      p_reservation_id: reservationId,
      p_outcome: outcome,
    });
    if (error || data !== true) {
      if (error) console.error("AI quota settlement failed", error.code);
      return false;
    }
    return true;
  } catch (error) {
    console.error("AI quota settlement unavailable", error instanceof Error ? error.name : "unknown");
    return false;
  }
}
