import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getApiToken, setApiTokenProvider } from "@/infrastructure/api/authTokenProvider";
import { CLERK_JWT_TEMPLATE } from "@/infrastructure/api/config";
import type { ClerkAuthState } from "@/infrastructure/auth/clerkAuthProvider";

interface HookState {
  states: unknown[];
  refs: { current: unknown }[];
  effects: { deps: readonly unknown[] | undefined; cleanup?: () => void }[];
  pendingEffects: (() => void)[];
}

const hookRuntime: {
  state: HookState;
  stateIdx: number;
  refIdx: number;
  effectIdx: number;
} = {
  state: { states: [], refs: [], effects: [], pendingEffects: [] },
  stateIdx: 0,
  refIdx: 0,
  effectIdx: 0,
};

function resetHooks(): void {
  hookRuntime.state = { states: [], refs: [], effects: [], pendingEffects: [] };
  hookRuntime.stateIdx = 0;
  hookRuntime.refIdx = 0;
  hookRuntime.effectIdx = 0;
}

function depsChanged(
  prev: readonly unknown[] | undefined,
  next: readonly unknown[] | undefined,
): boolean {
  if (!prev || !next || prev.length !== next.length) return true;
  return next.some((value, idx) => !Object.is(value, prev[idx]));
}

function flushEffects(): void {
  const queue = hookRuntime.state.pendingEffects.splice(0);
  for (const run of queue) {
    run();
  }
}

function unmountHooks(): void {
  for (const effect of hookRuntime.state.effects) {
    effect.cleanup?.();
    effect.cleanup = undefined;
  }
}

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useState<T>(initial: T | (() => T)) {
      const idx = hookRuntime.stateIdx++;
      if (!(idx in hookRuntime.state.states)) {
        hookRuntime.state.states[idx] =
          typeof initial === "function" ? (initial as () => T)() : initial;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        const prev = hookRuntime.state.states[idx] as T;
        hookRuntime.state.states[idx] =
          typeof next === "function" ? (next as (prev: T) => T)(prev) : next;
      };
      return [hookRuntime.state.states[idx] as T, setState] as const;
    },
    useRef<T>(initial: T) {
      const idx = hookRuntime.refIdx++;
      if (!(idx in hookRuntime.state.refs)) {
        hookRuntime.state.refs[idx] = { current: initial };
      }
      return hookRuntime.state.refs[idx] as { current: T };
    },
    useCallback<T extends (...args: never[]) => unknown>(fn: T) {
      return fn;
    },
    useMemo<T>(factory: () => T) {
      return factory();
    },
    useEffect(effect: () => undefined | (() => void), deps?: readonly unknown[]) {
      const idx = hookRuntime.effectIdx++;
      const prev = hookRuntime.state.effects[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        hookRuntime.state.pendingEffects.push(() => {
          prev?.cleanup?.();
          const cleanup = effect();
          hookRuntime.state.effects[idx] = {
            deps,
            cleanup: typeof cleanup === "function" ? cleanup : undefined,
          };
        });
      }
    },
    useLayoutEffect(effect: () => undefined | (() => void), deps?: readonly unknown[]) {
      const idx = hookRuntime.effectIdx++;
      const prev = hookRuntime.state.effects[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        prev?.cleanup?.();
        const cleanup = effect();
        hookRuntime.state.effects[idx] = {
          deps,
          cleanup: typeof cleanup === "function" ? cleanup : undefined,
        };
      }
    },
  };
});

const clerkAuthMock = {
  isLoaded: true,
  isSignedIn: false,
  userId: null as string | null,
  getToken: vi.fn<(_opts?: { template?: string }) => Promise<string | null>>(),
  signOut: vi.fn<() => Promise<void>>(),
};

const fetchMeMock = vi.fn();

vi.mock("@clerk/expo", () => ({
  ClerkProvider: ({ children }: { children: unknown }) => children,
  useAuth: () => clerkAuthMock,
  useSSO: () => ({ startSSOFlow: vi.fn() }),
}));

vi.mock("@clerk/expo/token-cache", () => ({
  tokenCache: {},
}));

vi.mock("expo-auth-session", () => ({
  makeRedirectUri: () => "pinzoro://auth/callback",
}));

vi.mock("expo-web-browser", () => ({
  maybeCompleteAuthSession: () => undefined,
}));

vi.mock("@/infrastructure/api/meClient", () => ({
  fetchMe: (...args: unknown[]) => fetchMeMock(...args),
  updateMeDisplayName: vi.fn(),
}));

