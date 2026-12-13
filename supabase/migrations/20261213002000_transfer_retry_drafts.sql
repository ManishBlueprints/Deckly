-- Move existing private drafts to the latest surviving attempt before cleanup runs.
WITH latest AS (
  SELECT DISTINCT ON (deck_id, source_content_revision)
    deck_id, source_content_revision, source_path, attempt_number, cleanup_after
  FROM public.document_processing_jobs
  WHERE operation = 'office_publish'
  ORDER BY deck_id, source_content_revision, attempt_number DESC, created_at DESC
)
UPDATE public.decks d SET file_url = latest.source_path
FROM latest
WHERE d.id = latest.deck_id AND d.status = 'PENDING'
  AND d.content_revision = latest.source_content_revision
  AND latest.attempt_number > 1 AND latest.cleanup_after IS NOT NULL
  AND latest.source_path IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM public.document_processing_jobs old
    WHERE old.deck_id = d.id AND old.source_content_revision = d.content_revision
      AND old.operation = 'office_publish' AND old.attempt_number < latest.attempt_number
      AND old.source_path = d.file_url
  );

CREATE OR REPLACE FUNCTION public.retry_document_processing_job(
  p_user_id UUID,
  p_job_id UUID,
  p_new_job_id UUID
)
RETURNS public.document_processing_jobs
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_original public.document_processing_jobs;
  v_deck public.decks;
  v_highest_attempt INTEGER;
  v_source_path TEXT;
  v_result public.document_processing_jobs;
BEGIN
  SELECT * INTO v_original
  FROM public.document_processing_jobs
  WHERE id = p_job_id
  FOR UPDATE;

  IF NOT FOUND OR v_original.user_id <> p_user_id THEN
    RAISE EXCEPTION 'Processing job not found';
  END IF;
  IF v_original.status NOT IN ('failed', 'cancelled', 'timed_out') THEN
    RAISE EXCEPTION 'This document cannot be retried';
  END IF;
  IF v_original.updated_at > NOW() - INTERVAL '1 minute' THEN
    RAISE EXCEPTION 'Wait one minute before retrying this document';
  END IF;
  IF v_original.source_path IS NULL OR v_original.source_file_type IS NULL THEN
    RAISE EXCEPTION 'The original upload has expired. Upload the document again.';
  END IF;

  -- Serialize retirement and retry. If cleanup won, do not queue an unpublishable job.
  SELECT * INTO v_deck FROM public.decks
  WHERE id = v_original.deck_id AND user_id = p_user_id FOR UPDATE;
  IF NOT FOUND OR v_deck.status = 'DELETED' THEN
    RAISE EXCEPTION 'The draft is no longer available';
  END IF;

  SELECT COALESCE(MAX(attempt_number), 0) INTO v_highest_attempt
  FROM public.document_processing_jobs
  WHERE deck_id = v_original.deck_id
    AND operation = v_original.operation
    AND source_content_revision = v_original.source_content_revision
    AND watermark_revision IS NOT DISTINCT FROM v_original.watermark_revision;
  IF v_highest_attempt >= 3 THEN
    RAISE EXCEPTION 'This document has reached the three-attempt limit.';
  END IF;

  PERFORM public.assert_document_processing_quota(p_user_id, v_original.reserved_credits);
  v_source_path := p_user_id::TEXT || '/processing/' || p_new_job_id::TEXT || '/source.' || v_original.source_file_type;

  INSERT INTO public.document_processing_jobs (
    id, deck_id, user_id, operation, status, source_path, source_filename,
    source_file_type, source_size_bytes, source_content_revision, watermark_revision,
    requested_watermark_enabled, requested_watermark_text, requested_deck_updates,
    previous_file_url, previous_thumbnail_url, previous_watermarked_file_path,
    reserved_bytes, reserved_credits, attempt_number, deadline_at, cleanup_after
  ) VALUES (
    p_new_job_id, v_original.deck_id, p_user_id, v_original.operation, 'queued', v_source_path, v_original.source_filename,
    v_original.source_file_type, v_original.source_size_bytes, v_original.source_content_revision, v_original.watermark_revision,
    v_original.requested_watermark_enabled, v_original.requested_watermark_text, v_original.requested_deck_updates,
    v_original.previous_file_url, v_original.previous_thumbnail_url, v_original.previous_watermarked_file_path,
    v_original.reserved_bytes, v_original.reserved_credits, v_highest_attempt + 1,
    NOW() + INTERVAL '60 minutes', NOW() + INTERVAL '7 days'
  )
  RETURNING * INTO v_result;

  IF v_original.operation = 'office_publish' AND v_deck.status = 'PENDING'
     AND v_deck.content_revision = v_original.source_content_revision THEN
    -- The retry worker already copied the upload. Only a private draft follows it.
    IF v_deck.file_url IS DISTINCT FROM v_original.source_path THEN
      RAISE EXCEPTION 'Only the current draft attempt can be retried';
    END IF;
    UPDATE public.decks SET file_url = v_source_path WHERE id = v_deck.id;
  ELSIF v_original.operation = 'watermark_publish' THEN
    UPDATE public.decks
    SET watermark_status = 'pending',
        watermark_error = NULL,
        watermark_updated_at = NOW()
    WHERE id = v_original.deck_id
      AND watermark_enabled
      AND watermark_revision IS NOT DISTINCT FROM v_original.watermark_revision
      AND content_revision IS NOT DISTINCT FROM v_original.source_content_revision;
  END IF;

  RETURN v_result;
END;
$$;
