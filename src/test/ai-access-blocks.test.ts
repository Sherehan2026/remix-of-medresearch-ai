import { describe, expect, it } from "vitest";
import { AI_ACCESS_BLOCK_TTL_MS, resolveAiAccessBlock } from "@/lib/ai/access-blocks";

const now = Date.parse("2026-12-08T12:00:00.000Z");
const active = (status: number) => ({ data: { status, updated_at: new Date(now - 60_000).toISOString() }, error: null });
const empty = { data: null, error: null };

describe("AI access block resolution", () => {
  it("fails closed when the feature-specific lookup fails", () => {
    expect(resolveAiAccessBlock(
      { data: null, error: new Error("database unavailable") },
      empty,
      now,
    )).toEqual({ kind: "unavailable" });
  });

  it("fails closed when the provider-wide lookup fails", () => {
    expect(resolveAiAccessBlock(
      empty,
      { data: null, error: new Error("database unavailable") },
      now,
    )).toEqual({ kind: "unavailable" });
  });

  it("blocks while a feature-specific authorization failure is fresh", () => {
    expect(resolveAiAccessBlock(active(403), empty, now)).toEqual({ kind: "blocked", status: 403 });
  });

  it("prioritizes fresh provider-wide credit exhaustion", () => {
    expect(resolveAiAccessBlock(active(403), active(402), now)).toEqual({ kind: "blocked", status: 402 });
  });

  it("allows a request only when both lookups succeed and no block exists", () => {
    expect(resolveAiAccessBlock(empty, empty, now)).toEqual({ kind: "allowed" });
  });

  it("does not mistake a missing feature row for a provider outage", () => {
    expect(resolveAiAccessBlock(empty, active(402), now)).toEqual({ kind: "blocked", status: 402 });
  });

  it("does not let an expired provider block hide a fresh feature block", () => {
    const expiredProvider = {
      data: { status: 402, updated_at: new Date(now - AI_ACCESS_BLOCK_TTL_MS - 1).toISOString() },
      error: null,
    };
    expect(resolveAiAccessBlock(active(403), expiredProvider, now)).toEqual({ kind: "blocked", status: 403 });
  });

  it("allows recovery after the circuit-breaker TTL expires", () => {
    const expired = {
      data: { status: 403, updated_at: new Date(now - AI_ACCESS_BLOCK_TTL_MS - 1).toISOString() },
      error: null,
    };
    expect(resolveAiAccessBlock(expired, empty, now)).toEqual({ kind: "allowed" });
  });

  it("keeps a block active just before the TTL expires", () => {
    const almostExpired = {
      data: { status: 403, updated_at: new Date(now - AI_ACCESS_BLOCK_TTL_MS + 1).toISOString() },
      error: null,
    };
    expect(resolveAiAccessBlock(almostExpired, empty, now)).toEqual({ kind: "blocked", status: 403 });
  });

  it("fails closed for malformed block timestamps", () => {
    const malformed = { data: { status: 403, updated_at: "not-a-date" }, error: null };
    expect(resolveAiAccessBlock(malformed, empty, now)).toEqual({ kind: "blocked", status: 403 });
  });

  it("keeps future-dated records blocked rather than treating clock skew as expiry", () => {
    const future = { data: { status: 403, updated_at: new Date(now + 60_000).toISOString() }, error: null };
    expect(resolveAiAccessBlock(future, empty, now)).toEqual({ kind: "blocked", status: 403 });
  });
});
