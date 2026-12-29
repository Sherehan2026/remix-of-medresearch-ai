import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { SavedReferencesPage } from "@/routes/saved";

const originalCreateObjectURL = Object.getOwnPropertyDescriptor(URL, "createObjectURL");
const originalRevokeObjectURL = Object.getOwnPropertyDescriptor(URL, "revokeObjectURL");

const state = vi.hoisted(() => ({
  saved: [] as Array<{ pmid: string; title: string; identityStatus?: string }>,
  loaded: true,
  error: null as string | null,
  retry: vi.fn(),
  remove: vi.fn(),
  auth: { status: "authenticated" as "loading" | "authenticated" | "anonymous" | "error" },
}));

vi.mock("@/lib/auth-lifecycle", () => ({
  useAuthLifecycle: () => state.auth,
}));

vi.mock("@/lib/library", () => ({
  useSaved: () => state.saved,
  useSavedLoaded: () => state.loaded,
  useSavedStatus: () => state.error,
  retrySavedLoad: state.retry,
  removeSaved: state.remove,
}));

vi.mock("@/lib/pubmed", () => ({
  vancouver: (study: { title: string }) => `Citation: ${study.title}`,
}));

vi.mock("@/lib/citation-export", () => ({
  toRis: vi.fn(() => "RIS-CONTENT"),
  toBibTeX: vi.fn(() => "BIB-CONTENT"),
}));

vi.mock("@/components/AppShell", () => ({
  PageHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: unknown) => options,
  Link: ({ children, to, ...props }: { children: ReactNode; to: string; [key: string]: unknown }) => <a href={to} {...props}>{children}</a>,
}));

