import { Module } from '@nestjs/common';
import { ChunkIndexService } from './chunk-index.service';
import { ChunkRepository } from './chunk.repository';

@Module({
  providers: [ChunkIndexService, ChunkRepository],
  exports: [ChunkIndexService, ChunkRepository],
})
export class ChunksModule {}
