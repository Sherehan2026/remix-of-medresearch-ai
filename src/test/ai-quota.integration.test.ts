import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { randomUUID } from "node:crypto";

const supabaseUrl = process.env["SUPABASE_URL"] ?? "";
const publishableKey = process.env["SUPABASE_PUBLISHABLE_KEY"] ?? "";
const serviceRoleKey = process.env["SUPABASE_SERVICE_ROLE_KEY"] ?? "";
const host = supabaseUrl ? new URL(supabaseUrl).hostname : "";
const enabled = Boolean(
  supabaseUrl && publishableKey && serviceRoleKey &&
  ["127.0.0.1", "localhost", "::1"].includes(host),
);

describe.skipIf(!enabled)("atomic daily AI quota integration", () => {
  let admin: SupabaseClient<Database>;
  let anon: SupabaseClient<Database>;
  let authenticated: SupabaseClient<Database>;
  let userId = "";
  const cleanupUserIds: string[] = [];

  beforeAll(async () => {
    admin = createClient<Database>(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    anon = createClient<Database>(supabaseUrl, publishableKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    authenticated = createClient<Database>(supabaseUrl, publishableKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const password = `Quota-Test-${randomUUID()}-aA1!`;
    const created = await admin.auth.admin.createUser({
      email: `quota-${randomUUID()}@example.test`,
      password,
      email_confirm: true,
    });
    if (created.error || !created.data.user) {
      throw new Error(`Could not create isolated quota test user: ${created.error?.message ?? "missing user"}`);
    }
    userId = created.data.user.id;
    cleanupUserIds.push(userId);

    const signedIn = await authenticated.auth.signInWithPassword({
      email: created.data.user.email!,
      password,
    });
    if (signedIn.error || !signedIn.data.session) {
      throw new Error(`Could not sign in isolated quota test user: ${signedIn.error?.message ?? "missing session"}`);
    }
  }, 30_000);

  async function createIsolatedQuotaUser(): Promise<string> {
    const created = await admin.auth.admin.createUser({
      email: `quota-isolated-${randomUUID()}@example.test`,
      password: `Quota-Isolated-${randomUUID()}-aA1!`,
      email_confirm: true,
    });
    if (created.error || !created.data.user) {
      throw new Error(`Could not create isolated quota test user: ${created.error?.message ?? "missing user"}`);
    }
    cleanupUserIds.push(created.data.user.id);
    return created.data.user.id;
  }

  afterAll(async () => {
    for (const id of cleanupUserIds) {
      const removed = await admin.auth.admin.deleteUser(id);
      if (removed.error) throw new Error(`Could not remove quota test user: ${removed.error.message}`);
    }
  });

  it("enforces five PICO reservations under concurrent requests", async () => {
    const results = await Promise.all(
      Array.from({ length: 8 }, () => admin.rpc("reserve_ai_usage", {
        p_user_id: userId,
        p_feature: "pico",
      })),
    );
    for (const result of results) expect(result.error).toBeNull();
    const rows = results.flatMap((result) => result.data ?? []);
    expect(rows.filter((row) => row.allowed)).toHaveLength(5);
    expect(rows.filter((row) => !row.allowed)).toHaveLength(3);
    const reservations = rows.filter((row) => row.allowed && row.reservation_id);
    expect(reservations).toHaveLength(5);

    const firstReservationId = reservations[0]?.reservation_id;
    if (!firstReservationId) {
      throw new Error("Expected an allowed PICO reservation ID before refunding.");
    }

    const refunded = await admin.rpc("settle_ai_usage", {
      p_reservation_id: firstReservationId,
      p_outcome: "refund",
    });
    expect(refunded).toMatchObject({ data: true, error: null });

    const idempotentRefund = await admin.rpc("settle_ai_usage", {
      p_reservation_id: firstReservationId,
      p_outcome: "refund",
    });
    expect(idempotentRefund).toMatchObject({ data: true, error: null });

    const conflictingSettlement = await admin.rpc("settle_ai_usage", {
      p_reservation_id: firstReservationId,
      p_outcome: "consume",
    });
    expect(conflictingSettlement).toMatchObject({ data: false, error: null });

    const replacement = await admin.rpc("reserve_ai_usage", {
      p_user_id: userId,
      p_feature: "pico",
    });
    expect(replacement.error).toBeNull();
    expect(replacement.data?.[0]?.allowed).toBe(true);
    expect(replacement.data?.[0]?.remaining).toBe(0);

    const replacementReservationId = replacement.data?.[0]?.reservation_id;
    if (!replacementReservationId) {
      throw new Error("Expected a replacement reservation ID before consuming it.");
    }

    const consumed = await admin.rpc("settle_ai_usage", {
      p_reservation_id: replacementReservationId,
      p_outcome: "consume",
    });
    expect(consumed).toMatchObject({ data: true, error: null });

    const idempotentConsume = await admin.rpc("settle_ai_usage", {
      p_reservation_id: replacementReservationId,
      p_outcome: "consume",
    });
    expect(idempotentConsume).toMatchObject({ data: true, error: null });

    const conflictingRefund = await admin.rpc("settle_ai_usage", {
      p_reservation_id: replacementReservationId,
      p_outcome: "refund",
    });
    expect(conflictingRefund).toMatchObject({ data: false, error: null });
  });

  it("counts expired unsettled reservations against the daily limit (fail closed)", async () => {
    const isolatedUserId = await createIsolatedQuotaUser();
    const expiredReservationIds: string[] = [];

    // Simulate five provider calls whose settlement could not be confirmed.
    // Each expired reservation must continue to occupy one daily quota slot.
    for (let index = 0; index < 5; index += 1) {
      const reserved = await admin.rpc("reserve_ai_usage", {
        p_user_id: isolatedUserId,
        p_feature: "pico",
      });
      expect(reserved.error).toBeNull();
      expect(reserved.data?.[0]?.allowed).toBe(true);
      const reservationId = reserved.data?.[0]?.reservation_id;
      if (!reservationId) throw new Error("Expected an expiring reservation ID.");
      expiredReservationIds.push(reservationId);

      const expired = await admin.from("ai_usage_reservations")
        .update({ expires_at: new Date(Date.now() - 60_000).toISOString() })
        .eq("id", reservationId);
      expect(expired.error).toBeNull();
    }

    const firstExpiredReservationId = expiredReservationIds[0];
    if (!firstExpiredReservationId) {
      throw new Error("Expected at least one expired reservation ID.");
    }

    const consume = await admin.rpc("settle_ai_usage", {
      p_reservation_id: firstExpiredReservationId,
      p_outcome: "consume",
    });
    expect(consume).toMatchObject({ data: false, error: null });

    const refund = await admin.rpc("settle_ai_usage", {
      p_reservation_id: firstExpiredReservationId,
      p_outcome: "refund",
    });
    expect(refund).toMatchObject({ data: false, error: null });

    const stored = await admin.from("ai_usage_reservations")
      .select("status")
      .eq("id", firstExpiredReservationId)
      .single();
    expect(stored).toMatchObject({ data: { status: "expired" }, error: null });

    // A sixth request must be denied even though all five settlements were lost.
    const overLimit = await admin.rpc("reserve_ai_usage", {
      p_user_id: isolatedUserId,
      p_feature: "pico",
    });
    expect(overLimit.error).toBeNull();
    expect(overLimit.data?.[0]).toMatchObject({
      allowed: false,
      used: 5,
      remaining: 0,
      reservation_id: null,
    });
  });

  it("allows exactly one outcome when consume races refund", async () => {
    const isolatedUserId = await createIsolatedQuotaUser();
    const reserved = await admin.rpc("reserve_ai_usage", {
      p_user_id: isolatedUserId,
      p_feature: "evidence-analysis",
    });
    expect(reserved.error).toBeNull();
    const reservationId = reserved.data?.[0]?.reservation_id;
    if (!reservationId) throw new Error("Expected a reservation ID for competing settlement.");

    const nullOutcome = await admin.rpc("settle_ai_usage", {
      p_reservation_id: reservationId,
      p_outcome: null as unknown as string,
    });
    expect(nullOutcome.error).not.toBeNull();

    const unchanged = await admin.from("ai_usage_reservations")
      .select("status")
      .eq("id", reservationId)
      .single();
    expect(unchanged).toMatchObject({ data: { status: "reserved" }, error: null });

    const outcomes = await Promise.all([
      admin.rpc("settle_ai_usage", { p_reservation_id: reservationId, p_outcome: "consume" }),
      admin.rpc("settle_ai_usage", { p_reservation_id: reservationId, p_outcome: "refund" }),
    ]);
    for (const outcome of outcomes) expect(outcome.error).toBeNull();
    expect(outcomes.filter((outcome) => outcome.data === true)).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome.data === false)).toHaveLength(1);

    const stored = await admin.from("ai_usage_reservations")
      .select("status")
      .eq("id", reservationId)
      .single();
    expect(stored.error).toBeNull();
    expect(["consumed", "refunded"]).toContain(stored.data?.status);
  });

  it("enforces three independent evidence-analysis reservations", async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }, () => admin.rpc("reserve_ai_usage", {
        p_user_id: userId,
        p_feature: "evidence-analysis",
      })),
    );
    for (const result of results) expect(result.error).toBeNull();
    const rows = results.flatMap((result) => result.data ?? []);
    expect(rows.filter((row) => row.allowed)).toHaveLength(3);
    expect(rows.filter((row) => !row.allowed)).toHaveLength(2);
  });


  it("fails closed when the quota RPC endpoint is unreachable before database execution", async () => {
    const isolatedUserId = await createIsolatedQuotaUser();
    const quotaDate = new Date().toISOString().slice(0, 10);
    const before = await admin.from("ai_usage_reservations")
      .select("id")
      .eq("user_id", isolatedUserId)
      .eq("feature", "pico")
      .eq("quota_date", quotaDate);
    expect(before.error).toBeNull();

    // A refused local connection deterministically simulates an unavailable
    // database/API endpoint without stopping or mutating the shared test stack.
    const unavailable = createClient("http://127.0.0.1:1", serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const failed = await unavailable.rpc("reserve_ai_usage", {
      p_user_id: isolatedUserId,
      p_feature: "pico",
    });
    expect(failed.error).not.toBeNull();

    const after = await admin.from("ai_usage_reservations")
      .select("id")
      .eq("user_id", isolatedUserId)
      .eq("feature", "pico")
      .eq("quota_date", quotaDate);
    expect(after.error).toBeNull();
    expect(after.data).toHaveLength(before.data?.length ?? 0);
  });

  it("retries settlement safely after the database committed but the response was lost", async () => {
    const isolatedUserId = await createIsolatedQuotaUser();
    const reservationIds: string[] = [];
    for (let index = 0; index < 3; index += 1) {
      const reserved = await admin.rpc("reserve_ai_usage", {
        p_user_id: isolatedUserId,
        p_feature: "evidence-analysis",
      });
      expect(reserved.error).toBeNull();
      expect(reserved.data?.[0]?.allowed).toBe(true);
      const id = reserved.data?.[0]?.reservation_id;
      if (!id) throw new Error("Expected a reservation ID before simulating response loss.");
      reservationIds.push(id);
    }

    const reservationId = reservationIds[0];
    if (!reservationId) throw new Error("Expected a reservation ID for lost-response retry.");

    // Let the real RPC reach PostgREST and PostgreSQL, read the successful
    // HTTP response inside the transport, then drop it before supabase-js sees
    // the acknowledgement. This exercises a committed operation with a lost
    // client-visible response rather than manufacturing an error object.
    const lostAcknowledgementClient = createClient<Database>(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
      global: {
        fetch: async (input, init) => {
          const response = await fetch(input, init);
          const requestUrl = typeof input === "string"
            ? input
            : input instanceof URL
              ? input.href
              : input.url;
          if (requestUrl.includes("/rest/v1/rpc/settle_ai_usage")) {
            await response.clone().arrayBuffer();
            throw new TypeError("simulated transport loss after database commit");
          }
          return response;
        },
      },
    });
    const lostResponse = await lostAcknowledgementClient.rpc("settle_ai_usage", {
      p_reservation_id: reservationId,
      p_outcome: "refund",
    });
    expect(lostResponse.error).not.toBeNull();

    // Verify the DB commit independently before retrying the operation.
    const committedState = await admin.from("ai_usage_reservations")
      .select("status")
      .eq("id", reservationId)
      .single();
    expect(committedState).toMatchObject({ data: { status: "refunded" }, error: null });

    const retry = await admin.rpc("settle_ai_usage", {
      p_reservation_id: reservationId,
      p_outcome: "refund",
    });
    expect(retry).toMatchObject({ data: true, error: null });

    const stored = await admin.from("ai_usage_reservations")
      .select("status")
      .eq("id", reservationId)
      .single();
    expect(stored).toMatchObject({ data: { status: "refunded" }, error: null });

    const replacement = await admin.rpc("reserve_ai_usage", {
      p_user_id: isolatedUserId,
      p_feature: "evidence-analysis",
    });
    expect(replacement.error).toBeNull();
    expect(replacement.data?.[0]?.allowed).toBe(true);

    const noSecondRefund = await admin.rpc("reserve_ai_usage", {
      p_user_id: isolatedUserId,
      p_feature: "evidence-analysis",
    });
    expect(noSecondRefund.error).toBeNull();
    expect(noSecondRefund.data?.[0]).toMatchObject({
      allowed: false,
      used: 3,
      remaining: 0,
      reservation_id: null,
    });
  });

  it("keeps reservation data and both privileged RPCs inaccessible to anon and authenticated users", async () => {
    const clients = [
      { role: "anon", client: anon },
      { role: "authenticated", client: authenticated },
    ] as const;

    for (const { role, client } of clients) {
      const tableRead = await client.from("ai_usage_reservations").select("id").limit(1);
      expect(tableRead.error, `${role} must not read reservation records`).not.toBeNull();

      const tableInsert = await client.from("ai_usage_reservations").insert({
        user_id: userId,
        feature: "pico",
        quota_date: new Date().toISOString().slice(0, 10),
        status: "reserved",
        expires_at: new Date(Date.now() + 60_000).toISOString(),
      });
      expect(tableInsert.error, `${role} must not create reservation records`).not.toBeNull();

      const reserveRpc = await client.rpc("reserve_ai_usage", {
        p_user_id: userId,
        p_feature: "pico",
      });
      expect(reserveRpc.error, `${role} must not execute reserve_ai_usage`).not.toBeNull();

      const settleRpc = await client.rpc("settle_ai_usage", {
        p_reservation_id: randomUUID(),
        p_outcome: "refund",
      });
      expect(settleRpc.error, `${role} must not execute settle_ai_usage`).not.toBeNull();
    }
  });
});
