/* eslint-disable react-refresh/only-export-components */
import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import * as Sentry from "@sentry/react";
import { Session } from "@supabase/supabase-js";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "../services/supabase";
import { userService } from "../services/userService";
import { UserProfile, BrandingSettings } from "../types";
import { useProfile, useBranding } from "../hooks/useAuthQueries";
import posthog from "posthog-js";
import { productAnalytics } from "../services/productAnalytics";
import {
  captureSignupCompleted,
  consumePendingOAuthSignup,
} from "../services/signupAnalytics";

const PASSWORD_RECOVERY_STORAGE_KEY = "deckly.password-recovery";
const PASSWORD_RECOVERY_MAX_AGE_MS = 30 * 60 * 1000;

type PasswordRecoveryMarker = {
  userId: string;
  expiresAt: number;
};

function readPasswordRecoveryMarker(): PasswordRecoveryMarker | null {
  try {
    const stored = window.sessionStorage.getItem(PASSWORD_RECOVERY_STORAGE_KEY);
    if (!stored) return null;
    const marker = JSON.parse(stored) as Partial<PasswordRecoveryMarker>;
    if (
      typeof marker.userId !== "string" ||
      typeof marker.expiresAt !== "number" ||
      marker.expiresAt <= Date.now()
    ) {
      window.sessionStorage.removeItem(PASSWORD_RECOVERY_STORAGE_KEY);
      return null;
    }
    return marker as PasswordRecoveryMarker;
  } catch {
    clearPasswordRecoveryMarker();
    return null;
  }
}

function persistPasswordRecoveryMarker(session: Session | null) {
  if (!session?.user?.id) return;
  try {
    window.sessionStorage.setItem(PASSWORD_RECOVERY_STORAGE_KEY, JSON.stringify({
      userId: session.user.id,
      expiresAt: Date.now() + PASSWORD_RECOVERY_MAX_AGE_MS,
    } satisfies PasswordRecoveryMarker));
  } catch {
    // Recovery remains available for this page even when session storage is
    // unavailable; a reload will fall back to Supabase's event behaviour.
  }
}

function clearPasswordRecoveryMarker() {
  try {
    window.sessionStorage.removeItem(PASSWORD_RECOVERY_STORAGE_KEY);
  } catch {
    // Session storage can be unavailable in private or restricted browsers.
  }
}

function isPasswordRecoverySession(session: Session | null) {
  const marker = readPasswordRecoveryMarker();
  return Boolean(marker && session?.user?.id === marker.userId);
}

