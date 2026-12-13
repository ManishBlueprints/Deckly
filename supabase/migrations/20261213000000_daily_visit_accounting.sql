-- Serialize the first-visitor trigger and daily merge across slides and links.
CREATE OR REPLACE FUNCTION public.record_deck_visit(
    p_deck_id UUID,
    p_page_number INTEGER,
    p_time_spent NUMERIC,
    p_visitor_id TEXT,
    p_viewer_email TEXT DEFAULT NULL,
    p_data_room_id UUID DEFAULT NULL,
    p_country TEXT DEFAULT 'Unknown',
    p_city TEXT DEFAULT 'Unknown City',
    p_country_code TEXT DEFAULT NULL,
    p_deck_link_id UUID DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
SET timezone = 'UTC'
AS $$
DECLARE
    v_deck_owner_id UUID;
    v_recent_view_id UUID;
    v_is_unique BOOLEAN;
    v_previous_time NUMERIC := 0;
    v_increment INTEGER;
    v_email_count INTEGER;
BEGIN
    IF p_time_spent < 0 THEN p_time_spent := 0; END IF;
    p_time_spent := LEAST(p_time_spent, 3600);

    IF LENGTH(p_visitor_id) > 100 THEN
        p_visitor_id := LEFT(p_visitor_id, 100);
    END IF;

    -- The trigger counts lifetime visitors, so page and room must share the lock.
    PERFORM pg_advisory_xact_lock(hashtextextended(p_deck_id::text || ':' || p_visitor_id, 0));

    IF p_viewer_email IS NOT NULL THEN
        SELECT COUNT(DISTINCT viewer_email) INTO v_email_count
        FROM public.deck_page_views
        WHERE visitor_id = p_visitor_id AND deck_id = p_deck_id AND viewer_email IS NOT NULL;

        IF v_email_count >= 5 THEN
            p_viewer_email := NULL;
        END IF;
    END IF;

    IF p_data_room_id IS NOT NULL THEN
        IF NOT EXISTS (
            SELECT 1 FROM public.data_room_documents
            WHERE data_room_id = p_data_room_id AND deck_id = p_deck_id
        ) THEN
            p_data_room_id := NULL;
        END IF;
    END IF;

    IF p_deck_link_id IS NOT NULL THEN
        IF NOT EXISTS (
            SELECT 1 FROM public.deck_links
            WHERE id = p_deck_link_id AND deck_id = p_deck_id
        ) THEN
            p_deck_link_id := NULL;
        END IF;
    END IF;

    SELECT user_id INTO v_deck_owner_id FROM public.decks WHERE id = p_deck_id;
    IF NOT FOUND THEN RETURN; END IF;

    SELECT dpv.id, dpv.time_spent INTO v_recent_view_id, v_previous_time
    FROM public.deck_page_views dpv
    WHERE dpv.deck_id = p_deck_id
      AND dpv.page_number = p_page_number
      AND dpv.visitor_id = p_visitor_id
      AND dpv.data_room_id IS NOT DISTINCT FROM p_data_room_id
      AND dpv.deck_link_id IS NOT DISTINCT FROM p_deck_link_id
      AND dpv.viewed_at >= CURRENT_DATE
      AND dpv.viewed_at < CURRENT_DATE + 1
    ORDER BY dpv.viewed_at DESC, dpv.id
    LIMIT 1;

    v_is_unique := (v_recent_view_id IS NULL);

    -- Add the change in rounded total, including the same cap as the detail row.
    v_previous_time := COALESCE(v_previous_time, 0);
    v_increment := ROUND(LEAST(v_previous_time + p_time_spent, 86400)) - ROUND(v_previous_time);
    IF v_is_unique THEN
        INSERT INTO public.deck_page_views (
            deck_id, page_number, visitor_id, time_spent,
            viewer_email, data_room_id, country, city, country_code,
            deck_link_id
        )
        VALUES (
            p_deck_id, p_page_number, p_visitor_id, p_time_spent,
            p_viewer_email, p_data_room_id, p_country, p_city, p_country_code,
            p_deck_link_id
        );
    ELSE
        UPDATE public.deck_page_views
        SET time_spent = LEAST(time_spent + p_time_spent, 86400),
            viewed_at = NOW(),
            viewer_email = COALESCE(viewer_email, p_viewer_email),
            country = CASE WHEN country = 'Unknown' THEN p_country ELSE country END,
            city = CASE WHEN city = 'Unknown City' THEN p_city ELSE city END,
            country_code = COALESCE(country_code, p_country_code),
            deck_link_id = p_deck_link_id
        WHERE id = v_recent_view_id;
    END IF;

    INSERT INTO public.deck_stats (deck_id, page_number, user_id, data_room_id, total_views, total_time_seconds)
    VALUES (
        p_deck_id, p_page_number, v_deck_owner_id, p_data_room_id,
        CASE WHEN v_is_unique THEN 1 ELSE 0 END,
        v_increment
    )
    ON CONFLICT (deck_id, page_number, (COALESCE(data_room_id, '00000000-0000-0000-0000-000000000000'::uuid)))
    DO UPDATE SET
        total_views = deck_stats.total_views + (CASE WHEN v_is_unique THEN 1 ELSE 0 END),
        total_time_seconds = deck_stats.total_time_seconds + v_increment,
        updated_at = NOW(),
        user_id = COALESCE(deck_stats.user_id, EXCLUDED.user_id);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.record_deck_visit(UUID, INTEGER, NUMERIC, TEXT, TEXT, UUID, TEXT, TEXT, TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_deck_visit(UUID, INTEGER, NUMERIC, TEXT, TEXT, UUID, TEXT, TEXT, TEXT, UUID) TO anon, authenticated;

-- Keep these readers and the signal trigger on the same reporting calendar.
ALTER FUNCTION public.get_user_daily_metrics(uuid, integer) SET timezone = 'UTC';
ALTER FUNCTION public.queue_interest_signal_email() SET timezone = 'UTC';
ALTER FUNCTION public.get_data_room_analytics_bundle(uuid) SET timezone = 'UTC';
