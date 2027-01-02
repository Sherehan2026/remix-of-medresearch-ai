import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Planner } from "@/routes/planner";
import { startAuthLifecycle } from "@/lib/auth-lifecycle";

type ProjectRow = { id: string; title: string; description: string; query: string; created_at: string };

const authMock = vi.hoisted(() => ({
  listener: null as null | ((event: string, session: { user?: { id: string; is_anonymous?: boolean } } | null) => void),
  getUser: vi.fn(),
  projectRows: {} as Record<string, ProjectRow[]>,
  pendingOrders: {} as Record<string, Promise<{ data: ProjectRow[]; error: null }>>,
  projectRequestUsers: [] as string[],
  projectRequestFilters: [] as Array<{ column: string; value: string }>,
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: () => ReactElement }) => options,
  Link: ({ children, to, ...props }: { children: ReactNode; to: string; [key: string]: unknown }) => <a href={to} {...props}>{children}</a>,
}));
vi.mock("@/components/AppShell", () => ({ PageHeader: ({ title }: { title: string }) => <h1>{title}</h1> }));
vi.mock("@/components/PicoRefinement", () => ({ PicoRefinement: () => null }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getUser: () => authMock.getUser(),
      onAuthStateChange: (callback: typeof authMock.listener) => {
        authMock.listener = callback;
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      },
    },
    from: () => {
      let uid = "";
      const query = {
        select: () => query,
        eq: (column: string, value: string) => {
          if (column === "user_id") {
            uid = value;
            authMock.projectRequestFilters.push({ column, value });
          }
          return query;
        },
        order: () => {
          authMock.projectRequestUsers.push(uid);
          return authMock.pendingOrders[uid] ?? Promise.resolve({ data: authMock.projectRows[uid] ?? [], error: null });
        },
      };
      return query;
    },
  },
}));

function AuthLifecycleHarness() {
  useEffect(() => startAuthLifecycle(), []);
  return <Planner />;
}

function project(id: string, title: string): ProjectRow {
  return {
    id,
    title,
    description: "MEDRESEARCH_PICO_V1:" + JSON.stringify({
      p: "Adults", i: "Intervention", c: "", o: "Outcome", objectives: ["Objective"],
    }),
    query: "Adults AND Intervention AND Outcome",
    created_at: "2026-12-08T00:00:00Z",
  };
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  authMock.listener = null;
  authMock.getUser.mockReset();
  authMock.projectRows = {};
  authMock.pendingOrders = {};
  authMock.projectRequestUsers = [];
  authMock.projectRequestFilters = [];
});

