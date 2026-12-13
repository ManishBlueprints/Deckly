export interface AiChunkMetadata {
  source_id: string;
  deck_id: string;
  file_type: string | null;
  folder_id: string | null;
  folder_name: string | null;
  source_chunk_index: number;
  source_chunk_count: number;
  char_start: number;
  char_end: number;
  text_length: number;
}
