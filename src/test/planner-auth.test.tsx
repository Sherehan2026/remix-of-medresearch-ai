import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Planner } from "@/routes/planner";

const authMock = vi.hoisted(() => ({
  listener: null as null | ((event: string, session: { user?: { id: string } } | null) => void),
  getUser: null as null | (() => Promise<{ data: { user: { id: string } | null }; error: null }>),
  projectRows: {} as Record<string, Array<{ id: string; title: string; description: string; query: string; created_at: string }>>,
  pendingOrders: {} as Record<string, Promise<{ data: Array<{ id: string; title: string; description: string; query: string; created_at: string }>; error: null }>>,
  projectRequestUsers: [] as string[],
  updateResult: null as null | { data: { id: string } | null; error: null },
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
      getUser: () => authMock.getUser ? authMock.getUser() : Promise.resolve({ data: { user: null }, error: null }),
      onAuthStateChange: (callback: typeof authMock.listener) => {
        authMock.listener = callback;
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      },
    },
    from: () => {
      let uid = "";
      const query = {
        select: () => query,
        update: () => query,
        maybeSingle: () => Promise.resolve(authMock.updateResult ?? { data: { id: "updated-project" }, error: null }),
        eq: (_column: string, value: string) => { uid = value; return query; },
        order: () => {
          authMock.projectRequestUsers.push(uid);
          const pending = authMock.pendingOrders[uid];
          return pending ?? Promise.resolve({ data: authMock.projectRows[uid] ?? [], error: null });
        },
      };
      return query;
    },
  },
}));

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  authMock.listener = null;
  authMock.getUser = null;
  authMock.projectRows = {};
  authMock.pendingOrders = {};
  authMock.projectRequestUsers = [];
  authMock.updateResult = null;
});

