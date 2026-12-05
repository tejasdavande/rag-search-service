import {
  BadGatewayException,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { errors } from '@elastic/elasticsearch';
import { createHash } from 'node:crypto';
import { chunkFixedWindow } from '../chunking/fixed-window.chunker';
import { chunkMarkdownByHeading } from '../chunking/markdown-heading.chunker';
import { ChunkOptions, TextChunk } from '../chunking/text-chunk';
import { ChunkStrategy } from '../chunks/chunk-record';
import { ChunkWriteError } from '../chunks/chunk-write.error';
import { ChunkRepository } from '../chunks/chunk.repository';
import { EmbeddingFailedError } from '../embeddings/embedding-failed.error';
import { EmbeddingService } from '../embeddings/embedding.service';
import { IngestMarkdownDto } from './dto/ingest-markdown.dto';
import { IngestedDocumentDto } from './dto/ingested-document.dto';
import { parseMarkdownDocument } from './markdown-document';

export const CHUNK_OPTIONS: ChunkOptions = { maxTokens: 512, overlapTokens: 64 };

interface StrategyChunk extends TextChunk {
  strategy: ChunkStrategy;
  position: number;
}

@Injectable()
export class DocumentIngestionService {
  private readonly logger = new Logger(DocumentIngestionService.name);

  constructor(
    private readonly embeddings: EmbeddingService,
    private readonly chunks: ChunkRepository
  ) {}

  async ingestMarkdown(dto: IngestMarkdownDto): Promise<IngestedDocumentDto> {
    const document = parseMarkdownDocument(dto.content);
    const title = dto.title ?? document.title ?? dto.source;
    const chunks = [
      ...withStrategy('fixed', chunkFixedWindow(document.body, CHUNK_OPTIONS)),
      ...withStrategy('heading', chunkMarkdownByHeading(document.body, CHUNK_OPTIONS)),
    ];
    if (chunks.length === 0) {
      throw new UnprocessableEntityException('document has no text to index');
    }

    const documentId = documentIdFor(dto.source);
    const vectors = await this.embed(chunks.map((chunk) => embeddingText(title, chunk)));
    const createdAt = new Date().toISOString();

    try {
      await this.chunks.replaceDocument(
        documentId,
        chunks.map((chunk, i) => ({
          document_id: documentId,
          source: dto.source,
          title,
          strategy: chunk.strategy,
          position: chunk.position,
          heading_path: chunk.headingPath.join(' > '),
          content: chunk.content,
          token_count: chunk.tokenCount,
          embedding: vectors[i],
          created_at: createdAt,
        }))
      );
    } catch (error) {
      if (error instanceof errors.ElasticsearchClientError || error instanceof ChunkWriteError) {
        this.logger.warn(`could not write chunks for ${documentId}: ${error.message}`);
        throw new ServiceUnavailableException('search index is unavailable');
      }
      throw error;
    }

    return {
      documentId,
      source: dto.source,
      title,
      chunks: {
        fixed: chunks.filter((chunk) => chunk.strategy === 'fixed').length,
        heading: chunks.filter((chunk) => chunk.strategy === 'heading').length,
      },
    };
  }

  private async embed(texts: string[]): Promise<number[][]> {
    try {
      return await this.embeddings.embed(texts);
    } catch (error) {
      if (error instanceof EmbeddingFailedError) {
        this.logger.warn(error.message);
        throw new BadGatewayException('embedding provider failed');
      }
      throw error;
    }
  }
}

export function documentIdFor(source: string): string {
  return createHash('sha256').update(source).digest('hex').slice(0, 32);
}

export function embeddingText(title: string, chunk: TextChunk): string {
  return [title, chunk.headingPath.join(' > '), chunk.content].filter(Boolean).join('\n\n');
}

function withStrategy(strategy: ChunkStrategy, chunks: TextChunk[]): StrategyChunk[] {
  return chunks.map((chunk, position) => ({ ...chunk, strategy, position }));
}
