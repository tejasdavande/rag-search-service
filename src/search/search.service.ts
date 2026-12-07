import {
  BadGatewayException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { errors } from '@elastic/elasticsearch';
import { ChunkHit } from '../chunks/chunk-hit';
import { ChunkStrategy } from '../chunks/chunk-record';
import { ChunkRepository } from '../chunks/chunk.repository';
import { EmbeddingFailedError } from '../embeddings/embedding-failed.error';
import { EmbeddingService } from '../embeddings/embedding.service';
import { SearchChunksDto } from './dto/search-chunks.dto';
import { SearchResponseDto, SearchResultDto } from './dto/search-response.dto';
import { reciprocalRankFusion } from './reciprocal-rank-fusion';

export const RRF_RANK_CONSTANT = 60;
export const HYBRID_CANDIDATES = 50;

@Injectable()
export class SearchService {
  private readonly logger = new Logger(SearchService.name);

  constructor(
    private readonly chunks: ChunkRepository,
    private readonly embeddings: EmbeddingService
  ) {}

  async search(dto: SearchChunksDto): Promise<SearchResponseDto> {
    let hits: ChunkHit[];
    try {
      hits = await this.rank(dto);
    } catch (error) {
      if (error instanceof errors.ElasticsearchClientError) {
        this.logger.warn(`search failed: ${error.message}`);
        throw new ServiceUnavailableException('search index is unavailable');
      }
      throw error;
    }

    return {
      query: dto.query,
      strategy: dto.strategy,
      mode: dto.mode,
      results: hits.map((hit) => SearchResultDto.fromHit(hit)),
    };
  }

  private async rank(dto: SearchChunksDto): Promise<ChunkHit[]> {
    switch (dto.mode) {
      case 'bm25':
        return await this.chunks.searchText(dto.query, dto.strategy, dto.limit);
      case 'knn':
        return await this.vectorHits(dto.query, dto.strategy, dto.limit);
      case 'hybrid': {
        const rankings = await Promise.all([
          this.chunks.searchText(dto.query, dto.strategy, HYBRID_CANDIDATES),
          this.vectorHits(dto.query, dto.strategy, HYBRID_CANDIDATES),
        ]);
        return reciprocalRankFusion(rankings, RRF_RANK_CONSTANT).slice(0, dto.limit);
      }
    }
  }

  private async vectorHits(query: string, strategy: ChunkStrategy, k: number): Promise<ChunkHit[]> {
    let vector: number[];
    try {
      [vector] = await this.embeddings.embed([query]);
    } catch (error) {
      if (error instanceof EmbeddingFailedError) {
        this.logger.warn(error.message);
        throw new BadGatewayException('embedding provider failed');
      }
      throw error;
    }

    return await this.chunks.searchVector(vector, strategy, k);
  }
}
