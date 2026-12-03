import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StudyCard } from "@/components/StudyCard";
import { useSaved } from "@/lib/library";
import type { Study } from "@/lib/pubmed";

const mockState = vi.hoisted(() => ({ rows: [] as Array<Record<string, unknown>> }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getUser: vi.fn(async () => ({ data: { user: { id: "test-user" } }, error: null })),
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
    },
    from: vi.fn(() => {
      const filters: Array<[string, unknown]> = [];
      let deleting = false;
      let rangeStart = 0;
      let rangeEnd = Number.POSITIVE_INFINITY;
      const query: any = {
        select() { return this; },
        eq(column: string, value: unknown) { filters.push([column, value]); return this; },
        order() { return this; },
        range(from: number, to: number) { rangeStart = from; rangeEnd = to; return this; },
        limit(limit: number) { rangeStart = 0; rangeEnd = limit - 1; return Promise.resolve({ data: mockState.rows.filter(row => filters.every(([key, value]) => row[key] === value)).slice(rangeStart, rangeEnd + 1), error: null }); },
        maybeSingle() { return Promise.resolve({ data: mockState.rows.find(row => filters.every(([key, value]) => row[key] === value)) ?? null, error: null }); },
        insert(row: Record<string, unknown>) { mockState.rows.push(row); return Promise.resolve({ error: null }); },
        delete() { deleting = true; return this; },
        then(resolve: (value: { error: null }) => unknown, reject?: (reason: unknown) => unknown) {
          if (deleting) mockState.rows = mockState.rows.filter(row => !filters.every(([key, value]) => row[key] === value));
          const data = mockState.rows.filter(row => filters.every(([key, value]) => row[key] === value)).slice(rangeStart, rangeEnd + 1);
          return Promise.resolve(deleting ? { error: null } : { data, error: null }).then(resolve, reject);
        },
      };
      return query;
    }),
  },
}));

const study: Study = { pmid: "123456", title: "Saved library test fixture", authors: ["Smith AB"], journal: "Journal", journalFull: "Journal", year: "2020", volume: "", issue: "", pages: "", doi: "", abstract: [], pubTypes: [] };
function SavedReadback() { const saved = useSaved(); return <span data-testid="saved-pmids">{saved.map((s) => s.pmid).join(",")}</span>; }
afterEach(() => { cleanup(); mockState.rows = []; });
describe("Saved PubMed records", () => {
  it("saves and unsaves the exact study in the authenticated Supabase library", async () => {
    render(<><StudyCard s={study} /><SavedReadback /></>);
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
});
