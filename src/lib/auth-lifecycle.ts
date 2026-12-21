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
};

const serverSnapshot: AuthLifecycleSnapshot = {
  userId: null,
  email: null,
  isAuthenticated: false,
  identityVersion: 0,
  event: "STOPPED",
};

let snapshot = serverSnapshot;
const listeners = new Set<() => void>();
let subscription: { unsubscribe: () => void } | null = null;
let startCount = 0;

function publish(next: AuthLifecycleSnapshot) {
  snapshot = next;
  listeners.forEach((listener) => listener());
}

function handleAuthChange(event: AuthChangeEvent, session: Session | null) {
  const userId = session?.user.id ?? null;
  const identityChanged = userId !== snapshot.userId;
  if (identityChanged || event === "SIGNED_OUT") clearGuestComparison();

  publish({
    userId,
    email: session?.user.email ?? null,
    isAuthenticated: Boolean(session?.user && session.user.is_anonymous !== true),
    identityVersion: snapshot.identityVersion + (identityChanged || event === "SIGNED_OUT" ? 1 : 0),
    event,
  });
}

/** Install exactly one application-wide Supabase auth listener for the mounted root. */
export function startAuthLifecycle(): () => void {
  startCount += 1;
  if (!subscription) {
    const { data } = supabase.auth.onAuthStateChange(handleAuthChange);
    subscription = data.subscription;
  }

  let released = false;
  return () => {
    if (released) return;
    released = true;
    startCount = Math.max(0, startCount - 1);
    if (startCount === 0 && subscription) {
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
