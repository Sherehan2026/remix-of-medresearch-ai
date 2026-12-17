import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MetaAnalysisWorkbench } from "@/components/MetaAnalysisWorkbench";
import { useBlocker } from "@tanstack/react-router";
import { fetchPubMedStudies, type Study } from "@/lib/pubmed";
import { canRefreshEditorialStatusFromPubMed, emptyVerifiedRow } from "@/lib/meta-analysis";
import { withDraftStorageLock } from "@/lib/draft-storage-lock";

const authMock = vi.hoisted(() => ({
  listener: null as null | ((event: string, session: { user?: { id: string } } | null) => void),
  getUser: null as null | (() => Promise<{ data: { user: { id: string } | null }; error: null }>),
}));

vi.mock("@/lib/draft-storage-lock", () => ({
  withDraftStorageLock: vi.fn(async (_storageKey: string, operation: () => unknown) => operation()),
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

vi.mock("@tanstack/react-router", () => ({ useBlocker: vi.fn(() => undefined) }));

vi.mock("@/lib/pubmed", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/pubmed")>();
  return { ...actual, fetchPubMedStudies: vi.fn() };
});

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
  sourceReferences: [{
    provider: "PubMed",
    identifierType: "pmid",
    identifier: "123456",
    recordUrl: "https://pubmed.ncbi.nlm.nih.gov/123456/",
  }],
};

const originalLocksDescriptor = Object.getOwnPropertyDescriptor(navigator, "locks");
const lockQueues = new Map<string, Promise<void>>();
const mockLockRequest = async (name: string, _options: LockOptions, callback: () => unknown) => {
  const previous = lockQueues.get(name) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => { release = resolve; });
  lockQueues.set(name, current);
  await previous;
  try {
    return await callback();
  } finally {
    release();
    if (lockQueues.get(name) === current) lockQueues.delete(name);
  }
};

beforeEach(() => {
  lockQueues.clear();
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: { request: mockLockRequest },
  });
});

afterEach(() => {
  // A failed assertion must not leak fake timers or URL/storage spies into later tests.
  vi.useRealTimers();
  vi.restoreAllMocks();
  if (originalLocksDescriptor) Object.defineProperty(navigator, "locks", originalLocksDescriptor);
  else Reflect.deleteProperty(navigator, "locks");
  cleanup();
  localStorage.clear();
  vi.mocked(useBlocker).mockClear();
  authMock.listener = null;
  authMock.getUser = null;
  vi.mocked(fetchPubMedStudies).mockReset();
});

describe("account-scoped draft hydration", () => {
  it("reads saved drafts and recovery snapshots through the account storage lock", async () => {
    render(<MetaAnalysisWorkbench studies={[study]} step="data" onStep={vi.fn()} />);

    await screen.findByLabelText("Outcome name — 123456");

    expect(withDraftStorageLock).toHaveBeenCalledWith(
      "medresearch.extraction.v1.account-a",
      expect.any(Function),
    );
  });
});

describe("PubMed editorial provenance guard", () => {
  it("accepts an exact positive numeric PMID reference from PubMed", () => {
    expect(canRefreshEditorialStatusFromPubMed({
      pmid: "123456",
      sourceReferences: [{ provider: "PubMed", identifierType: "pmid", identifier: "123456", recordUrl: "https://pubmed.ncbi.nlm.nih.gov/123456/" }],
    })).toBe(true);
  });

  it.each(["0", "0123", "abc123", "123 456", ""])("rejects invalid PMID value %j", (pmid) => {
    expect(canRefreshEditorialStatusFromPubMed({
      pmid,
      sourceReferences: [{ provider: "PubMed", identifierType: "pmid", identifier: pmid, recordUrl: "https://pubmed.ncbi.nlm.nih.gov/" }],
    })).toBe(false);
  });

  it("rejects a matching PMID supplied by a non-PubMed provider", () => {
    expect(canRefreshEditorialStatusFromPubMed({
      pmid: "123456",
      sourceReferences: [{ provider: "Crossref", identifierType: "pmid", identifier: "123456", recordUrl: "https://example.org/record" }],
    })).toBe(false);
  });
});

