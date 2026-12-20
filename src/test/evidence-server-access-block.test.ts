import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  records: {} as Record<string, { status: number; message: string; updated_at: string }>,
  from: vi.fn(),
  streamText: vi.fn(),
  createOpenAI: vi.fn(),
}));

vi.mock("@ai-sdk/openai", () => ({ createOpenAI: mocks.createOpenAI }));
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

import { runEvidenceAnalysis } from "@/lib/ai/evidence.server";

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

describe("Evidence Analysis service circuit-breaker recovery", () => {
  beforeEach(() => {
    mocks.records = {};
    mocks.from.mockReset().mockImplementation(() => queryBuilder());
    mocks.streamText.mockReset();
    mocks.createOpenAI.mockReset().mockReturnValue({ responses: () => "mock-model" });
  });

  it("retries after an expired block, refreshes a renewed 402, then blocks the next call", async () => {
    const { APICallError } = await import("ai");
    const ProviderError = APICallError as unknown as new (statusCode: number) => Error;
    const expiredAt = new Date(Date.now() - 11 * 60 * 1000).toISOString();
    mocks.records["evidence-analysis"] = {
      status: 403,
      message: "Previous authorization failure",
      updated_at: expiredAt,
    };
    mocks.streamText.mockImplementation(() => {
      throw new ProviderError(402);
    });
    const studies = [
      { pmid: "12345", doi: "", title: "Study one", journal: "", year: "", pubTypes: [], abstract: [], sourceReferences: [] },
      { pmid: "67890", doi: "", title: "Study two", journal: "", year: "", pubTypes: [], abstract: [], sourceReferences: [] },
    ];
    const signal = new AbortController().signal;

    const retried = await runEvidenceAnalysis("test-key", studies, signal);
    expect(retried).toMatchObject({ ok: false, status: 402 });
    expect(mocks.streamText).toHaveBeenCalledTimes(1);
    expect(mocks.records["evidence-analysis"].status).toBe(402);
    expect(Date.parse(mocks.records["evidence-analysis"].updated_at)).toBeGreaterThan(Date.parse(expiredAt));

    const blocked = await runEvidenceAnalysis("test-key", studies, signal);
    expect(blocked).toMatchObject({ ok: false, status: 402 });
    expect(mocks.streamText).toHaveBeenCalledTimes(1);
  });

  it("does not call the provider when an access-block lookup fails", async () => {
    mocks.from.mockImplementation(() => {
      const query: Record<string, (...args: never[]) => unknown> = {};
      query["select"] = () => query;
      query["eq"] = () => query;
      query["order"] = () => query;
      query["limit"] = () => query;
      query["maybeSingle"] = async () => ({ data: null, error: new Error("database unavailable") });
      return query;
    });
    const studies = [
      { pmid: "12345", doi: "", title: "Study one", journal: "", year: "", pubTypes: [], abstract: [], sourceReferences: [] },
      { pmid: "67890", doi: "", title: "Study two", journal: "", year: "", pubTypes: [], abstract: [], sourceReferences: [] },
    ];
    const result = await runEvidenceAnalysis("test-key", studies, new AbortController().signal);
    expect(result).toMatchObject({ ok: false, status: 503 });
    expect(mocks.streamText).not.toHaveBeenCalled();
  });

  it("returns a cancelled result when the AI stream is aborted before completion", async () => {
    const controller = new AbortController();
    let providerSignal: AbortSignal | undefined;
    let outputRead = false;

    mocks.streamText.mockImplementation((options: { abortSignal: AbortSignal }) => {
      providerSignal = options.abortSignal;
      return {
        fullStream: {
          [Symbol.asyncIterator]() {
            return {
              next: () => new Promise<IteratorResult<never>>((_resolve, reject) => {
                const rejectOnAbort = () => reject(
                  providerSignal?.reason ?? new DOMException("The operation was aborted", "AbortError"),
                );
                if (providerSignal?.aborted) rejectOnAbort();
                else providerSignal?.addEventListener("abort", rejectOnAbort, { once: true });
              }),
            };
          },
        },
        get output() {
          outputRead = true;
          return Promise.resolve({});
        },
      };
    });

    const studies = [
      { pmid: "12345", doi: "", title: "Study one", journal: "", year: "", pubTypes: [], abstract: [], sourceReferences: [] },
      { pmid: "67890", doi: "", title: "Study two", journal: "", year: "", pubTypes: [], abstract: [], sourceReferences: [] },
    ];

    const pending = runEvidenceAnalysis("test-key", studies, controller.signal);
    await vi.waitFor(() => expect(mocks.streamText).toHaveBeenCalledOnce());
    expect(providerSignal).toBe(controller.signal);
    expect(providerSignal?.aborted).toBe(false);

    controller.abort(new DOMException("The operation was aborted", "AbortError"));

    await expect(pending).resolves.toMatchObject({
      ok: false,
      status: 499,
      message: "Analysis stopped. Saved studies are unchanged.",
    });
    expect(providerSignal?.aborted).toBe(true);
    expect(outputRead).toBe(false);
    expect(mocks.records).toEqual({});
  });


  it("withholds fabricated study-field output returned by the AI provider", async () => {
    const studyFields = [
      "objective", "design", "methods", "population", "sampleSize",
      "inclusionCriteria", "followUp", "intervention", "comparator",
      "outcomes", "numericalResults", "effectEstimates", "confidenceIntervals",
      "pValues", "findings", "reportedLimitations",
    ];
    const validStudyOutput = (pmid: string) => ({
      pmid,
      ...Object.fromEntries(studyFields.map((field) => [field, null])),
      evidenceType: "unclear",
      evidenceQuote: null,
    });
    const providerOutput = {
      studies: [
        validStudyOutput("12345"),
        { ...validStudyOutput("67890"), objective: "A fabricated objective absent from the retrieved abstract." },
      ],
      agreements: [],
      disagreements: [],
      limitations: [],
      clinicalImplications: [],
    };
    mocks.streamText.mockReturnValue({
      fullStream: (async function* () {})(),
      output: Promise.resolve(providerOutput),
    });
    const studies = [
      { pmid: "12345", doi: "", title: "Study one", journal: "", year: "", pubTypes: [], abstract: [{ label: "Abstract", text: "This study aimed to evaluate a defined research question." }], sourceReferences: [] },
      { pmid: "67890", doi: "", title: "Study two", journal: "", year: "", pubTypes: [], abstract: [{ label: "Abstract", text: "This study aimed to evaluate another defined research question." }], sourceReferences: [] },
    ];

    const result = await runEvidenceAnalysis("test-key", studies, new AbortController().signal);

    expect(result).toMatchObject({
      ok: false,
      status: 500,
      message: "The AI did not return a verifiable analysis. The original study comparison is still available.",
    });
    expect(result).not.toHaveProperty("analysis");
  });

});
