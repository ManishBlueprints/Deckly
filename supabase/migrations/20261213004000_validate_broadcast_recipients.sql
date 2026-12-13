CREATE OR REPLACE FUNCTION public.create_admin_broadcast(
  p_user_ids UUID[],
  p_title TEXT,
  p_message TEXT,
  p_metadata JSONB DEFAULT '{}'::JSONB
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_count INTEGER := 0;
BEGIN
  IF NOT public.is_admin(auth.uid()) THEN
    RAISE EXCEPTION 'Permission denied: admin role required';
  END IF;
  IF p_user_ids IS NULL OR cardinality(p_user_ids) = 0 THEN
    RAISE EXCEPTION 'p_user_ids must contain at least one user';
  END IF;

  INSERT INTO public.notifications (user_id, type, title, message, metadata)
  SELECT DISTINCT recipient.user_id,
         'admin_message',
         p_title,
         p_message,
         COALESCE(p_metadata, '{}'::JSONB)
  FROM unnest(p_user_ids) AS recipient(user_id);

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;
