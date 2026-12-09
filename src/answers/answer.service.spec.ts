import { BadGatewayException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';
import { ChunkHit } from '../chunks/chunk-hit';
import { SearchService } from '../search/search.service';
import { ANSWER_MAX_TOKENS, AnswerService, NO_SOURCES_ANSWER } from './answer.service';
import { AskQuestionDto } from './dto/ask-question.dto';

function hit(id: string): ChunkHit {
  return {
    id,
    score: 1,
    chunk: {
      document_id: 'doc',
      source: 'guide.md',
      title: 'Guide',
      strategy: 'heading',
      position: Number(id.slice(-1)),
      heading_path: `Guide > ${id}`,
      content: `content of ${id}`,
      token_count: 3,
      created_at: '2026-12-09T00:00:00.000Z',
    },
  };
}

function dto(overrides: Partial<AskQuestionDto> = {}): AskQuestionDto {
  return Object.assign(new AskQuestionDto(), { question: 'how are keys rotated?', ...overrides });
}

function completion(content: string | null, finishReason = 'stop') {
  return { choices: [{ index: 0, finish_reason: finishReason, message: { content } }] };
}

describe('AnswerService', () => {
  let search: { retrieve: jest.Mock };
  let create: jest.Mock;
  let service: AnswerService;

  beforeEach(() => {
    search = { retrieve: jest.fn() };
    create = jest.fn();
    const openai = { chat: { completions: { create } } };
    const config = {
      getOrThrow: (key: string) => (key === 'CHAT_MODEL' ? 'chat-model' : undefined),
    };
    service = new AnswerService(
      search as unknown as SearchService,
      openai as unknown as OpenAI,
      config as unknown as ConfigService
    );
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });

  afterEach(() => jest.restoreAllMocks());

  it('defaults to five reranked hybrid sources from heading chunks', () => {
    expect(dto()).toMatchObject({ strategy: 'heading', mode: 'hybrid', limit: 5, rerank: true });
  });

  it('retrieves with the request options and asks the configured model', async () => {
    search.retrieve.mockResolvedValue({ hits: [hit('c1')], reranked: true });
    create.mockResolvedValue(completion('Monthly [1].'));

    await service.answer(dto({ mode: 'bm25', limit: 3 }));

    expect(search.retrieve).toHaveBeenCalledWith(
      'how are keys rotated?',
      expect.objectContaining({ mode: 'bm25', limit: 3, strategy: 'heading', rerank: true })
    );
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'chat-model', max_completion_tokens: ANSWER_MAX_TOKENS })
    );
    expect(create.mock.calls[0][0].messages[1].content).toContain('[1] Guide > c1');
  });

  it('returns the answer with the sources it cited, numbered as in the answer', async () => {
    search.retrieve.mockResolvedValue({ hits: [hit('c1'), hit('c2'), hit('c3')], reranked: false });
    create.mockResolvedValue(completion('  Monthly [3], by the on-call [1][3].  '));

    const response = await service.answer(dto());

    expect(response).toEqual({
      question: 'how are keys rotated?',
      answer: 'Monthly [3], by the on-call [1][3].',
      reranked: false,
      citations: [
        expect.objectContaining({ number: 3, chunkId: 'c3', content: 'content of c3' }),
        expect.objectContaining({ number: 1, chunkId: 'c1', headingPath: 'Guide > c1' }),
      ],
    });
  });

  it('answers without calling the model when nothing was retrieved', async () => {
    search.retrieve.mockResolvedValue({ hits: [], reranked: false });

    const response = await service.answer(dto());

    expect(response).toEqual({
      question: 'how are keys rotated?',
      answer: NO_SOURCES_ANSWER,
      reranked: false,
      citations: [],
    });
    expect(create).not.toHaveBeenCalled();
  });

  it('turns a provider error into a 502', async () => {
    search.retrieve.mockResolvedValue({ hits: [hit('c1')], reranked: false });
    create.mockRejectedValue(new OpenAI.APIError(500, undefined, 'boom', undefined));

    await expect(service.answer(dto())).rejects.toBeInstanceOf(BadGatewayException);
  });

  it('turns an empty answer into a 502', async () => {
    search.retrieve.mockResolvedValue({ hits: [hit('c1')], reranked: false });
    create.mockResolvedValue(completion(null, 'content_filter'));

    await expect(service.answer(dto())).rejects.toBeInstanceOf(BadGatewayException);
  });

  it('lets other errors through', async () => {
    search.retrieve.mockResolvedValue({ hits: [hit('c1')], reranked: false });
    create.mockRejectedValue(new TypeError('bug'));

    await expect(service.answer(dto())).rejects.toBeInstanceOf(TypeError);
  });
});
