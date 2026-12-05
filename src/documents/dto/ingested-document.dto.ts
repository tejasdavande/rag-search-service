import { ChunkStrategy } from '../../chunks/chunk-record';

export class IngestedDocumentDto {
  documentId: string;
  source: string;
  title: string;
  chunks: Record<ChunkStrategy, number>;
}
