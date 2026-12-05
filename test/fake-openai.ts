import { createHash } from 'node:crypto';
import { createServer, IncomingMessage, Server, ServerResponse } from 'node:http';
import { AddressInfo } from 'node:net';

export interface EmbeddingRequest {
  model: string;
  input: string[];
  dimensions: number;
  encoding_format?: string;
}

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
  private failures: number[] = [];
  private server?: Server;

  get baseUrl(): string {
    const { port } = this.server!.address() as AddressInfo;
    return `http://127.0.0.1:${port}/v1`;
  }

  failNext(...statuses: number[]) {
    this.failures.push(...statuses);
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

    if (req.method !== 'POST' || req.url !== '/v1/embeddings') {
      return send(res, 404, { error: { message: `no route ${req.method} ${req.url}` } });
    }
    const status = this.failures.shift();
    if (status) {
      return send(res, status, { error: { message: `fake failure ${status}` } });
    }

    const body = JSON.parse(Buffer.concat(chunks).toString()) as EmbeddingRequest;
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
