import { describe, expect, it, vi } from "vitest";
import { FREE_MODEL_ROUTER, withFreeModelFallback } from "../../supabase/functions/ai-summary/modelFallback.ts";

const primary = "nvidia/nemotron-3.5-super-vl:free";
const providerError = (provider_status: number | null) => Object.assign(new Error("Provider error"), { provider_status });

describe("document AI model fallback", () => {
  it("uses only the primary model if it succeeds", async () => {
    const complete = vi.fn().mockResolvedValue("primary result");
    await expect(withFreeModelFallback(primary, complete)).resolves.toBe("primary result");
    expect(complete.mock.calls).toEqual([[primary, false]]);
  });

  it.each([404, 408, 409, 429, 502, null])("uses the free router once after an availability failure (%s)", async status => {
    const complete = vi.fn().mockRejectedValueOnce(providerError(status)).mockResolvedValueOnce("fallback result");
    await expect(withFreeModelFallback(primary, complete)).resolves.toBe("fallback result");
    expect(complete.mock.calls).toEqual([[primary, false], [FREE_MODEL_ROUTER, true]]);
  });

  it.each([400, 401, 403])("propagates invalid or denied requests without switching models (%s)", async status => {
    const error = providerError(status);
    const complete = vi.fn().mockRejectedValue(error);
    await expect(withFreeModelFallback(primary, complete)).rejects.toBe(error);
    expect(complete).toHaveBeenCalledOnce();
  });

  it("propagates configuration errors before any fallback", async () => {
    const error = new Error("Missing key");
    const complete = vi.fn().mockRejectedValue(error);
    await expect(withFreeModelFallback(primary, complete)).rejects.toBe(error);
    expect(complete).toHaveBeenCalledOnce();
  });

  it("stops after the free router fails", async () => {
    const error = providerError(502);
    const complete = vi.fn().mockRejectedValueOnce(providerError(404)).mockRejectedValueOnce(error);
    await expect(withFreeModelFallback(primary, complete)).rejects.toBe(error);
    expect(complete).toHaveBeenCalledTimes(2);
  });
});
