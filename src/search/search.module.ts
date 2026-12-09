import { Module } from '@nestjs/common';
import { ChunksModule } from '../chunks/chunks.module';
import { EmbeddingsModule } from '../embeddings/embeddings.module';
import { RerankingModule } from '../reranking/reranking.module';
import { SearchController } from './search.controller';
import { SearchService } from './search.service';

@Module({
  imports: [ChunksModule, EmbeddingsModule, RerankingModule],
  controllers: [SearchController],
  providers: [SearchService],
  exports: [SearchService],
})
export class SearchModule {}
