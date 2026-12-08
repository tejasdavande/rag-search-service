import { ChunkHit } from '../../chunks/chunk-hit';
import { ChunkStrategy } from '../../chunks/chunk-record';
import { SearchMode } from '../search-mode';

export class SearchResultDto {
  chunkId: string;
  documentId: string;
  source: string;
  title: string;
  headingPath: string;
  position: number;
  content: string;
  score: number;

  static fromHit(hit: ChunkHit): SearchResultDto {
    return {
      chunkId: hit.id,
      documentId: hit.chunk.document_id,
      source: hit.chunk.source,
      title: hit.chunk.title,
      headingPath: hit.chunk.heading_path,
      position: hit.chunk.position,
      content: hit.chunk.content,
      score: hit.score,
    };
  }
}

export class SearchResponseDto {
  query: string;
  strategy: ChunkStrategy;
  mode: SearchMode;
  reranked: boolean;
  results: SearchResultDto[];
}
