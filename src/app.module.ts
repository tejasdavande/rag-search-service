import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AnswersModule } from './answers/answers.module';
import { validate } from './config/env.validator';
import { ChunksModule } from './chunks/chunks.module';
import { DocumentsModule } from './documents/documents.module';
import { ElasticsearchModule } from './elasticsearch/elasticsearch.module';
import { HealthModule } from './health/health.module';
import { SearchModule } from './search/search.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate }),
    ElasticsearchModule,
    ChunksModule,
    DocumentsModule,
    SearchModule,
    AnswersModule,
    HealthModule,
  ],
})
export class AppModule {}
