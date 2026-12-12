import { Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { errors } from '@elastic/elasticsearch';
import { ChunkRepository } from '../chunks/chunk.repository';
import { DocumentPageDto } from './dto/document-page.dto';
import { ListDocumentsQueryDto } from './dto/list-documents-query.dto';

@Injectable()
export class DocumentCatalogService {
  private readonly logger = new Logger(DocumentCatalogService.name);

  constructor(private readonly chunks: ChunkRepository) {}

  async list(query: ListDocumentsQueryDto): Promise<DocumentPageDto> {
    const documents = await this.index('list documents', () =>
      this.chunks.listDocuments(query.limit + 1, query.after)
    );

    const hasMore = documents.length > query.limit;
    const page = documents.slice(0, query.limit);
    return {
      documents: page,
      nextCursor: hasMore ? page[page.length - 1].documentId : null,
    };
  }

  async remove(documentId: string): Promise<void> {
    const deleted = await this.index(`delete document ${documentId}`, () =>
      this.chunks.deleteDocument(documentId)
    );
    if (deleted === 0) {
      throw new NotFoundException('document not found');
    }
  }

  private async index<T>(action: string, call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      if (error instanceof errors.ElasticsearchClientError) {
        this.logger.warn(`could not ${action}: ${error.message}`);
        throw new ServiceUnavailableException('search index is unavailable');
      }
      throw error;
    }
  }
}
