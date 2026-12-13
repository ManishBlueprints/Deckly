-- Preserve constraint-backed indexes. These redundant copies have no constraints.
DROP INDEX IF EXISTS public.idx_profiles_handle;
DROP INDEX IF EXISTS public.idx_investor_notes_user_deck;
DROP INDEX IF EXISTS public.idx_saved_data_room_notes_user_room;
DROP INDEX IF EXISTS public.idx_global_tag_aliases_unique;

CREATE INDEX IF NOT EXISTS decks_owner_created_idx ON public.decks (user_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS page_views_room_visitor_idx
  ON public.deck_page_views (data_room_id, visitor_id) WHERE data_room_id IS NOT NULL;

-- Keep the original one-argument RPC available to already deployed clients.
CREATE OR REPLACE FUNCTION public.get_data_room_analytics_bundle(p_room_id UUID, p_after_visitor TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
SET timezone = 'UTC'
AS $$
DECLARE
  v_retention INTEGER;
  v_result JSONB;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.data_rooms room
    WHERE room.id = p_room_id AND room.user_id = auth.uid()
  ) THEN
    RAISE EXCEPTION 'Unauthorized';
  END IF;

  SELECT analytics_retention_days
  INTO v_retention
  FROM public.get_current_user_tier_limit();

  -- Fetch one extra visitor to establish whether another page exists.
  WITH visitor_candidates AS MATERIALIZED (
    SELECT DISTINCT visitor_id FROM public.deck_page_views
    WHERE data_room_id = p_room_id
      AND (p_after_visitor IS NULL OR visitor_id > p_after_visitor)
      AND (v_retention = -1 OR viewed_at >= NOW() - make_interval(days => v_retention))
    ORDER BY visitor_id LIMIT 51
  ),
  retained_views AS MATERIALIZED (
    SELECT page_view.id, page_view.deck_id, page_view.visitor_id, page_view.viewer_email,
           page_view.page_number, page_view.viewed_at, page_view.time_spent,
           page_view.country, page_view.country_code, page_view.city
    FROM public.deck_page_views page_view
    WHERE page_view.data_room_id = p_room_id
      AND (p_after_visitor IS NULL OR page_view.visitor_id IN (SELECT visitor_id FROM visitor_candidates))
      AND (v_retention = -1 OR page_view.viewed_at >= NOW() - make_interval(days => v_retention))
  ),

  visitor_page AS MATERIALIZED (
    SELECT visitor_id FROM visitor_candidates ORDER BY visitor_id LIMIT 50
  ),
  room_documents AS MATERIALIZED (
    SELECT document.deck_id, COALESCE(deck.title, 'Untitled') AS title
    FROM public.data_room_documents document
    JOIN public.decks deck ON deck.id = document.deck_id
    WHERE document.data_room_id = p_room_id
  ),
  visitor_summaries AS MATERIALIZED (
    SELECT page_view.visitor_id,
           (array_agg(page_view.viewer_email ORDER BY page_view.viewed_at)
             FILTER (WHERE page_view.viewer_email IS NOT NULL))[1] AS viewer_email,
           COUNT(*)::INTEGER AS total_visits,
           COALESCE(SUM(page_view.time_spent), 0)::BIGINT AS total_time,
           COUNT(DISTINCT page_view.viewed_at::DATE)::INTEGER AS distinct_days,
           COUNT(DISTINCT (page_view.deck_id, page_view.page_number))
             FILTER (WHERE COALESCE(page_view.time_spent, 0) >= 20)::INTEGER AS deep_slides,
           CASE WHEN COUNT(*) >= 2
             THEN ROUND(EXTRACT(EPOCH FROM (MAX(page_view.viewed_at) - MIN(page_view.viewed_at))) / 86400)::INTEGER
             ELSE NULL
           END AS days_between_first_and_last
    FROM retained_views page_view
    JOIN visitor_page USING (visitor_id)
    GROUP BY page_view.visitor_id
  ),
  visitor_deck_summaries AS MATERIALIZED (
    SELECT page_view.visitor_id,
           page_view.deck_id,
           COUNT(*)::INTEGER AS total_visits,
           COALESCE(SUM(page_view.time_spent), 0)::BIGINT AS total_time
    FROM retained_views page_view
    JOIN visitor_page USING (visitor_id)
    GROUP BY page_view.visitor_id, page_view.deck_id
  ),
  visitor_deck_breakdowns AS MATERIALIZED (
    SELECT summary.visitor_id,
           jsonb_agg(jsonb_build_object(
             'deckId', summary.deck_id,
             'totalVisits', summary.total_visits,
             'totalTime', summary.total_time
           ) ORDER BY summary.total_visits DESC, summary.total_time DESC) AS breakdown
    FROM visitor_deck_summaries summary
    GROUP BY summary.visitor_id
  )
  SELECT jsonb_build_object(
    'nextVisitorCursor', CASE WHEN (SELECT count(*) FROM visitor_candidates) > 50
      THEN (SELECT max(visitor_id) FROM visitor_page) END,
    'analytics', CASE WHEN p_after_visitor IS NULL THEN jsonb_build_object(
      'totalVisitors', (SELECT COUNT(DISTINCT visitor_id)::INTEGER FROM retained_views),
      'perDeck', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'deckId', document.deck_id,
          'title', document.title,
          'visitors', document.visitors
        ) ORDER BY document.title)
        FROM (
          SELECT room_document.deck_id,
                 room_document.title,
                 COUNT(DISTINCT retained_view.visitor_id)::INTEGER AS visitors
          FROM room_documents room_document
          LEFT JOIN retained_views retained_view ON retained_view.deck_id = room_document.deck_id
          GROUP BY room_document.deck_id, room_document.title
        ) document
      ), '[]'::JSONB)
    ) END,
    'documentStats', CASE WHEN p_after_visitor IS NULL THEN COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'deckId', document.deck_id,
        'title', document.title,
        'totalViews', document.total_views,
        'totalTimeSeconds', document.total_time_seconds,
        'uniqueVisitors', document.unique_visitors
      ) ORDER BY document.total_views DESC, document.total_time_seconds DESC)
      FROM (
        SELECT room_document.deck_id,
               room_document.title,
               COUNT(retained_view.id)::INTEGER AS total_views,
               COALESCE(SUM(retained_view.time_spent), 0)::BIGINT AS total_time_seconds,
               COUNT(DISTINCT retained_view.visitor_id)::INTEGER AS unique_visitors
        FROM room_documents room_document
        LEFT JOIN retained_views retained_view ON retained_view.deck_id = room_document.deck_id
        GROUP BY room_document.deck_id, room_document.title
      ) document
    ), '[]'::JSONB) END,
    'visitorMetrics', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'visitorId', summary.visitor_id,
        'viewerEmail', summary.viewer_email,
        'totalVisits', summary.total_visits,
        'totalTime', summary.total_time,
        'distinctDays', summary.distinct_days,
        'deepSlides', summary.deep_slides,
        'daysBetweenFirstAndLast', summary.days_between_first_and_last,
        'deckBreakdown', COALESCE(breakdown.breakdown, '[]'::JSONB)
      ) ORDER BY summary.total_time DESC)
      FROM visitor_summaries summary
      LEFT JOIN visitor_deck_breakdowns breakdown ON breakdown.visitor_id = summary.visitor_id
    ), '[]'::JSONB),
    'locations', CASE WHEN p_after_visitor IS NULL THEN jsonb_build_object(
      'countries', COALESCE((
        SELECT jsonb_agg(country ORDER BY country.count DESC)
        FROM (
          SELECT COALESCE(page_view.country, 'Unknown') AS name,
                 COALESCE(page_view.country_code, 'XX') AS code,
                 COUNT(*)::INTEGER AS count
          FROM retained_views page_view
          GROUP BY 1, 2
        ) country
      ), '[]'::JSONB),
      'cities', COALESCE((
        SELECT jsonb_agg(city ORDER BY city.count DESC)
        FROM (
          SELECT COALESCE(page_view.city, 'Unknown City') AS name,
                 COALESCE(page_view.country, 'Unknown') AS country,
                 COUNT(*)::INTEGER AS count
          FROM retained_views page_view
          GROUP BY 1, 2
        ) city
      ), '[]'::JSONB)
    ) END
  ) INTO v_result;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.get_data_room_analytics_bundle(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_data_room_analytics_bundle(UUID, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