describe("Research Planner centralized authentication and account isolation", () => {
  it("ignores a stale initial user lookup after account B signs in", async () => {
    let resolveInitial!: (value: { data: { user: { id: string } }; error: null }) => void;
    authMock.getUser.mockReturnValue(new Promise((resolve) => { resolveInitial = resolve; }));
    authMock.projectRows["account-b"] = [project("project-b", "Account B project")];

    render(<AuthLifecycleHarness />);
    act(() => authMock.listener?.("SIGNED_IN", { user: { id: "account-b" } }));
    expect(await screen.findByRole("option", { name: "Account B project" })).toBeInTheDocument();

    await act(async () => {
      resolveInitial({ data: { user: { id: "account-a" } }, error: null });
      await Promise.resolve();
    });

    expect(screen.getByRole("option", { name: "Account B project" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Account A project" })).not.toBeInTheDocument();
    expect(authMock.projectRequestUsers).toContain("account-b");
    expect(authMock.projectRequestUsers).not.toContain("account-a");
  });

  it("discards a late Account A project response after switching to Account B", async () => {
    authMock.getUser.mockResolvedValue({ data: { user: null }, error: null });
    let resolveAccountA!: (value: { data: ProjectRow[]; error: null }) => void;
    authMock.pendingOrders["account-a"] = new Promise((resolve) => { resolveAccountA = resolve; });
    authMock.projectRows["account-b"] = [project("project-b", "Account B project")];

    render(<AuthLifecycleHarness />);
    await screen.findByText(/Guest mode: this outline is held in memory only/);

    act(() => authMock.listener?.("SIGNED_IN", { user: { id: "account-a" } }));
    await waitFor(() => expect(authMock.projectRequestUsers).toContain("account-a"));

    act(() => authMock.listener?.("SIGNED_IN", { user: { id: "account-b" } }));
    expect(await screen.findByRole("option", { name: "Account B project" })).toBeInTheDocument();

    await act(async () => {
      resolveAccountA({ data: [project("project-a", "Account A private project")], error: null });
      await Promise.resolve();
    });

    expect(screen.getByRole("option", { name: "Account B project" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Account A private project" })).not.toBeInTheDocument();
    expect(authMock.projectRequestFilters).toEqual(expect.arrayContaining([
      { column: "user_id", value: "account-a" },
      { column: "user_id", value: "account-b" },
    ]));
  });

  it("clears the previous account's outline and project list immediately on identity change", async () => {
    authMock.getUser.mockResolvedValue({ data: { user: { id: "account-a" } }, error: null });
    authMock.projectRows["account-a"] = [project("project-a", "Account A private project")];

    render(<AuthLifecycleHarness />);
    expect(await screen.findByRole("option", { name: "Account A private project" })).toBeInTheDocument();
    const population = screen.getByLabelText("Population / Problem");
    await waitFor(() => expect(population).not.toBeDisabled());
    fireEvent.change(population, { target: { value: "Account A confidential draft" } });
    expect(population).toHaveValue("Account A confidential draft");

    act(() => authMock.listener?.("SIGNED_IN", { user: { id: "account-b" } }));

    await waitFor(() => expect(screen.getByLabelText("Population / Problem")).toHaveValue(""));
    await waitFor(() => expect(screen.queryByRole("option", { name: "Account A private project" })).not.toBeInTheDocument());
    expect(screen.getByLabelText("Saved research projects")).toBeInTheDocument();
  });

  it("does not request or expose private projects for an anonymous session", async () => {
    authMock.getUser.mockResolvedValue({
      data: { user: { id: "anonymous-session", is_anonymous: true } },
      error: null,
    });

    render(<AuthLifecycleHarness />);

    expect(await screen.findByText(/Guest mode: this outline is held in memory only/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Saved research projects")).not.toBeInTheDocument();
    expect(authMock.projectRequestUsers).toEqual([]);
  });

  it("clears a non-empty guest PICO draft immediately when an account signs in", async () => {
    authMock.getUser.mockResolvedValue({ data: { user: null }, error: null });
    authMock.projectRows["account-b"] = [project("project-b", "Account B project")];

    render(<AuthLifecycleHarness />);
    const population = await screen.findByLabelText("Population / Problem");
    await waitFor(() => expect(population).not.toBeDisabled());
    fireEvent.change(population, { target: { value: "Private temporary guest draft" } });
    expect(population).toHaveValue("Private temporary guest draft");

    act(() => authMock.listener?.("SIGNED_IN", { user: { id: "account-b" } }));

    await waitFor(() => expect(screen.getByLabelText("Population / Problem")).toHaveValue(""));
    expect(await screen.findByRole("option", { name: "Account B project" })).toBeInTheDocument();
    expect(screen.queryByDisplayValue("Private temporary guest draft")).not.toBeInTheDocument();
    expect(authMock.projectRequestUsers).toContain("account-b");
  });

  it("keeps guest PICO drafts in memory and does not persist them to browser storage", async () => {
    authMock.getUser.mockResolvedValue({ data: { user: null }, error: null });
    const setItem = vi.spyOn(Storage.prototype, "setItem");

    render(<AuthLifecycleHarness />);
    const population = await screen.findByLabelText("Population / Problem");
    await waitFor(() => expect(population).not.toBeDisabled());
    fireEvent.change(population, { target: { value: "Temporary guest population" } });

    expect(population).toHaveValue("Temporary guest population");
    expect(setItem).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
  });
});
