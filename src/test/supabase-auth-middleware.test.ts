import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  serverHandler: undefined as undefined | ((args: { next: (args?: unknown) => unknown }) => Promise<unknown>),
  getRequest: vi.fn(),
  getClaims: vi.fn(),
  createClient: vi.fn(),
}));

vi.mock("@tanstack/react-start", () => ({
  createMiddleware: () => ({
    server: (handler: typeof mocks.serverHandler) => {
      mocks.serverHandler = handler;
      return {};
    },
  }),
}));

vi.mock("@tanstack/react-start/server", () => ({
  getRequest: mocks.getRequest,
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: mocks.createClient,
}));



async function invoke(next: (args?: unknown) => Promise<unknown> = vi.fn(async (args?: unknown): Promise<unknown> => args ?? { ok: true })) {
  if (!mocks.serverHandler) throw new Error("Supabase auth middleware handler was not registered.");
  return mocks.serverHandler({ next });
}

describe("Supabase function authentication middleware", () => {
  beforeAll(async () => {
    await import("@/integrations/supabase/auth-middleware");
  });
  beforeEach(() => {
    vi.stubEnv("SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test-key");
    mocks.getRequest.mockReset();
    mocks.getClaims.mockReset();
    mocks.createClient.mockReset();
    mocks.createClient.mockReturnValue({ auth: { getClaims: mocks.getClaims } });
    mocks.getClaims.mockResolvedValue({ data: { claims: { sub: "user-123" } }, error: null });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("rejects requests without an authorization header", async () => {
    mocks.getRequest.mockReturnValue({ headers: new Headers() });
    await expect(invoke()).rejects.toMatchObject({ statusCode: 401 });
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("rejects malformed bearer tokens before contacting Supabase", async () => {
    mocks.getRequest.mockReturnValue({ headers: new Headers({ authorization: "Bearer not-a-jwt" }) });
    await expect(invoke()).rejects.toMatchObject({ statusCode: 401 });
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("fails closed when server authentication configuration is missing", async () => {
    vi.stubEnv("SUPABASE_URL", "");
    mocks.getRequest.mockReturnValue({ headers: new Headers({ authorization: "Bearer a.b.c" }) });
    await expect(invoke()).rejects.toMatchObject({ statusCode: 503 });
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("rejects a token that Supabase cannot verify", async () => {
    mocks.getRequest.mockReturnValue({ headers: new Headers({ authorization: "Bearer a.b.c" }) });
    mocks.getClaims.mockResolvedValue({ data: null, error: { status: 401 } });
    await expect(invoke()).rejects.toMatchObject({ statusCode: 401 });
  });

  it("fails closed when Supabase cannot verify claims because its service is unavailable", async () => {
    mocks.getRequest.mockReturnValue({ headers: new Headers({ authorization: "Bearer a.b.c" }) });
    mocks.getClaims.mockResolvedValue({ data: null, error: { status: 503 } });
    await expect(invoke()).rejects.toMatchObject({ statusCode: 503 });
  });

  it("rejects verified claims that do not contain a subject", async () => {
    mocks.getRequest.mockReturnValue({ headers: new Headers({ authorization: "Bearer a.b.c" }) });
    mocks.getClaims.mockResolvedValue({ data: { claims: { role: "authenticated" } }, error: null });
    const next = vi.fn(async (args?: unknown) => args);
    await expect(invoke(next)).rejects.toMatchObject({ statusCode: 401 });
    expect(next).not.toHaveBeenCalled();
  });

  it("passes verified user claims into the protected function context", async () => {
    mocks.getRequest.mockReturnValue({ headers: new Headers({ authorization: "Bearer a.b.c" }) });
    const next = vi.fn(async (args?: unknown) => args);
    await invoke(next);
    expect(mocks.getClaims).toHaveBeenCalledWith("a.b.c");
    expect(next).toHaveBeenCalledWith({
      context: expect.objectContaining({ userId: "user-123", claims: { sub: "user-123" } }),
    });
  });
});
