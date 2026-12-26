import { act, cleanup, render, screen } from "@testing-library/react";
import { useEffect, type ReactElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthPage } from "@/routes/auth";
import { startAuthLifecycle, useAuthLifecycle } from "@/lib/auth-lifecycle";

const authMock = vi.hoisted(() => ({
  listener: null as null | ((event: string, session: { user?: { id: string; email?: string; is_anonymous?: boolean } } | null) => void),
  getUser: vi.fn(),
  unsubscribe: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: () => ReactElement }) => options,
  Link: ({ children, to, ...props }: { children: ReactNode; to: string; [key: string]: unknown }) => <a href={to} {...props}>{children}</a>,
  useNavigate: () => vi.fn(),
}));
vi.mock("@/components/AppShell", () => ({
  PageHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getUser: authMock.getUser,
      onAuthStateChange: (callback: typeof authMock.listener) => {
        authMock.listener = callback;
        return { data: { subscription: { unsubscribe: authMock.unsubscribe } } };
      },
    },
  },
}));

function AuthStateProbe() {
  const state = useAuthLifecycle();
  return <output data-testid="auth-state">{state.status}:{state.userId ?? "none"}:{state.email ?? "none"}</output>;
}

function AuthLifecycleHarness({ children }: { children: ReactNode }) {
  useEffect(() => startAuthLifecycle(), []);
  return <>{children}<AuthStateProbe /></>;
}

afterEach(() => {
  cleanup();
  authMock.listener = null;
  authMock.getUser.mockReset();
  authMock.unsubscribe.mockReset();
});

describe("Centralized authentication lifecycle", () => {
  it("does not let a stale initial getUser response override a newer auth event", async () => {
    let resolveInitial!: (value: { data: { user: { id: string; email: string } }; error: null }) => void;
    authMock.getUser.mockReturnValue(new Promise((resolve) => { resolveInitial = resolve; }));
    render(<AuthLifecycleHarness><AuthPage /></AuthLifecycleHarness>);

    act(() => authMock.listener?.("SIGNED_IN", { user: { id: "account-b", email: "new-account@example.test" } }));
    expect(screen.getByTestId("auth-state")).toHaveTextContent("authenticated:account-b:new-account@example.test");
    expect(screen.getByText("Signed in as").parentElement).toHaveTextContent("new-account@example.test");

    await act(async () => {
      resolveInitial({ data: { user: { id: "account-a", email: "stale-account@example.test" } }, error: null });
      await Promise.resolve();
    });

    expect(screen.getByTestId("auth-state")).toHaveTextContent("authenticated:account-b:new-account@example.test");
    expect(screen.queryByText(/stale-account@example\.test/)).not.toBeInTheDocument();
  });

  it("moves from account A to account B and invalidates the previous identity", async () => {
    authMock.getUser.mockResolvedValue({ data: { user: { id: "account-a", email: "a@example.test" } }, error: null });
    render(<AuthLifecycleHarness><AuthPage /></AuthLifecycleHarness>);
    expect(await screen.findByTestId("auth-state")).toHaveTextContent("authenticated:account-a:a@example.test");

    act(() => authMock.listener?.("SIGNED_IN", { user: { id: "account-b", email: "b@example.test" } }));
    expect(screen.getByTestId("auth-state")).toHaveTextContent("authenticated:account-b:b@example.test");
    expect(screen.getByText("Signed in as").parentElement).toHaveTextContent("b@example.test");
    expect(screen.queryByText(/a@example\.test/)).not.toBeInTheDocument();
  });

  it("publishes a deterministic safe state when the initial session lookup fails", async () => {
    authMock.getUser.mockResolvedValue({ data: { user: null }, error: new Error("offline") });
    render(<AuthLifecycleHarness><AuthPage /></AuthLifecycleHarness>);
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not verify your account session");
    expect(screen.getByTestId("auth-state")).toHaveTextContent("error:none:none");
    expect(screen.queryByText("Signed in as")).not.toBeInTheDocument();
  });

  it("unsubscribes from auth changes and ignores pending initialization after unmount", () => {
    authMock.getUser.mockReturnValue(new Promise(() => {}));
    const view = render(<AuthLifecycleHarness><AuthPage /></AuthLifecycleHarness>);
    expect(authMock.unsubscribe).not.toHaveBeenCalled();
    view.unmount();
    expect(authMock.unsubscribe).toHaveBeenCalledOnce();
  });
});
