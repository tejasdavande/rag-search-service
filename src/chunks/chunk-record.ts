export type ChunkStrategy = 'fixed' | 'heading';

export const CHUNK_STRATEGIES: ChunkStrategy[] = ['fixed', 'heading'];

export interface ChunkRecord {
  document_id: string;
  source: string;
  title: string;
  strategy: ChunkStrategy;
  position: number;
  heading_path: string;
  content: string;
  token_count: number;
  embedding: number[];
  created_at: string;
}
