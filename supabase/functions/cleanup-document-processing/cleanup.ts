import { createClient } from "@supabase/supabase-js";
import { CloudConvertError, deleteCloudConvertJob, findCloudConvertJobsByTag } from "../_shared/cloudconvert.ts";
import { deleteObject, deleteObjects, listAllObjects } from "../_shared/r2.ts";
import { timingSafeEqual } from "../_shared/billing.ts";

const BATCH_SIZE = 50;

type Job = {
  id: string;
  deck_id: string;
  user_id: string;
  operation: "office_publish" | "watermark_publish";
  status: string;
  cleanup_after: string;
  source_content_revision: string;
  source_path: string | null;
  previous_file_url: string | null;
  previous_thumbnail_url: string | null;
  previous_watermarked_file_path: string | null;
  provider_job_id: string | null;
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function adminClient() {
  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const key = Deno.env.get("PROJECT_SECRET_KEY") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!url || !key) throw new Error("Missing Supabase server configuration");
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });
}

function isStorageKey(value: string | null): value is string {
  return !!value && !/^https?:\/\//i.test(value);
}

const storage = { deleteObject, listAllObjects, deleteObjects, findCloudConvertJobsByTag, deleteCloudConvertJob };

async function deleteProcessingPrefix(job: Job, liveSource: string | null, io: typeof storage) {
  const prefix = `${job.user_id}/processing/${job.id}/`;
  const objects = await io.listAllObjects("decks", prefix);
  await io.deleteObjects("decks", objects.map((object) => object.name)
    .filter((path) => path.startsWith(prefix) && path !== liveSource));
}

export async function cleanupJob(admin: ReturnType<typeof adminClient>, job: Job, io = storage) {
  const { data: deck, error: deckError } = await admin.from("decks")
    .select("id, status, file_url, thumbnail_url, watermarked_file_path")
    .eq("id", job.deck_id).maybeSingle();
  if (deckError) throw deckError;

  if (job.status === "completed" && deck) {
    // Old replacement artifacts are deleted only after the new bundle is
    // published and confirmed as the live source.
    const candidates = [
      [job.previous_file_url, deck.file_url],
      [job.previous_thumbnail_url, deck.thumbnail_url],
      [job.previous_watermarked_file_path, deck.watermarked_file_path],
    ] as const;
    for (const [oldPath, currentPath] of candidates) {
      if (isStorageKey(oldPath) && oldPath !== currentPath) {
        await io.deleteObject("decks", oldPath);
      }
    }
  }

  let liveSource = deck?.status === "PENDING" ? deck.file_url : null;
  if (job.status !== "completed" && deck?.status === "PENDING" && deck.file_url === job.source_path) {
    // A new failed draft is owner-visible and retryable for seven days. Once
    // its retention window ends, make it non-counting/non-shareable.
    if (!job.source_path) throw new Error("Missing draft source path");
    const { error, data } = await admin.from("decks").update({ status: "DELETED" })
      .eq("id", job.deck_id).eq("status", "PENDING")
      .eq("content_revision", job.source_content_revision)
      .eq("file_url", job.source_path).select("id").maybeSingle();
    if (error) throw error;
    liveSource = null;
    if (!data) {
      // A newer revision can still reference the same staging object.
      const { data: current, error: readError } = await admin.from("decks")
        .select("status, file_url").eq("id", job.deck_id).maybeSingle();
      if (readError) throw readError;
      if (current && current.status !== "DELETED") liveSource = current.file_url;
    }
  }

  await deleteProcessingPrefix(job, liveSource, io);
  const providerJobIds = new Set<string>();
  if (job.provider_job_id) providerJobIds.add(job.provider_job_id);
  if (job.status === "superseded") {
    const taggedJobs = await io.findCloudConvertJobsByTag(`deckly-processing:${job.id}`);
    taggedJobs.forEach((providerJob) => providerJobIds.add(providerJob.id));
  }
  for (const id of providerJobIds) {
    try {
      await io.deleteCloudConvertJob(id);
    } catch (error) {
      if (!(error instanceof CloudConvertError && error.status === 404)) throw error;
    }
  }
  const { data, error } = await admin.from("document_processing_jobs")
    .update({ cleanup_after: null })
    .eq("id", job.id).eq("cleanup_after", job.cleanup_after).eq("status", job.status)
    .select("id").maybeSingle();
  if (error) throw error;
  return Boolean(data);
}

export async function handleCleanup(req: Request) {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const expectedSecret = Deno.env.get("CRON_SECRET")?.trim() ?? "";
  const suppliedSecret = req.headers.get("x-cron-secret")?.trim() ?? "";
  if (!expectedSecret || !suppliedSecret || !timingSafeEqual(suppliedSecret, expectedSecret)) {
    return json({ error: "Unauthorized" }, 401);
  }
  try {
    const admin = adminClient();
    const { data, error } = await admin.from("document_processing_jobs")
      .select("*")
      .in("status", ["completed", "failed", "cancelled", "superseded", "timed_out"])
      .not("cleanup_after", "is", null)
      .lte("cleanup_after", new Date().toISOString())
      .order("cleanup_after", { ascending: true })
      .limit(BATCH_SIZE);
    if (error) throw error;
    let cleaned = 0;
    let failed = 0;
    let skipped = 0;
    for (const job of (data ?? []) as Job[]) {
      try {
        if (await cleanupJob(admin, job)) cleaned += 1;
        else skipped += 1;
      } catch (error) {
        failed += 1;
        // Move failures behind other due work so a full batch cannot starve the queue.
        const { error: retryError } = await admin.from("document_processing_jobs")
          .update({ cleanup_after: new Date(Date.now() + 60 * 60 * 1000).toISOString() })
          .eq("id", job.id).eq("cleanup_after", job.cleanup_after).eq("status", job.status);
        if (retryError) console.error("Cleanup reschedule failed", { jobId: job.id, message: retryError.message });
        console.error("Document processing cleanup failed", {
          jobId: job.id,
          message: error instanceof Error ? error.message : "Unknown error",
        });
      }
    }
    return json({
      cleaned, failed, skipped,
      has_more: (data?.length ?? 0) === BATCH_SIZE,
    });
  } catch (error) {
    console.error("Document processing cleanup failed", {
      message: error instanceof Error ? error.message : "Unknown error",
    });
    return json({ error: "Document processing cleanup failed" }, 500);
  }
}
