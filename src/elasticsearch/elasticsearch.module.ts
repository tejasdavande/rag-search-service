import { Global, Module, OnApplicationShutdown } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Client } from '@elastic/elasticsearch';

@Global()
@Module({
  providers: [
    {
      provide: Client,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const apiKey = config.get<string>('ELASTICSEARCH_API_KEY');

        return new Client({
          node: config.getOrThrow<string>('ELASTICSEARCH_URL'),
          auth: apiKey ? { apiKey } : undefined,
          requestTimeout: 10_000,
          maxRetries: 2,
        });
      },
    },
  ],
  exports: [Client],
})
export class ElasticsearchModule implements OnApplicationShutdown {
  constructor(private readonly client: Client) {}

  async onApplicationShutdown() {
    await this.client.close();
  }
}