vi.mock("@/infrastructure/logger/appLogger", () => ({
  appLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const ORIGINAL_ENV = {
  api: process.env.EXPO_PUBLIC_API_BASE_URL,
  clerk: process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY,
};

function restoreEnv(): void {
  if (ORIGINAL_ENV.api === undefined) {
    delete process.env.EXPO_PUBLIC_API_BASE_URL;
  } else {
    process.env.EXPO_PUBLIC_API_BASE_URL = ORIGINAL_ENV.api;
  }
  if (ORIGINAL_ENV.clerk === undefined) {
    delete process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY;
  } else {
    process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY = ORIGINAL_ENV.clerk;
  }
}

async function renderClerkInner(): Promise<ClerkAuthState> {
  const { ClerkAuthHost } = await import("@/infrastructure/auth/clerkAuthProvider");
  let captured: ClerkAuthState | null = null;
  const hostElement = ClerkAuthHost({
    render: (state) => {
      captured = state;
      return null;
    },
  }) as { props: { children: { type: (props: unknown) => unknown; props: unknown } } } | null;
  if (!hostElement) {
    throw new Error("ClerkAuthHost returned null");
  }
  hookRuntime.stateIdx = 0;
  hookRuntime.refIdx = 0;
  hookRuntime.effectIdx = 0;
  const inner = hostElement.props.children;
  inner.type(inner.props);
  flushEffects();
  if (!captured) {
    throw new Error("render callback was not invoked");
  }
  return captured;
}

describe("ClerkAuthHost / ClerkAuthInner", () => {
  beforeEach(() => {
    resetHooks();
    setApiTokenProvider(null);
    clerkAuthMock.isLoaded = true;
    clerkAuthMock.isSignedIn = false;
    clerkAuthMock.userId = null;
    clerkAuthMock.getToken = vi.fn<(_opts?: { template?: string }) => Promise<string | null>>();
    clerkAuthMock.signOut.mockReset().mockResolvedValue(undefined);
    fetchMeMock.mockReset().mockResolvedValue({
      id: "11111111-1111-4111-8111-111111111111",
      authProvider: "clerk",
      authSubject: "user_123",
      displayName: "テスト",
      friendCode: "TEST1234",
      avatarUrl: null,
      createdAt: "2026-12-27T00:00:00Z",
    });
    process.env.EXPO_PUBLIC_API_BASE_URL = "https://api.example.invalid";
    process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY = "pk_test_example";
  });

  afterEach(() => {
    unmountHooks();
    setApiTokenProvider(null);
    restoreEnv();
  });

  it("exposes supportsDataApi: true and registers/unregisters Clerk token provider across lifecycle", async () => {
    clerkAuthMock.getToken.mockResolvedValue("clerk-session-jwt");

    const signedOutState = await renderClerkInner();
    expect(signedOutState.supportsDataApi).toBe(true);
    await expect(getApiToken()).resolves.toBeNull();

    clerkAuthMock.isSignedIn = true;
    clerkAuthMock.userId = "user_123";
    const signedInState = await renderClerkInner();
    expect(signedInState.supportsDataApi).toBe(true);

    await expect(getApiToken()).resolves.toBe("clerk-session-jwt");
    expect(clerkAuthMock.getToken).toHaveBeenCalledWith({ template: CLERK_JWT_TEMPLATE });

    await signedInState.signOut();
    expect(clerkAuthMock.signOut).toHaveBeenCalledTimes(1);
    await expect(getApiToken()).resolves.toBeNull();

    clerkAuthMock.isSignedIn = false;
    clerkAuthMock.userId = null;
    await renderClerkInner();
    await expect(getApiToken()).resolves.toBeNull();
  });

  it("clears token provider on unmount and preserves provider when signOut fails", async () => {
    clerkAuthMock.isSignedIn = true;
    clerkAuthMock.userId = "user_123";
    clerkAuthMock.getToken.mockResolvedValue("clerk-session-jwt");
    clerkAuthMock.signOut.mockRejectedValueOnce(new Error("sign out failed"));

    const state = await renderClerkInner();
    await expect(getApiToken()).resolves.toBe("clerk-session-jwt");

    await state.signOut();
    await expect(getApiToken()).resolves.toBe("clerk-session-jwt");

    unmountHooks();
    await expect(getApiToken()).resolves.toBeNull();
  });

  it("handles isLoaded transition, masks previous user on account switch, and uses latest getToken ref", async () => {
    clerkAuthMock.isLoaded = false;
    clerkAuthMock.isSignedIn = true;
    clerkAuthMock.userId = "user_A";
    clerkAuthMock.getToken.mockResolvedValue("token-A");

    const loadingState = await renderClerkInner();
    expect(loadingState.loading).toBe(true);
    expect(loadingState.user).toBeNull();
    await expect(getApiToken()).resolves.toBeNull();

    clerkAuthMock.isLoaded = true;
    await renderClerkInner();
    await Promise.resolve();
    await Promise.resolve();

    const userAState = await renderClerkInner();
    expect(userAState.user?.authSubject).toBe("user_123");
    await expect(getApiToken()).resolves.toBe("token-A");

    const rotatedGetToken = vi
      .fn<(_opts?: { template?: string }) => Promise<string | null>>()
      .mockResolvedValue("token-A-rotated");
    clerkAuthMock.getToken = rotatedGetToken;
    await renderClerkInner();
    await expect(getApiToken()).resolves.toBe("token-A-rotated");

    clerkAuthMock.userId = "user_B";
    rotatedGetToken.mockResolvedValue("token-B");
    const switchingState = await renderClerkInner();
    expect(switchingState.user).toBeNull();
    await expect(getApiToken()).resolves.toBe("token-B");
  });
});
