import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { SearchPage } from "@/routes/search";

const state = vi.hoisted(() => ({
  q: "",
  page: 1,
  data: null as ReturnType<typeof result> | null,
  isFetching: false,
  error: null as Error | null,
  queryOptions: null as null | { enabled: boolean; queryFn: (context: { signal: AbortSignal }) => Promise<unknown> },
  navigate: vi.fn(),
  refetch: vi.fn(),
  searchPubMed: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: Record<string, unknown>) => ({ ...options, useSearch: () => ({ q: state.q, page: state.page }) }),
  useNavigate: () => state.navigate,
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: (options: unknown) => {
    state.queryOptions = options as NonNullable<typeof state.queryOptions>;
    return { data: state.data, isFetching: state.isFetching, error: state.error, refetch: state.refetch };
  },
}));
vi.mock("@/lib/pubmed", () => ({ searchPubMed: state.searchPubMed }));
vi.mock("@/components/StudyCard", () => ({
  StudyCard: ({ s }: { s: { title: string } }) => <article>{s.title}</article>,
}));
vi.mock("@/components/AppShell", () => ({
  PageHeader: ({ title, sub }: { title: string; sub: string }) => <header><h1>{title}</h1><p>{sub}</p></header>,
}));
vi.mock("@/lib/search-status", () => ({
  areAllSearchProvidersUnavailable: (status: Record<string, string>) => Object.values(status).every((value) => value === "error"),
  getSearchProviderStatusLabel: (status: string, total: number) => `${status} (${total})`,
  hasIncompleteSearchProvider: (status: Record<string, string>) => Object.values(status).some((value) => value === "partial" || value === "error"),
}));

function result(overrides: Record<string, unknown> = {}) {
  const emptyDiagnostics = { fetchedIds: 0, requestedIds: 0, rejectedIds: 0, returnedDetails: 0, missingDetails: 0, fetchedRecords: 0, acceptedRecords: 0, rejectedRecords: 0 };
  return {
    studies: [{ pmid: "123", title: "Verified source-linked study", authors: [], journal: "", journalFull: "", year: "2024", volume: "", issue: "", pages: "", doi: "", abstract: [], pubTypes: [], source: "PubMed" }],
    uniqueCount: 21,
    broadened: false,
    usedTerm: "original query",
    sourceStatus: { pubmed: "ok", europePmc: "ok", openAlex: "ok", crossrefSearch: "ok", crossref: "not-needed" },
    sourceErrors: {},
    pubmedTotal: 21,
    europePmcTotal: 0,
    openAlexTotal: 0,
    crossrefTotal: 0,
    sourceDiagnostics: { pubmed: emptyDiagnostics, europePmc: emptyDiagnostics, openAlex: emptyDiagnostics, crossrefSearch: emptyDiagnostics },
    windowTruncated: false,
    hasNextPage: true,
    ...overrides,
  };
}

describe("Search Studies page", () => {
  beforeEach(() => {
    state.q = "";
    state.page = 1;
    state.data = null;
    state.isFetching = false;
    state.error = null;
    state.queryOptions = null;
    state.navigate.mockReset();
    state.refetch.mockReset();
    state.searchPubMed.mockReset();
  });

  afterEach(cleanup);

  it("does not run an empty query and navigates with a trimmed submitted query", () => {
    render(<SearchPage />);
    expect(state.queryOptions?.enabled).toBe(false);

    fireEvent.change(screen.getByPlaceholderText(/vitamin D supplementation/), { target: { value: "  dental caries  " } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(state.navigate).toHaveBeenCalledWith({ search: { q: "dental caries", page: 1 } });
  });

  it("calls the search function with the requested page offset and cancellation signal", async () => {
    state.q = "malaria";
    state.page = 2;
    render(<SearchPage />);
    const controller = new AbortController();
    await state.queryOptions!.queryFn({ signal: controller.signal });
    expect(state.searchPubMed).toHaveBeenCalledWith("malaria", 10, 10, controller.signal);
  });

  it("clamps manually requested pages to the bounded unified result window before searching", async () => {
    state.q = "malaria";
    state.page = 999;
    render(<SearchPage />);
    const controller = new AbortController();
    await state.queryOptions!.queryFn({ signal: controller.signal });
    expect(state.searchPubMed).toHaveBeenCalledWith("malaria", 90, 10, controller.signal);
  });

  it("resets an out-of-range URL to page one when the search has no results", () => {
    state.q = "malaria";
    state.page = 999;
    state.data = result({ studies: [], uniqueCount: 0, pubmedTotal: 0 });
    render(<SearchPage />);
    expect(state.navigate).toHaveBeenCalledWith({
      search: { q: "malaria", page: 1 },
      replace: true,
    });
  });

  it("shows returned records and navigates to the next result page", () => {
    state.q = "malaria";
    state.data = result();
    render(<SearchPage />);
    expect(screen.getByText("Verified source-linked study")).toBeInTheDocument();
    expect(screen.getByText(/1 unique records displayed/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(state.navigate).toHaveBeenCalledWith({ search: { q: "malaria", page: 2 } });
  });

  it("warns about incomplete provider coverage while retaining available study records", () => {
    state.q = "malaria";
    state.data = result({
      sourceStatus: { pubmed: "ok", europePmc: "error", openAlex: "partial", crossrefSearch: "ok", crossref: "not-needed" },
    });
    render(<SearchPage />);
    expect(screen.getByText("Verified source-linked study")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Partial literature search coverage");
    expect(screen.getByRole("status")).toHaveTextContent("do not represent complete coverage");
  });

  it("shows incomplete-source messaging instead of claiming no studies exist", () => {
    state.q = "malaria";
    state.data = result({
      studies: [],
      uniqueCount: 0,
      sourceStatus: { pubmed: "partial", europePmc: "error", openAlex: "ok", crossrefSearch: "ok", crossref: "not-needed" },
    });
    render(<SearchPage />);
    expect(screen.getByRole("status")).toHaveTextContent("The search returned incomplete results");
    expect(screen.queryByText("No studies found in the available sources.")).not.toBeInTheDocument();
  });

  it("offers retry after a search error", () => {
    state.q = "malaria";
    state.error = new Error("temporary network failure");
    render(<SearchPage />);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(state.refetch).toHaveBeenCalledOnce();
  });
});
