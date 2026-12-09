import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';

@Module({
  providers: [
    {
      provide: OpenAI,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        new OpenAI({
          apiKey: config.getOrThrow<string>('OPENAI_API_KEY'),
          baseURL: config.get<string>('OPENAI_BASE_URL'),
          timeout: 30_000,
          maxRetries: 3,
        }),
    },
  ],
  exports: [OpenAI],
})
export class OpenAiModule {}
