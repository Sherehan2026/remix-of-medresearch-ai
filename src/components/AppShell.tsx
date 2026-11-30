import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { BookMarked, GitCompare, LayoutDashboard, NotebookPen, Search, Microscope, UserRound } from "lucide-react";

const nav = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard },
  { to: "/search", label: "Search", icon: Search },
  { to: "/compare", label: "Compare", icon: GitCompare },
  { to: "/planner", label: "Planner", icon: NotebookPen },
  { to: "/saved", label: "Saved", icon: BookMarked },
  { to: "/auth", label: "Account", icon: UserRound },
] as const;

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen pb-20 md:pb-0">
      <header className="sticky top-0 z-30 border-b bg-primary text-primary-foreground">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-6 px-4">
          <Link to="/" className="flex items-center gap-2 font-serif text-lg font-semibold">
            <Microscope className="h-5 w-5 text-accent" /> MedResearch <span className="text-accent">AI</span>
          </Link>
          <nav className="ml-auto hidden gap-1 md:flex">
            {nav.map((n) => (
              <Link key={n.to} to={n.to} activeOptions={{ exact: true }}
                className="rounded-md px-3 py-1.5 text-sm text-primary-foreground/75 hover:text-primary-foreground"
                activeProps={{ className: "bg-primary-foreground/10 !text-primary-foreground" }}>
                {n.label}
              </Link>
            ))}
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6 md:py-10">{children}</main>
      <footer className="mx-auto max-w-6xl px-4 pb-8 text-xs text-muted-foreground">
        Data from PubMed (U.S. National Library of Medicine). MedResearch AI supports research — it does not replace critical appraisal or clinical judgment.
      </footer>
      <nav className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-6 border-t bg-background md:hidden">
        {nav.map((n) => (
          <Link key={n.to} to={n.to} activeOptions={{ exact: true }}
            className="flex flex-col items-center gap-0.5 py-2 text-[11px] text-muted-foreground"
            activeProps={{ className: "!text-accent" }}>
            <n.icon className="h-5 w-5" />{n.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}

export function PageHeader({ title, sub }: { title: string; sub: string }) {
  return (
    <div className="mb-6">
      <h1 className="text-2xl font-semibold md:text-3xl">{title}</h1>
      <p className="mt-1 text-muted-foreground">{sub}</p>
    </div>
  );
}

export function NotYet({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-md border border-warning-foreground/20 bg-warning px-3 py-2 text-sm text-warning-foreground">
      <strong>Not yet available:</strong> {children}
    </div>
  );
}
