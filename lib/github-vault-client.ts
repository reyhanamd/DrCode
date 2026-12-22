const STORAGE_KEY = 'drcode_gh_vault_v1';

export const VAULT_HEADER_NAME = 'x-drcode-gh-vault';

export function getClientVaultToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw && raw.trim().length > 20 ? raw.trim() : null;
  } catch {
    return null;
  }
}

export function setClientVaultToken(token: string | null | undefined): void {
  if (typeof window === 'undefined') return;
  try {
    if (token && token.trim().length > 20) {
      window.localStorage.setItem(STORAGE_KEY, token.trim());
    }
  } catch {
    // ignore storage quota or privacy restrictions
  }
}

export function clearClientVaultToken(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore storage restrictions
  }
}

export function getVaultHeaders(): Record<string, string> {
  const token = getClientVaultToken();
  return token ? { [VAULT_HEADER_NAME]: token } : {};
}
