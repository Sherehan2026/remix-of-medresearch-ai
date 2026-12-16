import { afterEach, describe, expect, it, vi } from "vitest";
import { createLovableAiGatewayRunIdFetch } from "@/lib/ai/run-id.server";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Lovable AI Gateway fetch headers", () => {
  it("preserves headers from a Request when fetch init does not replace them", async () => {
    const captured: RequestInit[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      captured.push(init ?? {});
      return new Response("ok");
    }));

    const request = new Request("https://ai.gateway.lovable.dev/v1/responses", {
      method: "POST",
      headers: {
        Authorization: "Bearer test-token",
        "Content-Type": "application/json",
        "X-Original-Request": "preserve-me",
      },
      body: JSON.stringify({ input: "test" }),
    });

    const gateway = createLovableAiGatewayRunIdFetch();
    await gateway.fetch(request);

    const headers = new Headers(captured[0]?.headers);
    expect(headers.get("Authorization")).toBe("Bearer test-token");
    expect(headers.get("Content-Type")).toBe("application/json");
    expect(headers.get("X-Original-Request")).toBe("preserve-me");
  });

  it("lets explicit init headers override Request headers without dropping unrelated ones", async () => {
    const captured: RequestInit[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      captured.push(init ?? {});
      return new Response("ok");
    }));

    const request = new Request("https://ai.gateway.lovable.dev/v1/responses", {
      headers: {
        Authorization: "Bearer original",
        "X-Keep": "yes",
        "X-Override": "original",
      },
    });

    const gateway = createLovableAiGatewayRunIdFetch();
    await gateway.fetch(request, {
      headers: { "X-Override": "explicit" },
    });

    const headers = new Headers(captured[0]?.headers);
    expect(headers.get("Authorization")).toBe("Bearer original");
    expect(headers.get("X-Keep")).toBe("yes");
    expect(headers.get("X-Override")).toBe("explicit");
  });
});
