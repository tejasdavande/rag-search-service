import { ChunkRecord } from './chunk-record';

export type StoredChunk = Omit<ChunkRecord, 'embedding'>;

export interface ChunkHit {
  id: string;
  score: number;
  chunk: StoredChunk;
}
