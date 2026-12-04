import { Module } from '@nestjs/common';
import { ChunkIndexService } from './chunk-index.service';

@Module({
  providers: [ChunkIndexService],
  exports: [ChunkIndexService],
})
export class ChunksModule {}
