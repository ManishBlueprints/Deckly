BEGIN;

ALTER TABLE public.ai_summary_cache ADD COLUMN generated_by uuid;

-- Keep quota records even when the corresponding summary is evicted or deleted.
CREATE TABLE public.ai_signed_in_summary_usage (
    cache_id uuid NOT NULL,
    consumed_at timestamptz NOT NULL,
    user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    PRIMARY KEY (cache_id, consumed_at)
);

CREATE INDEX idx_ai_signed_in_summary_usage_user_recent
    ON public.ai_signed_in_summary_usage (user_id, consumed_at DESC);

ALTER TABLE public.ai_signed_in_summary_usage ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.ai_signed_in_summary_usage FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.ai_signed_in_summary_usage TO service_role;

CREATE FUNCTION public.record_signed_in_ai_summary_usage()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    INSERT INTO public.ai_signed_in_summary_usage (cache_id, consumed_at, user_id)
    VALUES (NEW.id, NEW.generated_at, NEW.generated_by)
    ON CONFLICT (cache_id, consumed_at) DO NOTHING;
    RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.record_signed_in_ai_summary_usage() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_signed_in_ai_summary_usage() TO service_role;

CREATE TRIGGER record_signed_in_ai_summary_usage
    AFTER INSERT OR UPDATE OF generated_by ON public.ai_summary_cache
    FOR EACH ROW
    WHEN (NEW.status = 'ready' AND NEW.generated_at IS NOT NULL AND NEW.generated_by IS NOT NULL)
    EXECUTE FUNCTION public.record_signed_in_ai_summary_usage();

COMMIT;