describe("Research Planner account isolation", () => {
  it("ignores a stale initial account lookup and loads only the new account draft", async () => {
    let resolveInitial!: (value: { data: { user: { id: string } }; error: null }) => void;
    let getUserCalls = 0;
    authMock.getUser = () => {
      getUserCalls += 1;
      return getUserCalls === 1
        ? new Promise((resolve) => { resolveInitial = resolve; })
        : Promise.resolve({ data: { user: { id: "account-b" } }, error: null });
    };
    localStorage.setItem("medresearch.plan.v1.account-a", JSON.stringify({
      p: "Account A population", i: "A intervention", c: "", o: "A outcome", objectives: ["A objective"],
    }));
    localStorage.setItem("medresearch.plan.v1.account-b", JSON.stringify({
      p: "Account B population", i: "B intervention", c: "", o: "B outcome", objectives: ["B objective"],
    }));

    render(<Planner />);
    expect(screen.getByLabelText("Population / Problem")).toBeDisabled();

    act(() => authMock.listener?.("SIGNED_IN", { user: { id: "account-b" } }));
    await waitFor(() => expect(screen.getByLabelText("Population / Problem")).toHaveValue("Account B population"));

    await act(async () => {
      resolveInitial({ data: { user: { id: "account-a" } }, error: null });
      await Promise.resolve();
    });

    expect(screen.getByLabelText("Population / Problem")).toHaveValue("Account B population");
    expect(screen.getByLabelText("Intervention / Exposure")).toHaveValue("B intervention");
    expect(localStorage.getItem("medresearch.plan.v1.account-a")).toContain("Account A population");
  });

  it("does not show a previous account project list after switching while its request is pending", async () => {
    let resolveAccountA!: (value: { data: Array<{ id: string; title: string; description: string; query: string; created_at: string }>; error: null }) => void;
    let getUserCalls = 0;
    authMock.getUser = () => {
      getUserCalls += 1;
      return getUserCalls === 1
        ? new Promise(() => {})
        : Promise.resolve({ data: { user: { id: "account-b" } }, error: null });
    };
    authMock.pendingOrders["account-a"] = new Promise((resolve) => { resolveAccountA = resolve; });
    authMock.projectRows["account-b"] = [{
      id: "project-b", title: "Account B project", description: "MEDRESEARCH_PICO_V1:{}",
      query: "", created_at: "2026-12-08T00:00:00Z",
    }];

    render(<Planner />);
    act(() => authMock.listener?.("SIGNED_IN", { user: { id: "account-a" } }));
    await waitFor(() => expect(authMock.projectRequestUsers).toContain("account-a"));

    act(() => authMock.listener?.("SIGNED_IN", { user: { id: "account-b" } }));
    await waitFor(() => expect(screen.getByRole("option", { name: "Account B project" })).toBeInTheDocument());

    await act(async () => {
      resolveAccountA({ data: [{
        id: "project-a", title: "Account A private project", description: "MEDRESEARCH_PICO_V1:{}",
        query: "", created_at: "2026-12-07T00:00:00Z",
      }], error: null });
      await Promise.resolve();
    });

    expect(screen.getByRole("option", { name: "Account B project" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Account A private project" })).not.toBeInTheDocument();
  });

  it("does not overwrite the previous account's local draft during an account switch", async () => {
    authMock.getUser = () => Promise.resolve({ data: { user: { id: "account-a" } }, error: null });
    const accountADraft = JSON.stringify({
      p: "Account A population", i: "A intervention", c: "", o: "A outcome", objectives: ["A objective"],
    });
    const accountBDraft = JSON.stringify({
      p: "Account B population", i: "B intervention", c: "", o: "B outcome", objectives: ["B objective"],
    });
    localStorage.setItem("medresearch.plan.v1.account-a", accountADraft);
    localStorage.setItem("medresearch.plan.v1.account-b", accountBDraft);

    render(<Planner />);
    await waitFor(() => expect(screen.getByLabelText("Population / Problem")).toHaveValue("Account A population"));

    act(() => authMock.listener?.("SIGNED_IN", { user: { id: "account-b" } }));
    await waitFor(() => expect(screen.getByLabelText("Population / Problem")).toHaveValue("Account B population"));

    expect(localStorage.getItem("medresearch.plan.v1.account-a")).toBe(accountADraft);
    expect(localStorage.getItem("medresearch.plan.v1.account-b")).toBe(accountBDraft);
  });

  it("restores the signed-in user's latest local PICO draft after remount", async () => {
    authMock.getUser = () => Promise.resolve({ data: { user: { id: "account-a" } }, error: null });

    const firstMount = render(<Planner />);
    const population = await screen.findByLabelText("Population / Problem");
    await waitFor(() => expect(population).not.toBeDisabled());
    fireEvent.change(population, { target: { value: "Adults with hypertension" } });
    await waitFor(() => expect(population).toHaveValue("Adults with hypertension"));

    await waitFor(() => {
      const stored = localStorage.getItem("medresearch.plan.v1.account-a");
      expect(stored).toContain("Adults with hypertension");
    });

    firstMount.unmount();
    render(<Planner />);

    await waitFor(() => expect(screen.getByLabelText("Population / Problem")).toHaveValue("Adults with hypertension"));
    expect(screen.getByLabelText("Intervention / Exposure")).toBeInTheDocument();
  });

  it("does not overwrite an existing local draft when reading storage fails", async () => {
    authMock.getUser = () => Promise.resolve({ data: { user: { id: "account-a" } }, error: null });
    const key = "medresearch.plan.v1.account-a";
    const original = JSON.stringify({
      p: "Previously saved population", i: "Saved intervention", c: "", o: "Saved outcome", objectives: ["Saved objective"],
    });
    localStorage.setItem(key, original);
    const originalGetItem = Storage.prototype.getItem;
    const writeSpy = vi.spyOn(Storage.prototype, "setItem");
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (this: Storage, requestedKey: string) {
      if (requestedKey === key) throw new DOMException("Storage temporarily unavailable", "SecurityError");
      return originalGetItem.call(this, requestedKey);
    });

    render(<Planner />);
    expect(await screen.findByRole("alert")).toHaveTextContent("local research draft could not be read");
    expect(writeSpy).not.toHaveBeenCalledWith(key, expect.any(String));
  });

   it("preserves an invalid local PICO draft for recovery instead of deleting it", async () => {
    authMock.getUser = () => Promise.resolve({ data: { user: { id: "account-a" } }, error: null });
    const key = "medresearch.plan.v1.account-a";
    const invalidDraft = JSON.stringify({ p: "Partially saved population", unexpected: "keep for recovery" });
    localStorage.setItem(key, invalidDraft);

    render(<Planner />);

    expect(await screen.findByRole("alert")).toHaveTextContent("invalid format");
    expect(localStorage.getItem(key)).toBe(invalidDraft);
  });

  it("preserves the current outline when a saved cloud project contains invalid PICO data", async () => {
    authMock.getUser = () => Promise.resolve({ data: { user: { id: "account-a" } }, error: null });
    localStorage.setItem("medresearch.plan.v1.account-a", JSON.stringify({
      p: "Current population", i: "Current intervention", c: "", o: "Current outcome", objectives: ["Current objective"],
    }));
    authMock.projectRows["account-a"] = [{
      id: "corrupt-project",
      title: "Unreadable saved project",
      description: "MEDRESEARCH_PICO_V1:" + JSON.stringify({ p: "Incomplete record" }),
      query: "",
      created_at: "2026-12-08T00:00:00Z",
    }];

    render(<Planner />);
    await waitFor(() => expect(screen.getByLabelText("Population / Problem")).toHaveValue("Current population"));
    fireEvent.change(screen.getByLabelText("Saved research projects"), { target: { value: "corrupt-project" } });

    expect(await screen.findByRole("alert")).toHaveTextContent("This saved project could not be read");
    expect(screen.getByLabelText("Population / Problem")).toHaveValue("Current population");
    expect(screen.getByLabelText("Intervention / Exposure")).toHaveValue("Current intervention");
    expect(localStorage.getItem("medresearch.plan.v1.account-a")).toContain("Current population");
  });

  it("does not report a project update when the database matched no row", async () => {
    authMock.getUser = () => Promise.resolve({ data: { user: { id: "account-a" } }, error: null });
    authMock.projectRows["account-a"] = [{
      id: "project-a",
      title: "Existing project",
      description: "MEDRESEARCH_PICO_V1:" + JSON.stringify({
        p: "Adults", i: "Intervention", c: "", o: "Outcome", objectives: ["Objective"],
      }),
      query: "",
      created_at: "2026-12-08T00:00:00Z",
    }];
    authMock.updateResult = { data: null, error: null };

    render(<Planner />);
    await waitFor(() => expect(screen.getByRole("option", { name: "Existing project" })).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText("Saved research projects"), { target: { value: "project-a" } });
    fireEvent.click(screen.getByRole("button", { name: "Update project" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("The project was not updated");
    expect(screen.queryByText("Research project updated in your account.")).not.toBeInTheDocument();
  });
});
