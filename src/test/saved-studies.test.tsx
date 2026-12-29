import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StudyCard } from "@/components/StudyCard";
import { startAuthLifecycle } from "@/lib/auth-lifecycle";
import { decodeStudy, removeSaved, retrySavedLoad, toggleSaved, useSaved, useSavedLoaded, useSavedStatus } from "@/lib/library";
import { vancouver, type Study } from "@/lib/pubmed";
import { toBibTeX, toRis } from "@/lib/citation-export";

const mockState = vi.hoisted(() => ({ rows: [] as Array<Record<string, unknown>>, nextOrderError: false, authListener: null as null | ((event: string, session: unknown) => void), authSubscribeCount: 0, authActiveCount: 0, maxAuthActiveCount: 0, authUserId: "test-user", nextOrderPromise: null as null | Promise<{ data: Array<Record<string, unknown>>; error: null }>, orderCallCount: 0, pendingOrderResolve: null as null | ((value: { data: Array<Record<string, unknown>>; error: null }) => void), nextInsertPromise: null as null | Promise<{ error: null }>, nextInsertError: null as null | { code: string; message: string }, nextInsertRaceRow: null as null | Record<string, unknown>, insertCallCount: 0, nextDeletePromise: null as null | Promise<{ error: null }>, deleteCallCount: 0 }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getUser: vi.fn(async () => ({ data: { user: { id: mockState.authUserId } }, error: null })),
      onAuthStateChange: vi.fn((callback: (event: string, session: unknown) => void) => { mockState.authSubscribeCount++; mockState.authActiveCount++; mockState.maxAuthActiveCount = Math.max(mockState.maxAuthActiveCount, mockState.authActiveCount); mockState.authListener = callback; return { data: { subscription: { unsubscribe: vi.fn(() => { mockState.authActiveCount--; }) } } }; }),
    },
    from: vi.fn(() => {
      const filters: Array<[string, unknown]> = [];
      let deleting = false;
      const query: Record<string, (...args: never[]) => unknown> = {
        select() { return this; },
        eq(column: string, value: unknown) { filters.push([column, value]); return this; },
        order() { mockState.orderCallCount++; if (mockState.nextOrderPromise) { const pending = mockState.nextOrderPromise; mockState.nextOrderPromise = null; return pending; } if (mockState.nextOrderError) { mockState.nextOrderError = false; return Promise.resolve({ data: null, error: { message: "temporary network failure" } }); } return Promise.resolve({ data: mockState.rows.filter(row => filters.every(([key, value]) => row[key] === value)), error: null }); },
        maybeSingle() { return Promise.resolve({ data: mockState.rows.find(row => filters.every(([key, value]) => row[key] === value)) ?? null, error: null }); },
        insert(row: Record<string, unknown>) { mockState.insertCallCount++; if (mockState.nextInsertPromise) { const pending = mockState.nextInsertPromise; mockState.nextInsertPromise = null; return pending.then((result) => { mockState.rows.push(row); return result; }); } if (mockState.nextInsertError) { const error = mockState.nextInsertError; mockState.nextInsertError = null; if (mockState.nextInsertRaceRow) { mockState.rows.push(mockState.nextInsertRaceRow); mockState.nextInsertRaceRow = null; } return Promise.resolve({ error }); } mockState.rows.push(row); return Promise.resolve({ error: null }); },
        delete() { deleting = true; mockState.deleteCallCount++; return this; },
        then(resolve: (value: { error: null }) => unknown, reject?: (reason: unknown) => unknown) {
          if (deleting && mockState.nextDeletePromise) { const pending = mockState.nextDeletePromise; mockState.nextDeletePromise = null; return pending.then((result) => { mockState.rows = mockState.rows.filter(row => !filters.every(([key, value]) => row[key] === value)); return result; }).then(resolve, reject); }
          if (deleting) mockState.rows = mockState.rows.filter(row => !filters.every(([key, value]) => row[key] === value));
          return Promise.resolve({ error: null }).then(resolve, reject);
        },
      };
      return query;
    }),
  },
}));

let stopStudyCardAuth: (() => void) | null = null;
async function renderAuthenticatedStudyCard(ui: Parameters<typeof render>[0]) {
  stopStudyCardAuth = startAuthLifecycle();
  await act(async () => { await Promise.resolve(); });
  return render(ui);
}

