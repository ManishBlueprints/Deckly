import type { SupabaseClient } from "@supabase/supabase-js";
import { DeckSummaryAccessError } from "./deckSummaryAccessError.ts";
import type { AiRoomAccess, AiScopeDocumentRecord } from "./aiScopeResolutionBuilder.ts";

export async function resolveRoomDeckForAi(
  serviceClient: SupabaseClient,
  viewerClient: SupabaseClient,
  deckId: string,
  access: unknown,
): Promise<AiScopeDocumentRecord> {
  const room = access as Partial<AiRoomAccess> | null;
  if (!room || typeof room.handle !== "string" || !room.handle ||
    typeof room.slug !== "string" || !room.slug ||
    (room.password !== undefined && typeof room.password !== "string")) {
    throw new DeckSummaryAccessError();
  }

  const { data: payload, error: accessError } = await viewerClient.rpc("get_data_room_payload", {
    p_handle: room.handle,
    p_slug: room.slug,
    p_password: room.password ?? null,
  });
  if (accessError || !Array.isArray(payload) || !payload.some(deck => deck?.id === deckId)) {
    throw new DeckSummaryAccessError();
  }

  const { data, error } = await serviceClient.from("decks").select("*")
    .eq("id", deckId).eq("status", "PROCESSED").maybeSingle();
  if (error) throw error;
  if (!data) throw new DeckSummaryAccessError();
  return data as AiScopeDocumentRecord;
}
