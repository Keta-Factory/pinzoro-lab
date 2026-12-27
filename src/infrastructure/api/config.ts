export const CLERK_JWT_TEMPLATE = "pinzoro-api";

export function getApiBaseUrl(): string | null {
  const raw = process.env.EXPO_PUBLIC_API_BASE_URL?.trim();
  if (!raw) return null;
  return raw.replace(/\/+$/, "");
}

export function getClerkPublishableKey(): string | null {
  const raw = process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY?.trim();
  if (!raw) return null;
  return raw;
}

export function isAwsClerkConfigured(): boolean {
  return Boolean(getApiBaseUrl() && getClerkPublishableKey());
}
