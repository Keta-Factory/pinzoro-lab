import { ClerkProvider, useAuth as useClerkAuth, useSSO } from "@clerk/expo";
import { tokenCache } from "@clerk/expo/token-cache";
import * as AuthSession from "expo-auth-session";
import * as WebBrowser from "expo-web-browser";
import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import {
  CLERK_JWT_TEMPLATE,
  getApiBaseUrl,
  getClerkPublishableKey,
} from "@/infrastructure/api/config";
import { fetchMe } from "@/infrastructure/api/meClient";
import type { AppUserRecord } from "@/infrastructure/db/mappers";
import { appLogger } from "@/infrastructure/logger/appLogger";

WebBrowser.maybeCompleteAuthSession();

export interface ClerkAuthState {
  readonly configured: boolean;
  readonly loading: boolean;
  readonly user: AppUserRecord | null;
  readonly error: string | null;
  signInWithGoogle(): Promise<void>;
  completeOAuthCallbackUrl(callbackUrl: string): Promise<void>;
  updateDisplayName(displayName: string): Promise<boolean>;
  signOut(): Promise<void>;
}

interface ClerkAuthBridgeProps {
  readonly apiBaseUrl: string;
  readonly render: (state: ClerkAuthState) => ReactNode;
}

function ClerkAuthInner({ apiBaseUrl, render }: ClerkAuthBridgeProps) {
  const { isLoaded, isSignedIn, userId, getToken, signOut: clerkSignOut } = useClerkAuth();
  const { startSSOFlow } = useSSO();
  const [user, setUser] = useState<AppUserRecord | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const syncMe = useCallback(
    async (subject: string) => {
      setSyncing(true);
      try {
        const token = await getToken({ template: CLERK_JWT_TEMPLATE });
        if (!token) {
          throw new Error("認証トークンの取得に失敗しました");
        }
        const record = await fetchMe({
          apiBaseUrl,
          token,
          authSubject: subject,
        });
        setUser(record);
        setError(null);
      } catch (err: unknown) {
        appLogger.error("AWS /me の取得に失敗しました", err);
        setError(err instanceof Error ? err.message : "ユーザー情報の取得に失敗しました");
        setUser(null);
      } finally {
        setSyncing(false);
      }
    },
    [apiBaseUrl, getToken],
  );

  useEffect(() => {
    if (!isLoaded) return;
    if (!isSignedIn || !userId) {
      setUser(null);
      return;
    }
    void syncMe(userId);
  }, [isLoaded, isSignedIn, userId, syncMe]);

  const signInWithGoogle = useCallback(async () => {
    setError(null);
    setSyncing(true);
    try {
      const redirectUrl = AuthSession.makeRedirectUri({ path: "auth/callback" });
      const { createdSessionId, setActive } = await startSSOFlow({
        strategy: "oauth_google",
        redirectUrl,
      });
      if (createdSessionId && setActive) {
        await setActive({ session: createdSessionId });
      }
    } catch (err: unknown) {
      appLogger.error("Clerk Googleログインに失敗しました", err);
      setError(err instanceof Error ? err.message : "ログインに失敗しました");
    } finally {
      setSyncing(false);
    }
  }, [startSSOFlow]);

  const completeOAuthCallbackUrl = useCallback(async (_callbackUrl: string) => {
    return undefined;
  }, []);

  const updateDisplayName = useCallback(async (_displayName: string) => {
    setError("表示名の更新APIは準備中です");
    return false;
  }, []);

  const signOut = useCallback(async () => {
    setError(null);
    setSyncing(true);
    try {
      await clerkSignOut();
      setUser(null);
    } catch (err: unknown) {
      appLogger.error("Clerkログアウトに失敗しました", err);
      setError(err instanceof Error ? err.message : "ログアウトに失敗しました");
    } finally {
      setSyncing(false);
    }
  }, [clerkSignOut]);

  const state = useMemo<ClerkAuthState>(
    () => ({
      configured: true,
      loading: !isLoaded || syncing,
      user,
      error,
      signInWithGoogle,
      completeOAuthCallbackUrl,
      updateDisplayName,
      signOut,
    }),
    [
      isLoaded,
      syncing,
      user,
      error,
      signInWithGoogle,
      completeOAuthCallbackUrl,
      updateDisplayName,
      signOut,
    ],
  );

  return <>{render(state)}</>;
}

export function ClerkAuthHost({
  render,
}: {
  readonly render: (state: ClerkAuthState) => ReactNode;
}) {
  const publishableKey = getClerkPublishableKey();
  const apiBaseUrl = getApiBaseUrl();
  if (!publishableKey || !apiBaseUrl) {
    return null;
  }

  return (
    <ClerkProvider publishableKey={publishableKey} tokenCache={tokenCache}>
      <ClerkAuthInner apiBaseUrl={apiBaseUrl} render={render} />
    </ClerkProvider>
  );
}
