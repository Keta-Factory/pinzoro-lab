export type ApiTokenProvider = () => Promise<string | null>;

let currentTokenProvider: ApiTokenProvider | null = null;

export function setApiTokenProvider(provider: ApiTokenProvider | null): () => void {
  currentTokenProvider = provider;
  if (!provider) {
    return () => undefined;
  }
  return () => {
    if (currentTokenProvider === provider) {
      currentTokenProvider = null;
    }
  };
}

export async function getApiToken(): Promise<string | null> {
  const provider = currentTokenProvider;
  if (!provider) {
    return null;
  }
  const token = await provider();
  if (currentTokenProvider !== provider) {
    return null;
  }
  const trimmed = token?.trim();
  return trimmed ? trimmed : null;
}
