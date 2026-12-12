import { ChunkStrategy } from './chunk-record';

export interface DocumentSummary {
  documentId: string;
  source: string;
  title: string;
  chunks: Record<ChunkStrategy, number>;
  indexedAt: string;
}
