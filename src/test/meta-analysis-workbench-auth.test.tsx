import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MetaAnalysisWorkbench } from "@/components/MetaAnalysisWorkbench";
import type { Study } from "@/lib/pubmed";

const authMock = vi.hoisted(() => ({
  listener: null as null | ((event: string, session: { user?: { id: string } } | null) => void),
  getUser: null as null | (() => Promise<{ data: { user: { id: string } | null }; error: null }>),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getUser: () => authMock.getUser ? authMock.getUser() : Promise.resolve({ data: { user: { id: "account-a" } }, error: null }),
      onAuthStateChange: (callback: typeof authMock.listener) => {
        authMock.listener = callback;
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      },
    },
  },
}));

vi.mock("@/components/ForestPlot", () => ({ ForestPlot: () => null }));

const study: Study = {
  pmid: "123456",
  title: "Account isolation fixture",
  authors: ["Smith AB"],
  journal: "Journal",
  journalFull: "Journal",
  year: "2024",
  volume: "",
  issue: "",
  pages: "",
  doi: "",
  abstract: [],
  pubTypes: [],
};

afterEach(() => {
  cleanup();
  localStorage.clear();
  authMock.listener = null;
  authMock.getUser = null;
});

describe("Meta-analysis extraction account isolation", () => {
  it("blocks unresolved publication identities from numerical pooling", async () => {
    const unresolvedStudy: Study = { ...study, identityStatus: "unresolved" };
    render(<MetaAnalysisWorkbench studies={[unresolvedStudy, { ...study, pmid: "654321" }]} step="eligibility" onStep={vi.fn()} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("unresolved publication identity");
    expect(screen.getByRole("button", { name: "Run meta-analysis" })).toBeDisabled();
    expect(screen.getByText(/publication identity is unresolved/i)).toBeInTheDocument();
  });

  it("does not let a stale initial getUser response override a newer auth event", async () => {
    let resolveInitial!: (value: { data: { user: { id: string } }; error: null }) => void;
    authMock.getUser = () => new Promise((resolve) => { resolveInitial = resolve; });

    render(<MetaAnalysisWorkbench studies={[study]} step="data" onStep={vi.fn()} />);

    const saveButton = screen.getByRole("button", { name: "Save extraction draft" });
    expect(saveButton).toBeDisabled();

    act(() => {
      authMock.listener?.("SIGNED_IN", { user: { id: "account-b" } });
    });
    await waitFor(() => expect(saveButton).toBeEnabled());

    await act(async () => {
      resolveInitial({ data: { user: { id: "account-a" } }, error: null });
      await Promise.resolve();
    });

    expect(saveButton).toBeEnabled();
    fireEvent.click(saveButton);

    await waitFor(() => {
      expect(localStorage.getItem("medresearch.extraction.v2.account-b")).not.toBeNull();
    });
    expect(localStorage.getItem("medresearch.extraction.v2.account-a")).toBeNull();
  });

  it("migrates an existing v1 extraction draft without inferring the separated evidence fields", async () => {
    const legacyRow = {
      pmid: "123456", outcome: "Outcome", definition: "Definition", units: "points",
      population: "Adults enrolled in the trial", intervention: "Treatment", comparator: "Control",
      followUp: "12 weeks", design: "Parallel randomized trial", sourceUrl: "https://example.org",
      sourceLocation: "Table 2", sourceQuote: "Fixture", verified: true, independent: true, compatible: true,
      provenance: "user-entered", nTreatment: "", nControl: "", eventsTreatment: "", eventsControl: "",
      meanTreatment: "", meanControl: "", sdTreatment: "", sdControl: "", estimate: "", se: "", lower: "", upper: "",
    };
    localStorage.setItem("medresearch.extraction.v1.account-a", JSON.stringify({ version: 1, rows: [legacyRow] }));
    render(<MetaAnalysisWorkbench studies={[study]} step="data" onStep={vi.fn()} />);

    await waitFor(() => {
      expect(localStorage.getItem("medresearch.extraction.v2.account-a")).not.toBeNull();
    });
    const migrated = JSON.parse(localStorage.getItem("medresearch.extraction.v2.account-a")!);
    expect(migrated.version).toBe(2);
    expect(migrated.rows[0].population).toBe("Adults enrolled in the trial");
    expect(migrated.rows[0].participantPopulation).toBe("");
    expect(migrated.rows[0].sampleSource).toBe("");
    expect(migrated.rows[0].unitOfAnalysis).toBe("");
    expect(migrated.rows[0].verified).toBe(true);
  });

  it("locks a draft when stored data cannot be read and prevents overwrite", async () => {
    const getItem = vi.spyOn(Storage.prototype, "getItem").mockImplementation((key: string) => {
      if (key === "medresearch.extraction.v2.account-a") throw new Error("Storage read failed");
      return null;
    });
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    render(<MetaAnalysisWorkbench studies={[study]} step="data" onStep={vi.fn()} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("draft is locked to protect the original saved data");
    expect(screen.getByRole("button", { name: "Save extraction draft" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Import JSON" })).toBeDisabled();
    expect(screen.getByLabelText("Outcome name — 123456")).toBeDisabled();
    expect(setItem).not.toHaveBeenCalled();

    getItem.mockRestore();
    setItem.mockRestore();
  });

  it("keeps export and editing controls disabled until the active account is identified", () => {
    authMock.getUser = () => new Promise(() => {});
    render(<MetaAnalysisWorkbench studies={[study]} step="data" onStep={vi.fn()} />);

    expect(screen.getByRole("button", { name: "Export data / template" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Import JSON" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save extraction draft" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Check pooling eligibility" })).toBeDisabled();
    expect(screen.getByLabelText("Outcome name — 123456")).toBeDisabled();
  });
});
