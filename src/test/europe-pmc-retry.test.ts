import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchEuropePmcWithRetry } from "@/lib/pubmed";

describe("Europe PMC bounded retries", () => {
  afterEach(() => vi.restoreAllMocks());

  it("retries a transient service response and returns the successful response", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("unavailable", { status: 503 }))
      .mockResolvedValueOnce(new Response("ok", { status: 200 }));

    const response = await fetchEuropePmcWithRetry("https://example.test/search", {
      timeoutMs: 50,
      maxAttempts: 2,
    });

    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
  });

  it("stops after the configured maximum and returns the final retryable response", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("unavailable", { status: 503 }))
      .mockResolvedValueOnce(new Response("still unavailable", { status: 503 }));

    const response = await fetchEuropePmcWithRetry("https://example.test/search", {
      timeoutMs: 50,
      maxAttempts: 2,
    });

    expect(response.status).toBe(503);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("retries a network failure once and surfaces a clear error if the final attempt fails", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch")
      .mockRejectedValueOnce(new Error("network unavailable"))
      .mockRejectedValueOnce(new Error("network still unavailable"));

    await expect(fetchEuropePmcWithRetry("https://example.test/search", {
      timeoutMs: 50,
      maxAttempts: 2,
    })).rejects.toThrow("Europe PMC request failed after 2 attempt(s): network still unavailable");

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
