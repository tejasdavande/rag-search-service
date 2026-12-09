import { Module } from '@nestjs/common';
import { OpenAiModule } from '../openai/openai.module';
import { EmbeddingService } from './embedding.service';

@Module({
  imports: [OpenAiModule],
  providers: [EmbeddingService],
  exports: [EmbeddingService],
})
export class EmbeddingsModule {}
