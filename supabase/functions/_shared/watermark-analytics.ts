import { capturePostHogEvent } from "./posthog.ts";

type WatermarkJob = {
  id: string;
  user_id: string;
  deck_id: string;
  operation: "office_publish" | "watermark_publish";
  requested_watermark_enabled: boolean;
};

export type WatermarkFailureCode =
  | "submission_failed"
  | "submission_not_found"
  | "provider_failed"
  | "provider_error"
  | "provider_cancelled"
  | "validation_or_publish_failed"
  | "deadline_exceeded";

// Call only after a confirmed DB transition/publication. Select fields explicitly:
// job rows contain watermark text, filenames and storage paths.
export async function captureWatermarkOutcome(
  job: WatermarkJob,
  outcome: "ready" | "failed",
  failureCode?: WatermarkFailureCode,
): Promise<void> {
  if (job.operation !== "watermark_publish" && !job.requested_watermark_enabled) return;
  try {
    await capturePostHogEvent(`watermark_processing_${outcome}`, job.user_id, {
      workspace_id: job.user_id,
      source_surface: "document_editor",
      deck_id: job.deck_id,
      job_id: job.id,
      file_type: job.operation === "office_publish" ? "office" : "pdf",
      conversion_mode: "async",
      failure_code: outcome === "failed" ? failureCode : undefined,
      "$insert_id": `watermark-job:${job.id}:${outcome}`,
    });
  } catch {
    // Analytics must not roll back publication or fail a provider acknowledgement.
    console.error("PostHog watermark outcome capture failed", { jobId: job.id });
  }
}
