export const FREE_MODEL_ROUTER = "openrouter/free";

export async function withFreeModelFallback<T>(
  primaryModel: string,
  complete: (model: string, isFallback: boolean) => Promise<T>,
): Promise<T> {
  try {
    return await complete(primaryModel, false);
  } catch (error) {
    if (primaryModel === FREE_MODEL_ROUTER || !error || typeof error !== "object" || !("provider_status" in error)) {
      throw error;
    }
    const status = error.provider_status;
    const modelUnavailable = status === null || status === 404 || status === 408 ||
      status === 409 || status === 429 || (typeof status === "number" && status >= 500);
    if (!modelUnavailable) throw error;
    return complete(FREE_MODEL_ROUTER, true);
  }
}
