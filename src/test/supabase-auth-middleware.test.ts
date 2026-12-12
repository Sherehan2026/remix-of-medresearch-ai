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
    await import("@/integrations/supabase/auth-middleware.custom");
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
    vi.unstubAllGlobals();
  });

  it("rejects requests without an authorization header", async () => {
    mocks.getRequest.mockReturnValue({ headers: new Headers() });
    await expect(invoke()).rejects.toMatchObject({ statusCode: 401 });
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("rejects requests when the request context has no headers", async () => {
    mocks.getRequest.mockReturnValue(undefined);
    await expect(invoke()).rejects.toMatchObject({ statusCode: 401 });
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("rejects non-Bearer authorization schemes before contacting Supabase", async () => {
    mocks.getRequest.mockReturnValue({ headers: new Headers({ authorization: "Basic dXNlcjpwYXNz" }) });
    await expect(invoke()).rejects.toMatchObject({ statusCode: 401 });
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("rejects an empty Bearer credential before contacting Supabase", async () => {
    mocks.getRequest.mockReturnValue({ headers: new Headers({ authorization: "Bearer " }) });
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

  it("keeps the user JWT as Authorization and sends the opaque publishable key as apikey", async () => {
    mocks.getRequest.mockReturnValue({ headers: new Headers({ authorization: "Bearer user.jwt.token" }) });
    await invoke();

    const options = mocks.createClient.mock.calls[0]?.[2] as {
      global: { fetch: typeof fetch };
    };
    const networkFetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", networkFetch);

    await options.global.fetch("https://example.supabase.co/auth/v1/user", {
      headers: { Authorization: "Bearer user.jwt.token" },
    });

    const forwardedHeaders = new Headers(networkFetch.mock.calls[0]?.[1]?.headers);
    expect(forwardedHeaders.get("Authorization")).toBe("Bearer user.jwt.token");
    expect(forwardedHeaders.get("apikey")).toBe("sb_publishable_test-key");
  });

  it("does not send a new-format publishable key as a Bearer JWT", async () => {
    mocks.getRequest.mockReturnValue({ headers: new Headers({ authorization: "Bearer user.jwt.token" }) });
    await invoke();

    const options = mocks.createClient.mock.calls[0]?.[2] as {
      global: { fetch: typeof fetch };
    };
    const networkFetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", networkFetch);

    await options.global.fetch("https://example.supabase.co/auth/v1/user", {
      headers: { Authorization: "Bearer sb_publishable_test-key" },
    });

    const forwardedHeaders = new Headers(networkFetch.mock.calls[0]?.[1]?.headers);
    expect(forwardedHeaders.has("Authorization")).toBe(false);
    expect(forwardedHeaders.get("apikey")).toBe("sb_publishable_test-key");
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
