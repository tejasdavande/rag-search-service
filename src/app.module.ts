import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { validate } from './config/env.validator';
import { ChunksModule } from './chunks/chunks.module';
import { DocumentsModule } from './documents/documents.module';
import { ElasticsearchModule } from './elasticsearch/elasticsearch.module';
import { HealthModule } from './health/health.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate }),
    ElasticsearchModule,
    ChunksModule,
    DocumentsModule,
    HealthModule,
  ],
})
export class AppModule {}
