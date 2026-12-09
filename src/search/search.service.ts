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
import { RerankFailedError } from '../reranking/rerank-failed.error';
import { RerankService } from '../reranking/rerank.service';
import { SearchChunksDto } from './dto/search-chunks.dto';
import { SearchResponseDto, SearchResultDto } from './dto/search-response.dto';
import { reciprocalRankFusion } from './reciprocal-rank-fusion';
import { SearchMode } from './search-mode';

export const RRF_RANK_CONSTANT = 60;
export const HYBRID_CANDIDATES = 50;
export const RERANK_CANDIDATES = 50;

export interface RetrievalOptions {
  strategy: ChunkStrategy;
  mode: SearchMode;
  limit: number;
  rerank: boolean;
}

export interface RankedHits {
  hits: ChunkHit[];
  reranked: boolean;
}

@Injectable()
export class SearchService {
  private readonly logger = new Logger(SearchService.name);

  constructor(
    private readonly chunks: ChunkRepository,
    private readonly embeddings: EmbeddingService,
    private readonly reranker: RerankService
  ) {}

  async search(dto: SearchChunksDto): Promise<SearchResponseDto> {
    const { hits, reranked } = await this.retrieve(dto.query, dto);

    return {
      query: dto.query,
      strategy: dto.strategy,
      mode: dto.mode,
      reranked,
      results: hits.map((hit) => SearchResultDto.fromHit(hit)),
    };
  }

  async retrieve(query: string, options: RetrievalOptions): Promise<RankedHits> {
    const rerank = options.rerank && this.reranker.enabled;
    let candidates: ChunkHit[];
    try {
      candidates = await this.rank(
        query,
        options,
        rerank ? Math.max(options.limit, RERANK_CANDIDATES) : options.limit
      );
    } catch (error) {
      if (error instanceof errors.ElasticsearchClientError) {
        this.logger.warn(`search failed: ${error.message}`);
        throw new ServiceUnavailableException('search index is unavailable');
      }
      throw error;
    }

    return rerank
      ? await this.rerank(query, candidates, options.limit)
      : { hits: candidates, reranked: false };
  }

  private async rank(query: string, options: RetrievalOptions, size: number): Promise<ChunkHit[]> {
    const { strategy } = options;
    switch (options.mode) {
      case 'bm25':
        return await this.chunks.searchText(query, strategy, size);
      case 'knn':
        return await this.vectorHits(query, strategy, size);
      case 'hybrid': {
        const rankings = await Promise.all([
          this.chunks.searchText(query, strategy, HYBRID_CANDIDATES),
          this.vectorHits(query, strategy, HYBRID_CANDIDATES),
        ]);
        return reciprocalRankFusion(rankings, RRF_RANK_CONSTANT).slice(0, size);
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

  private async rerank(query: string, candidates: ChunkHit[], limit: number): Promise<RankedHits> {
    try {
      const order = await this.reranker.rerank(
        query,
        candidates.map((hit) => rerankText(hit)),
        limit
      );
      return {
        hits: order.map(({ index, score }) => ({ ...candidates[index], score })),
        reranked: true,
      };
    } catch (error) {
      if (error instanceof RerankFailedError) {
        this.logger.warn(`reranking failed, keeping the retrieval order: ${error.message}`);
        return { hits: candidates.slice(0, limit), reranked: false };
      }
      throw error;
    }
  }
}

function rerankText({ chunk }: ChunkHit): string {
  return [chunk.title, chunk.heading_path, chunk.content].filter(Boolean).join('\n\n');
}
