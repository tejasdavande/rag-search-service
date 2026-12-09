import { BadGatewayException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';
import { ChunkHit } from '../chunks/chunk-hit';
import { SearchService } from '../search/search.service';
import { buildAnswerMessages } from './answer-prompt';
import { citedSourceNumbers } from './citations';
import { AskQuestionDto } from './dto/ask-question.dto';
import { AnswerResponseDto, CitationDto } from './dto/answer-response.dto';

export const ANSWER_MAX_TOKENS = 1024;
export const NO_SOURCES_ANSWER = "The indexed documents don't cover this question.";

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

    const answer = await this.complete(dto.question, hits);

    return {
      question: dto.question,
      answer,
      reranked,
      citations: citedSourceNumbers(answer, hits.length).map((number) =>
        CitationDto.fromHit(number, hits[number - 1])
      ),
    };
  }

  private async complete(question: string, hits: ChunkHit[]): Promise<string> {
    let completion: OpenAI.ChatCompletion;
    try {
      completion = await this.openai.chat.completions.create({
        model: this.model,
        messages: buildAnswerMessages(question, hits),
        max_completion_tokens: ANSWER_MAX_TOKENS,
      });
    } catch (error) {
      if (error instanceof OpenAI.APIError) {
        this.logger.warn(`answer request failed: ${error.message}`);
        throw new BadGatewayException('answer generation failed');
      }
      throw error;
    }

    const choice = completion.choices[0];
    const answer = choice?.message.content?.trim();
    if (!answer) {
      this.logger.warn(`model returned no answer (finish_reason ${choice?.finish_reason})`);
      throw new BadGatewayException('answer generation failed');
    }

    return answer;
  }
}
