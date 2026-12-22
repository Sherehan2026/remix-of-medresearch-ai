import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  serverHandler: undefined as undefined | ((args: { next: (args?: unknown) => unknown }) => Promise<unknown>),
  getRequest: vi.fn(),
  getClaims: vi.fn(),
  createClient: vi.fn(),
}));

vi.mock("@tanstack/react-start", () => ({
  createMiddleware: () => ({ server: (handler: typeof mocks.serverHandler) => { mocks.serverHandler = handler; return {}; } }),
}));
vi.mock("@tanstack/react-start/server", () => ({ getRequest: mocks.getRequest }));
vi.mock("@supabase/supabase-js", () => ({ createClient: mocks.createClient }));

async function invoke(next: (args?: unknown) => Promise<unknown> = vi.fn(async (args?: unknown) => args ?? { ok: true })) {
  if (!mocks.serverHandler) throw new Error("Supabase auth middleware handler was not registered.");
  return mocks.serverHandler({ next });
}

describe("Supabase function authentication middleware", () => {
  beforeAll(async () => { await import("@/integrations/supabase/auth-middleware.custom"); });
  beforeEach(() => {
    vi.stubEnv("SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test-key");
    mocks.getRequest.mockReset(); mocks.getClaims.mockReset(); mocks.createClient.mockReset();
    mocks.createClient.mockReturnValue({ auth: { getClaims: mocks.getClaims } });
    mocks.getClaims.mockResolvedValue({ data: { claims: { sub: "user-123", role: "authenticated", is_anonymous: false } }, error: null });
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it("rejects absent, malformed and non-Bearer credentials before Supabase", async () => {
    for (const authorization of [null, "Basic dXNlcjpwYXNz", "Bearer ", "Bearer not-a-jwt"]) {
      mocks.getRequest.mockReturnValue({ headers: new Headers(authorization ? { authorization } : {}) });
      await expect(invoke()).rejects.toMatchObject({ statusCode: 401 });
    }
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("fails closed when authentication configuration is missing", async () => {
    vi.stubEnv("SUPABASE_URL", "");
    mocks.getRequest.mockReturnValue({ headers: new Headers({ authorization: "Bearer a.b.c" }) });
    await expect(invoke()).rejects.toMatchObject({ statusCode: 503 });
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("rejects unverifiable tokens and fails closed on provider outage", async () => {
    mocks.getRequest.mockReturnValue({ headers: new Headers({ authorization: "Bearer a.b.c" }) });
    mocks.getClaims.mockResolvedValueOnce({ data: null, error: { status: 401 } });
    await expect(invoke()).rejects.toMatchObject({ statusCode: 401 });
    mocks.getClaims.mockResolvedValueOnce({ data: null, error: { status: 503 } });
    await expect(invoke()).rejects.toMatchObject({ statusCode: 503 });
  });

  it("classifies expired or invalid JWT errors without an HTTP status as unauthorized", async () => {
    mocks.getRequest.mockReturnValue({ headers: new Headers({ authorization: "Bearer a.b.c" }) });
    for (const error of [
      { name: "AuthInvalidJwtError", message: "Invalid JWT" },
      { name: "JWTExpired", message: "JWT expired" },
      { code: "bad_jwt", message: "Invalid token" },
      { message: "JWT expired" },
    ]) {
      mocks.getClaims.mockResolvedValueOnce({ data: null, error });
      await expect(invoke()).rejects.toMatchObject({ statusCode: 401 });
    }
  });

  it("classifies an expired exp claim as unauthorized when Auth omits error details", async () => {
    const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
    const payload = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) - 60 })).toString("base64url");
    mocks.getRequest.mockReturnValue({ headers: new Headers({ authorization: `Bearer ${header}.${payload}.signature` }) });
    mocks.getClaims.mockResolvedValueOnce({ data: null, error: {} });
    await expect(invoke()).rejects.toMatchObject({ statusCode: 401 });
  });

  it("keeps unknown verification failures as service unavailable", async () => {
    mocks.getRequest.mockReturnValue({ headers: new Headers({ authorization: "Bearer a.b.c" }) });
    mocks.getClaims.mockResolvedValueOnce({ data: null, error: { message: "network connection reset" } });
    await expect(invoke()).rejects.toMatchObject({ statusCode: 503 });
  });

  it("rejects verified claims without a subject or with a non-authenticated role", async () => {
    mocks.getRequest.mockReturnValue({ headers: new Headers({ authorization: "Bearer a.b.c" }) });
    for (const claims of [
      { role: "authenticated", is_anonymous: false },
      { sub: "user-123", role: "anon", is_anonymous: false },
      { sub: "anonymous-user", role: "authenticated", is_anonymous: true },
      { sub: "user-123", role: "authenticated" },
    ]) {
      mocks.getClaims.mockResolvedValueOnce({ data: { claims }, error: null });
      const next = vi.fn(async (args?: unknown) => args);
      await expect(invoke(next)).rejects.toMatchObject({ statusCode: 401 });
      expect(next).not.toHaveBeenCalled();
    }
  });

  it("passes verified authenticated identity and role to protected function context", async () => {
    mocks.getRequest.mockReturnValue({ headers: new Headers({ authorization: "Bearer a.b.c" }) });
    const next = vi.fn(async (args?: unknown) => args);
    await invoke(next);
    expect(mocks.getClaims).toHaveBeenCalledWith("a.b.c");
    expect(next).toHaveBeenCalledWith({ context: expect.objectContaining({
      userId: "user-123", claims: { sub: "user-123", role: "authenticated", is_anonymous: false },
    }) });
  });
});
