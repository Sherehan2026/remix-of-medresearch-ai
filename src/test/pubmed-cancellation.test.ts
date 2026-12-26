import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchPubMedStudies, searchStudies } from "@/lib/pubmed";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("unified literature search cancellation", () => {
  it("stops the unified search when its caller aborts an in-flight provider request", async () => {
    const controller = new AbortController();
    const providerSignals: AbortSignal[] = [];
    const fetchMock = vi.fn<typeof fetch>((input, init) => {
      const url = String(input);
      if (url.includes("esearch.fcgi")) {
        return Promise.resolve(new Response(JSON.stringify({
          esearchresult: { idlist: [], count: "0" },
        }), { status: 200, headers: { "Content-Type": "application/json" } }));
      }

      const signal = init?.signal;
      if (signal) providerSignals.push(signal);
      return new Promise<Response>((_resolve, reject) => {
        const onAbort = () => reject(signal?.reason ?? new DOMException("Request cancelled", "AbortError"));
        if (signal?.aborted) onAbort();
        else signal?.addEventListener("abort", onAbort, { once: true });
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const pendingSearch = searchStudies("malaria", 0, 10, controller.signal);
    await vi.waitFor(() => expect(providerSignals.length).toBe(3));
    controller.abort(new DOMException("Request cancelled", "AbortError"));

    await expect(pendingSearch).rejects.toThrow();
    expect(providerSignals).toHaveLength(3);
    expect(providerSignals.every((signal) => signal.aborted)).toBe(true);
  });

  it("does not start any provider request when the unified search is already aborted", async () => {
    const controller = new AbortController();
    controller.abort(new DOMException("Request cancelled", "AbortError"));
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchMock);

    await expect(searchStudies("malaria", 0, 10, controller.signal)).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });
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

describe("PubMed detail XML validation", () => {
  it("rejects malformed XML even when the browser parser recovers a PubMed article fragment", async () => {
    const fetchMock = vi.fn<typeof fetch>(() => Promise.resolve(new Response(
      '<PubmedArticleSet><PubmedArticle><MedlineCitation><PMID>123</PMID></MedlineCitation></PubmedArticle><broken',
      { status: 200, headers: { "Content-Type": "text/xml" } },
    )));
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchPubMedStudies(["123"])).rejects.toThrow("PubMed returned malformed study details.");
  });
});