export interface AuthContextType {
  session: Session | null;
  passwordRecovery: boolean;
  clearPasswordRecovery: () => void;
  profile: UserProfile | null;
  loading: boolean;
  isPro: boolean;
  refreshProfile: () => Promise<void>;
  branding: BrandingSettings | null;
  brandingLoading: boolean;
  brandingError: boolean;
  setBranding: (branding: BrandingSettings | null) => void;
  refreshBranding: () => Promise<void>;
  signOut: () => Promise<void>;
  signOutAllDevices: () => Promise<void>;
  deleteAccount: () => Promise<void>;
  initializationError: string | null;
  profileLoading: boolean;
  profileError: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthContextProvider({
  value,
  children,
}: {
  value: AuthContextType;
  children: React.ReactNode;
}) {
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const queryClient = useQueryClient();
  const [session, setSession] = useState<Session | null>(null);
  const [passwordRecovery, setPasswordRecovery] = useState(false);
  const [loading, setLoading] = useState(true);
  const [initializationError, setInitializationError] = useState<string | null>(
    null,
  );
  const previousUserIdRef = useRef<string | null>(null);

  const resetQueryCache = () => {
    void queryClient.cancelQueries();
    queryClient.clear();
  };

  // TanStack Queries
  const { data: storedProfile, isLoading: profileLoading, isLoadingError: profileError } =
    useProfile(session?.user?.id);
  const profile = useMemo(() => storedProfile?.premium_access
    ? { ...storedProfile, tier: storedProfile.premium_access.effective_tier }
    : storedProfile, [storedProfile]);
  const userId = session?.user.id;
  const grantExpiry = storedProfile?.premium_access?.expires_at;
  const lastExpiryCheck = useRef<string | null>(null);
  const { data: branding, isLoading: brandingLoading, isError: brandingError } =
    useBranding(session?.user?.id);

  useEffect(() => {
    if (!userId || !grantExpiry) return;
    const expiresAt = Date.parse(grantExpiry);
    if (!Number.isFinite(expiresAt)) return;
    const checkKey = `${userId}:${grantExpiry}`;
    if (lastExpiryCheck.current === checkKey) return;
    const queryKey = ["profile", userId];
    let timer: ReturnType<typeof setTimeout>;
    function scheduleExpiry() {
      const remaining = expiresAt - Date.now();
      if (remaining > 0) {
        timer = setTimeout(scheduleExpiry, Math.min(remaining, 2_147_483_647));
        return;
      }
      // Keep the server's answer and let normal polling handle clock skew.
      lastExpiryCheck.current = checkKey;
      void queryClient.invalidateQueries({ queryKey });
      void queryClient.invalidateQueries({ queryKey: ["my-entitlements"] });
    }
    scheduleExpiry();
    return () => clearTimeout(timer);
  }, [grantExpiry, queryClient, userId]);

  // Sync PostHog Identity
  useEffect(() => {
    if (session?.user) {
      productAnalytics.identifyWorkspace(session.user.id, profile?.tier);
      Sentry.setUser({
        id: session.user.id,
        email: session.user.email,
        username: profile?.full_name || undefined,
      });
    } else if (!loading) {
      // Only reset if we are sure there is no session (loading is finished)
      posthog.reset();
      Sentry.setUser(null);
    }
  }, [session, profile, loading]);

  const refreshProfile = async () => {
    if (session?.user) {
      await queryClient.invalidateQueries({
        queryKey: ["profile", session.user.id],
      });
    }
  };

  const refreshBranding = async () => {
    if (session?.user) {
      await queryClient.invalidateQueries({
        queryKey: ["branding", session.user.id],
      });
    }
  };

  const clearPasswordRecovery = () => {
    clearPasswordRecoveryMarker();
    setPasswordRecovery(false);
  };

  const setBranding = (newBranding: BrandingSettings | null) => {
    if (session?.user) {
      queryClient.setQueryData(["branding", session.user.id], newBranding);
    }
  };

  useEffect(() => {
    const startupSpan = Sentry.startInactiveSpan({
      op: "app.startup",
      name: "auth.session_restore",
    });
    let mounted = true;
    let initialized = false;
    const slowTimeout = setTimeout(() => setInitializationError("connection_slow"), 8000);

    const safetyTimeout = setTimeout(() => {
      console.warn("[Auth Context] Initialization timed out (15s safety fallback)");
      startupSpan.setStatus({ code: 2, message: "deadline_exceeded" });
      finishInitialization();
    }, 15000);

    function finishInitialization() {
      if (initialized) return;
      initialized = true;
      clearTimeout(slowTimeout);
      clearTimeout(safetyTimeout);
      startupSpan.end();
      setLoading(false);
    }

    // Supabase emits INITIAL_SESSION after restoring or refreshing the saved session.
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!mounted) return;

      const nextUserId = session?.user?.id ?? null;
      if (previousUserIdRef.current && previousUserIdRef.current !== nextUserId) {
        void queryClient.cancelQueries();
        queryClient.clear();
      }
      previousUserIdRef.current = nextUserId;

      setSession(session);

      if (event === "PASSWORD_RECOVERY") {
        persistPasswordRecoveryMarker(session);
        setPasswordRecovery(true);
      } else if (event === "SIGNED_OUT" || !session) {
        clearPasswordRecovery();
        void queryClient.cancelQueries();
        queryClient.clear();
      } else {
        // Keep the recovery marker for the same user through reloads and refreshes.
        setPasswordRecovery(isPasswordRecoverySession(session));
      }

      // The signup page can't capture completion after a full-page OAuth redirect.
      if (session?.user && (event === "SIGNED_IN" || event === "INITIAL_SESSION")) {
        const signupMethod = consumePendingOAuthSignup();
        const createdAt = Date.parse(session.user.created_at);
        const isRecentlyCreated =
          Number.isFinite(createdAt) &&
          Date.now() - createdAt <= 15 * 60 * 1000;
        if (signupMethod && isRecentlyCreated) {
          captureSignupCompleted(session.user, signupMethod);
        }
      }

      finishInitialization();
    });

    return () => {
      mounted = false;
      clearTimeout(slowTimeout);
      clearTimeout(safetyTimeout);
      subscription.unsubscribe();
      if (!initialized) startupSpan.end();
    };
  }, [queryClient]);

  const isPro = profile?.tier === "PRO" || profile?.tier === "PRO_PLUS" || profile?.tier === "RAISE";

  const signOut = async () => {
    const { error } = await supabase.auth.signOut();
    if (error) throw error;
    clearPasswordRecovery();
    resetQueryCache();
  };

  const signOutAllDevices = async () => {
    // scope: 'global' revokes ALL refresh tokens across every device/browser
    const { error } = await supabase.auth.signOut({ scope: "global" });
    if (error) throw error;
    clearPasswordRecovery();
    resetQueryCache();
  };

  const deleteAccount = async () => {
    await userService.deleteAccount();
    // The auth row is gone — clear local state and redirect
    clearPasswordRecovery();
    resetQueryCache();
    try {
      await supabase.auth.signOut();
    } catch (err) {
      console.warn("Sign out after deletion failed (best effort):", err);
    }
  };

  return (
    <AuthContext.Provider
      value={{
        session,
        passwordRecovery,
        clearPasswordRecovery,
        profile: profile || null,
        branding: branding || null,
        brandingLoading,
        brandingError,
        setBranding,
        loading,
        isPro,
        refreshProfile,
        refreshBranding,
        signOut,
        signOutAllDevices,
        deleteAccount,
        initializationError,
        profileLoading,
        profileError,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
};