describe("Saved References page", () => {
  beforeEach(() => {
    state.saved = [];
    state.loaded = true;
    state.error = null;
    state.auth = { status: "authenticated" };
    state.retry.mockReset();
    state.remove.mockReset();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    if (originalCreateObjectURL) Object.defineProperty(URL, "createObjectURL", originalCreateObjectURL);
    else Reflect.deleteProperty(URL, "createObjectURL");
    if (originalRevokeObjectURL) Object.defineProperty(URL, "revokeObjectURL", originalRevokeObjectURL);
    else Reflect.deleteProperty(URL, "revokeObjectURL");
  });

  it("shows guest sign-in guidance without loading private reference controls", () => {
    state.auth = { status: "anonymous" };
    state.saved = [{ pmid: "123456", title: "Must not be shown to a guest" }];
    render(<SavedReferencesPage />);

    expect(screen.getByText("Saved references are available with a MedResearch account.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in or create an account" })).toHaveAttribute("href", "/auth");
    expect(screen.getByRole("link", { name: "Continue searching" })).toHaveAttribute("href", "/search");
    expect(screen.queryByText("Must not be shown to a guest")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Export RIS" })).not.toBeInTheDocument();
  });

  it("waits for account verification before deciding whether references are available", () => {
    state.auth = { status: "loading" };
    render(<SavedReferencesPage />);
    expect(screen.getByRole("status")).toHaveTextContent("Checking your account");
    expect(screen.queryByText("No saved references yet")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Sign in or create an account" })).not.toBeInTheDocument();
  });

  it("shows loading and empty states without exposing export controls", () => {
    state.loaded = false;
    const view = render(<SavedReferencesPage />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading your saved references");
    expect(screen.queryByRole("button", { name: "Export RIS" })).not.toBeInTheDocument();

    state.loaded = true;
    view.rerender(<SavedReferencesPage />);
    expect(screen.getByText(/No saved references yet/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Export BibTeX" })).not.toBeInTheDocument();
  });

  it("shows a recoverable load error and invokes retry", () => {
    state.loaded = false;
    state.error = "temporary load failure";
    render(<SavedReferencesPage />);

    expect(screen.getByRole("alert")).toHaveTextContent("They have not been deleted");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(state.retry).toHaveBeenCalledOnce();
  });

  it("copies an individual Vancouver citation and reports clipboard failure", async () => {
    state.saved = [{ pmid: "123456", title: "Verified study" }];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
    });
    render(<SavedReferencesPage />);

    fireEvent.click(screen.getByRole("button", { name: "Copy citation" }));
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith("Citation: Verified study"));

    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn().mockRejectedValue(new Error("permission denied")) },
    });
    fireEvent.click(screen.getByRole("button", { name: "Copy citation" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not copy citation");
  });

  it("copies unresolved citations with an explicit warning", async () => {
    state.saved = [{ pmid: "unresolved-record", title: "Unresolved study", identityStatus: "unresolved" }];
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    render(<SavedReferencesPage />);

    fireEvent.click(screen.getByRole("button", { name: "Copy citation" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(
      "[UNVERIFIED SOURCE RECORD — VERIFY ORIGINAL] Citation: Unresolved study",
    ));
  });

  it("copies all references in Vancouver order and marks unresolved records", async () => {
    state.saved = [
      { pmid: "123456", title: "First study" },
      { pmid: "unresolved-record", title: "Unresolved study", identityStatus: "unresolved" },
      { pmid: "654321", title: "Third study" },
    ];
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    render(<SavedReferencesPage />);

    fireEvent.click(screen.getByRole("button", { name: /Copy all/ }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(
      "1. Citation: First study\n2. [UNVERIFIED SOURCE RECORD — VERIFY ORIGINAL] Citation: Unresolved study\n3. Citation: Third study",
    ));
  });

  it("copies all references in Vancouver order when every identity is resolved", async () => {
    state.saved = [
      { pmid: "123456", title: "First study" },
      { pmid: "654321", title: "Second study" },
    ];
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    render(<SavedReferencesPage />);

    fireEvent.click(screen.getByRole("button", { name: /Copy all/ }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("1. Citation: First study\n2. Citation: Second study"));
  });

  it("reports removal failures without silently hiding the saved reference", async () => {
    state.saved = [{ pmid: "123456", title: "Verified study" }];
    state.remove.mockRejectedValue(new Error("Delete failed"));
    render(<SavedReferencesPage />);

    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Delete failed");
    expect(state.remove).toHaveBeenCalledWith("123456");
    expect(screen.getByText("Citation: Verified study")).toBeInTheDocument();
  });

  it("exports RIS and BibTeX with expected filenames, MIME types, and UTF-8 BOM content", async () => {
    state.saved = [{ pmid: "123456", title: "Verified study" }];
    const createObjectURL = vi.fn().mockReturnValue("blob:test");
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: createObjectURL });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
    const clickedDownloads: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      clickedDownloads.push(this.download);
    });
    render(<SavedReferencesPage />);

    fireEvent.click(screen.getByRole("button", { name: "Export RIS" }));
    fireEvent.click(screen.getByRole("button", { name: "Export BibTeX" }));

    expect(createObjectURL).toHaveBeenCalledTimes(2);
    expect(clickedDownloads).toEqual(["medresearch-references.ris", "medresearch-references.bib"]);
    const risBlob = createObjectURL.mock.calls[0]?.[0] as Blob;
    const bibtexBlob = createObjectURL.mock.calls[1]?.[0] as Blob;
    expect(risBlob).toBeInstanceOf(Blob);
    expect(bibtexBlob).toBeInstanceOf(Blob);
    expect(risBlob.type).toContain("application/x-research-info-systems");
    expect(bibtexBlob.type).toContain("application/x-bibtex");
    const expectUtf8BomContent = (blob: Blob, expectedContent: string) =>
      new Promise<void>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(reader.error);
        reader.onload = () => {
          const result = reader.result;
          if (!(result instanceof ArrayBuffer)) {
            reject(new Error("Could not read exported file bytes"));
            return;
          }
          const bytes = new Uint8Array(result);
          // Inspect raw bytes because text decoding may consume the UTF-8 BOM.
          expect(Array.from(bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
          expect(new TextDecoder().decode(bytes.slice(3))).toBe(expectedContent);
          resolve();
        };
        reader.readAsArrayBuffer(blob);
      });
    await expectUtf8BomContent(risBlob, "RIS-CONTENT");
    await expectUtf8BomContent(bibtexBlob, "BIB-CONTENT");
  });
});
