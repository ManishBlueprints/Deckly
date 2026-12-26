import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

// Intentionally no remote connection option. Two sessions need committed fixtures.
function sql(input) {
  return new Promise((resolve, reject) => {
    const child = spawn("docker", ["exec", "-i", "supabase_db_pitch-level29",
      "psql", "-XqAt", "-U", "postgres", "-v", "ON_ERROR_STOP=1"]);
    let out = "", err = "";
    child.stdout.on("data", data => { out += data; });
    child.stderr.on("data", data => { err += data; });
    child.on("error", reject);
    child.on("close", code => code === 0 ? resolve(out.trim()) : reject(new Error(err)));
    child.stdin.end("SET statement_timeout = '20s'; SET timezone = 'UTC';\n" + input);
  });
}

const [owner, deck, other, room] = Array.from({ length: 4 }, () => randomUUID());
const email = `db-test-${owner}@example.invalid`;
await sql(readFileSync("supabase/bootstrap/verify.sql", "utf8"));
await sql(readFileSync("supabase/tests/premium_access.sql", "utf8"));
await sql(`
  BEGIN;
  INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES ('${owner}','${email}','{}');
  INSERT INTO decks(id,user_id,title,slug) VALUES
    ('${deck}','${owner}','Test','t-${deck}'), ('${other}','${owner}','Other','t-${other}');
  INSERT INTO data_rooms(id,user_id,name,slug) VALUES ('${room}','${owner}','Test','r-${room}');
  INSERT INTO data_room_documents(data_room_id,deck_id,display_order)
    VALUES ('${room}','${deck}',0), ('${room}','${other}',1);
  COMMIT;`);

