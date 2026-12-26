import { useSyncExternalStore } from "react";
import type { AuthChangeEvent, Session } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { clearGuestComparison } from "@/lib/guest-comparison";

export type AuthLifecycleSnapshot = {
  userId: string | null;
  email: string | null;
  isAuthenticated: boolean;
  identityVersion: number;
  event: AuthChangeEvent | "STOPPED";
  status: "loading" | "authenticated" | "anonymous" | "error";
  error: string | null;
};

const serverSnapshot: AuthLifecycleSnapshot = {
  userId: null,
  email: null,
  isAuthenticated: false,
  identityVersion: 0,
  event: "STOPPED",
  status: "loading",
  error: null,
};

let snapshot = serverSnapshot;
const listeners = new Set<() => void>();
let subscription: { unsubscribe: () => void } | null = null;
let startCount = 0;
let lifecycleGeneration = 0;
let authEventVersion = 0;

function publish(next: AuthLifecycleSnapshot) {
  snapshot = next;
  listeners.forEach((listener) => listener());
}

function applyIdentity(user: Session["user"] | null, event: AuthChangeEvent) {
  const activeUser = user && user.is_anonymous !== true ? user : null;
  const userId = activeUser?.id ?? null;
  const identityChanged = userId !== snapshot.userId;
  if (identityChanged || event === "SIGNED_OUT") clearGuestComparison();

  publish({
    userId,
    email: activeUser?.email ?? null,
    isAuthenticated: Boolean(activeUser),
    identityVersion: snapshot.identityVersion + (identityChanged || event === "SIGNED_OUT" ? 1 : 0),
    event,
    status: activeUser ? "authenticated" : "anonymous",
    error: null,
  });
}

function publishInitialLookupFailure() {
  const identityChanged = snapshot.userId !== null;
  if (identityChanged) clearGuestComparison();
  publish({
    userId: null,
    email: null,
    isAuthenticated: false,
    identityVersion: snapshot.identityVersion + (identityChanged ? 1 : 0),
    event: "INITIAL_SESSION",
    status: "error",
    error: "Could not verify your account session. Sign in again before accessing private data.",
  });
}

function handleAuthChange(event: AuthChangeEvent, session: Session | null) {
  authEventVersion += 1;
  applyIdentity(session?.user ?? null, event);
}

/** Install one application-wide listener and reconcile the initial user without overwriting newer events. */
export function startAuthLifecycle(): () => void {
  startCount += 1;
  if (!subscription) {
    const generation = ++lifecycleGeneration;
    const initialEventVersion = authEventVersion;
    publish({ ...snapshot, status: "loading", error: null });

    const { data } = supabase.auth.onAuthStateChange(handleAuthChange);
    subscription = data.subscription;

    void supabase.auth.getUser().then(({ data: result, error }) => {
      if (generation !== lifecycleGeneration || initialEventVersion !== authEventVersion) return;
      if (error) {
        publishInitialLookupFailure();
        return;
      }
      applyIdentity(result.user ?? null, "INITIAL_SESSION");
    }).catch(() => {
      if (generation !== lifecycleGeneration || initialEventVersion !== authEventVersion) return;
      publishInitialLookupFailure();
    });
  }

  let released = false;
  return () => {
    if (released) return;
    released = true;
    startCount = Math.max(0, startCount - 1);
    if (startCount === 0 && subscription) {
      lifecycleGeneration += 1;
      subscription.unsubscribe();
      subscription = null;
    }
  };
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot() {
  return snapshot;
}

export function useAuthLifecycle(): AuthLifecycleSnapshot {
  return useSyncExternalStore(subscribe, getSnapshot, () => serverSnapshot);
}
