import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps, ComponentType, ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Route } from "@/routes/compare";
import type { Study } from "@/lib/pubmed";

const state = vi.hoisted(() => ({
  saved: [] as Array<{ pmid: string; title: string; year: string; identityStatus?: "unresolved" }>,
  authListener: null as null | ((event: string) => void),
  unsubscribed: false,
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: () => ReactElement }) => options,
  Link: ({ children, to, ...props }: ComponentProps<"a"> & { to: string }) => <a href={to} {...props}>{children}</a>,
}));
vi.mock("@/lib/library", () => ({ useSaved: () => state.saved }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      onAuthStateChange: (callback: (event: string) => void) => {
        state.authListener = callback;
        return { data: { subscription: { unsubscribe: () => { state.unsubscribed = true; } } } };
      },
    },
  },
}));
vi.mock("@/lib/pubmed", () => ({ studyIdentifierLabel: (study: { pmid: string }) => study.pmid }));
vi.mock("@/components/AppShell", () => ({ PageHeader: ({ title }: { title: string }) => <h1>{title}</h1> }));
vi.mock("@/components/ui/button", () => ({ Button: ({ children, ...props }: ComponentProps<"button">) => <button {...props}>{children}</button> }));
vi.mock("@/components/EvidenceAnalysis", () => ({
  EvidenceAnalysis: ({ onAnalysis }: { onAnalysis: (value: never) => void }) => (
    <button onClick={() => onAnalysis({ kind: "ai-interpretation", publishedEvidence: false } as never)}>Set test analysis</button>
  ),
}));
vi.mock("@/components/StudyComparison", () => ({
  StudyComparison: ({ analysis }: { analysis: unknown }) => <output>{analysis ? "analysis-present" : "analysis-cleared"}</output>,
}));
vi.mock("@/components/MetaAnalysisWorkbench", () => ({ MetaAnalysisWorkbench: () => null }));

const studies = [
  { pmid: "101", title: "Study One", year: "2024" },
  { pmid: "202", title: "Study Two", year: "2023" },
] as unknown as Study[];

function CompareComponent(): ReactElement {
  const Component = (Route as unknown as { component: ComponentType }).component;
  return <Component />;
}

afterEach(() => {
  cleanup();
  state.saved = [];
  state.authListener = null;
  state.unsubscribed = false;
});

describe("Compare page account-scoped state", () => {

  it("excludes unresolved publication identities from comparison selection", () => {
    state.saved = [
      ...studies,
      { pmid: "303", title: "Conflicted provider record", year: "2022", identityStatus: "unresolved" },
    ];
    render(<CompareComponent />);

    const unresolved = screen.getByLabelText(/Conflicted provider record/);
    expect(unresolved).toBeDisabled();
    expect(screen.getByText(/Unresolved publication identity · excluded from evidence analysis and statistical pooling/)).toBeInTheDocument();
    expect(screen.getByText("0 / 4")).toBeInTheDocument();
  });

  it("unsubscribes from auth changes when the page unmounts", () => {
    state.saved = [...studies];
    const view = render(<CompareComponent />);
    expect(state.unsubscribed).toBe(false);

    view.unmount();

    expect(state.unsubscribed).toBe(true);
  });

  it("clears selected studies and AI analysis when the account signs out", () => {
    state.saved = [...studies];
    render(<CompareComponent />);

    fireEvent.click(screen.getByLabelText(/Study One/));
    fireEvent.click(screen.getByRole("button", { name: "Set test analysis" }));
    expect(screen.getByText("analysis-present")).toBeInTheDocument();
    expect(screen.getByLabelText(/Study One/)).toBeChecked();

    act(() => state.authListener?.("SIGNED_OUT"));

    expect(screen.getByText("analysis-cleared")).toBeInTheDocument();
    expect(screen.getByLabelText(/Study One/)).not.toBeChecked();
  });

  it("clears prior-account selections and analysis when another account signs in", () => {
    state.saved = [...studies];
    render(<CompareComponent />);

    fireEvent.click(screen.getByLabelText(/Study One/));
    fireEvent.click(screen.getByRole("button", { name: "Set test analysis" }));
    expect(screen.getByText("analysis-present")).toBeInTheDocument();

    act(() => state.authListener?.("SIGNED_IN"));

    expect(screen.getByText("analysis-cleared")).toBeInTheDocument();
    expect(screen.getByLabelText(/Study One/)).not.toBeChecked();
    expect(screen.getByLabelText(/Study Two/)).not.toBeChecked();
  });

  it("clears stale selection and analysis when a saved study is removed", () => {
    state.saved = [...studies];
    const view = render(<CompareComponent />);

    fireEvent.click(screen.getByLabelText(/Study One/));
    fireEvent.click(screen.getByRole("button", { name: "Set test analysis" }));
    expect(screen.getByText("analysis-present")).toBeInTheDocument();

    state.saved = [studies[1]!];
    view.rerender(<CompareComponent />);
    expect(screen.queryByLabelText(/Study One/)).not.toBeInTheDocument();
    expect(screen.getByText("analysis-cleared")).toBeInTheDocument();
    expect(screen.getByLabelText(/Study Two/)).not.toBeChecked();
  });
});
