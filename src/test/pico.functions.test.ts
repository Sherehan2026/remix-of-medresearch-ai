import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authMiddleware: undefined as undefined | ((args: { next: (args?: unknown) => Promise<unknown> }) => Promise<unknown>),
  middlewareFunctions: [] as unknown[],
  inputValidator: undefined as undefined | ((input: unknown) => unknown),
  handler: undefined as undefined | ((args: { data: unknown; context?: { userId: string; claims: Record<string, unknown> } }) => Promise<unknown>),
  getRequest: vi.fn(),
  createClient: vi.fn(),
  getClaims: vi.fn(),
  reserveAiUsage: vi.fn(),
  settleAiUsage: vi.fn(),
  runPicoRefinement: vi.fn(),
  setResponseHeader: vi.fn(),
}));

vi.mock("@tanstack/react-start", () => ({
  createMiddleware: () => ({
    server: (handler: typeof mocks.authMiddleware) => {
      mocks.authMiddleware = handler;
      return handler;
    },
  }),
  createServerFn: () => ({
    middleware: (...middlewareFunctions: unknown[]) => {
      mocks.middlewareFunctions = middlewareFunctions;
      return {
        inputValidator: (validator: (input: unknown) => unknown) => {
          mocks.inputValidator = validator;
          return {
            handler: (handler: typeof mocks.handler) => {
              mocks.handler = handler;
              return {};
            },
          };
        },
      };
    },
  }),
}));
vi.mock("@tanstack/react-start/server", () => ({
  getRequest: mocks.getRequest,
  setResponseHeader: mocks.setResponseHeader,
}));
vi.mock("@supabase/supabase-js", () => ({ createClient: mocks.createClient }));
vi.mock("@/lib/ai/quota.server", () => ({
  reserveAiUsage: mocks.reserveAiUsage,
  settleAiUsage: mocks.settleAiUsage,
}));
vi.mock("@/lib/ai/pico.server", () => ({ runPicoRefinement: mocks.runPicoRefinement }));

import "@/lib/pico.functions";

async function invoke(authorization: string | null = "Bearer a.b.c") {
  if (!mocks.authMiddleware || !mocks.inputValidator || !mocks.handler) {
    throw new Error("PICO server function and production authentication middleware were not registered.");
  }
  const request = new Request("http://127.0.0.1/api/pico-refinement-test", {
    headers: authorization ? { Authorization: authorization } : {},
  });
  mocks.getRequest.mockReturnValue(request);
  return mocks.authMiddleware({
    next: async (args?: unknown) => {
      const data = mocks.inputValidator?.({ draft: "In adults, does intervention improve outcome?" });
      const context = (args as { context?: { userId: string; claims: Record<string, unknown> } } | undefined)?.context;
      return mocks.handler?.({ data, ...(context ? { context } : {}) });
    },
  });
}

describe("PICO refinement authentication boundary", () => {
  beforeEach(() => {
    vi.stubEnv("SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test-key");
    vi.stubEnv("LOVABLE_API_KEY", "test-placeholder");
    mocks.createClient.mockReset().mockReturnValue({ auth: { getClaims: mocks.getClaims } });
    mocks.getClaims.mockReset().mockResolvedValue({
      data: { claims: { sub: "user-123", role: "authenticated", is_anonymous: false } },
      error: null,
    });
    mocks.getRequest.mockReset();
    mocks.reserveAiUsage.mockReset().mockResolvedValue({
      ok: true, reservationId: "test-reservation", used: 1, remaining: 4,
      resetsAt: "2026-12-25T00:00:00.000Z",
    });
    mocks.settleAiUsage.mockReset().mockResolvedValue(true);
    mocks.runPicoRefinement.mockReset().mockResolvedValue({ ok: true, quotaOutcome: "consume", runId: "test-run-id" });
    mocks.setResponseHeader.mockReset();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("rejects a guest request with no bearer token before quota reservation or AI", async () => {
    await expect(invoke(null)).rejects.toMatchObject({ statusCode: 401 });
    expect(mocks.createClient).not.toHaveBeenCalled();
    expect(mocks.reserveAiUsage).not.toHaveBeenCalled();
    expect(mocks.runPicoRefinement).not.toHaveBeenCalled();
  });

  it("rejects malformed and unverifiable credentials before quota reservation or AI", async () => {
    await expect(invoke("Bearer not-a-jwt")).rejects.toMatchObject({ statusCode: 401 });
    expect(mocks.createClient).not.toHaveBeenCalled();

    mocks.getClaims.mockResolvedValueOnce({ data: null, error: { status: 401, message: "Invalid JWT" } });
    await expect(invoke()).rejects.toMatchObject({ statusCode: 401 });
    expect(mocks.reserveAiUsage).not.toHaveBeenCalled();
    expect(mocks.runPicoRefinement).not.toHaveBeenCalled();
  });

  it("rejects verified anonymous claims before quota reservation or AI", async () => {
    mocks.getClaims.mockResolvedValueOnce({
      data: { claims: { sub: "anonymous-user", role: "authenticated", is_anonymous: true } },
      error: null,
    });
    await expect(invoke()).rejects.toMatchObject({ statusCode: 401 });
    expect(mocks.reserveAiUsage).not.toHaveBeenCalled();
    expect(mocks.runPicoRefinement).not.toHaveBeenCalled();
  });

  it("refunds only when the AI service confirms no provider request was dispatched", async () => {
    mocks.runPicoRefinement.mockResolvedValueOnce({
      ok: false, quotaOutcome: "refund", status: 503, message: "AI access check unavailable.",
    });
    await expect(invoke()).resolves.toMatchObject({ ok: false, status: 503 });
    expect(mocks.settleAiUsage).toHaveBeenCalledWith("test-reservation", "refund");
  });

  it("consumes the reservation when the provider returns an ambiguous failure after dispatch", async () => {
    mocks.runPicoRefinement.mockResolvedValueOnce({
      ok: false, quotaOutcome: "consume", status: 500, message: "The AI service could not complete this request.",
    });

    await expect(invoke()).resolves.toMatchObject({ ok: false, status: 500 });
    expect(mocks.settleAiUsage).toHaveBeenCalledTimes(1);
    expect(mocks.settleAiUsage).toHaveBeenCalledWith("test-reservation", "consume");
  });

  it("leaves the reservation pending when an unexpected exception has an unknown dispatch state", async () => {
    mocks.runPicoRefinement.mockRejectedValueOnce(new Error("provider transport failed"));

    await expect(invoke()).rejects.toThrow("provider transport failed");
    expect(mocks.settleAiUsage).not.toHaveBeenCalled();
  });

  it("allows a verified authenticated user to reach PICO quota and AI services", async () => {
    await expect(invoke()).resolves.toMatchObject({ ok: true, runId: "test-run-id" });
    expect(mocks.getClaims).toHaveBeenCalledWith("a.b.c");
    expect(mocks.reserveAiUsage).toHaveBeenCalledWith("user-123", "pico");
    expect(mocks.runPicoRefinement).toHaveBeenCalledWith(
      "test-placeholder",
      "In adults, does intervention improve outcome?",
      expect.any(AbortSignal),
    );
    expect(mocks.settleAiUsage).toHaveBeenCalledWith("test-reservation", "consume");
    expect(mocks.setResponseHeader).toHaveBeenCalledWith("X-Lovable-AIG-Run-ID", "test-run-id");
  });
});
