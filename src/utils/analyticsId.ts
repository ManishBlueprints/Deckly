// Correlation only. Analytics must also work on HTTP development hosts.
export function analyticsId(): string {
  try {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  } catch {
    // A restricted browser may expose the method but reject calls.
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
