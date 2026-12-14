import { act, cleanup, render, screen } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Route } from "@/routes/auth";

const authMock = vi.hoisted(() => ({
  listener: null as null | ((event: string, session: { user?: { email?: string } } | null) => void),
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

afterEach(() => {
  cleanup();
  authMock.listener = null;
  authMock.getUser.mockReset();
  authMock.unsubscribe.mockReset();
});

describe("Authentication session initialization", () => {
  it("does not let a stale initial getUser response override a newer auth event", async () => {
    let resolveInitial!: (value: { data: { user: { email: string } }; error: null }) => void;
    authMock.getUser.mockReturnValue(new Promise((resolve) => { resolveInitial = resolve; }));
    render(<Route.component />);

    act(() => authMock.listener?.("SIGNED_IN", { user: { email: "new-account@example.test" } }));
    expect(screen.getByText("Signed in as").parentElement).toHaveTextContent("new-account@example.test");

    await act(async () => {
      resolveInitial({ data: { user: { email: "stale-account@example.test" } }, error: null });
      await Promise.resolve();
    });

    expect(screen.getByText("Signed in as").parentElement).toHaveTextContent("new-account@example.test");
    expect(screen.queryByText(/stale-account@example\.test/)).not.toBeInTheDocument();
  });

  it("reports an initial session lookup failure without an unhandled rejection", async () => {
    authMock.getUser.mockResolvedValue({ data: { user: null }, error: new Error("offline") });
    render(<Route.component />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not verify your account session");
  });

  it("unsubscribes from auth changes when the page unmounts", () => {
    authMock.getUser.mockReturnValue(new Promise(() => {}));
    const view = render(<Route.component />);
    view.unmount();
    expect(authMock.unsubscribe).toHaveBeenCalledOnce();
  });
});
