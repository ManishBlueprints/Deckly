import { createClient } from "@supabase/supabase-js";
import { CloudConvertError } from "../_shared/cloudconvert.ts";
import { cleanupJob } from "./cleanup.ts";

const job: Parameters<typeof cleanupJob>[1] = {
  id: "job", deck_id: "deck", user_id: "owner", operation: "office_publish",
  status: "completed", source_content_revision: "revision", source_path: "source",
  previous_file_url: "retired", previous_thumbnail_url: null,
  previous_watermarked_file_path: null, provider_job_id: "provider",
  cleanup_after: "2026-01-01T00:00:00Z",
};

const io = {
  deleteObject: async () => {},
  deleteProcessingPrefix: async () => {},
  findCloudConvertJobsByTag: async () => [],
  deleteCloudConvertJob: async () => {},
};

function fixture(failTable = "") {
  const writes: URL[] = [];
  const admin = createClient("https://example.invalid", "test", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input, init) => {
        const url = new URL(String(input));
        if ((init as RequestInit)?.method === "PATCH") {
          writes.push(url);
          if (failTable && url.pathname.endsWith(failTable)) {
            return Response.json({ message: "write failed" }, { status: 400 });
          }
          return Response.json(url.pathname.endsWith("decks") ? [] : [{ id: job.id }]);
        }
        return Response.json([{ id: "deck", file_url: "source", status: "PENDING" }]);
      },
    },
  });
  return { admin, writes };
}

for (const operation of ["deleteObject", "deleteProcessingPrefix", "findCloudConvertJobsByTag", "deleteCloudConvertJob"]) {
  Deno.test(`failed ${operation} keeps cleanup scheduled`, async () => {
    const { admin, writes } = fixture();
    const current = operation === "findCloudConvertJobsByTag" ? { ...job, status: "superseded", source_path: "old" } : job;
    const failure = new Error("timeout");
    try {
      await cleanupJob(admin, current, { ...io, [operation]: async () => { throw failure; } });
      throw new Error("failure was ignored");
    } catch (error) {
      if (error !== failure || writes.length) throw error;
    }
  });
}

for (const table of ["decks", "document_processing_jobs"]) {
  Deno.test(`failed ${table} update is reported`, async () => {
    const { admin, writes } = fixture(table);
    try {
      await cleanupJob(admin, { ...job, status: "failed" }, io);
      throw new Error("database failure was ignored");
    } catch (error) {
      if ((error as Error).message !== "write failed" || !writes.at(-1)?.pathname.endsWith(table)) throw error;
    }
  });
}

Deno.test("changed draft is guarded and absent provider job is safe to retry", async () => {
  const { admin, writes } = fixture();
  const done = await cleanupJob(admin, { ...job, status: "failed" }, {
    ...io, deleteCloudConvertJob: async () => { throw new CloudConvertError("gone", 404); },
  });
  if (!done || writes.length !== 2 ||
    writes[0].searchParams.get("content_revision") !== "eq.revision" ||
    writes[0].searchParams.get("file_url") !== "eq.source" ||
    writes[1].searchParams.get("cleanup_after") !== "eq." + job.cleanup_after) {
    throw new Error("Missing conditional write");
  }
});
