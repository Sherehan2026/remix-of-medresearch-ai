import { describe, expect, it } from "vitest";
import { resolveAiAccessBlock } from "@/lib/ai/access-blocks";

describe("AI access block resolution", () => {
  it("fails closed when the feature-specific lookup fails", () => {
    expect(resolveAiAccessBlock(
      { data: null, error: new Error("database unavailable") },
      { data: null, error: null },
    )).toEqual({ kind: "unavailable" });
  });

  it("fails closed when the provider-wide lookup fails", () => {
    expect(resolveAiAccessBlock(
      { data: null, error: null },
      { data: null, error: new Error("database unavailable") },
    )).toEqual({ kind: "unavailable" });
  });

  it("blocks when the feature has an authorization failure", () => {
    expect(resolveAiAccessBlock(
      { data: { status: 403 }, error: null },
      { data: null, error: null },
    )).toEqual({ kind: "blocked", status: 403 });
  });

  it("prioritizes provider-wide credit exhaustion over feature-specific blocks", () => {
    expect(resolveAiAccessBlock(
      { data: { status: 403 }, error: null },
      { data: { status: 402 }, error: null },
    )).toEqual({ kind: "blocked", status: 402 });
  });

  it("allows a request only when both lookups succeed and no block exists", () => {
    expect(resolveAiAccessBlock(
      { data: null, error: null },
      { data: null, error: null },
    )).toEqual({ kind: "allowed" });
  });

  it("does not mistake a missing feature row for a provider outage", () => {
    expect(resolveAiAccessBlock(
      { data: null, error: null },
      { data: { status: 402 }, error: null },
    )).toEqual({ kind: "blocked", status: 402 });
  });
});
