import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  clientHandler: null as null | ((args: { next: (options?: unknown) => Promise<unknown> }) => Promise<unknown>),
  getSession: vi.fn(),
}));

vi.mock("@tanstack/react-start", () => ({
  createMiddleware: () => ({
    client: (handler: typeof mocks.clientHandler) => {
      mocks.clientHandler = handler;
      return {};
    },
  }),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: { auth: { getSession: mocks.getSession } },
}));

import { attachSupabaseAuth } from "@/integrations/supabase/auth-attacher";

// Keep the middleware module evaluated; the test observes its registration side effect.
void attachSupabaseAuth;

async function invoke() {
  if (!mocks.clientHandler) throw new Error("Supabase auth attacher was not registered.");
  const next = vi.fn(async (options?: unknown) => options ?? { ok: true });
  await mocks.clientHandler({ next });
  return next;
}

describe("Supabase browser-to-server auth attachment", () => {
  beforeEach(() => {
    mocks.getSession.mockReset();
  });

  it("forwards the current user's access token to server functions", async () => {
    mocks.getSession.mockResolvedValue({
      data: { session: { access_token: "verified-user-access-token" } },
    });

    const next = await invoke();

    expect(next).toHaveBeenCalledWith({
      headers: { Authorization: "Bearer verified-user-access-token" },
    });
  });

  it("does not invent or forward an authorization token without a session", async () => {
    mocks.getSession.mockResolvedValue({ data: { session: null } });

    const next = await invoke();

    expect(next).toHaveBeenCalledWith({ headers: {} });
  });

  it("does not continue the server request when session retrieval fails", async () => {
    mocks.getSession.mockRejectedValue(new Error("session storage unavailable"));

    await expect(invoke()).rejects.toThrow("session storage unavailable");
  });
});
