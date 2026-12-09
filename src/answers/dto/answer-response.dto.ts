import { ChunkHit } from '../../chunks/chunk-hit';

export class CitationDto {
  number: number;
  chunkId: string;
  documentId: string;
  source: string;
  title: string;
  headingPath: string;
  position: number;
  content: string;

  static fromHit(number: number, hit: ChunkHit): CitationDto {
    return {
      number,
      chunkId: hit.id,
      documentId: hit.chunk.document_id,
      source: hit.chunk.source,
      title: hit.chunk.title,
      headingPath: hit.chunk.heading_path,
      position: hit.chunk.position,
      content: hit.chunk.content,
    };
  }
}

export class AnswerResponseDto {
  question: string;
  answer: string;
  reranked: boolean;
  citations: CitationDto[];
}
