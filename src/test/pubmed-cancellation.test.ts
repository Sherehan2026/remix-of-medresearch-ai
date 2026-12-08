import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchPubMedStudies } from "@/lib/pubmed";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("PubMed detail request cancellation", () => {
  it("passes an already-aborted caller signal through the timeout wrapper to fetch", async () => {
    const controller = new AbortController();
    controller.abort(new DOMException("Request cancelled", "AbortError"));
    let receivedSignal: AbortSignal | null | undefined;

    const fetchMock = vi.fn<typeof fetch>((_input, init) => {
      receivedSignal = init?.signal;
      if (receivedSignal?.aborted) return Promise.reject(receivedSignal.reason);
      return Promise.resolve(new Response("<PubmedArticleSet />", { status: 200 }));
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchPubMedStudies(["123"], controller.signal)).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(receivedSignal?.aborted).toBe(true);
  });
});
