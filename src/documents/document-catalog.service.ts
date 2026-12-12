import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { errors } from '@elastic/elasticsearch';
import { ChunkRepository } from '../chunks/chunk.repository';
import { DocumentSummary } from '../chunks/document-summary';
import { DocumentPageDto } from './dto/document-page.dto';
import { ListDocumentsQueryDto } from './dto/list-documents-query.dto';

@Injectable()
export class DocumentCatalogService {
  private readonly logger = new Logger(DocumentCatalogService.name);

  constructor(private readonly chunks: ChunkRepository) {}

  async list(query: ListDocumentsQueryDto): Promise<DocumentPageDto> {
    let documents: DocumentSummary[];
    try {
      documents = await this.chunks.listDocuments(query.limit + 1, query.after);
    } catch (error) {
      if (error instanceof errors.ElasticsearchClientError) {
        this.logger.warn(`could not list documents: ${error.message}`);
        throw new ServiceUnavailableException('search index is unavailable');
      }
      throw error;
    }

    const hasMore = documents.length > query.limit;
    const page = documents.slice(0, query.limit);
    return {
      documents: page,
      nextCursor: hasMore ? page[page.length - 1].documentId : null,
    };
  }
}
