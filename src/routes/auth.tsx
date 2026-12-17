import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { supabase } from "@/integrations/supabase/client";
import { PageHeader } from "@/components/AppShell";

export const Route = createFileRoute("/auth")({ component: AuthPage });

type Mode = "login" | "signup" | "reset" | "update";

export function AuthPage() {
  const navigate = useNavigate();
  const [mode, setMode] = useState<Mode>("login");
  const [email, setEmail] = useState("");
  const [accountEmail, setAccountEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    let authEventVersion = 0;
    const initialAuthEventVersion = authEventVersion;
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      authEventVersion += 1;
      if (!alive) return;
      setAccountEmail(session?.user.email ?? "");
      if (event === "PASSWORD_RECOVERY") { setMode("update"); setMessage("Choose a new password for your account."); setError(""); }
    });
    void supabase.auth.getUser().then(({ data: authData, error: authError }) => {
      if (authError) throw authError;
      if (alive && authEventVersion === initialAuthEventVersion) {
        setAccountEmail(authData.user?.email ?? "");
      }
    }).catch(() => {
      if (alive && authEventVersion === initialAuthEventVersion) {
        setError("Could not verify your account session. Please try again.");
      }
    });
    return () => { alive = false; data.subscription.unsubscribe(); };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(""); setMessage("");
    try {
      if (mode === "login") {
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
        if (error) throw error;
        await navigate({ to: "/saved" });
      } else if (mode === "signup") {
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(), password,
          options: { emailRedirectTo: `${window.location.origin}/auth` },
        });
        if (error) throw error;
        setMessage(data.session ? "Your account is ready. You are signed in." : "Check your email for the confirmation link to activate your account.");
      } else if (mode === "reset") {
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: `${window.location.origin}/auth` });
        if (error) throw error;
        setMessage("If an account exists for this email, a password-reset link has been sent.");
      } else {
        const { error } = await supabase.auth.updateUser({ password });
        if (error) throw error;
        await supabase.auth.signOut(); setAccountEmail(""); setPassword(""); setMode("login"); setMessage("Your password has been updated. Sign in with your new password.");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Authentication failed. Please try again.");
    } finally { setBusy(false); }
  }

  async function signOut() {
    setBusy(true); setError(""); setMessage("");
    try { const { error } = await supabase.auth.signOut(); if (error) throw error; setAccountEmail(""); setMessage("You have signed out."); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Could not sign out."); }
    finally { setBusy(false); }
  }

  return <div className="mx-auto max-w-lg">
    <PageHeader title="Your MedResearch account" sub="Sign in to keep saved studies and research projects linked to your account." />
    <div className="rounded-xl border bg-card p-5 md:p-7">
      {accountEmail && <div className="mb-5 rounded-md border p-3 text-sm"><p>Signed in as <strong>{accountEmail}</strong></p><div className="mt-3 flex flex-wrap gap-2"><Link to="/saved" className="rounded-md bg-primary px-3 py-2 text-primary-foreground">Saved references</Link><Link to="/planner" className="rounded-md border px-3 py-2">Research projects</Link><button type="button" disabled={busy} onClick={signOut} className="rounded-md border px-3 py-2">Sign out</button></div></div>}
      {mode !== "update" && <div className="mb-5 flex flex-wrap gap-2 text-sm">
        <button type="button" onClick={() => { setMode("login"); setMessage(""); setError(""); }} className={mode === "login" ? "rounded-md bg-primary px-3 py-2 text-primary-foreground" : "rounded-md border px-3 py-2"}>Sign in</button>
        <button type="button" onClick={() => { setMode("signup"); setMessage(""); setError(""); }} className={mode === "signup" ? "rounded-md bg-primary px-3 py-2 text-primary-foreground" : "rounded-md border px-3 py-2"}>Create account</button>
        <button type="button" onClick={() => { setMode("reset"); setMessage(""); setError(""); }} className={mode === "reset" ? "rounded-md bg-primary px-3 py-2 text-primary-foreground" : "rounded-md border px-3 py-2"}>Reset password</button>
      </div>}
      {(!accountEmail || mode === "update") && <form onSubmit={submit} className="space-y-4">
        {mode !== "update" && <label className="block text-sm font-medium">Email address
          <input type="email" required autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} className="mt-1 h-11 w-full rounded-md border bg-background px-3 font-normal" />
        </label>}
        {(mode === "login" || mode === "signup" || mode === "update") && <label className="block text-sm font-medium">{mode === "update" ? "New password" : "Password"}
          <input type="password" required minLength={8} autoComplete={mode === "login" ? "current-password" : "new-password"} value={password} onChange={e => setPassword(e.target.value)} className="mt-1 h-11 w-full rounded-md border bg-background px-3 font-normal" />
          <span className="mt-1 block text-xs font-normal text-muted-foreground">Use at least 8 characters.</span>
        </label>}
        <button disabled={busy} className="w-full rounded-md bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground disabled:opacity-60">{busy ? "Please wait…" : mode === "login" ? "Sign in" : mode === "signup" ? "Create account" : mode === "reset" ? "Send reset link" : "Update password"}</button>
      </form>}
      {error && <p role="alert" className="mt-4 rounded-md border border-destructive/30 p-3 text-sm text-destructive">{error}</p>}
      {message && <p role="status" className="mt-4 rounded-md border border-accent/30 p-3 text-sm">{message}</p>}
      <p className="mt-5 text-sm text-muted-foreground"><Link to="/search" className="text-accent underline">Continue searching research databases</Link></p>
    </div>
  </div>;
}
