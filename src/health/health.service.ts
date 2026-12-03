import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { Client } from '@elastic/elasticsearch';

export interface HealthStatus {
  status: 'ok';
  elasticsearch: 'green' | 'yellow';
}

const HEALTH_TIMEOUT_MS = 1000;

@Injectable()
export class HealthService {
  private readonly logger = new Logger(HealthService.name);

  constructor(private readonly client: Client) {}

  async check(): Promise<HealthStatus> {
    let clusterStatus: string;
    try {
      const health = await this.client.cluster.health(
        {},
        { requestTimeout: HEALTH_TIMEOUT_MS, maxRetries: 0 }
      );
      clusterStatus = health.status.toLowerCase();
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.warn(`elasticsearch health check failed: ${reason}`);
      throw new ServiceUnavailableException('elasticsearch is not reachable');
    }

    if (clusterStatus !== 'green' && clusterStatus !== 'yellow') {
      this.logger.warn(`elasticsearch cluster is ${clusterStatus}`);
      throw new ServiceUnavailableException(`elasticsearch cluster is ${clusterStatus}`);
    }

    return { status: 'ok', elasticsearch: clusterStatus };
  }
}
