import { afterEach, describe, expect, it, vi } from "vitest";
import { lookupCrossrefDoi, normalizeDoi } from "./crossref";

afterEach(() => vi.unstubAllGlobals());

describe("Crossref DOI metadata adapter", () => {
  it("normalizes DOI URLs and prefixes", () => {
    expect(normalizeDoi("https://doi.org/10.1000/ABC.1")).toBe("10.1000/ABC.1");
    expect(normalizeDoi("doi: 10.1000/abc")).toBe("10.1000/abc");
  });

  it("rejects malformed DOI values without a network request", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(lookupCrossrefDoi("not-a-doi")).rejects.toThrow("valid DOI");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("maps Crossref metadata while retaining its provenance", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        status: "ok",
        message: {
          DOI: "10.1000/abc.1",
          title: ["A verified title"],
          author: [{ given: "Ada", family: "Lovelace" }],
          "container-title": ["Journal of Tests"],
          publisher: "Example Publisher",
          published: { "date-parts": [[2024, 3, 9]] },
          volume: "12",
          issue: "2",
          page: "10-18",
          type: "journal-article",
        },
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await lookupCrossrefDoi("https://doi.org/10.1000/abc.1");

    expect(result.doi).toBe("10.1000/abc.1");
    expect(result.title).toBe("A verified title");
    expect(result.authors).toEqual(["Ada Lovelace"]);
    expect(result.publicationDate).toBe("2024-03-09");
    expect(result.year).toBe("2024");
    expect(result.source).toBe("Crossref");
  });

  it("coalesces concurrent lookups for the same DOI", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ message: { DOI: "10.1000/shared", title: ["Shared record"] } }),
    });
    vi.stubGlobal("fetch", fetchMock);
    const [first, second] = await Promise.all([
      lookupCrossrefDoi("10.1000/shared"),
      lookupCrossrefDoi("https://doi.org/10.1000/shared"),
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(first).toEqual(second);
  });

  it("rejects a DOI mismatch instead of attaching unrelated metadata", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ message: { DOI: "10.1000/different" } }),
    }));
    await expect(lookupCrossrefDoi("10.1000/requested")).rejects.toThrow("different DOI");
  });

  it("handles missing DOI records explicitly", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 404 }));
    await expect(lookupCrossrefDoi("10.1000/missing")).rejects.toThrow("no metadata record");
  });

  it("reports rate limiting without retrying aggressively", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 429 }));
    await expect(lookupCrossrefDoi("10.1000/limited")).rejects.toThrow("rate limit reached");
  });

  it("rejects malformed JSON responses", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true, status: 200, json: async () => { throw new Error("invalid JSON"); },
    }));
    await expect(lookupCrossrefDoi("10.1000/bad-json")).rejects.toThrow("unreadable response");
  });
});