try {
  await sql(`
    BEGIN;
    INSERT INTO public.admin_emails(email) VALUES ('${email}');
    SET LOCAL ROLE authenticated;
    SET LOCAL request.jwt.claim.sub = '${owner}';
    DO $$
    DECLARE recipients uuid[];
    BEGIN
      FOR recipients IN SELECT * FROM (VALUES (NULL::uuid[]), ('{}'::uuid[])) AS cases(ids) LOOP
        BEGIN
          PERFORM create_admin_broadcast(recipients, 'Test', 'Test');
          RAISE EXCEPTION 'Accepted missing broadcast recipients';
        EXCEPTION WHEN raise_exception THEN
          IF SQLERRM <> 'p_user_ids must contain at least one user' THEN RAISE; END IF;
        END;
      END LOOP;
      IF create_admin_broadcast(ARRAY[auth.uid(), auth.uid()], 'Test', 'Test') IS DISTINCT FROM 1
        THEN RAISE EXCEPTION 'Expected one broadcast per distinct recipient'; END IF;
    END $$;
    ROLLBACK;`);

  const write = (page) => `SELECT record_deck_visit('${deck}',${page},5,'parallel',null,'${room}');`;
  // Hold the first transaction open while other sessions try the same and a different slide.
  const sessions = await Promise.allSettled([
    sql(`BEGIN; ${write(1)} SELECT pg_sleep(0.5); COMMIT;`),
    sql(`BEGIN; SELECT pg_sleep(0.1); ${write(1)} COMMIT;`),
    sql(`BEGIN; SELECT pg_sleep(0.1); ${write(2)} COMMIT;`),
  ]);
  for (const session of sessions) if (session.status === "rejected") throw session.reason;
  assert.equal(await sql(`
    SELECT unique_visitors FROM decks WHERE id='${deck}';
    SELECT count(*),sum(time_spent)::int FROM deck_page_views WHERE deck_id='${deck}';
    SELECT sum(total_views),sum(total_time_seconds) FROM deck_stats WHERE deck_id='${deck}';`),
    "1\n2|15\n2|15");

  await sql(`
    BEGIN;
    SELECT record_deck_visit('${other}',1,10.4,'fraction',null,'${room}');
    SELECT record_deck_visit('${other}',2,10.4,'fraction',null,'${room}');
    SET LOCAL request.jwt.claim.sub = '${owner}';
    DO $$
    DECLARE
      original uuid := gen_random_uuid();
      next_id uuid := gen_random_uuid();
      old_path text := '${owner}/processing/' || original || '/source.docx';
      retry public.document_processing_jobs;
    BEGIN
      IF get_user_total_stats('${other}')->>'totalTimeSeconds' IS DISTINCT FROM '20'
        OR (SELECT item->>'totalTimeSeconds'
            FROM jsonb_array_elements(get_data_room_analytics_bundle('${room}',null)->'documentStats') item
            WHERE item->>'deckId' = '${other}') IS DISTINCT FROM '20'
        THEN RAISE EXCEPTION 'Fractional durations disagree'; END IF;

      UPDATE document_processing_settings SET submissions_enabled=true, daily_credit_cap=100000 WHERE singleton;
      UPDATE decks SET status='PENDING', file_type='docx', file_url=old_path WHERE id='${other}';
      INSERT INTO document_processing_jobs
        (id,deck_id,user_id,operation,status,source_path,source_file_type,source_content_revision,
         updated_at,created_at,cleanup_after)
      SELECT original,id,user_id,'office_publish','failed',old_path,'docx',content_revision,
        now()-interval '7 days',now()-interval '7 days',now() FROM decks WHERE id='${other}';
      retry := retry_document_processing_job('${owner}',original,next_id);
      -- Simulate a cleanup worker that had already read the original source.
      UPDATE decks SET status='DELETED' WHERE id='${other}' AND status='PENDING'
        AND file_url=old_path AND content_revision=retry.source_content_revision;
      IF FOUND OR NOT EXISTS (SELECT FROM decks WHERE id='${other}' AND status='PENDING'
        AND file_url=retry.source_path AND content_revision=retry.source_content_revision)
        THEN RAISE EXCEPTION 'Original cleanup retired the retry'; END IF;
    END $$;
    ROLLBACK;`);

  await sql(`
    BEGIN;
    SELECT record_deck_visit('${other}',1,10,'midnight',null,'${room}');
    UPDATE deck_page_views SET viewed_at=current_date-interval '1 minute' WHERE deck_id='${other}';
    SELECT record_deck_visit('${other}',1,12,'midnight',null,'${room}');
    DO $$ BEGIN
      IF (SELECT count(*) FROM interest_signal_email_events WHERE deck_id='${other}' AND signal_label='Revisited') <> 1
        THEN RAISE EXCEPTION 'Expected one Revisited signal'; END IF;
    END $$;
    SELECT record_deck_visit('${deck}',1,1,'test-' || n,null,'${room}') FROM generate_series(1,51) n;
    SET LOCAL ROLE authenticated;
    SET LOCAL request.jwt.claim.sub = '${owner}';
    SELECT reorder_data_room_documents('${room}',ARRAY['${other}','${deck}']::uuid[]);
    DO $$
    DECLARE first_page jsonb; second_page jsonb;
    BEGIN
      IF (SELECT deck_id FROM data_room_documents WHERE data_room_id='${room}' AND display_order=0)
        IS DISTINCT FROM '${other}'::uuid THEN RAISE EXCEPTION 'Order mismatch'; END IF;
      IF (SELECT array_agg(time_spent ORDER BY metric_date) FROM get_user_daily_metrics('${other}',2))
        IS DISTINCT FROM ARRAY[10,12]::bigint[] THEN RAISE EXCEPTION 'Daily attribution mismatch'; END IF;
      IF get_user_total_stats('${other}')->>'totalTimeSeconds' IS DISTINCT FROM '22'
        THEN RAISE EXCEPTION 'Total mismatch'; END IF;
      IF (SELECT count(*) FROM get_deck_list_analytics(ARRAY['${other}','${deck}']::uuid[])) <> 2
        THEN RAISE EXCEPTION 'Deck list mismatch'; END IF;
      first_page := get_data_room_analytics_bundle('${room}',null);
      second_page := get_data_room_analytics_bundle('${room}',first_page->>'nextVisitorCursor');
      IF first_page #>> '{analytics,totalVisitors}' IS DISTINCT FROM '53'
        OR jsonb_array_length(first_page->'visitorMetrics') IS DISTINCT FROM 50
        OR jsonb_array_length(second_page->'visitorMetrics') IS DISTINCT FROM 3
        OR second_page->>'nextVisitorCursor' IS NOT NULL
        OR (SELECT count(DISTINCT item->>'visitorId')
            FROM jsonb_array_elements((first_page->'visitorMetrics') || (second_page->'visitorMetrics')) item) <> 53
        THEN RAISE EXCEPTION 'Visitor pagination mismatch'; END IF;
    END $$;
    ROLLBACK;`);
  console.log("Passed bootstrap, concurrent visits, duration rounding, Office retry, midnight, signals, reorder and paged RPCs.");
} finally {
  assert.equal(await sql(`DELETE FROM auth.users WHERE id='${owner}' AND email='${email}' RETURNING id;`), owner);
}
