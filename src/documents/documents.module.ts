import { Module } from '@nestjs/common';
import { ChunksModule } from '../chunks/chunks.module';
import { EmbeddingsModule } from '../embeddings/embeddings.module';
import { DocumentCatalogService } from './document-catalog.service';
import { DocumentIngestionService } from './document-ingestion.service';
import { DocumentsController } from './documents.controller';

@Module({
  imports: [ChunksModule, EmbeddingsModule],
  controllers: [DocumentsController],
  providers: [DocumentIngestionService, DocumentCatalogService],
})
export class DocumentsModule {}