const study: Study = { pmid: "123456", title: "Saved library test fixture", authors: ["Smith AB"], journal: "Journal", journalFull: "Journal", year: "2020", volume: "", issue: "", pages: "", doi: "", abstract: [], pubTypes: [] };
function SavedReadback() { const saved = useSaved(); const loaded = useSavedLoaded(); const error = useSavedStatus(); return <><span data-testid="saved-pmids">{saved.map((s) => s.pmid).join(",")}</span><span data-testid="saved-doi-provenance">{String(saved[0]?.sourceReferences?.some((reference) => reference.identifierType === "doi") ?? false)}</span><span data-testid="saved-doi-value">{saved[0]?.doi ?? ""}</span><span data-testid="saved-doi-conflict">{String(saved[0]?.metadataConflicts?.includes("doi") ?? false)}</span><span data-testid="saved-source-url">{saved[0]?.sourceUrl ?? ""}</span><span data-testid="saved-loaded">{String(loaded)}</span><span data-testid="saved-error">{error ?? ""}</span><button onClick={() => { void retrySavedLoad(); }}>Retry saved load</button></>; }
afterEach(() => { cleanup(); stopStudyCardAuth?.(); stopStudyCardAuth = null; if (mockState.pendingOrderResolve) { mockState.authListener?.("SIGNED_OUT", null); mockState.pendingOrderResolve({ data: [], error: null }); } mockState.rows = []; mockState.nextOrderError = false; mockState.authActiveCount = mockState.authListener ? 1 : 0; mockState.maxAuthActiveCount = mockState.authActiveCount; mockState.authUserId = "test-user"; mockState.nextOrderPromise = null; mockState.orderCallCount = 0; mockState.pendingOrderResolve = null; mockState.nextInsertPromise = null; mockState.nextInsertError = null; mockState.nextInsertRaceRow = null; mockState.insertCallCount = 0; mockState.nextDeletePromise = null; mockState.deleteCallCount = 0; });
describe("Saved PubMed records", () => {

  it("recovers from a temporary load failure with an in-place retry", async () => {
    mockState.nextOrderError = true;
    render(<SavedReadback />);
    await waitFor(() => expect(screen.getByTestId("saved-error")).toHaveTextContent("Could not load saved references"));
    expect(screen.getByTestId("saved-loaded")).toHaveTextContent("false");
    act(() => { fireEvent.click(screen.getByRole("button", { name: "Retry saved load" })); });
    await waitFor(() => expect(screen.getByTestId("saved-loaded")).toHaveTextContent("true"));
    expect(screen.getByTestId("saved-error")).toBeEmptyDOMElement();
  });

  it("shares one auth-state subscription across multiple saved-library consumers", async () => {
    render(<><SavedReadback /><SavedReadback /></>);
    await waitFor(() => expect(screen.getAllByTestId("saved-loaded").every((node) => node.textContent === "true")).toBe(true));
    expect(mockState.authActiveCount).toBe(1);
    expect(mockState.maxAuthActiveCount).toBe(1);
  });

  it("keeps account changes synchronized while the saved route is unmounted", async () => {
    mockState.rows = [{ pmid: "11111111", title: "First account", authors: "A", journal: "J", publication_year: "2020", abstract: null, notes: null, user_id: "test-user" }];
    const firstMount = render(<SavedReadback />);
    // Earlier tests may have already loaded the module-level cache. Simulate
    // the auth event that invalidates it and starts a fresh account load.
    act(() => { mockState.authListener?.("SIGNED_IN", { user: { id: "test-user" } }); });
    await waitFor(() => expect(screen.getByTestId("saved-pmids")).toHaveTextContent("11111111"));
    firstMount.unmount();
    expect(mockState.authActiveCount).toBe(1);
    mockState.authUserId = "second-user";
    mockState.rows = [{ pmid: "22222222", title: "Second account", authors: "B", journal: "J", publication_year: "2021", abstract: null, notes: null, user_id: "second-user" }];
    act(() => { mockState.authListener?.("SIGNED_IN", { user: { id: "second-user" } }); });
    render(<SavedReadback />);
    await waitFor(() => expect(screen.getByTestId("saved-pmids")).toHaveTextContent("22222222"));
    expect(screen.getByTestId("saved-pmids")).not.toHaveTextContent("11111111");
  });

  it("does not let a stale in-flight read overwrite a newly saved reference", async () => {
    let resolveOrder!: (value: { data: Array<Record<string, unknown>>; error: null }) => void;
    render(<SavedReadback />);
    await waitFor(() => expect(mockState.authListener).toBeTypeOf("function"));
    mockState.nextOrderPromise = new Promise((resolve) => { resolveOrder = resolve; mockState.pendingOrderResolve = resolve; });
    act(() => { mockState.authListener?.("SIGNED_IN", { user: { id: "test-user" } }); });
    await waitFor(() => expect(mockState.orderCallCount).toBeGreaterThan(0));

    await act(async () => { await toggleSaved({ ...study, pmid: "55555555" }); });
    expect(screen.getByTestId("saved-pmids")).toHaveTextContent("55555555");

    await act(async () => {
      resolveOrder({ data: [], error: null });
      await Promise.resolve();
    });
    expect(screen.getByTestId("saved-pmids")).toHaveTextContent("55555555");
  });

  it("does not let a stale in-flight read restore a deleted reference", async () => {
    let resolveOrder!: (value: { data: Array<Record<string, unknown>>; error: null }) => void;
    const deletedRow = { pmid: "66666666", title: "Deleted reference", authors: "A", journal: "J", publication_year: "2020", abstract: null, notes: null, user_id: "test-user" };
    mockState.rows = [deletedRow];
    render(<SavedReadback />);
    await waitFor(() => expect(mockState.authListener).toBeTypeOf("function"));
    mockState.nextOrderPromise = new Promise((resolve) => { resolveOrder = resolve; mockState.pendingOrderResolve = resolve; });
    act(() => { mockState.authListener?.("SIGNED_IN", { user: { id: "test-user" } }); });
    await waitFor(() => expect(mockState.orderCallCount).toBeGreaterThan(0));

    await act(async () => { await removeSaved("66666666"); });
    expect(screen.getByTestId("saved-pmids")).toBeEmptyDOMElement();

    await act(async () => {
      resolveOrder({ data: [deletedRow], error: null });
      await Promise.resolve();
    });
    expect(screen.getByTestId("saved-pmids")).toBeEmptyDOMElement();
  });

  it("does not let a stale in-flight read restore a reference removed through toggleSaved", async () => {
    let resolveOrder!: (value: { data: Array<Record<string, unknown>>; error: null }) => void;
    const deletedRow = { pmid: "66666667", title: "Toggled-off reference", authors: "A", journal: "J", publication_year: "2020", abstract: null, notes: null, user_id: "test-user" };
    mockState.rows = [deletedRow];
    render(<SavedReadback />);
    await waitFor(() => expect(mockState.authListener).toBeTypeOf("function"));
    mockState.nextOrderPromise = new Promise((resolve) => { resolveOrder = resolve; mockState.pendingOrderResolve = resolve; });
    act(() => { mockState.authListener?.("SIGNED_IN", { user: { id: "test-user" } }); });
    await waitFor(() => expect(mockState.orderCallCount).toBeGreaterThan(0));

    await act(async () => { await toggleSaved({ ...study, pmid: "66666667" }); });
    expect(screen.getByTestId("saved-pmids")).toBeEmptyDOMElement();

    await act(async () => {
      resolveOrder({ data: [deletedRow], error: null });
      await Promise.resolve();
    });
    expect(screen.getByTestId("saved-pmids")).toBeEmptyDOMElement();
  });

  it("ignores a pending library response after sign-out", async () => {
    let resolveOrder!: (value: { data: Array<Record<string, unknown>>; error: null }) => void;
    mockState.nextOrderPromise = new Promise((resolve) => { resolveOrder = resolve; mockState.pendingOrderResolve = resolve; });
    render(<SavedReadback />);
    await waitFor(() => expect(mockState.authListener).toBeTypeOf("function"));
    act(() => { mockState.authListener?.("SIGNED_IN", { user: { id: "test-user" } }); });
    await waitFor(() => expect(mockState.orderCallCount).toBeGreaterThan(0));
    act(() => { mockState.authListener?.("SIGNED_OUT", null); });
    await waitFor(() => expect(screen.getByTestId("saved-loaded")).toHaveTextContent("true"));
    await act(async () => {
      resolveOrder({ data: [{ pmid: "old-user-study", title: "Old account", authors: "A", journal: "J", publication_year: "2020", abstract: null, notes: null, user_id: "test-user" }], error: null });
      await Promise.resolve();
    });
    expect(screen.getByTestId("saved-pmids")).toBeEmptyDOMElement();
  });

  it("does not leak the previous account library after switching users during load", async () => {
    let resolveFirstOrder!: (value: { data: Array<Record<string, unknown>>; error: null }) => void;
    mockState.nextOrderPromise = new Promise((resolve) => { resolveFirstOrder = resolve; mockState.pendingOrderResolve = resolve; });
    render(<SavedReadback />);
    await waitFor(() => expect(mockState.authListener).toBeTypeOf("function"));
    act(() => { mockState.authListener?.("SIGNED_IN", { user: { id: "test-user" } }); });
    await waitFor(() => expect(mockState.orderCallCount).toBeGreaterThan(0));
    mockState.authUserId = "second-user";
    mockState.rows = [{ pmid: "22222222", title: "Second account", authors: "B", journal: "J", publication_year: "2021", abstract: null, notes: null, user_id: "second-user" }];
    act(() => { mockState.authListener?.("SIGNED_IN", { user: { id: "second-user" } }); });
    await waitFor(() => expect(screen.getByTestId("saved-pmids")).toHaveTextContent("22222222"));
    await act(async () => {
      resolveFirstOrder({ data: [{ pmid: "11111111", title: "First account", authors: "A", journal: "J", publication_year: "2020", abstract: null, notes: null, user_id: "test-user" }], error: null });
      await Promise.resolve();
    });
    expect(screen.getByTestId("saved-pmids")).toHaveTextContent("22222222");
    expect(screen.getByTestId("saved-pmids")).not.toHaveTextContent("11111111");
  });

  it("does not write a completed save into the next account cache", async () => {
    let resolveInsert!: (value: { error: null }) => void;
    mockState.nextInsertPromise = new Promise((resolve) => { resolveInsert = resolve; });
    render(<SavedReadback />);
    await waitFor(() => expect(screen.getByTestId("saved-loaded")).toHaveTextContent("true"));
    let savePromise!: Promise<void>;
    await act(async () => {
      savePromise = toggleSaved({ ...study, pmid: "44444444" });
      await Promise.resolve();
      await Promise.resolve();
    });
    await waitFor(() => expect(mockState.insertCallCount).toBe(1));
    mockState.authUserId = "second-user";
    mockState.rows = [{ pmid: "22222222", title: "Second account", authors: "B", journal: "J", publication_year: "2021", abstract: null, notes: null, user_id: "second-user" }];
    act(() => { mockState.authListener?.("SIGNED_IN", { user: { id: "second-user" } }); });
    await waitFor(() => expect(screen.getByTestId("saved-pmids")).toHaveTextContent("22222222"));
    await act(async () => {
      resolveInsert({ error: null });
      await savePromise;
    });
    expect(mockState.rows).toContainEqual(expect.objectContaining({ pmid: "44444444", user_id: "test-user" }));
    expect(screen.getByTestId("saved-pmids")).toHaveTextContent("22222222");
    expect(screen.getByTestId("saved-pmids")).not.toHaveTextContent("44444444");
  });

  it("does not let a delayed removal for one account change the next account cache", async () => {
    let resolveDelete!: (value: { error: null }) => void;
    mockState.rows = [
      { pmid: "33333333", title: "Account A copy", authors: "A", journal: "J", publication_year: "2020", abstract: null, notes: null, user_id: "test-user" },
      { pmid: "33333333", title: "Account B copy", authors: "B", journal: "J", publication_year: "2021", abstract: null, notes: null, user_id: "second-user" },
    ];
    mockState.nextDeletePromise = new Promise((resolve) => { resolveDelete = resolve; });
    render(<SavedReadback />);
    await waitFor(() => expect(mockState.authListener).toBeTypeOf("function"));
    act(() => { mockState.authListener?.("SIGNED_IN", { user: { id: "test-user" } }); });
    await waitFor(() => expect(screen.getByTestId("saved-pmids")).toHaveTextContent("33333333"));
    let removePromise!: Promise<void>;
    await act(async () => {
      removePromise = removeSaved("33333333");
      await Promise.resolve();
      await Promise.resolve();
    });
    await waitFor(() => expect(mockState.deleteCallCount).toBe(1));
    mockState.authUserId = "second-user";
    act(() => { mockState.authListener?.("SIGNED_IN", { user: { id: "second-user" } }); });
    await waitFor(() => expect(screen.getByTestId("saved-pmids")).toHaveTextContent("33333333"));
    await act(async () => {
      resolveDelete({ error: null });
      await removePromise;
    });
    expect(mockState.rows).toContainEqual(expect.objectContaining({ pmid: "33333333", user_id: "second-user" }));
    expect(mockState.rows).not.toContainEqual(expect.objectContaining({ pmid: "33333333", user_id: "test-user" }));
    expect(screen.getByTestId("saved-pmids")).toHaveTextContent("33333333");
  });

  it("settles the saved-library state immediately after sign-out", async () => {
    render(<SavedReadback />);
    await waitFor(() => expect(screen.getByTestId("saved-loaded")).toHaveTextContent("true"));
    expect(mockState.authListener).toBeTypeOf("function");
    act(() => { mockState.authListener?.("SIGNED_OUT", null); });
    await waitFor(() => expect(screen.getByTestId("saved-loaded")).toHaveTextContent("true"));
    expect(screen.getByTestId("saved-pmids")).toBeEmptyDOMElement();
  });


  it("orders a removal after an in-flight save for the same account and identifier", async () => {
    let resolveInsert!: (value: { error: null }) => void;
    mockState.nextInsertPromise = new Promise((resolve) => { resolveInsert = resolve; });
    render(<SavedReadback />);
    await waitFor(() => expect(screen.getByTestId("saved-loaded")).toHaveTextContent("true"));

    let savePromise!: Promise<void>;
    let removePromise!: Promise<void>;
    await act(async () => {
      savePromise = toggleSaved({ ...study, pmid: "77777777" });
      await Promise.resolve();
      await Promise.resolve();
    });
    await waitFor(() => expect(mockState.insertCallCount).toBe(1));

    await act(async () => {
      removePromise = removeSaved("77777777");
      await Promise.resolve();
    });
    expect(mockState.deleteCallCount).toBe(0);

    await act(async () => {
      resolveInsert({ error: null });
      await savePromise;
      await removePromise;
    });
    expect(mockState.rows).not.toContainEqual(expect.objectContaining({ pmid: "77777777", user_id: "test-user" }));
    expect(screen.getByTestId("saved-pmids")).not.toHaveTextContent("77777777");
    expect(mockState.deleteCallCount).toBe(1);
  });

  it("rejects malformed or missing stable identifiers before persistence", async () => {
    await expect(toggleSaved({ ...study, pmid: "" })).rejects.toThrow("valid stable source identifier");
    await expect(toggleSaved({ ...study, pmid: "https://untrusted.example/fake" })).rejects.toThrow("valid stable source identifier");
    await expect(toggleSaved({ ...study, pmid: "0" })).rejects.toThrow("valid stable source identifier");
    await expect(toggleSaved({ ...study, pmid: "PMCID:PMC0" })).rejects.toThrow("valid stable source identifier");
    await expect(toggleSaved({ ...study, pmid: "OPENALEX:W0" })).rejects.toThrow("valid stable source identifier");
    expect(mockState.insertCallCount).toBe(0);
    expect(mockState.rows).toHaveLength(0);
  });

  it("normalizes stable identifiers consistently for save, lookup, locking, and removal", async () => {
    await toggleSaved({ ...study, pmid: " 123456 " });
    expect(mockState.rows).toHaveLength(1);
    expect(mockState.rows[0]).toMatchObject({ pmid: "123456", user_id: "test-user" });

    // The canonical form must address the same database row, not create a second save.
    await toggleSaved({ ...study, pmid: "123456" });
    expect(mockState.rows).toHaveLength(0);

    await toggleSaved({ ...study, pmid: " 123456 " });
    await removeSaved(" 123456 ");
    expect(mockState.rows).toHaveLength(0);
    expect(mockState.deleteCallCount).toBe(2);
  });

  it("preserves unresolved identity status when decoding legacy saved rows and strips verified provenance", () => {
    const unresolved: Study = {
      ...study,
      pmid: "OPENALEX:W123456789",
      doi: "10.1000/conflicted",
      source: "OpenAlex",
      identityStatus: "unresolved",
      sourceUrl: "https://openalex.org/W123456789",
      sourceReferences: [{
        provider: "OpenAlex",
        identifierType: "openalex",
        identifier: "https://openalex.org/W123456789",
        recordUrl: "https://openalex.org/W123456789",
      }, {
        provider: "OpenAlex",
        identifierType: "doi",
        identifier: "10.1000/conflicted",
        recordUrl: "https://doi.org/10.1000/conflicted",
      }],
      abstract: [{ label: "", text: "Unresolved abstract" }],
      abstractSource: {
        provider: "OpenAlex",
        identifierType: "openalex",
        identifier: "https://openalex.org/W123456789",
        recordUrl: "https://openalex.org/W123456789",
      },
      fieldSources: {
        title: {
          provider: "OpenAlex",
          identifierType: "openalex",
          identifier: "https://openalex.org/W123456789",
          recordUrl: "https://openalex.org/W123456789",
        },
      },
    };
    const decoded = decodeStudy({
      pmid: unresolved.pmid,
      title: unresolved.title,
      authors: "Smith AB",
      journal: "Journal",
      publication_year: "2020",
      abstract: "Unresolved abstract",
      notes: "MEDRESEARCH_STUDY_JSON:" + JSON.stringify(unresolved),
    });

    expect(decoded.identityStatus).toBe("unresolved");
    expect(decoded.sourceUrl).toBe("");
    expect(decoded.pmid).toBe("OPENALEX:W123456789");
    expect(decoded.doi).toBe("");
    expect(decoded.sourceReferences).toEqual([unresolved.sourceReferences![0]]);
    expect(decoded.abstractSource).toBeUndefined();
    expect(decoded.fieldSources).toBeUndefined();
    expect(vancouver(decoded)).toContain("IDENTITY UNRESOLVED — VERIFY BEFORE CITATION");
    expect(toRis([decoded])).toContain("Identity unresolved; verify before citation.");
    expect(toBibTeX([decoded])).toContain("Identity unresolved; verify before citation.");
  });

  it("retains unresolved DOI source identity without promoting it to a verified DOI", () => {
    const unresolved: Study = {
      ...study,
      pmid: "DOI:10.1000/conflicted",
      doi: "10.1000/conflicted",
      identityStatus: "unresolved",
      source: "Crossref",
      sourceUrl: "https://api.crossref.org/works/10.1000%2Fconflicted",
      sourceReferences: [{
        provider: "Crossref",
        identifierType: "doi",
        identifier: "10.1000/conflicted",
        recordUrl: "https://api.crossref.org/works/10.1000%2Fconflicted",
      }],
    };
    const decoded = decodeStudy({
      pmid: unresolved.pmid,
      title: unresolved.title,
      authors: "Smith AB",
      journal: "Journal",
      publication_year: "2020",
      abstract: "Unresolved abstract",
      url: unresolved.sourceUrl ?? "",
      notes: "MEDRESEARCH_STUDY_JSON:" + JSON.stringify(unresolved),
    });

    expect(decoded.pmid).toBe("DOI:10.1000/conflicted");
    expect(decoded.identityStatus).toBe("unresolved");
    expect(decoded.doi).toBe("");
    expect(decoded.sourceUrl).toBe("");
    expect(decoded.sourceReferences).toEqual([{
      provider: "Crossref",
      identifierType: "doi",
      identifier: "10.1000/conflicted",
      recordUrl: "https://api.crossref.org/works/10.1000%2Fconflicted",
    }]);
    expect(toRis([decoded])).toContain("Identity unresolved; verify before citation.");
    expect(toRis([decoded])).not.toContain("DO  - 10.1000/conflicted");
    expect(toBibTeX([decoded])).toContain("Unresolved source ID: DOI:10.1000/conflicted");
    expect(toBibTeX([decoded])).not.toContain("doi = {10.1000/conflicted}");
  });

  it("rejects unresolved identity records at the persistence boundary", async () => {
    await expect(toggleSaved({ ...study, pmid: "OPENALEX:W123456789", identityStatus: "unresolved" }))
      .rejects.toThrow("cannot be saved as a verified study");
    expect(mockState.insertCallCount).toBe(0);
    expect(mockState.rows).toHaveLength(0);
  });

  it("saves and unsaves the exact study in the authenticated Supabase library", async () => {
    await renderAuthenticatedStudyCard(<><StudyCard s={study} /><SavedReadback /></>);
    await waitFor(() => expect(screen.getByTestId("saved-pmids")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Save Study" }));
    await waitFor(() => expect(screen.getByTestId("saved-pmids")).toHaveTextContent("123456"));
    expect(mockState.rows).toHaveLength(1);
    expect(mockState.rows[0]).toMatchObject({ pmid: "123456", user_id: "test-user", title: study.title });
    expect(screen.getByRole("button", { name: "Unsave study" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "Unsave study" }));
    await waitFor(() => expect(mockState.rows).toHaveLength(0));
    expect(screen.getByTestId("saved-pmids")).toBeEmptyDOMElement();
  });
  it("keeps the in-memory saved cache aligned with sanitized DOI-conflict provenance", async () => {
    const conflicted: Study = {
      ...study,
      pmid: "OPENALEX:W123456789",
      source: "OpenAlex",
      sourceUrl: "https://openalex.org/W123456789",
      doi: "10.1000/conflicted",
      metadataConflicts: ["doi"],
      sourceReferences: [
        { provider: "OpenAlex", identifierType: "openalex", identifier: "https://openalex.org/W123456789", recordUrl: "https://openalex.org/W123456789" },
        { provider: "Crossref", identifierType: "doi", identifier: "10.1000/conflicted", recordUrl: "https://doi.org/10.1000/conflicted" },
      ],
    };
    render(<SavedReadback />);
    await waitFor(() => expect(screen.getByTestId("saved-loaded")).toHaveTextContent("true"));
    await act(async () => { await toggleSaved(conflicted); });
    expect(screen.getByTestId("saved-doi-provenance")).toHaveTextContent("false");
    expect(screen.getByTestId("saved-doi-value")).toBeEmptyDOMElement();
    expect(screen.getByTestId("saved-doi-conflict")).toHaveTextContent("true");
    expect(screen.getByTestId("saved-source-url")).toHaveTextContent("https://openalex.org/W123456789");
  });

  it("recovers the existing saved record when another tab wins the unique-identifier race", async () => {
    mockState.nextInsertError = { code: "23505", message: "duplicate key value violates unique constraint" };
    mockState.nextInsertRaceRow = {
      pmid: study.pmid, title: study.title, authors: "Smith AB", journal: "Journal",
      publication_year: "2020", abstract: null, notes: "MEDRESEARCH_STUDY_JSON:" + JSON.stringify(study),
      user_id: "test-user",
    };
    render(<><StudyCard s={study} /><SavedReadback /></>);
    await waitFor(() => expect(screen.getByTestId("saved-pmids")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Save Study" }));
    await waitFor(() => expect(screen.getByTestId("saved-pmids")).toHaveTextContent("123456"));
    expect(mockState.insertCallCount).toBe(1);
    expect(mockState.rows).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Unsave study" })).toHaveAttribute("aria-pressed", "true");
  });

  it("falls back to database columns when stored study JSON is malformed", () => {
    const recovered = decodeStudy({
      pmid: "DOI:10.1000/recovered",
      title: "Recovered database reference",
      authors: "Jones AB; Smith CD",
      journal: "Journal of Recovery",
      publication_year: "2024",
      abstract: "Fallback abstract text",
      notes: "MEDRESEARCH_STUDY_JSON:" + JSON.stringify({ pmid: "DOI:10.1000/recovered", title: 42, authors: "not-an-array" }),
    });
    expect(recovered).toMatchObject({
      pmid: "",
      doi: "",
      title: "Recovered database reference",
      authors: ["Jones AB", "Smith CD"],
      abstract: [{ label: "", text: "Fallback abstract text" }],
    });
  });

  it("does not recover a legacy DOI identity from an unsafe resolver URL", () => {
    const base = {
      pmid: null,
      title: "Legacy DOI row",
      authors: "Smith AB",
      journal: "Journal",
      publication_year: "2024",
      abstract: null,
      notes: null,
    };
    for (const url of [
      "http://doi.org/10.1000/example",
      "https://doi.org.evil.example/10.1000/example",
      "https://user:pass@doi.org/10.1000/example",
      "https://doi.org:8443/10.1000/example",
      "https://doi.org/10.1000/example?redirect=https://evil.example",
      "https://doi.org/10.1000/example#fragment",
      "https://doi.org/not-a-doi",
    ]) {
      const restored = decodeStudy({ ...base, url });
      expect(restored.pmid).toBe("");
      expect(restored.doi).toBe("");
    }
  });

  it("recovers a legacy DOI identity only from an exact HTTPS DOI resolver URL", () => {
    const restored = decodeStudy({
      pmid: null,
      title: "Legacy DOI row",
      authors: "Smith AB",
      journal: "Journal",
      publication_year: "2024",
      abstract: null,
      notes: null,
      url: "https://doi.org/10.1000/example",
    });
    expect(restored.pmid).toBe("DOI:10.1000/example");
    expect(restored.doi).toBe("10.1000/example");
  });

  it("round-trips verified study identity and field provenance through save, restore, and citation export", async () => {
    const references: NonNullable<Study["sourceReferences"]> = [
      {
        provider: "PubMed",
        identifierType: "pmid",
        identifier: "123456",
        recordUrl: "https://pubmed.ncbi.nlm.nih.gov/123456/",
      },
      {
        provider: "Crossref",
        identifierType: "doi",
        identifier: "10.1000/roundtrip",
        recordUrl: "https://api.crossref.org/works/10.1000%2Froundtrip",
      },
    ];
    const pubmedReference = references[0]!;
    const crossrefReference = references[1]!;
    const completeStudy: Study = {
      ...study,
      doi: "10.1000/roundtrip",
      source: "PubMed",
      sourceUrl: "https://pubmed.ncbi.nlm.nih.gov/123456/",
      metadataSources: ["PubMed", "Crossref"],
      abstract: [{ label: "Background", text: "Verified abstract text." }],
      sourceReferences: references,
      abstractSource: pubmedReference,
      fieldSources: { title: pubmedReference, doi: crossrefReference },
      publicationDates: {
        pubmed: {
          journalIssue: { year: "2026", month: "Dec" },
          articleDates: [{ year: "2026", month: "12", day: "8" }],
        },
        crossref: {
          published: [[2027, 2]],
          publishedOnline: [[2026, 12, 8]],
          publishedPrint: [[2027, 2]],
          issued: [[2027, 2, 1]],
        },
      },
    };

    await toggleSaved(completeStudy);
    expect(mockState.rows).toHaveLength(1);
    const row = mockState.rows[0]!;
    expect(row["url"]).toBe("https://pubmed.ncbi.nlm.nih.gov/123456/");
    const restored = decodeStudy({
      pmid: String(row["pmid"]),
      title: String(row["title"]),
      authors: String(row["authors"]),
      journal: String(row["journal"]),
      publication_year: String(row["publication_year"]),
      abstract: String(row["abstract"]),
      notes: String(row["notes"]),
      url: typeof row["url"] === "string" ? row["url"] : null,
    });

    expect(restored.pmid).toBe("123456");
    expect(restored.doi).toBe("10.1000/roundtrip");
    expect(restored.sourceReferences).toEqual(references);
    expect(restored.abstractSource).toEqual(pubmedReference);
    expect(restored.fieldSources).toEqual({ title: pubmedReference, doi: crossrefReference });
    expect(restored.publicationDates).toEqual(completeStudy.publicationDates);
    expect(toRis([restored])).toContain("PubMed journal issue date: 2026 Dec");
    expect(toRis([restored])).toContain("Crossref issued date: 2027-2-1");
    expect(toRis([restored])).toContain("DO  - 10.1000/roundtrip");
    expect(toBibTeX([restored])).toContain("doi = {10.1000/roundtrip}");
    expect(toRis([restored])).toContain("Source record URL: PubMed: https://pubmed.ncbi.nlm.nih.gov/123456/");
  });

  it("round-trips bibliographic conflict flags through save, restore and citation export", async () => {
    const conflicts: NonNullable<Study["metadataConflicts"]> = ["title", "authors", "journal", "year", "doi"];
    const conflicted: Study = {
      ...study,
      title: "Disputed saved title",
      authors: ["Disputed Author AB"],
      journal: "Disputed Journal",
      journalFull: "Disputed Journal",
      year: "2099",
      doi: "10.1000/disputed",
      metadataConflicts: conflicts,
      sourceUrl: "https://doi.org/10.1000/disputed",
      sourceReferences: [
        { provider: "PubMed", identifierType: "pmid", identifier: "123456", recordUrl: "https://pubmed.ncbi.nlm.nih.gov/123456/" },
        { provider: "Crossref", identifierType: "doi", identifier: "10.1000/disputed", recordUrl: "https://api.crossref.org/works/10.1000/disputed" },
      ],
    };

    await toggleSaved(conflicted);
    expect(mockState.rows).toHaveLength(1);
    const row = mockState.rows[0]!;
    expect(row["url"]).toBe("https://pubmed.ncbi.nlm.nih.gov/123456/");
    // The legacy-column fallback must not resurrect disputed fields without their conflict flags.
    expect(row["title"]).toBe("");
    expect(row["authors"]).toBe("");
    expect(row["journal"]).toBe("");
    expect(row["publication_year"]).toBe("");
    expect(String(row["notes"])).not.toContain("https://doi.org/10.1000/disputed");
    const restored = decodeStudy({
      pmid: String(row["pmid"]),
      title: String(row["title"]),
      authors: String(row["authors"]),
      journal: String(row["journal"]),
      publication_year: String(row["publication_year"]),
      abstract: String(row["abstract"]),
      notes: String(row["notes"]),
      url: typeof row["url"] === "string" ? row["url"] : null,
    });

    expect(restored.metadataConflicts).toEqual(conflicts);
    expect(restored.sourceUrl).toBe("https://pubmed.ncbi.nlm.nih.gov/123456/");
    expect(restored.sourceReferences?.some((reference) => reference.identifierType === "doi") ?? false).toBe(false);
    expect(restored.sourceReferences?.some((reference) => reference.identifierType === "pmid" && reference.identifier === "123456")).toBe(true);

    expect(toRis([restored])).not.toMatch(/(?:TI|AU|JO|PY|DO)\s{2}-/);
    expect(toBibTeX([restored])).not.toMatch(/(?:title|author|journal|year|doi) =/);
    expect(vancouver(restored)).not.toContain("Disputed");
    expect(vancouver(restored)).not.toContain("2099");
  });

  it("preserves corrected and retracted republication review flags in saved snapshots", () => {
    const decoded = decodeStudy({
      pmid: "123456",
      title: "Republished study",
      authors: "Smith AB",
      journal: "Journal",
      publication_year: "2024",
      abstract: "Republished abstract",
      url: "https://pubmed.ncbi.nlm.nih.gov/123456/",
      notes: "MEDRESEARCH_STUDY_JSON:" + JSON.stringify({
        pmid: "123456",
        title: "Republished study",
        authors: ["Smith AB"],
        journal: "Journal",
        journalFull: "Journal",
        year: "2024",
        volume: "",
        issue: "",
        pages: "",
        doi: "",
        abstract: [{ label: "", text: "Republished abstract" }],
        pubTypes: [],
        source: "PubMed",
        editorialStatusChecked: true,
        editorialFlags: ["republished_version_requires_review"],
        editorialRelations: [{ type: "RetractedandRepublishedIn", relatedPmid: "654321" }],
        sourceReferences: [{
          provider: "PubMed",
          identifierType: "pmid",
          identifier: "123456",
          recordUrl: "https://pubmed.ncbi.nlm.nih.gov/123456/",
        }],
      }),
    });
    expect(decoded.editorialStatusChecked).toBe(false);
    expect(decoded.editorialFlags).toContain("republished_version_requires_review");
    expect(decoded.editorialRelations).toEqual([
      { type: "RetractedandRepublishedIn", relatedPmid: "654321" },
    ]);
  });

  it("ignores malformed saved editorial relation fields without crashing library restoration", () => {
    const decoded = decodeStudy({
      pmid: "123456", title: "Saved reference", authors: "Smith AB", journal: "Journal",
      publication_year: "2024", abstract: null,
      notes: "MEDRESEARCH_STUDY_JSON:" + JSON.stringify({
        pmid: "123456", title: "Saved reference", authors: ["Smith AB"],
        journal: "Journal", journalFull: "Journal", year: "2024", volume: "", issue: "", pages: "", doi: "",
        abstract: [], pubTypes: [],
        editorialRelations: [
          { type: "RetractionIn", relatedPmid: "654321", sourceText: 42 },
          { type: "ErratumIn", relatedPmid: 7654321, sourceText: "malformed PMID type" },
          { type: "ExpressionOfConcernFor", relatedPmid: "777777", sourceText: "Valid relation" },
        ],
      }),
    });
    expect(decoded.editorialStatusChecked).toBe(false);
    expect(decoded.editorialRelations).toEqual([
      { type: "ExpressionOfConcernFor", relatedPmid: "777777", sourceText: "Valid relation" },
    ]);
  });

  it("marks legacy and structured saved snapshots as requiring a fresh editorial-status check", () => {
    const legacy = decodeStudy({
      pmid: "123456", title: "Legacy saved reference", authors: "Smith AB", journal: "Journal",
      publication_year: "2020", abstract: "Old abstract", notes: null,
    });
    expect(legacy.editorialStatusChecked).toBe(false);
    const current = decodeStudy({
      pmid: "123456", title: "Current saved reference", authors: "Smith AB", journal: "Journal",
      publication_year: "2024", abstract: "Current abstract", url: "https://pubmed.ncbi.nlm.nih.gov/123456/",
      notes: "MEDRESEARCH_STUDY_JSON:" + JSON.stringify({
        pmid: "123456", title: "Current saved reference", authors: ["Smith AB"],
        journal: "Journal", journalFull: "Journal", year: "2024", volume: "", issue: "", pages: "", doi: "",
        abstract: [{ label: "", text: "Current abstract" }], pubTypes: [], source: "PubMed",
        editorialStatusChecked: true, editorialFlags: ["retracted"],
        editorialRelations: [{ type: "RetractionIn", relatedPmid: "654321" }],
        sourceReferences: [{ provider: "PubMed", identifierType: "pmid", identifier: "123456", recordUrl: "https://pubmed.ncbi.nlm.nih.gov/123456/" }],
      }),
    });
    expect(current.editorialStatusChecked).toBe(false);
    expect(current.editorialFlags).toContain("retracted");
    expect(current.editorialRelations).toEqual([{ type: "RetractionIn", relatedPmid: "654321" }]);
  });

  it("preserves validated provider and abstract provenance in saved study JSON", () => {
    const sourceReferences = [
      { provider: "PubMed", identifierType: "pmid", identifier: "123456", recordUrl: "https://pubmed.ncbi.nlm.nih.gov/123456/" },
      { provider: "OpenAlex", identifierType: "openalex", identifier: "https://openalex.org/W1234567890", recordUrl: "https://openalex.org/W1234567890" },
    ];
    const restored = decodeStudy({
      pmid: "123456",
      title: "Provenance-preserving reference",
      authors: "Smith AB",
      journal: "Journal",
      publication_year: "2024",
      abstract: "Verified abstract",
      url: "https://pubmed.ncbi.nlm.nih.gov/123456/",
      notes: "MEDRESEARCH_STUDY_JSON:" + JSON.stringify({
        pmid: "123456", title: "Provenance-preserving reference", authors: ["Smith AB"],
        journal: "Journal", journalFull: "Journal", year: "2024", volume: "", issue: "", pages: "", doi: "",
        abstract: [{ label: "", text: "Verified abstract" }], pubTypes: [], source: "PubMed",
        sourceReferences, abstractSource: sourceReferences[0], metadataSources: ["PubMed", "OpenAlex"],
      }),
    });
    expect(restored.sourceReferences).toEqual(sourceReferences);
    expect(restored.abstractSource).toEqual(sourceReferences[0]);
    expect(restored.metadataSources).toEqual(["PubMed", "OpenAlex"]);
  });

  it("strips saved provider provenance that has no matching verified record URL", () => {
    const restored = decodeStudy({
      pmid: "123456", title: "Saved reference", authors: "Smith AB", journal: "Journal",
      publication_year: "2024", abstract: null, url: "https://pubmed.ncbi.nlm.nih.gov/123456/",
      notes: "MEDRESEARCH_STUDY_JSON:" + JSON.stringify({
        pmid: "123456", title: "Saved reference", authors: ["Smith AB"],
        journal: "Journal", journalFull: "Journal", year: "2024", volume: "", issue: "", pages: "",
        abstract: [], pubTypes: [], doi: "10.1000/example", source: "PubMed", metadataSources: ["PubMed"],
        sourceReferences: [
          { provider: "PubMed", identifierType: "pmid", identifier: "123456", recordUrl: "https://pubmed.ncbi.nlm.nih.gov/123456/" },
          { provider: "PubMed", identifierType: "doi", identifier: "10.1000/example", recordUrl: "https://doi.org/10.1000/example" },
          { provider: "OpenAlex", identifierType: "openalex", identifier: "W1234567890" },
          { provider: "Europe PMC", identifierType: "pmcid", identifier: "PMC123456", recordUrl: "https://attacker.example/article/PMC/PMC123456" },
        ],
      }),
    });
    expect(restored.title).toBe("Saved reference");
    expect(restored.sourceReferences).toEqual([
      { provider: "PubMed", identifierType: "pmid", identifier: "123456", recordUrl: "https://pubmed.ncbi.nlm.nih.gov/123456/" },
      { provider: "PubMed", identifierType: "doi", identifier: "10.1000/example", recordUrl: "https://doi.org/10.1000/example" },
    ]);
    expect(restored.abstractSource).toBeUndefined();
  });

  it("removes saved field provenance unless it matches a verified retained source reference", () => {
    const restored = decodeStudy({
      pmid: "123456", title: "Verified title", authors: "Smith AB", journal: "Journal",
      publication_year: "2024", abstract: null, url: "https://pubmed.ncbi.nlm.nih.gov/123456/",
      notes: "MEDRESEARCH_STUDY_JSON:" + JSON.stringify({
        pmid: "123456", title: "Verified title", authors: ["Smith AB"],
        journal: "Journal", journalFull: "Journal", year: "2024", volume: "", issue: "", pages: "", doi: "",
        abstract: [], pubTypes: [], source: "PubMed",
        sourceReferences: [
          { provider: "PubMed", identifierType: "pmid", identifier: "123456", recordUrl: "https://pubmed.ncbi.nlm.nih.gov/123456/" },
          { provider: "OpenAlex", identifierType: "openalex", identifier: "W1234567890" },
        ],
        fieldSources: {
          title: { provider: "PubMed", identifierType: "pmid", identifier: "123456", recordUrl: "https://pubmed.ncbi.nlm.nih.gov/123456/" },
          journal: { provider: "OpenAlex", identifierType: "openalex", identifier: "W1234567890", recordUrl: "https://attacker.example/W1234567890" },
          year: { provider: "PubMed", identifierType: "pmid", identifier: "999999", recordUrl: "https://pubmed.ncbi.nlm.nih.gov/999999/" },
        },
      }),
    });
    expect(restored.fieldSources).toEqual({
      title: { provider: "PubMed", identifierType: "pmid", identifier: "123456", recordUrl: "https://pubmed.ncbi.nlm.nih.gov/123456/" },
    });
  });

  it("removes malformed and unsupported saved metadata conflict entries", () => {
    const restored = decodeStudy({
      pmid: "123456", title: "Saved reference", authors: "Smith AB", journal: "Journal",
      publication_year: "2024", abstract: null, url: "https://pubmed.ncbi.nlm.nih.gov/123456/",
      notes: "MEDRESEARCH_STUDY_JSON:" + JSON.stringify({
        pmid: "123456", title: "Saved reference", authors: ["Smith AB"],
        journal: "Journal", journalFull: "Journal", year: "2024", volume: "", issue: "", pages: "", doi: "",
        abstract: [], pubTypes: [], metadataConflicts: ["doi", "year", "invented-field", 42, null],
      }),
    });
    expect(restored.metadataConflicts).toEqual(["doi", "year"]);
  });

  it("rejects an abstract source that is not present in saved source references", () => {
    const recovered = decodeStudy({
      pmid: "123456", title: "Database fallback reference", authors: "Jones AB",
      journal: "Fallback Journal", publication_year: "2022", abstract: "Fallback abstract",
      notes: "MEDRESEARCH_STUDY_JSON:" + JSON.stringify({
        pmid: "123456", title: "Unverified saved title", authors: ["Unverified Author"],
        journal: "Unverified Journal", journalFull: "Unverified Journal", year: "2024", volume: "", issue: "", pages: "", doi: "",
        abstract: [{ label: "", text: "Unverified abstract" }], pubTypes: [],
        abstractSource: { provider: "PubMed", identifierType: "pmid", identifier: "999999", recordUrl: "https://pubmed.ncbi.nlm.nih.gov/999999/" },
      }),
    });
    expect(recovered).toMatchObject({
      pmid: "123456", title: "Database fallback reference", authors: ["Jones AB"],
      journal: "Fallback Journal", year: "2022", abstract: [{ label: "", text: "Fallback abstract" }],
    });
    expect(recovered.abstractSource).toBeUndefined();
  });

  it("rejects unsupported metadata source labels and falls back to database columns", () => {
    const recovered = decodeStudy({
      pmid: "123456", title: "Trusted database title", authors: "Smith AB",
      journal: "Trusted Journal", publication_year: "2021", abstract: null,
      notes: "MEDRESEARCH_STUDY_JSON:" + JSON.stringify({
        pmid: "123456", title: "Untrusted JSON title", authors: ["Unknown"],
        journal: "Untrusted Journal", journalFull: "Untrusted Journal", year: "2024", volume: "", issue: "", pages: "", doi: "",
        abstract: [], pubTypes: [], metadataSources: ["PubMed", "Invented Database"],
      }),
    });
    expect(recovered.title).toBe("Trusted database title");
    expect(recovered.metadataSources).toBeUndefined();
  });

  it("rejects abstract provenance with a URL that does not match its provider identifier", () => {
    const recovered = decodeStudy({
      pmid: "123456", title: "Trusted database title", authors: "Smith AB",
      journal: "Trusted Journal", publication_year: "2021", abstract: "Database abstract",
      notes: "MEDRESEARCH_STUDY_JSON:" + JSON.stringify({
        pmid: "123456", title: "Untrusted JSON title", authors: ["Unknown"],
        journal: "Untrusted Journal", journalFull: "Untrusted Journal", year: "2024", volume: "", issue: "", pages: "", doi: "",
        abstract: [{ label: "", text: "Untrusted abstract" }], pubTypes: [],
        sourceReferences: [{ provider: "PubMed", identifierType: "pmid", identifier: "123456", recordUrl: "https://pubmed.ncbi.nlm.nih.gov/999999/" }],
        abstractSource: { provider: "PubMed", identifierType: "pmid", identifier: "123456", recordUrl: "https://pubmed.ncbi.nlm.nih.gov/999999/" },
      }),
    });
    expect(recovered.title).toBe("Trusted database title");
    expect(recovered.abstract).toEqual([{ label: "", text: "Database abstract" }]);
    expect(recovered.abstractSource).toBeUndefined();
  });

  it("rejects abstract provenance when the saved record contains no abstract text", () => {
    const recovered = decodeStudy({
      pmid: "123456", title: "Database title", authors: "Smith AB", journal: "Journal",
      publication_year: "2021", abstract: null,
      notes: "MEDRESEARCH_STUDY_JSON:" + JSON.stringify({
        pmid: "123456", title: "JSON title", authors: ["Smith AB"], journal: "Journal", journalFull: "Journal",
        year: "2021", volume: "", issue: "", pages: "", doi: "", abstract: [], pubTypes: [],
        sourceReferences: [{ provider: "PubMed", identifierType: "pmid", identifier: "123456" }],
        abstractSource: { provider: "PubMed", identifierType: "pmid", identifier: "123456" },
      }),
    });
    expect(recovered.title).toBe("Database title");
    expect(recovered.abstractSource).toBeUndefined();
  });

  it("rejects malformed provider provenance and falls back to legacy columns", () => {
    const recovered = decodeStudy({
      pmid: "DOI:10.1000/legacy", title: "Legacy reference", authors: "Smith AB",
      journal: "Journal", publication_year: "2023", abstract: null, notes: "MEDRESEARCH_STUDY_JSON:" + JSON.stringify({
        pmid: "DOI:10.1000/legacy", title: "Corrupt provenance", authors: ["Bad"],
        journal: "Journal", journalFull: "Journal", year: "2023", volume: "", issue: "", pages: "", doi: "",
        abstract: [], pubTypes: [], sourceReferences: [{ provider: "Unknown", identifierType: "pmid", identifier: "999" }],
      }),
    });
    expect(recovered.title).toBe("Legacy reference");
    expect(recovered.authors).toEqual(["Smith AB"]);
    expect(recovered.sourceReferences).toBeUndefined();
  });

  it("rejects unsupported saved study identifiers and falls back to database identity", () => {
    const recovered = decodeStudy({
      pmid: "123456", title: "Trusted database identity", authors: "Smith AB",
      journal: "Trusted Journal", publication_year: "2021", abstract: null, url: null,
      notes: "MEDRESEARCH_STUDY_JSON:" + JSON.stringify({
        pmid: "https://untrusted.example/fake-record", title: "Untrusted JSON identity",
        authors: ["Unknown"], journal: "Untrusted Journal", journalFull: "Untrusted Journal",
        year: "2024", volume: "", issue: "", pages: "", doi: "", abstract: [], pubTypes: [],
      }),
    });
    expect(recovered.pmid).toBe("123456");
    expect(recovered.title).toBe("Trusted database identity");
  });

  it("withholds an unverified DOI from a saved record even when its PMID is valid", () => {
    const recovered = decodeStudy({
      pmid: "123456", title: "Saved record with unverified DOI", authors: "Smith AB",
      journal: "Journal", publication_year: "2024", abstract: null, url: null,
      notes: "MEDRESEARCH_STUDY_JSON:" + JSON.stringify({
        pmid: "123456", title: "Saved record with unverified DOI", authors: ["Smith AB"],
        journal: "Journal", journalFull: "Journal", year: "2024", volume: "",
        issue: "", pages: "", doi: "10.1000/unverified", abstract: [], pubTypes: [],
      }),
    });
    expect(recovered.pmid).toBe("123456");
    expect(recovered.doi).toBe("");
  });

  it("does not promote an unverified DOI field in saved JSON into a stable identity", () => {
    const recovered = decodeStudy({
      pmid: "", title: "Unverified saved DOI", authors: "Smith AB",
      journal: "Journal", publication_year: "2024", abstract: null, url: null,
      notes: "MEDRESEARCH_STUDY_JSON:" + JSON.stringify({
        pmid: "", title: "Unverified saved DOI", authors: ["Smith AB"],
        journal: "Journal", journalFull: "Journal", year: "2024", volume: "",
        issue: "", pages: "", doi: "10.1000/unverified", abstract: [], pubTypes: [],
      }),
    });
    expect(recovered.pmid).toBe("");
    expect(recovered.doi).toBe("");
  });

  it("rejects an unsupported database identifier and recovers a valid DOI from its URL", () => {
    const recovered = decodeStudy({
      pmid: "https://untrusted.example/fake-record", title: "Legacy DOI row", authors: "Smith AB",
      journal: "Journal", publication_year: "2022", abstract: null, notes: null,
      url: "https://doi.org/10.1000/legacy-valid",
    });
    expect(recovered.pmid).toBe("DOI:10.1000/legacy-valid");
    expect(recovered.doi).toBe("10.1000/legacy-valid");
  });

  it("does not trust a DOI-prefixed database identifier when its source URL is unsafe", () => {
    const recovered = decodeStudy({
      pmid: "DOI:10.1000/recovered", title: "Unverified DOI identity", authors: null,
      journal: null, publication_year: null, abstract: null, notes: null,
      url: "https://doi.org/10.1000/recovered?redirect=https://example.com",
    });
    expect(recovered.pmid).toBe("");
    expect(recovered.doi).toBe("");
  });

  it("does not replace a conflicting stored DOI identity with a different verified URL DOI", () => {
    const recovered = decodeStudy({
      pmid: "DOI:10.1000/first", title: "Conflicting DOI identity", authors: null,
      journal: null, publication_year: null, abstract: null, notes: null,
      url: "https://doi.org/10.1000/second",
    });
    expect(recovered.pmid).toBe("");
    expect(recovered.doi).toBe("10.1000/second");
  });

  it("does not recover a conflicted DOI from the structured saved study payload URL", () => {
    const recovered = decodeStudy({
      pmid: "DOI:10.1000/conflicted",
      title: "Conflicted DOI payload",
      authors: null,
      journal: null,
      publication_year: null,
      abstract: null,
      notes: "MEDRESEARCH_STUDY_JSON:" + JSON.stringify({
        pmid: "DOI:10.1000/conflicted",
        title: "Conflicted DOI payload",
        authors: [],
        journal: "",
        journalFull: "",
        year: "",
        volume: "",
        issue: "",
        pages: "",
        doi: "10.1000/conflicted",
        abstract: [],
        pubTypes: [],
        sourceUrl: "https://doi.org/10.1000/conflicted",
        metadataConflicts: ["doi"],
      }),
      url: "https://doi.org/10.1000/conflicted",
    });
    expect(recovered.pmid).toBe("");
    expect(recovered.doi).toBe("");
  });

  it("does not recover a conflicted DOI from a legacy URL when the saved study payload is malformed", () => {
    const recovered = decodeStudy({
      pmid: "DOI:10.1000/conflicted",
      title: "Malformed conflicted DOI row",
      authors: null,
      journal: null,
      publication_year: null,
      abstract: null,
      notes: "MEDRESEARCH_STUDY_JSON:{malformed",
      url: "https://doi.org/10.1000/conflicted",
    });
    expect(recovered.pmid).toBe("");
    expect(recovered.doi).toBe("");
  });

  it("does not recover a malformed DOI as a stable saved identifier", () => {
    const recovered = decodeStudy({
      pmid: null, title: "Malformed DOI row", authors: null, journal: null,
      publication_year: null, abstract: null, notes: null, url: "https://doi.org/not-a-doi",
    });
    expect(recovered.pmid).toBe("");
    expect(recovered.doi).toBe("");
  });

  it("does not recover zero-valued PMID or PMCID identifiers from legacy URLs", () => {
    const zeroPubmedRow = decodeStudy({
      pmid: null, title: "Invalid zero PMID URL", authors: null, journal: null,
      publication_year: null, abstract: null, notes: null,
      url: "https://pubmed.ncbi.nlm.nih.gov/0/",
    });
    expect(zeroPubmedRow.pmid).toBe("");

    const zeroPmcRow = decodeStudy({
      pmid: null, title: "Invalid zero PMCID URL", authors: null, journal: null,
      publication_year: null, abstract: null, notes: null,
      url: "https://pmc.ncbi.nlm.nih.gov/articles/PMC0/",
    });
    expect(zeroPmcRow.pmid).toBe("");
  });

  it("rejects non-canonical or unsafe legacy PubMed and PMC source URLs", () => {
    const invalidUrls = [
      "http://pubmed.ncbi.nlm.nih.gov/123456/",
      "https://user:pass@pubmed.ncbi.nlm.nih.gov/123456/",
      "https://pubmed.ncbi.nlm.nih.gov:8443/123456/",
      "https://pubmed.ncbi.nlm.nih.gov/123456/?tracking=1",
      "https://pubmed.ncbi.nlm.nih.gov/123456/#abstract",
      "https://pubmed.ncbi.nlm.nih.gov.evil.example/123456/",
      "https://www.ncbi.nlm.nih.gov/other/path/PMC7654321/",
      "https://www.ncbi.nlm.nih.gov/pmc/articles/PMC7654321/?tracking=1",
      "http://www.ncbi.nlm.nih.gov/pmc/articles/PMC7654321/",
    ];
    for (const url of invalidUrls) {
      const recovered = decodeStudy({
        pmid: null, title: "Untrusted legacy URL", authors: null, journal: null,
        publication_year: null, abstract: null, notes: null, url,
      });
      expect(recovered.pmid).toBe("");
    }
  });

  it("recovers stable identifiers for legacy rows with a null PMID", () => {
    const doiRow = decodeStudy({
      pmid: null, title: "Legacy DOI row", authors: "Smith AB", journal: "Journal",
      publication_year: "2022", abstract: null, notes: null,
      url: "https://doi.org/10.1000/legacy",
    });
    expect(doiRow.pmid).toBe("DOI:10.1000/legacy");
    expect(doiRow.doi).toBe("10.1000/legacy");

    const pmcRow = decodeStudy({
      pmid: null, title: "Legacy PMC row", authors: null, journal: null,
      publication_year: null, abstract: null, notes: null,
      url: "https://www.ncbi.nlm.nih.gov/pmc/articles/PMC7654321/",
    });
    expect(pmcRow.pmid).toBe("PMCID:PMC7654321");

    const modernPmcRow = decodeStudy({
      pmid: null, title: "Modern PMC URL row", authors: null, journal: null,
      publication_year: null, abstract: null, notes: null,
      url: "https://pmc.ncbi.nlm.nih.gov/articles/PMC8765432/",
    });
    expect(modernPmcRow.pmid).toBe("PMCID:PMC8765432");

    const pubmedRow = decodeStudy({
      pmid: null, title: "Legacy PubMed row", authors: null, journal: null,
      publication_year: null, abstract: null, notes: null,
      url: "https://pubmed.ncbi.nlm.nih.gov/12345678/",
    });
    expect(pubmedRow.pmid).toBe("12345678");
  });

  it("recovers DOI and source URL from database columns when saved JSON is malformed", () => {
    const recovered = decodeStudy({
      pmid: "DOI:10.1000/recovered",
      title: "Recovered DOI reference",
      authors: "Jones AB",
      journal: "Journal of Recovery",
      publication_year: "2024",
      abstract: "Recovered abstract",
      url: "https://doi.org/10.1000/recovered?tracking=1#section",
      notes: "MEDRESEARCH_STUDY_JSON:" + JSON.stringify({ pmid: "DOI:10.1000/recovered", title: null }),
    });
    expect(recovered).toMatchObject({
      pmid: "",
      doi: "",
      sourceUrl: "https://doi.org/10.1000/recovered?tracking=1#section",
    });
  });

  it("withholds conflicted bibliographic values from the study card", () => {
    const conflicted: Study = {
      ...study,
      title: "Disputed study title",
      authors: ["Disputed Author AB"],
      journal: "Disputed Journal",
      journalFull: "Disputed Journal Full Name",
      year: "2099",
      doi: "10.1000/disputed",
      metadataConflicts: ["title", "authors", "journal", "journalFull", "year", "doi"],
    };
    render(<StudyCard s={conflicted} />);
    const fieldSourceLabels = Array.from(screen.getByLabelText("Field-level source attribution").querySelectorAll("li"))
      .map((item) => item.textContent ?? "");
    expect(fieldSourceLabels.some((label) => label.startsWith("Journal:") || label.startsWith("Full journal name:"))).toBe(false);
    expect(screen.getByText("Title withheld — source records disagree")).toBeInTheDocument();
    expect(screen.queryByText("Disputed study title")).not.toBeInTheDocument();
    expect(screen.queryByText("Disputed Author AB")).not.toBeInTheDocument();
    expect(screen.queryByText("Disputed Journal Full Name")).not.toBeInTheDocument();
    expect(screen.queryByText("2099")).not.toBeInTheDocument();
    expect(screen.queryByText("DOI: 10.1000/disputed")).not.toBeInTheDocument();
    expect(screen.getByText(/Conflicting fields are withheld from display and citation exports/)).toBeInTheDocument();
  });
  it("saves a DOI-only non-PubMed record without replacing its stable source identifier", async () => {
    const crossrefStudy: Study = {
      ...study,
      pmid: "DOI:10.1000/example",
      doi: "10.1000/example",
      source: "Crossref",
      sourceUrl: "https://doi.org/10.1000/example",
      metadataSources: ["Crossref"],
      sourceReferences: [
        { provider: "Crossref", identifierType: "doi", identifier: "10.1000/example", recordUrl: "https://api.crossref.org/works/10.1000/example" },
      ],
      title: "Crossref-only reference",
    };
    await renderAuthenticatedStudyCard(<><StudyCard s={crossrefStudy} /><SavedReadback /></>);
    await waitFor(() => expect(screen.getByTestId("saved-pmids")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Save Study" }));
    await waitFor(() => expect(screen.getByTestId("saved-pmids")).toHaveTextContent("DOI:10.1000/example"));
    expect(mockState.rows).toHaveLength(1);
    expect(mockState.rows[0]).toMatchObject({
      pmid: "DOI:10.1000/example",
      user_id: "test-user",
      title: "Crossref-only reference",
    });
    expect(JSON.parse(String(mockState.rows[0]?.["notes"]).slice("MEDRESEARCH_STUDY_JSON:".length))).toMatchObject({
      pmid: "DOI:10.1000/example",
      doi: "10.1000/example",
      source: "Crossref",
      metadataSources: ["Crossref"],
    });
  });

});