describe("Meta-analysis current PubMed editorial verification", () => {
  it("refreshes saved-record editorial status from PubMed before allowing pooling", async () => {
    vi.mocked(fetchPubMedStudies).mockResolvedValue([{
      ...study,
      editorialStatusChecked: true,
      editorialFlags: [],
      editorialRelations: [],
    }]);
    render(<MetaAnalysisWorkbench studies={[study]} step="eligibility" active onStep={vi.fn()} />);
    await waitFor(() => expect(fetchPubMedStudies).toHaveBeenCalledWith(["123456"], expect.any(AbortSignal)));
    await waitFor(() => expect(screen.getByRole("status").textContent).not.toContain("editorial status has not been verified against a current PubMed record"));
  });

  it("replaces historical saved editorial flags with the freshly verified PubMed status", async () => {
    vi.mocked(fetchPubMedStudies).mockResolvedValue([{
      ...study,
      editorialStatusChecked: true,
      editorialFlags: [],
      editorialRelations: [],
    }]);
    render(<MetaAnalysisWorkbench
      studies={[{ ...study, editorialStatusChecked: false, editorialFlags: ["retracted"] }]}
      step="eligibility"
      active
      onStep={vi.fn()}
    />);
    await waitFor(() => expect(fetchPubMedStudies).toHaveBeenCalledWith(["123456"], expect.any(AbortSignal)));
    await waitFor(() => {
      expect(screen.getByRole("status").textContent).not.toContain("editorial notice or linked correction/retraction concern");
      expect(screen.getByRole("status").textContent).not.toContain("editorial status has not been verified against a current PubMed record");
    });
  });

  it("fails closed when the selected record lacks a PubMed PMID provenance reference", async () => {
    vi.mocked(fetchPubMedStudies).mockResolvedValue([{
      ...study,
      editorialStatusChecked: true,
      editorialFlags: [],
      editorialRelations: [],
    }]);
    render(<MetaAnalysisWorkbench studies={[{ ...study, sourceReferences: [] }]} step="eligibility" active onStep={vi.fn()} />);
    await waitFor(() => expect(fetchPubMedStudies).toHaveBeenCalledWith(["123456"], expect.any(AbortSignal)));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("editorial status has not been verified against a current PubMed record"));
    expect(screen.getByRole("button", { name: "Run meta-analysis" })).toBeDisabled();
  });

  it("re-verifies editorial status after restoring an extraction draft instead of trusting historical flags", async () => {
    vi.mocked(fetchPubMedStudies).mockResolvedValue([{
      ...study,
      editorialStatusChecked: true,
      editorialFlags: ["retracted"],
      editorialRelations: [{ type: "RetractionIn", relatedPmid: "200" }],
    }]);
    const first = render(<MetaAnalysisWorkbench studies={[study]} step="data" onStep={vi.fn()} />);
    fireEvent.change(await screen.findByLabelText("Outcome name — 123456"), { target: { value: "Pain score" } });
    fireEvent.click(screen.getByRole("button", { name: "Save extraction draft" }));
    await waitFor(() => expect(localStorage.getItem("medresearch.extraction.v1.account-a")).not.toBeNull());
    const savedDraft = localStorage.getItem("medresearch.extraction.v1.account-a")!;
    expect(savedDraft).not.toContain("editorialStatusChecked");
    expect(savedDraft).not.toContain("editorialFlags");
    first.unmount();

    render(<MetaAnalysisWorkbench studies={[{ ...study, editorialStatusChecked: true, editorialFlags: [] }]} step="eligibility" active onStep={vi.fn()} />);
    await waitFor(() => expect(fetchPubMedStudies).toHaveBeenCalledWith(["123456"], expect.any(AbortSignal)));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("editorial notice or linked correction/retraction concern"));
    expect(screen.getByRole("button", { name: "Run meta-analysis" })).toBeDisabled();
  });

  it("keeps pooling blocked if PubMed returns a record without a completed editorial check", async () => {
    vi.mocked(fetchPubMedStudies).mockResolvedValue([{
      ...study,
      editorialStatusChecked: false,
      editorialFlags: [],
      editorialRelations: [],
    }]);
    render(<MetaAnalysisWorkbench studies={[study]} step="eligibility" active onStep={vi.fn()} />);
    await waitFor(() => expect(fetchPubMedStudies).toHaveBeenCalledWith(["123456"], expect.any(AbortSignal)));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("editorial status has not been verified against a current PubMed record"));
    expect(screen.getByRole("button", { name: "Run meta-analysis" })).toBeDisabled();
  });

  it("keeps numerical pooling blocked when the current PubMed record has a retraction flag", async () => {
    vi.mocked(fetchPubMedStudies).mockResolvedValue([{
      ...study,
      editorialStatusChecked: true,
      editorialFlags: ["retracted"],
      editorialRelations: [{ type: "RetractionIn", relatedPmid: "200" }],
    }]);
    render(<MetaAnalysisWorkbench studies={[study]} step="eligibility" active onStep={vi.fn()} />);
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("editorial notice or linked correction/retraction concern"));
    expect(screen.getByRole("button", { name: "Run meta-analysis" })).toBeDisabled();
  });

  it("keeps pooling blocked when PubMed omits the requested PMID", async () => {
    vi.mocked(fetchPubMedStudies).mockResolvedValue([]);
    render(<MetaAnalysisWorkbench studies={[study]} step="eligibility" active onStep={vi.fn()} />);
    await waitFor(() => expect(fetchPubMedStudies).toHaveBeenCalledWith(["123456"], expect.any(AbortSignal)));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("editorial status has not been verified against a current PubMed record"));
    expect(screen.getByRole("button", { name: "Run meta-analysis" })).toBeDisabled();
  });

  it("does not apply editorial verification from a different PMID", async () => {
    vi.mocked(fetchPubMedStudies).mockResolvedValue([{
      ...study,
      pmid: "999999",
      editorialStatusChecked: true,
      editorialFlags: [],
      editorialRelations: [],
    }]);
    render(<MetaAnalysisWorkbench studies={[study]} step="eligibility" active onStep={vi.fn()} />);
    await waitFor(() => expect(fetchPubMedStudies).toHaveBeenCalledWith(["123456"], expect.any(AbortSignal)));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("editorial status has not been verified against a current PubMed record"));
    expect(screen.getByRole("button", { name: "Run meta-analysis" })).toBeDisabled();
  });

  it("restarts editorial verification when publication identity changes under the same PMID and ignores the stale response", async () => {
    let resolveFirst!: (value: Study[]) => void;
    let resolveSecond!: (value: Study[]) => void;
    vi.mocked(fetchPubMedStudies)
      .mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }))
      .mockImplementationOnce(() => new Promise((resolve) => { resolveSecond = resolve; }));

    const onStep = vi.fn();
    const view = render(<MetaAnalysisWorkbench studies={[study]} step="eligibility" active onStep={onStep} />);
    await waitFor(() => expect(fetchPubMedStudies).toHaveBeenCalledTimes(1));

    const changedStudy = { ...study, title: "Updated publication title" };
    view.rerender(<MetaAnalysisWorkbench studies={[changedStudy]} step="eligibility" active onStep={onStep} />);
    await waitFor(() => expect(fetchPubMedStudies).toHaveBeenCalledTimes(2));

    resolveFirst([{
      ...study,
      editorialStatusChecked: true,
      editorialFlags: ["retracted"],
      editorialRelations: [{ type: "RetractionIn", relatedPmid: "200" }],
    }]);
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("Checking current PubMed editorial status"));

    resolveSecond([{
      ...changedStudy,
      editorialStatusChecked: true,
      editorialFlags: [],
      editorialRelations: [],
    }]);
    await waitFor(() => {
      expect(screen.getByRole("status").textContent).not.toContain("editorial status has not been verified against a current PubMed record");
      expect(screen.getByRole("status").textContent).not.toContain("editorial notice or linked correction/retraction concern");
    });
  });

  it("preserves stale extraction values until the user explicitly starts a fresh extraction", async () => {
    const oldRow = {
      ...emptyVerifiedRow("123456"),
      outcome: "Old outcome",
      estimate: "0.75",
      se: "0.12",
      sourceUrl: "https://example.org/old",
      sourceLocation: "Table 4",
      sourceQuote: "Old publication excerpt",
      verified: true,
      independent: true,
      compatible: true,
    };
    localStorage.setItem("medresearch.extraction.v1.account-a", JSON.stringify({
      version: 1,
      rows: [oldRow],
      analysis: { mode: "estimate", measure: "RR", model: "fixed", justification: "Preserved legacy draft for regression test" },
    }));

    const changedStudy = { ...study, title: "A new publication identity" };
    const view = render(<MetaAnalysisWorkbench studies={[changedStudy]} step="data" onStep={vi.fn()} />);
    const outcome = await screen.findByLabelText("Outcome name — 123456");
    expect(outcome).toHaveValue("Old outcome");
    expect(screen.getByLabelText("Effect estimate — 123456")).toHaveValue(0.75);
    expect(screen.getByRole("alert").textContent).toContain("earlier or unverified publication identity");

    fireEvent.change(outcome, { target: { value: "Freshly reviewed outcome" } });
    expect(outcome).toHaveValue("Old outcome");
    expect(screen.getByLabelText("Effect estimate — 123456")).toHaveValue(0.75);

    fireEvent.click(screen.getByRole("button", { name: "Preserve old extraction and start fresh" }));
    expect(await screen.findByLabelText("Outcome name — 123456")).toHaveValue("");
    expect(screen.getByLabelText("Effect estimate — 123456")).toHaveValue(null);
    expect(screen.getByRole("button", { name: "Download protected recovery 1" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Preserve old extraction and start fresh" })).not.toBeInTheDocument();

    const recoveryKey = "medresearch.extraction.v1.account-a.identity-recovery";
    const storedRecovery = JSON.parse(localStorage.getItem(recoveryKey) ?? "null") as { version: number; exports: Array<{ id: string; draft: { rows: Array<{ outcome: string; estimate: string }> } }> } | null;
    expect(storedRecovery?.version).toBe(2);
    expect(storedRecovery?.exports).toHaveLength(1);
    expect(storedRecovery?.exports[0]?.id).toBeTruthy();
    expect(storedRecovery?.exports[0]?.draft.rows[0]).toMatchObject({ outcome: "Old outcome", estimate: "0.75" });

    // The protected copy must survive a full component remount, not just remain
    // in React memory while the current page stays open.
    view.unmount();
    render(<MetaAnalysisWorkbench studies={[changedStudy]} step="data" onStep={vi.fn()} />);
    expect(await screen.findByRole("button", { name: "Download protected recovery 1" })).toBeInTheDocument();

    let exportedBlob: Blob | null = null;
    vi.spyOn(URL, "createObjectURL").mockImplementation((object) => {
      if (object instanceof Blob) exportedBlob = object;
      return "blob:publication-identity-recovery";
    });
    fireEvent.click(screen.getByRole("button", { name: "Download protected recovery 1" }));
    await waitFor(() => expect(exportedBlob).not.toBeNull());
    const exportedText = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result ?? ""));
      reader.onerror = () => reject(reader.error ?? new Error("Could not read protected extraction export"));
      reader.readAsText(exportedBlob!);
    });
    const exported = JSON.parse(exportedText) as { rows: Array<{ outcome: string; estimate: string }> };
    expect(exported.rows).toHaveLength(1);
    expect(exported.rows[0]).toMatchObject({ outcome: "Old outcome", estimate: "0.75" });
  });

  it("removes only the selected protected recovery snapshot when two snapshots contain identical data", async () => {
    const recoveryKey = "medresearch.extraction.v1.account-a.identity-recovery";
    const duplicateDraft = {
      version: 1 as const,
      rows: [{ ...emptyVerifiedRow("123456"), outcome: "Repeated outcome", estimate: "0.8" }],
      analysis: { mode: "estimate" as const, measure: "RR" as const, model: "fixed" as const, justification: "Duplicate recovery regression" },
    };
    localStorage.setItem(recoveryKey, JSON.stringify({
      version: 2,
      exports: [
        { id: "recovery-first", draft: duplicateDraft },
        { id: "recovery-second", draft: duplicateDraft },
      ],
    }));
    vi.spyOn(window, "confirm").mockReturnValue(true);

    render(<MetaAnalysisWorkbench studies={[study]} step="data" onStep={vi.fn()} />);

    expect(await screen.findByRole("button", { name: "Download protected recovery 1" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Download protected recovery 2" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Confirm recovery file saved 1" }));

    await waitFor(() => {
      const stored = JSON.parse(localStorage.getItem(recoveryKey) ?? "null") as { version: number; exports: Array<{ id: string }> } | null;
      expect(stored?.version).toBe(2);
      expect(stored?.exports).toEqual([{ id: "recovery-second", draft: duplicateDraft }]);
    });
    expect(screen.getByRole("button", { name: "Download protected recovery 1" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Download protected recovery 2" })).not.toBeInTheDocument();
  });

  it("does not apply PubMed editorial status when the selected title differs from the fetched record", async () => {
    vi.mocked(fetchPubMedStudies).mockResolvedValue([{
      ...study,
      title: "A different publication",
      editorialStatusChecked: true,
      editorialFlags: [],
      editorialRelations: [],
    }]);
    render(<MetaAnalysisWorkbench studies={[study]} step="eligibility" active onStep={vi.fn()} />);
    await waitFor(() => expect(fetchPubMedStudies).toHaveBeenCalledWith(["123456"], expect.any(AbortSignal)));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("editorial status has not been verified against a current PubMed record"));
    expect(screen.getByRole("button", { name: "Run meta-analysis" })).toBeDisabled();
  });

  it("does not apply PubMed editorial status to an unresolved publication identity", async () => {
    vi.mocked(fetchPubMedStudies).mockResolvedValue([{
      ...study,
      editorialStatusChecked: true,
      editorialFlags: [],
      editorialRelations: [],
    }]);
    render(<MetaAnalysisWorkbench studies={[{ ...study, identityStatus: "unresolved" }]} step="eligibility" active onStep={vi.fn()} />);
    await waitFor(() => expect(fetchPubMedStudies).toHaveBeenCalledWith(["123456"], expect.any(AbortSignal)));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("editorial status has not been verified against a current PubMed record"));
    expect(screen.getByRole("button", { name: "Run meta-analysis" })).toBeDisabled();
  });

  it("fails closed when PubMed cannot be reached", async () => {
    vi.mocked(fetchPubMedStudies).mockRejectedValue(new Error("network unavailable"));
    render(<MetaAnalysisWorkbench studies={[study]} step="eligibility" active onStep={vi.fn()} />);
    expect(await screen.findByText(/Could not verify current PubMed editorial status/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run meta-analysis" })).toBeDisabled();
  });
});

describe("Meta-analysis extraction account isolation", () => {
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
      expect(localStorage.getItem("medresearch.extraction.v1.account-b")).not.toBeNull();
    });
    expect(localStorage.getItem("medresearch.extraction.v1.account-a")).toBeNull();
  });

  it("warns about unsaved edits and clears the warning after a successful save", async () => {
    render(<MetaAnalysisWorkbench studies={[study]} step="data" onStep={vi.fn()} />);

    const outcome = await screen.findByLabelText("Outcome name — 123456");
    fireEvent.change(outcome, { target: { value: "Pain score" } });

    expect(screen.getByRole("status").textContent).toContain("unsaved extraction changes");
    const blockerConfig = vi.mocked(useBlocker).mock.calls.at(-1)?.[0] as unknown as { shouldBlockFn: () => boolean };
    expect(blockerConfig).toBeDefined();
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
    expect(blockerConfig!.shouldBlockFn()).toBe(true);
    expect(confirmSpy).toHaveBeenCalledWith("You have unsaved extraction changes. Leave this page and discard them?");
    confirmSpy.mockReturnValue(true);
    expect(blockerConfig!.shouldBlockFn()).toBe(false);
    confirmSpy.mockRestore();
    const beforeSave = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(beforeSave);
    expect(beforeSave.defaultPrevented).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Save extraction draft" }));
    await waitFor(() => expect(screen.queryByText(/unsaved extraction changes/i)).toBeNull());

    const afterSave = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(afterSave);
    expect(afterSave.defaultPrevented).toBe(false);

    fireEvent.change(screen.getByLabelText("Pooling model"), { target: { value: "random" } });
    expect(screen.getByRole("status").textContent).toContain("unsaved extraction changes");
    const afterSettingChange = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(afterSettingChange);
    expect(afterSettingChange.defaultPrevented).toBe(true);
  });


  it("queues newer unsaved work when an earlier recovery snapshot must remain preserved", async () => {
    const first = render(<MetaAnalysisWorkbench studies={[study]} step="data" onStep={vi.fn()} />);
    fireEvent.change(await screen.findByLabelText("Outcome name — 123456"), { target: { value: "Saved baseline" } });
    fireEvent.click(screen.getByRole("button", { name: "Save extraction draft" }));
    const saved = await waitFor(() => {
      const value = localStorage.getItem("medresearch.extraction.v1.account-a");
      if (value === null) throw new Error("Expected the baseline draft to be saved");
      return value;
    });
    first.unmount();

    const parsed = JSON.parse(saved) as { version: 1; rows: Array<Record<string, unknown>>; analysis?: unknown };
    const existingRecovery = JSON.stringify({
      version: 1,
      baseSnapshot: saved,
      draft: {
        ...parsed,
        rows: parsed.rows.map((row) => ({ ...row, outcome: "Earlier recovery snapshot" })),
      },
    });
    localStorage.setItem("medresearch.extraction.v1.account-a.recovery", existingRecovery);

    render(<MetaAnalysisWorkbench studies={[study]} step="data" onStep={vi.fn()} />);
    const outcome = await screen.findByLabelText("Outcome name — 123456");
    await waitFor(() => expect(outcome).toHaveValue("Earlier recovery snapshot"));
    fireEvent.change(outcome, { target: { value: "Latest unsaved work" } });

    act(() => authMock.listener?.("SIGNED_IN", { user: { id: "account-b" } }));

    const download = await screen.findByRole("button", { name: "Download protected recovery 1" });
    expect(localStorage.getItem("medresearch.extraction.v1.account-a.recovery")).toBe(existingRecovery);
    let exportedBlob: Blob | null = null;
    const createUrl = vi.spyOn(URL, "createObjectURL").mockImplementation((object) => {
      if (object instanceof Blob) exportedBlob = object;
      return "blob:latest-protected-recovery";
    });
    fireEvent.click(download);
    await waitFor(() => expect(createUrl).toHaveBeenCalledOnce());
    expect(exportedBlob).not.toBeNull();
    const exportedText = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result ?? ""));
      reader.onerror = () => reject(reader.error ?? new Error("Could not read protected recovery export"));
      reader.readAsText(exportedBlob!);
    });
    const exported = JSON.parse(exportedText) as { rows: Array<{ outcome: string }> };
    expect(exported.rows).toHaveLength(1);
    expect(exported.rows[0]?.outcome).toBe("Latest unsaved work");
    expect(screen.getByRole("button", { name: "Download protected recovery 1" })).toBeInTheDocument();
    createUrl.mockRestore();
  });

  it("recovers unsaved extraction work when switching away and back to the same account", async () => {
    render(<MetaAnalysisWorkbench studies={[study]} step="data" onStep={vi.fn()} />);

    const outcome = await screen.findByLabelText("Outcome name — 123456");
    // The form is rendered before account-scoped storage hydration completes.
    // Wait for the actual user-editable state instead of dispatching change to a
    // disabled control (fireEvent bypasses the browser's disabled-control guard).
    await waitFor(() => expect(outcome).toBeEnabled());
    fireEvent.change(outcome, { target: { value: "Pain score" } });
    expect(screen.getByRole("status").textContent).toContain("unsaved extraction changes");

    act(() => {
      authMock.listener?.("SIGNED_IN", { user: { id: "account-b" } });
    });
    await waitFor(() => expect(screen.getByLabelText("Outcome name — 123456")).toHaveValue(""));
    await waitFor(() => expect(screen.getByRole("button", { name: "Save extraction draft" })).toBeEnabled());

    expect(localStorage.getItem("medresearch.extraction.v1.account-a.recovery")).not.toBeNull();

    act(() => {
      authMock.listener?.("SIGNED_IN", { user: { id: "account-a" } });
    });

    await waitFor(() => expect(screen.getByLabelText("Outcome name — 123456")).toHaveValue("Pain score"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Save extraction draft" })).toBeEnabled());
    expect(screen.getByRole("status")).toHaveTextContent("unsaved extraction changes");
    expect(localStorage.getItem("medresearch.extraction.v1.account-a")).toBeNull();
  });

  it("does not apply a recovery copy if the saved draft changed after that copy was created", async () => {
    const firstRender = render(<MetaAnalysisWorkbench studies={[study]} step="data" onStep={vi.fn()} />);
    fireEvent.change(await screen.findByLabelText("Outcome name — 123456"), { target: { value: "Saved version" } });
    fireEvent.click(screen.getByRole("button", { name: "Save extraction draft" }));

    const saved = await waitFor(() => {
      const value = localStorage.getItem("medresearch.extraction.v1.account-a");
      if (value === null) throw new Error("Expected the extraction draft to be saved");
      return value;
    });
    firstRender.unmount();

    const parsedSaved = JSON.parse(saved) as { version: 1; rows: Array<Record<string, unknown>>; analysis?: unknown };
    const staleRecovery = JSON.stringify({
      version: 1,
      baseSnapshot: null,
      draft: {
        ...parsedSaved,
        rows: parsedSaved.rows.map((row) => ({ ...row, outcome: "Unsaved version" })),
      },
    });
    localStorage.setItem("medresearch.extraction.v1.account-a.recovery", staleRecovery);

    render(<MetaAnalysisWorkbench studies={[study]} step="data" onStep={vi.fn()} />);

    await waitFor(() => expect(screen.getByLabelText("Outcome name — 123456")).toHaveValue("Saved version"));
    expect(screen.getByRole("alert").textContent).toContain("recovery copy from an earlier extraction session");
    expect(localStorage.getItem("medresearch.extraction.v1.account-a.recovery")).toBe(staleRecovery);

    fireEvent.click(screen.getByRole("button", { name: "Save extraction draft" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("older or unverified recovery copy remains preserved"));
    expect(localStorage.getItem("medresearch.extraction.v1.account-a.recovery")).toBe(staleRecovery);
  });

  it("captures the latest field edit when an account switch happens before React rerenders", async () => {
    render(<MetaAnalysisWorkbench studies={[study]} step="data" onStep={vi.fn()} />);
    const outcome = await screen.findByLabelText("Outcome name — 123456");

    act(() => {
      fireEvent.change(outcome, { target: { value: "Immediate pre-switch edit" } });
      // Trigger the auth transition in the same act, before React can commit
      // the state update from the input event.
      authMock.listener?.("SIGNED_IN", { user: { id: "account-b" } });
    });

    await waitFor(() => expect(screen.getByLabelText("Outcome name — 123456")).toHaveValue(""));
    const recoveryRaw = localStorage.getItem("medresearch.extraction.v1.account-a.recovery");
    expect(recoveryRaw).not.toBeNull();
    const recovery = JSON.parse(recoveryRaw!) as { draft: { rows: Array<{ outcome: string }> } };
    expect(recovery.draft.rows.find((row) => row.outcome === "Immediate pre-switch edit")).toBeDefined();

    act(() => {
      authMock.listener?.("SIGNED_IN", { user: { id: "account-a" } });
    });
    await waitFor(() => expect(screen.getByLabelText("Outcome name — 123456")).toHaveValue("Immediate pre-switch edit"));
  });

  it("keeps drafts above the browser row limit exportable during an account switch", async () => {
    const manyStudies = Array.from({ length: 1001 }, (_, index) => ({
      ...study,
      pmid: String(100000 + index),
      title: `Study ${index + 1}`,
    }));
    const view = render(<MetaAnalysisWorkbench studies={[study]} step="data" onStep={vi.fn()} />);
    fireEvent.change(await screen.findByLabelText("Outcome name — 123456"), { target: { value: "Oversized protected draft" } });
    // Grow the draft after editing, then switch to a non-table step so this
    // regression tests the 1000-row storage boundary without mounting 1001
    // complete extraction forms in the test DOM.
    view.rerender(<MetaAnalysisWorkbench studies={manyStudies} step="results" onStep={vi.fn()} />);
    act(() => authMock.listener?.("SIGNED_IN", { user: { id: "account-b" } }));

    expect(await screen.findByRole("button", { name: "Download protected recovery 1" })).toBeInTheDocument();
    expect(screen.getAllByRole("alert").some((alert) => alert.textContent?.includes("could not be stored in browser recovery"))).toBe(true);
    expect(localStorage.getItem("medresearch.extraction.v1.account-a.recovery")).toBeNull();
    expect(localStorage.getItem("medresearch.extraction.v1.account-b")).toBeNull();
  });

  it("does not revoke the protected recovery download URL synchronously", async () => {
    render(<MetaAnalysisWorkbench studies={[study]} step="data" onStep={vi.fn()} />);
    fireEvent.change(await screen.findByLabelText("Outcome name — 123456"), { target: { value: "Download lifecycle fixture" } });
    const originalSetItem = Storage.prototype.setItem;
    const setItemSpy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key: string, value: string) {
      if (key.endsWith(".account-a.recovery")) throw new Error("QuotaExceededError");
      return originalSetItem.call(this, key, value);
    });
    act(() => authMock.listener?.("SIGNED_IN", { user: { id: "account-b" } }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Download protected recovery 1" })).toBeInTheDocument());

    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:protected-recovery");
    const revokeUrl = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole("button", { name: "Download protected recovery 1" }));
    expect(createUrl).toHaveBeenCalledOnce();
    expect(revokeUrl).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(1000); });
    expect(revokeUrl).toHaveBeenCalledWith("blob:protected-recovery");
    vi.useRealTimers();
    createUrl.mockRestore();
    revokeUrl.mockRestore();
    setItemSpy.mockRestore();
  });

  it("reports ordinary evidence export failures without changing the extraction draft", async () => {
    render(<MetaAnalysisWorkbench studies={[study]} step="data" onStep={vi.fn()} />);
    await screen.findByLabelText("Outcome name — 123456");
    const exportButton = screen.getByRole("button", { name: "Export data / template" });
    await waitFor(() => expect(exportButton).toBeEnabled());

    vi.spyOn(URL, "createObjectURL").mockImplementation(() => { throw new Error("Object URL unavailable"); });
    fireEvent.click(exportButton);
    expect(screen.getByRole("alert").textContent).toContain("Your extraction draft remains unchanged");

    vi.mocked(URL.createObjectURL).mockReturnValue("blob:evidence-export-retry");
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => { throw new Error("Download blocked"); });
    const revokeSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    fireEvent.click(exportButton);
    expect(screen.getByRole("alert").textContent).toContain("Your extraction draft remains unchanged");
    expect(revokeSpy).toHaveBeenCalledWith("blob:evidence-export-retry");
    expect(exportButton).toBeEnabled();
    clickSpy.mockRestore();
    vi.restoreAllMocks();
  });

  it("preserves protected recovery and reports failures when the download cannot start", async () => {
    render(<MetaAnalysisWorkbench studies={[study]} step="data" onStep={vi.fn()} />);
    fireEvent.change(await screen.findByLabelText("Outcome name — 123456"), { target: { value: "Protected recovery failure fixture" } });
    const originalSetItem = Storage.prototype.setItem;
    const setItemSpy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key: string, value: string) {
      if (key.endsWith(".account-a.recovery")) throw new Error("QuotaExceededError");
      return originalSetItem.call(this, key, value);
    });
    act(() => authMock.listener?.("SIGNED_IN", { user: { id: "account-b" } }));
    const downloadButton = await screen.findByRole("button", { name: "Download protected recovery 1" });

    vi.spyOn(URL, "createObjectURL").mockImplementation(() => { throw new Error("Object URL unavailable"); });
    fireEvent.click(downloadButton);
    expect(screen.getAllByRole("alert").some((alert) => alert.textContent?.includes("recovery copy is still preserved"))).toBe(true);
    expect(screen.getByRole("button", { name: "Download protected recovery 1" })).toBeInTheDocument();

    vi.mocked(URL.createObjectURL).mockReturnValue("blob:protected-recovery-retry");
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => { throw new Error("Download blocked"); });
    const revokeSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    fireEvent.click(downloadButton);
    expect(screen.getAllByRole("alert").some((alert) => alert.textContent?.includes("recovery copy is still preserved"))).toBe(true);
    expect(revokeSpy).toHaveBeenCalledWith("blob:protected-recovery-retry");
    expect(screen.getByRole("button", { name: "Download protected recovery 1" })).toBeInTheDocument();

    setItemSpy.mockRestore();
    clickSpy.mockRestore();
    vi.restoreAllMocks();
  });

  it("keeps an outgoing draft exportable when browser recovery storage fails during an account switch", async () => {
    render(<MetaAnalysisWorkbench studies={[study]} step="data" onStep={vi.fn()} />);

    fireEvent.change(await screen.findByLabelText("Outcome name — 123456"), { target: { value: "Protected outgoing draft" } });
    const originalSetItem = Storage.prototype.setItem;
    const setItemSpy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key: string, value: string) {
      if (key.endsWith(".account-a.recovery")) throw new Error("QuotaExceededError");
      return originalSetItem.call(this, key, value);
    });

    act(() => {
      authMock.listener?.("SIGNED_IN", { user: { id: "account-b" } });
    });

    await waitFor(() => expect(screen.getByLabelText("Outcome name — 123456")).toHaveValue(""));
    expect(screen.getAllByRole("alert").some((alert) => alert.textContent?.includes("could not be stored in browser recovery"))).toBe(true);
    const downloadRecovery = screen.getByRole("button", { name: "Download protected recovery 1" });
    expect(downloadRecovery).toBeInTheDocument();
    const confirmSaved = screen.getByRole("button", { name: "Confirm recovery file saved 1" });
    const confirmSavedSpy = vi.spyOn(window, "confirm").mockReturnValue(false);
    fireEvent.click(confirmSaved);
    expect(screen.getByRole("button", { name: "Download protected recovery 1" })).toBeInTheDocument();
    expect(confirmSavedSpy).toHaveBeenCalledWith("Only confirm after you have located and safely saved the protected recovery file. Remove this recovery copy from browser storage?");

    // While the recovery copy is pending, both browser unload and router
    // navigation must be blocked unless the user explicitly confirms discard.
    const unloadWhileRecoveryPending = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unloadWhileRecoveryPending);
    expect(unloadWhileRecoveryPending.defaultPrevented).toBe(true);
    const pendingBlockerConfig = vi.mocked(useBlocker).mock.calls.at(-1)?.[0] as unknown as { shouldBlockFn: () => boolean };
    expect(pendingBlockerConfig.shouldBlockFn()).toBe(true);
    expect(confirmSavedSpy).toHaveBeenLastCalledWith("A protected outgoing account draft has not been exported. Leave this page and discard the in-memory recovery copy?");

    // Once the user confirms the recovery file was saved, the pending copy is
    // removed and must no longer trigger a false unload/navigation warning.
    confirmSavedSpy.mockReturnValue(true);
    fireEvent.click(confirmSaved);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Download protected recovery 1" })).not.toBeInTheDocument());
    const unloadAfterConfirmation = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unloadAfterConfirmation);
    expect(unloadAfterConfirmation.defaultPrevented).toBe(false);
    const clearedBlockerConfig = vi.mocked(useBlocker).mock.calls.at(-1)?.[0] as unknown as { shouldBlockFn: () => boolean };
    expect(clearedBlockerConfig.shouldBlockFn()).toBe(false);
    // Cancelled confirmation, navigation-guard confirmation, then saved-file confirmation.
    expect(confirmSavedSpy).toHaveBeenCalledTimes(3);
    confirmSavedSpy.mockRestore();
    expect(screen.getByLabelText("Outcome name — 123456")).not.toHaveValue("Protected outgoing draft");
    expect(localStorage.getItem("medresearch.extraction.v1.account-b")).toBeNull();

    setItemSpy.mockRestore();
  });

  it("preserves an unsaved extraction draft across same-account auth refresh events", async () => {
    render(<MetaAnalysisWorkbench studies={[study]} step="data" onStep={vi.fn()} />);

    const outcome = await screen.findByLabelText("Outcome name — 123456");
    fireEvent.change(outcome, { target: { value: "Pain score" } });
    expect(screen.getByRole("status").textContent).toContain("unsaved extraction changes");

    act(() => {
      authMock.listener?.("TOKEN_REFRESHED", { user: { id: "account-a" } });
    });

    expect(screen.getByLabelText("Outcome name — 123456")).toHaveValue("Pain score");
    expect(screen.getByRole("status").textContent).toContain("unsaved extraction changes");
    expect(localStorage.getItem("medresearch.extraction.v1.account-a")).toBeNull();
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
