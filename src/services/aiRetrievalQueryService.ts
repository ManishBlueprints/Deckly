import type { AiChunkMetadata } from "./aiChunkMetadata.ts";
import { getSupabase } from "./supabase.ts";
import { createAiRetrievalCore, type AiRetrievalDependencies, type AiRetrievalChunkRow } from "./aiRetrievalCore.ts";
export * from "./aiRetrievalCore.ts";

const asString = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value : null;

const asNullableString = (value: unknown): string | null =>
  value === null || value === undefined ? null : asString(value);

const asInteger = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? Math.floor(value) : null;

const asChunkMetadata = (value: unknown): AiChunkMetadata => {
  const raw = value && typeof value === "object" ? (value as Record<string, unknown>) : {};

  return {
    source_id: asString(raw.source_id) ?? "",
    deck_id: asString(raw.deck_id) ?? "",
    file_type: asNullableString(raw.file_type),
    folder_id: asNullableString(raw.folder_id),
    folder_name: asNullableString(raw.folder_name),
    source_chunk_index: asInteger(raw.source_chunk_index) ?? 0,
    source_chunk_count: asInteger(raw.source_chunk_count) ?? 0,
    char_start: asInteger(raw.char_start) ?? 0,
    char_end: asInteger(raw.char_end) ?? 0,
    text_length: asInteger(raw.text_length) ?? 0,
  };
};

const asChunkRow = (value: unknown): AiRetrievalChunkRow | null => {
  const raw = value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  if (!raw) return null;

  const id = asString(raw.id);
  const scopeType = raw.scope_type;
  const scopeId = asString(raw.scope_id);
  const contentHash = asString(raw.content_hash);
  const chunkIndex = asInteger(raw.chunk_index);
  const chunkText = asString(raw.chunk_text);

  if (
    !id ||
    !scopeId ||
    !contentHash ||
    chunkIndex === null ||
    !chunkText ||
    (scopeType !== "deck" && scopeType !== "folder" && scopeType !== "data_room")
  ) {
    return null;
  }

  return {
    id,
    scope_type: scopeType,
    scope_id: scopeId,
    content_hash: contentHash,
    chunk_index: chunkIndex,
    source_label: asNullableString(raw.source_label),
    chunk_text: chunkText,
    metadata: asChunkMetadata(raw.metadata),
    repository_score:
      typeof raw.repository_score === "number" && Number.isFinite(raw.repository_score)
        ? raw.repository_score
        : null,
  };
};

const defaultDependencies: AiRetrievalDependencies = {
  async getLatestContentHash(scope) {
    const supabase = getSupabase();
    const { data, error } = await supabase
      .from("ai_chunk_embeddings")
      .select("content_hash, updated_at")
      .eq("scope_type", scope.scope_type)
      .eq("scope_id", scope.scope_id)
      .eq("embedding_model", scope.embedding_model)
      .eq("model_version", scope.model_version)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) throw error;

    const contentHash =
      data && typeof data === "object" ? (data as { content_hash?: unknown }).content_hash : null;
    return asString(contentHash);
  },

  async getScopeChunks(scope, options) {
    const supabase = getSupabase();
    const { data, error } = await supabase
      .from("ai_chunk_embeddings")
      .select("id, scope_type, scope_id, content_hash, chunk_index, source_label, chunk_text, metadata, repository_score")
      .eq("scope_type", scope.scope_type)
      .eq("scope_id", scope.scope_id)
      .eq("content_hash", scope.content_hash)
      .eq("embedding_model", scope.embedding_model)
      .eq("model_version", scope.model_version)
      .order("chunk_index", { ascending: true })
      .limit(options.max_candidates);

    if (error) throw error;

    return ((data ?? []) as unknown[])
      .map((row) => asChunkRow(row))
      .filter((row): row is AiRetrievalChunkRow => Boolean(row));
  },
};

export const createAiRetrievalQueryService = (
  dependencies: Partial<AiRetrievalDependencies> = {},
) => createAiRetrievalCore({ ...defaultDependencies, ...dependencies });

export const aiRetrievalQueryService = createAiRetrievalQueryService();
