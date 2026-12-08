import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  records: {} as Record<string, { status: number; message: string; updated_at: string }>,
  from: vi.fn(),
  streamText: vi.fn(),
  createOpenAI: vi.fn(),
}));

vi.mock("@ai-sdk/openai", () => ({
  createOpenAI: mocks.createOpenAI,
}));

vi.mock("ai", () => {
  class MockAPICallError extends Error {
    statusCode: number;
    constructor(statusCode: number) {
      super("mock provider failure");
      this.statusCode = statusCode;
    }
    static isInstance(error: unknown): error is MockAPICallError {
      return error instanceof MockAPICallError;
    }
  }
  return {
    APICallError: MockAPICallError,
    Output: { object: (options: unknown) => options },
    streamText: mocks.streamText,
  };
});

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: mocks.from },
}));

import { runPicoRefinement } from "@/lib/ai/pico.server";

function successfulStream() {
  return {
    fullStream: (async function* () {})(),
    output: Promise.resolve({
      question: "What is the effect of intervention A on outcome B?",
      objectives: ["Assess outcome B after intervention A"],
      clarifications: [],
    }),
  };
}

function queryBuilder() {
  let feature: string | undefined;
  let status: number | undefined;
  const query: Record<string, (...args: never[]) => unknown> = {};
  query["select"] = () => query;
  query["eq"] = (column: string, value: string | number) => {
    if (column === "feature") feature = String(value);
    if (column === "status") status = Number(value);
    return query;
  };
  query["order"] = () => query;
  query["limit"] = () => query;
  query["maybeSingle"] = async () => {
    if (feature) return { data: mocks.records[feature] ?? null, error: null };
    if (status !== undefined) {
      const matches = Object.values(mocks.records)
        .filter((record) => record.status === status)
        .sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at));
      return { data: matches[0] ?? null, error: null };
    }
    return { data: null, error: null };
  };
  query["upsert"] = async (record: { feature: string; status: number; message: string; updated_at: string }) => {
    mocks.records[record.feature] = record;
    return { error: null };
  };
  return query;
}

describe("PICO service circuit-breaker recovery", () => {
  beforeEach(() => {
    mocks.records = {};
    mocks.from.mockReset().mockImplementation(() => queryBuilder());
    mocks.streamText.mockReset();
    mocks.createOpenAI.mockReset().mockReturnValue({ responses: () => "mock-model" });
  });

  it("recovers after expiry, records a renewed provider failure, then blocks the next call", async () => {
    const { APICallError } = await import("ai");
    const ProviderError = APICallError as unknown as new (statusCode: number) => Error;
    const expiredAt = new Date(Date.now() - 11 * 60 * 1000).toISOString();
    mocks.records["pico"] = {
      status: 403,
      message: "Previous authorization failure",
      updated_at: expiredAt,
    };

    mocks.streamText
      .mockReturnValueOnce(successfulStream())
      .mockImplementationOnce(() => {
        throw new ProviderError(402);
      });

    const signal = new AbortController().signal;

    const recovered = await runPicoRefinement("test-key", "A sufficiently detailed research draft", signal);
    expect(recovered.ok).toBe(true);
    expect(mocks.streamText).toHaveBeenCalledTimes(1);

    const failedAgain = await runPicoRefinement("test-key", "A sufficiently detailed research draft", signal);
    expect(failedAgain).toMatchObject({ ok: false, status: 402 });
    expect(mocks.records["pico"].status).toBe(402);
    expect(Date.parse(mocks.records["pico"].updated_at)).toBeGreaterThan(Date.parse(expiredAt));

    const blocked = await runPicoRefinement("test-key", "A sufficiently detailed research draft", signal);
    expect(blocked).toMatchObject({ ok: false, status: 402 });
    expect(mocks.streamText).toHaveBeenCalledTimes(2);
  });

  it("does not call the provider when the access-block lookup fails", async () => {
    mocks.from.mockImplementation(() => {
      const query: Record<string, (...args: never[]) => unknown> = {};
      query["select"] = () => query;
      query["eq"] = () => query;
      query["order"] = () => query;
      query["limit"] = () => query;
      query["maybeSingle"] = async () => ({ data: null, error: new Error("database unavailable") });
      return query;
    });

    const result = await runPicoRefinement(
      "test-key",
      "A sufficiently detailed research draft",
      new AbortController().signal,
    );

    expect(result).toMatchObject({ ok: false, status: 503 });
    expect(mocks.streamText).not.toHaveBeenCalled();
  });
});
