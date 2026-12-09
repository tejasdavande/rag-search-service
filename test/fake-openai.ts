import { createHash } from 'node:crypto';
import { createServer, IncomingMessage, Server, ServerResponse } from 'node:http';
import { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';

export interface EmbeddingRequest {
  model: string;
  input: string[];
  dimensions: number;
  encoding_format?: string;
}

export interface ChatRequest {
  model: string;
  messages: { role: string; content: string }[];
  max_completion_tokens?: number;
  stream?: boolean;
}

export const DEFAULT_FAKE_ANSWER = 'The sources answer this [1].';

// Words hashed into buckets, so texts that share words end up close under cosine similarity.
export function fakeEmbedding(text: string, dimensions: number): number[] {
  const vector = new Array<number>(dimensions).fill(0);
  for (const word of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
    vector[createHash('sha1').update(word).digest().readUInt32BE(0) % dimensions] += 1;
  }

  const norm = Math.hypot(...vector);
  return norm === 0 ? vector.map((_, i) => (i === 0 ? 1 : 0)) : vector.map((v) => v / norm);
}

export class FakeOpenAi {
  readonly requests: EmbeddingRequest[] = [];
  readonly chatRequests: ChatRequest[] = [];
  private failures: number[] = [];
  private chatFailures: number[] = [];
  private answers: string[] = [];
  private streamDelayMs = 0;
  private breakNext = false;
  abortedStreams = 0;
  private server?: Server;

  get baseUrl(): string {
    const { port } = this.server!.address() as AddressInfo;
    return `http://127.0.0.1:${port}/v1`;
  }

  failNext(...statuses: number[]) {
    this.failures.push(...statuses);
  }

  failNextChat(...statuses: number[]) {
    this.chatFailures.push(...statuses);
  }

  answerNext(...answers: string[]) {
    this.answers.push(...answers);
  }

  delayStream(ms: number) {
    this.streamDelayMs = ms;
  }

  breakNextStream() {
    this.breakNext = true;
  }

  async start(): Promise<void> {
    this.server = createServer((req, res) => void this.handle(req, res));
    await new Promise<void>((resolve) => this.server!.listen(0, '127.0.0.1', resolve));
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) => this.server?.close(() => resolve()) ?? resolve());
  }

  private async handle(req: IncomingMessage, res: ServerResponse) {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(chunk as Buffer);
    }

    const body: unknown = JSON.parse(Buffer.concat(chunks).toString() || 'null');
    if (req.method === 'POST' && req.url === '/v1/embeddings') {
      return this.embeddings(res, body as EmbeddingRequest);
    }
    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      return this.chat(res, body as ChatRequest);
    }
    send(res, 404, { error: { message: `no route ${req.method} ${req.url}` } });
  }

  private chat(res: ServerResponse, body: ChatRequest) {
    const status = this.chatFailures.shift();
    if (status) {
      return send(res, status, { error: { message: `fake failure ${status}` } });
    }

    this.chatRequests.push(body);
    const answer = this.answers.shift() ?? DEFAULT_FAKE_ANSWER;
    if (body.stream) {
      return this.streamChat(res, body, answer);
    }
    send(res, 200, {
      id: `chatcmpl-${this.chatRequests.length}`,
      object: 'chat.completion',
      created: Math.floor(Date.now() / 1000),
      model: body.model,
      choices: [
        {
          index: 0,
          finish_reason: 'stop',
          message: { role: 'assistant', content: answer },
        },
      ],
    });
  }

  // Streams the answer a word at a time, like the real api sends a few tokens per chunk.
  private async streamChat(res: ServerResponse, body: ChatRequest, answer: string) {
    const breakAfterFirst = this.breakNext;
    this.breakNext = false;
    let closed = false;
    res.on('close', () => {
      if (!res.writableFinished) {
        closed = true;
        this.abortedStreams += 1;
      }
    });
    const write = (delta: Record<string, string>, finishReason: string | null) =>
      res.write(
        `data: ${JSON.stringify({
          id: `chatcmpl-${this.chatRequests.length}`,
          object: 'chat.completion.chunk',
          created: Math.floor(Date.now() / 1000),
          model: body.model,
          choices: [{ index: 0, delta, finish_reason: finishReason }],
        })}\n\n`
      );

    res.writeHead(200, { 'content-type': 'text/event-stream' });
    write({ role: 'assistant', content: '' }, null);
    for (const piece of answer.match(/\S+\s*/g) ?? []) {
      if (this.streamDelayMs > 0) {
        await sleep(this.streamDelayMs);
      }
      if (closed) {
        return;
      }
      write({ content: piece }, null);
      if (breakAfterFirst) {
        await sleep(50);
        res.destroy();
        return;
      }
    }
    write({}, 'stop');
    res.end('data: [DONE]\n\n');
  }

  private embeddings(res: ServerResponse, body: EmbeddingRequest) {
    const status = this.failures.shift();
    if (status) {
      return send(res, status, { error: { message: `fake failure ${status}` } });
    }

    this.requests.push(body);
    send(res, 200, {
      object: 'list',
      model: body.model,
      usage: { prompt_tokens: 0, total_tokens: 0 },
      data: body.input.map((text, index) => ({
        object: 'embedding',
        index,
        embedding: fakeEmbedding(text, body.dimensions),
      })),
    });
  }
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}
