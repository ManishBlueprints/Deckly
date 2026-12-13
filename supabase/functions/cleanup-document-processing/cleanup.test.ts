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
  deleteObject: () => Promise.resolve(),
  listAllObjects: () => Promise.resolve([]),
  deleteObjects: () => Promise.resolve(),
  findCloudConvertJobsByTag: () => Promise.resolve([]),
  deleteCloudConvertJob: () => Promise.resolve(),
};

function fixture(failTable = "", source = "source", currentSource = source) {
  const writes: URL[] = [];
  const admin = createClient("https://example.invalid", "test", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (input, init) => {
        const url = new URL(String(input));
        if ((init as RequestInit)?.method === "PATCH") {
          writes.push(url);
          if (failTable && url.pathname.endsWith(failTable)) {
            return Promise.resolve(Response.json({ message: "write failed" }, { status: 400 }));
          }
          return Promise.resolve(Response.json(url.pathname.endsWith("decks") ? [] : [{ id: job.id }]));
        }
        const changed = writes.length > 0;
        return Promise.resolve(Response.json([{ id: "deck", file_url: changed ? currentSource : source,
          content_revision: changed ? "r2" : "r1", status: "PENDING" }]));
      },
    },
  });
  return { admin, writes };
}

for (const moved of [false, true]) {
  Deno.test(`failed r1 cleanup after pending r2 ${moved ? "moves" : "retains"} its source`, async () => {
    const source = "owner/processing/job/source.docx";
    const scratch = "owner/processing/job/output.pdf";
    const { admin } = fixture("", source, moved ? "owner/processing/retry/source.docx" : source);
    const deleted: string[] = [];
    await cleanupJob(admin, { ...job, status: "failed", source_path: source, source_content_revision: "r1" }, {
      ...io,
      listAllObjects: () => Promise.resolve([source, scratch].map(name => ({
        name, created_at: null, updated_at: null, metadata: null,
      }))),
      deleteObjects: (_, paths) => {
        deleted.push(...paths);
        return Promise.resolve();
      },
    });
    if (!deleted.includes(scratch) || deleted.includes(source) !== moved) throw new Error("Incorrect source cleanup");
  });
}

for (const operation of ["deleteObject", "deleteObjects", "findCloudConvertJobsByTag", "deleteCloudConvertJob"]) {
  Deno.test(`failed ${operation} keeps cleanup scheduled`, async () => {
    const { admin, writes } = fixture();
    const current = operation === "findCloudConvertJobsByTag" ? { ...job, status: "superseded", source_path: "old" } : job;
    const failure = new Error("timeout");
    try {
      await cleanupJob(admin, current, { ...io, [operation]: () => Promise.reject(failure) });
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
    ...io, deleteCloudConvertJob: () => Promise.reject(new CloudConvertError("gone", 404)),
  });
  if (!done || writes.length !== 2 ||
    writes[0].searchParams.get("content_revision") !== "eq.revision" ||
    writes[0].searchParams.get("file_url") !== "eq.source" ||
    writes[1].searchParams.get("cleanup_after") !== "eq." + job.cleanup_after) {
    throw new Error("Missing conditional write");
  }
});
