import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchOpenAlexWithRetry } from "@/lib/pubmed";

describe("OpenAlex bounded retries", () => {
  afterEach(() => vi.restoreAllMocks());

  it("retries HTTP 429 and returns the next successful response", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("rate limited", { status: 429, headers: { "Retry-After": "0" } }))
      .mockResolvedValueOnce(new Response('{"results":[],"meta":{"count":0}}', {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }));

    const response = await fetchOpenAlexWithRetry("https://api.openalex.org/works", {
      timeoutMs: 100,
      maxAttempts: 2,
    });

    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
  });

  it("returns the final 429 response instead of hiding a provider outage", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("rate limited", { status: 429, headers: { "Retry-After": "0" } }))
      .mockResolvedValueOnce(new Response("still rate limited", { status: 429 }));

    const response = await fetchOpenAlexWithRetry("https://api.openalex.org/works", {
      timeoutMs: 100,
      maxAttempts: 2,
    });

    expect(response.status).toBe(429);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not retry permanent HTTP responses", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response("not found", { status: 404 }));

    const response = await fetchOpenAlexWithRetry("https://api.openalex.org/works", {
      timeoutMs: 100,
      maxAttempts: 2,
    });

    expect(response.status).toBe(404);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("propagates caller cancellation without retrying", async () => {
    const controller = new AbortController();
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation((_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        const onAbort = () => reject(signal?.reason ?? new DOMException("Request cancelled", "AbortError"));
        if (signal?.aborted) onAbort();
        else signal?.addEventListener("abort", onAbort, { once: true });
      }),
    );

    const pending = fetchOpenAlexWithRetry("https://api.openalex.org/works", {
      timeoutMs: 500,
      maxAttempts: 2,
      signal: controller.signal,
    });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    controller.abort(new DOMException("Request cancelled", "AbortError"));

    await expect(pending).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});
