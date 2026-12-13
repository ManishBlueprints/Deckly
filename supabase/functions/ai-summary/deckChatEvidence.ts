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

  const entries: Array<{ text: string; pageReference?: string }> = source.normalized_text
    ? [{ text: source.normalized_text }]
    : Array.isArray(scanBatches)
    ? scanBatches.flatMap(batch =>
      batch && Array.isArray(batch.pages) && batch.pages.length && batch.pages.every(Number.isSafeInteger) &&
        typeof batch.text === "string" && batch.text.trim()
        ? [{ text: batch.text, pageReference: `Pages ${batch.pages.join(", ")}` }]
        : [])
    : [];

  // Search overlapping windows within each source of evidence.
  const windowSize = 900;
  const stride = 750;
  let chunkIndex = 0;
  const chunks = entries.flatMap(({ text, pageReference }) => {
    const count = 1 + Math.max(0, Math.ceil((text.length - windowSize) / stride));
    return Array.from({ length: count }, (_, index): AiRetrievalChunkRow => {
      const offset = index * stride;
      const limit = Math.min(offset + windowSize, text.length);
      const first = text.charCodeAt(offset);
      const last = text.charCodeAt(limit - 1);
      const start = first >= 0xdc00 && first <= 0xdfff ? offset - 1 : offset;
      const end = last >= 0xd800 && last <= 0xdbff ? limit - 1 : limit;
      const window = text.slice(start, end);
      const currentIndex = chunkIndex++;
      return {
        id: `${source.source_id}:text:${currentIndex}`,
        scope_type: "deck",
        scope_id: resolution.scope_id,
        content_hash: contentHash,
        chunk_index: currentIndex,
        source_label: pageReference ? `${source.title} (model-generated scan notes, ${pageReference})` : source.title,
        chunk_text: pageReference ? `${pageReference}: ${window}` : window,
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
          text_length: window.length,
        },
      };
    });
  });
  const { ranked_chunks } = rankAiRetrievalCandidates(chunks, question);
  return selectBudgetedAiRetrievalSnippets(ranked_chunks, {
    max_results: AI_RETRIEVAL_MAX_RESULTS,
    max_characters: AI_RETRIEVAL_MAX_CHARACTERS,
  }).snippets;
}
