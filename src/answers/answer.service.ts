import { BadGatewayException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';
import { ChunkHit } from '../chunks/chunk-hit';
import { SearchService } from '../search/search.service';
import { AnswerEvent } from './answer-event';
import { buildAnswerMessages } from './answer-prompt';
import { citedSourceNumbers } from './citations';
import { AskQuestionDto } from './dto/ask-question.dto';
import { AnswerResponseDto, CitationDto } from './dto/answer-response.dto';

export const ANSWER_MAX_TOKENS = 1024;
export const NO_SOURCES_ANSWER = "The indexed documents don't cover this question.";
export const ANSWER_FAILED = 'answer generation failed';

@Injectable()
export class AnswerService {
  private readonly logger = new Logger(AnswerService.name);
  private readonly model: string;

  constructor(
    private readonly search: SearchService,
    private readonly openai: OpenAI,
    config: ConfigService
  ) {
    this.model = config.getOrThrow<string>('CHAT_MODEL');
  }

  async answer(dto: AskQuestionDto): Promise<AnswerResponseDto> {
    const { hits, reranked } = await this.search.retrieve(dto.question, dto);
    if (hits.length === 0) {
      return { question: dto.question, answer: NO_SOURCES_ANSWER, reranked, citations: [] };
    }

    const completion = await this.request(() =>
      this.openai.chat.completions.create(this.completionParams(dto.question, hits))
    );
    const choice = completion.choices[0];
    const answer = choice?.message.content?.trim();
    if (!answer) {
      this.logger.warn(`model returned no answer (finish_reason ${choice?.finish_reason})`);
      throw new BadGatewayException(ANSWER_FAILED);
    }

    return {
      question: dto.question,
      answer,
      reranked,
      citations: citationsFor(answer, toSources(hits)),
    };
  }

  async stream(dto: AskQuestionDto, signal: AbortSignal): Promise<AsyncGenerator<AnswerEvent>> {
    const { hits, reranked } = await this.search.retrieve(dto.question, dto);
    if (hits.length === 0) {
      return noSourceEvents(reranked);
    }

    const chunks = await this.request(() =>
      this.openai.chat.completions.create(
        { ...this.completionParams(dto.question, hits), stream: true },
        { signal }
      )
    );

    return this.streamEvents(chunks, toSources(hits), reranked, signal);
  }

  private async *streamEvents(
    chunks: AsyncIterable<OpenAI.ChatCompletionChunk>,
    sources: CitationDto[],
    reranked: boolean,
    signal: AbortSignal
  ): AsyncGenerator<AnswerEvent> {
    yield { event: 'sources', data: { reranked, sources } };

    let answer = '';
    try {
      for await (const chunk of chunks) {
        const text = chunk.choices[0]?.delta?.content;
        if (text) {
          answer += text;
          yield { event: 'delta', data: { text } };
        }
      }
    } catch (error) {
      if (signal.aborted) {
        return;
      }
      this.logger.warn(`answer stream failed: ${error instanceof Error ? error.message : error}`);
      yield { event: 'error', data: { message: ANSWER_FAILED } };
      return;
    }

    if (!answer.trim()) {
      this.logger.warn('model streamed no answer');
      yield { event: 'error', data: { message: ANSWER_FAILED } };
      return;
    }
    yield { event: 'done', data: { answer, citations: citationsFor(answer, sources) } };
  }

  private completionParams(question: string, hits: ChunkHit[]) {
    return {
      model: this.model,
      messages: buildAnswerMessages(question, hits),
      max_completion_tokens: ANSWER_MAX_TOKENS,
    };
  }

  private async request<T>(call: () => Promise<T>): Promise<T> {
    try {
      return await call();
    } catch (error) {
      if (error instanceof OpenAI.APIError) {
        this.logger.warn(`answer request failed: ${error.message}`);
        throw new BadGatewayException(ANSWER_FAILED);
      }
      throw error;
    }
  }
}

async function* noSourceEvents(reranked: boolean): AsyncGenerator<AnswerEvent> {
  yield { event: 'sources', data: { reranked, sources: [] } };
  yield { event: 'delta', data: { text: NO_SOURCES_ANSWER } };
  yield { event: 'done', data: { answer: NO_SOURCES_ANSWER, citations: [] } };
}

function toSources(hits: ChunkHit[]): CitationDto[] {
  return hits.map((hit, index) => CitationDto.fromHit(index + 1, hit));
}

function citationsFor(answer: string, sources: CitationDto[]): CitationDto[] {
  return citedSourceNumbers(answer, sources.length).map((number) => sources[number - 1]);
}
