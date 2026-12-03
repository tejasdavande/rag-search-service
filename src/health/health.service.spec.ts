import { ServiceUnavailableException } from '@nestjs/common';
import { Client, errors } from '@elastic/elasticsearch';
import { HealthService } from './health.service';

describe('HealthService', () => {
  let health: jest.Mock;
  let service: HealthService;

  beforeEach(() => {
    health = jest.fn().mockResolvedValue({ status: 'green' });
    service = new HealthService({ cluster: { health } } as unknown as Client);
  });

  it('reports the cluster status when it is green or yellow', async () => {
    await expect(service.check()).resolves.toEqual({ status: 'ok', elasticsearch: 'green' });

    health.mockResolvedValue({ status: 'yellow' });
    await expect(service.check()).resolves.toEqual({ status: 'ok', elasticsearch: 'yellow' });
  });

  it('asks with a short timeout and no retries', async () => {
    await service.check();

    expect(health).toHaveBeenCalledWith({}, { requestTimeout: 1000, maxRetries: 0 });
  });

  it('throws 503 when the cluster is red', async () => {
    health.mockResolvedValue({ status: 'red' });

    await expect(service.check()).rejects.toThrow(
      new ServiceUnavailableException('elasticsearch cluster is red')
    );
  });

  it('throws 503 when elasticsearch is unreachable', async () => {
    health.mockRejectedValue(new errors.ConnectionError('connect ECONNREFUSED 127.0.0.1:9200'));

    await expect(service.check()).rejects.toThrow(
      new ServiceUnavailableException('elasticsearch is not reachable')
    );
  });
});
