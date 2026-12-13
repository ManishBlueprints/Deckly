import {
  AI_RETRIEVAL_MAX_CHARACTERS,
  AI_RETRIEVAL_MAX_RESULTS,
  type AiRetrievalChunkRow,
  rankAiRetrievalCandidates,
  selectBudgetedAiRetrievalSnippets,
} from "../../../src/services/aiRetrievalCore.ts";
import type { AiScopeResolution } from "../../../src/services/aiScopeResolutionBuilder.ts";

export function buildDeckChatEvidence(
  resolution: AiScopeResolution,
  contentHash: string,
  question: string,
  scanBatches?: unknown,
) {
  if (resolution.scope_type !== "deck" || resolution.content_hash !== contentHash) return [];
  const source = resolution.included_sources[0];
  if (!source) return [];

  const scanNotes = !source.normalized_text && Array.isArray(scanBatches)
    ? scanBatches.flatMap(batch =>
      batch && Array.isArray(batch.pages) && batch.pages.every(Number.isSafeInteger) && typeof batch.text === "string"
        ? [`Pages ${batch.pages.join(", ")}: ${batch.text}`]
        : [])
    : [];

  // Search overlapping windows in the authorized text when the index is empty.
  const text = source.normalized_text || scanNotes.join("\n\n");
  if (!text) return [];
  const windowSize = 900;
  const stride = 750;
  const count = 1 + Math.max(0, Math.ceil((text.length - windowSize) / stride));
  const chunks: AiRetrievalChunkRow[] = Array.from({ length: count }, (_, index) => {
    const offset = index * stride;
    const limit = Math.min(offset + windowSize, text.length);
    const first = text.charCodeAt(offset);
    const last = text.charCodeAt(limit - 1);
    const start = first >= 0xdc00 && first <= 0xdfff ? offset - 1 : offset;
    const end = last >= 0xd800 && last <= 0xdbff ? limit - 1 : limit;
    const chunkText = text.slice(start, end);
    return {
      id: `${source.source_id}:text:${index}`,
      scope_type: "deck",
      scope_id: resolution.scope_id,
      content_hash: contentHash,
      chunk_index: index,
      source_label: scanNotes.length ? `${source.title} (model-generated scan notes)` : source.title,
      chunk_text: chunkText,
      metadata: {
        source_id: source.source_id,
        deck_id: source.deck_id,
        file_type: source.file_type,
        folder_id: source.folder_id,
        folder_name: source.folder_name,
        source_chunk_index: index,
        source_chunk_count: count,
        char_start: start,
        char_end: end,
        text_length: chunkText.length,
      },
    };
  });
  const { ranked_chunks } = rankAiRetrievalCandidates(chunks, question);
  return selectBudgetedAiRetrievalSnippets(ranked_chunks, {
    max_results: AI_RETRIEVAL_MAX_RESULTS,
    max_characters: AI_RETRIEVAL_MAX_CHARACTERS,
  }).snippets;
}
