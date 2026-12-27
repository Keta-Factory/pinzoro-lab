import { ClerkProvider, useAuth as useClerkAuth, useSSO } from "@clerk/expo";
import { tokenCache } from "@clerk/expo/token-cache";
import * as AuthSession from "expo-auth-session";
import * as WebBrowser from "expo-web-browser";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { setApiTokenProvider } from "@/infrastructure/api/authTokenProvider";
import {
  CLERK_JWT_TEMPLATE,
  getApiBaseUrl,
  getClerkPublishableKey,
} from "@/infrastructure/api/config";
import { fetchMe, updateMeDisplayName } from "@/infrastructure/api/meClient";
import type { AppUserRecord } from "@/infrastructure/db/mappers";
import { appLogger } from "@/infrastructure/logger/appLogger";

WebBrowser.maybeCompleteAuthSession();

function toErrorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

export interface ClerkAuthState {
  readonly configured: boolean;
  readonly loading: boolean;
  readonly user: AppUserRecord | null;
  readonly error: string | null;
  readonly canUpdateDisplayName: boolean;
  readonly supportsDataApi: boolean;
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
  const [resolvedSubject, setResolvedSubject] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const syncSeqRef = useRef(0);
  const activeSubjectRef = useRef<string | null>(null);
  activeSubjectRef.current = isSignedIn && userId ? userId : null;
  const getTokenRef = useRef(getToken);
  getTokenRef.current = getToken;

  const isCurrentSync = useCallback(
    (seq: number, subject: string) =>
      seq === syncSeqRef.current && activeSubjectRef.current === subject,
    [],
  );

  const fetchClerkToken = useCallback(async () => {
    const token = await getTokenRef.current({ template: CLERK_JWT_TEMPLATE });
    if (!token) {
      throw new Error("認証トークンの取得に失敗しました");
    }
    return token;
  }, []);

  const syncMe = useCallback(
    async (subject: string) => {
      const seq = ++syncSeqRef.current;
      setSyncing(true);
      try {
        const token = await fetchClerkToken();
        const record = await fetchMe({
          apiBaseUrl,
          token,
          authSubject: subject,
        });
        if (!isCurrentSync(seq, subject)) return;
        setUser(record);
        setResolvedSubject(subject);
        setError(null);
      } catch (err: unknown) {
        if (!isCurrentSync(seq, subject)) return;
        appLogger.error("AWS /me の取得に失敗しました", err);
        setError(toErrorMessage(err, "ユーザー情報の取得に失敗しました"));
        setUser(null);
        setResolvedSubject(subject);
      } finally {
        if (seq === syncSeqRef.current) {
          setSyncing(false);
        }
      }
    },
    [apiBaseUrl, fetchClerkToken, isCurrentSync],
  );

  useLayoutEffect(() => {
    if (!isLoaded || !isSignedIn || !userId) {
      setApiTokenProvider(null);
      return;
    }
    return setApiTokenProvider(() => getTokenRef.current({ template: CLERK_JWT_TEMPLATE }));
  }, [isLoaded, isSignedIn, userId]);

  useEffect(() => {
    if (!isLoaded) return;
    if (!isSignedIn || !userId) {
      syncSeqRef.current += 1;
      setUser(null);
      setResolvedSubject(null);
      setSyncing(false);
      return;
    }
    setUser(null);
    setResolvedSubject(null);
    void syncMe(userId);
  }, [isLoaded, isSignedIn, userId, syncMe]);

  const signInWithGoogle = useCallback(async () => {
    setError(null);
    if (isSignedIn && userId) {
      await syncMe(userId);
      return;
    }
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
      setError(toErrorMessage(err, "ログインに失敗しました"));
    } finally {
      setSyncing(false);
    }
  }, [isSignedIn, userId, syncMe, startSSOFlow]);

  const completeOAuthCallbackUrl = useCallback(async (_callbackUrl: string) => {
    return undefined;
  }, []);

  const submitDisplayName = useCallback(
    async (seq: number, subject: string, trimmed: string) => {
      try {
        const token = await fetchClerkToken();
        const updated = await updateMeDisplayName({
          apiBaseUrl,
          token,
          authSubject: subject,
          displayName: trimmed,
        });
        if (!isCurrentSync(seq, subject)) return false;
        setUser(updated);
        setResolvedSubject(subject);
        return true;
      } catch (err: unknown) {
        if (isCurrentSync(seq, subject)) {
          appLogger.error("AWS /me の表示名更新に失敗しました", err);
          setError(toErrorMessage(err, "表示名の更新に失敗しました"));
        }
        return false;
      } finally {
        if (seq === syncSeqRef.current) {
          setSyncing(false);
        }
      }
    },
    [apiBaseUrl, fetchClerkToken, isCurrentSync],
  );

  const updateDisplayName = useCallback(
    async (displayName: string) => {
      const trimmed = displayName.trim();
      if (trimmed.length === 0) {
        setError("表示名を入力してください");
        return false;
      }
      if (!isSignedIn || !userId) {
        setError("ログインが必要です");
        return false;
      }
      if (!user || resolvedSubject !== userId) {
        setError("ユーザー情報の読み込み完了後に再度お試しください");
        return false;
      }
      const seq = ++syncSeqRef.current;
      setError(null);
      setSyncing(true);
      return submitDisplayName(seq, userId, trimmed);
    },
    [isSignedIn, resolvedSubject, submitDisplayName, user, userId],
  );

  const signOut = useCallback(async () => {
    setError(null);
    const seq = ++syncSeqRef.current;
    setSyncing(true);
    try {
      await clerkSignOut();
      setApiTokenProvider(null);
      setUser(null);
      setResolvedSubject(null);
    } catch (err: unknown) {
      appLogger.error("Clerkログアウトに失敗しました", err);
      setError(toErrorMessage(err, "ログアウトに失敗しました"));
    } finally {
      if (seq === syncSeqRef.current) {
        setSyncing(false);
      }
    }
  }, [clerkSignOut]);

  const awaitingInitialMe = Boolean(isSignedIn && userId) && resolvedSubject !== userId;
  const visibleUser = isLoaded && isSignedIn && userId && resolvedSubject === userId ? user : null;

  const state = useMemo<ClerkAuthState>(
    () => ({
      configured: true,
      loading: !isLoaded || syncing || awaitingInitialMe,
      user: visibleUser,
      error,
      canUpdateDisplayName: true,
      supportsDataApi: true,
      signInWithGoogle,
      completeOAuthCallbackUrl,
      updateDisplayName,
      signOut,
    }),
    [
      isLoaded,
      syncing,
      awaitingInitialMe,
      visibleUser,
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
