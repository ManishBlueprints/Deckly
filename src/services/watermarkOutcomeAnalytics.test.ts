import { beforeEach, describe, expect, it, vi } from "vitest";
// Load the Edge module at runtime: its Deno dependencies are mocked for Vitest.
const modulePath = "../../supabase/functions/_shared/watermark-analytics.ts";
const { captureWatermarkOutcome } = await import(modulePath);
const mocks = vi.hoisted(() => ({ capture: vi.fn() }));
vi.mock("../../supabase/functions/_shared/posthog.ts", () => ({ capturePostHogEvent: mocks.capture }));
const job = { id: "job-1", user_id: "owner", deck_id: "deck-1", operation: "watermark_publish" as const, requested_watermark_enabled: true, requested_watermark_text: "private@example.com", source_path: "secret/path.pdf" };
beforeEach(() => { vi.clearAllMocks(); mocks.capture.mockResolvedValue(undefined); });
describe("authoritative watermark outcomes", () => {
  it("uses a safe allowlist and stable per-job outcome IDs", async () => {
    await captureWatermarkOutcome(job, "ready");
    await captureWatermarkOutcome(job, "ready");
    expect(mocks.capture.mock.calls[0]).toEqual(mocks.capture.mock.calls[1]);
    expect(mocks.capture).toHaveBeenCalledWith("watermark_processing_ready", "owner", {
      workspace_id: "owner", source_surface: "document_editor", deck_id: "deck-1", job_id: "job-1", file_type: "pdf", conversion_mode: "async", failure_code: undefined, $insert_id: "watermark-job:job-1:ready",
    });
    expect(JSON.stringify(mocks.capture.mock.calls)).not.toMatch(/private@|secret/);
  });
  it("covers Office watermarks but excludes ordinary conversions", async () => {
    await captureWatermarkOutcome({ ...job, operation: "office_publish", requested_watermark_enabled: false }, "ready");
    expect(mocks.capture).not.toHaveBeenCalled();
    await captureWatermarkOutcome({ ...job, operation: "office_publish" }, "ready");
    expect(mocks.capture).toHaveBeenCalledWith("watermark_processing_ready", "owner", expect.objectContaining({ file_type: "office" }));
  });
  it("distinguishes a failed attempt from a successful retry", async () => {
    await captureWatermarkOutcome(job, "failed", "deadline_exceeded");
    await captureWatermarkOutcome({ ...job, id: "job-2" }, "ready");
    expect(mocks.capture.mock.calls[0][2]).toMatchObject({ failure_code: "deadline_exceeded", $insert_id: "watermark-job:job-1:failed" });
    expect(mocks.capture.mock.calls[1][2]).toMatchObject({ $insert_id: "watermark-job:job-2:ready" });
  });
  it("does not propagate analytics delivery failures", async () => {
    mocks.capture.mockRejectedValue(new Error("secret provider response"));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(captureWatermarkOutcome(job, "ready")).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledWith("PostHog watermark outcome capture failed", { jobId: "job-1" });
    log.mockRestore();
  });
});
