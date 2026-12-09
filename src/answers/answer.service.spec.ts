import { BadGatewayException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';
import { ChunkHit } from '../chunks/chunk-hit';
import { SearchService } from '../search/search.service';
import { AnswerEvent } from './answer-event';
import {
  ANSWER_FAILED,
  ANSWER_MAX_TOKENS,
  AnswerService,
  NO_SOURCES_ANSWER,
} from './answer.service';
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

async function* chunksOf(...texts: (string | Error)[]) {
  for (const text of texts) {
    if (text instanceof Error) {
      throw text;
    }
    yield { choices: [{ index: 0, finish_reason: null, delta: { content: text } }] };
  }
}

async function collect(events: AsyncGenerator<AnswerEvent>): Promise<AnswerEvent[]> {
  const collected: AnswerEvent[] = [];
  for await (const event of events) {
    collected.push(event);
  }
  return collected;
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

  describe('stream', () => {
    const signal = new AbortController().signal;

    it('sends the sources, then the answer as it arrives, then the cited sources', async () => {
      search.retrieve.mockResolvedValue({ hits: [hit('c1'), hit('c2')], reranked: true });
      create.mockResolvedValue(chunksOf('Monthly ', '[2]', '.'));

      const events = await collect(await service.stream(dto(), signal));

      expect(events.map((event) => event.event)).toEqual([
        'sources',
        'delta',
        'delta',
        'delta',
        'done',
      ]);
      expect(events[0].data).toEqual({
        reranked: true,
        sources: [
          expect.objectContaining({ number: 1, chunkId: 'c1' }),
          expect.objectContaining({ number: 2, chunkId: 'c2' }),
        ],
      });
      expect(events.slice(1, 4).map((event) => event.data)).toEqual([
        { text: 'Monthly ' },
        { text: '[2]' },
        { text: '.' },
      ]);
      expect(events[4].data).toEqual({
        answer: 'Monthly [2].',
        citations: [expect.objectContaining({ number: 2, chunkId: 'c2' })],
      });
      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({ model: 'chat-model', stream: true }),
        { signal }
      );
    });

    it('streams the no-sources answer without calling the model', async () => {
      search.retrieve.mockResolvedValue({ hits: [], reranked: false });

      const events = await collect(await service.stream(dto(), signal));

      expect(events).toEqual([
        { event: 'sources', data: { reranked: false, sources: [] } },
        { event: 'delta', data: { text: NO_SOURCES_ANSWER } },
        { event: 'done', data: { answer: NO_SOURCES_ANSWER, citations: [] } },
      ]);
      expect(create).not.toHaveBeenCalled();
    });

    it('throws a 502 before any event when the model request fails', async () => {
      search.retrieve.mockResolvedValue({ hits: [hit('c1')], reranked: false });
      create.mockRejectedValue(new OpenAI.APIError(503, undefined, 'down', undefined));

      await expect(service.stream(dto(), signal)).rejects.toBeInstanceOf(BadGatewayException);
    });

    it('ends with an error event when the stream breaks', async () => {
      search.retrieve.mockResolvedValue({ hits: [hit('c1')], reranked: false });
      create.mockResolvedValue(chunksOf('Monthly', new Error('terminated')));

      const events = await collect(await service.stream(dto(), signal));

      expect(events.map((event) => event.event)).toEqual(['sources', 'delta', 'error']);
      expect(events[2].data).toEqual({ message: ANSWER_FAILED });
    });

    it('ends quietly when the client went away', async () => {
      const abort = new AbortController();
      search.retrieve.mockResolvedValue({ hits: [hit('c1')], reranked: false });
      create.mockResolvedValue(chunksOf('Monthly', new Error('aborted')));

      const events = service.stream(dto(), abort.signal);
      abort.abort();

      expect((await collect(await events)).map((event) => event.event)).toEqual([
        'sources',
        'delta',
      ]);
    });

    it('ends with an error event when the model streams no text', async () => {
      search.retrieve.mockResolvedValue({ hits: [hit('c1')], reranked: false });
      create.mockResolvedValue(chunksOf('', '  '));

      const events = await collect(await service.stream(dto(), signal));

      expect(events.map((event) => event.event)).toEqual(['sources', 'delta', 'error']);
    });
  });
});
