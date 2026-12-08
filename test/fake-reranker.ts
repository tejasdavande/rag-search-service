import {
  createServer,
  IncomingHttpHeaders,
  IncomingMessage,
  Server,
  ServerResponse,
} from 'node:http';
import { AddressInfo } from 'node:net';

export interface RerankCall {
  headers: IncomingHttpHeaders;
  body: { model: string; query: string; documents: string[]; top_n: number };
}

function words(text: string): Set<string> {
  return new Set(text.toLowerCase().match(/[a-z0-9]+/g) ?? []);
}

// Share of the query's words that appear in the document, so the fake ranks by plain word overlap.
export function fakeRelevance(query: string, document: string): number {
  const queryWords = words(query);
  const documentWords = words(document);
  const shared = [...queryWords].filter((word) => documentWords.has(word)).length;

  return queryWords.size === 0 ? 0 : shared / queryWords.size;
}

export class FakeReranker {
  readonly calls: RerankCall[] = [];
  private replies: Array<{ status: number; body: string }> = [];
  private server?: Server;

  get baseUrl(): string {
    const { port } = this.server!.address() as AddressInfo;
    return `http://127.0.0.1:${port}/v2`;
  }

  failNext(...statuses: number[]) {
    this.replies.push(
      ...statuses.map((status) => ({ status, body: JSON.stringify({ message: `fake ${status}` }) }))
    );
  }

  replyNext(status: number, body: string) {
    this.replies.push({ status, body });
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

    if (req.method !== 'POST' || req.url !== '/v2/rerank') {
      return send(res, 404, JSON.stringify({ message: `no route ${req.method} ${req.url}` }));
    }
    const reply = this.replies.shift();
    if (reply) {
      return send(res, reply.status, reply.body);
    }

    const body = JSON.parse(Buffer.concat(chunks).toString()) as RerankCall['body'];
    this.calls.push({ headers: req.headers, body });
    const results = body.documents
      .map((document, index) => ({ index, relevance_score: fakeRelevance(body.query, document) }))
      .sort((a, b) => b.relevance_score - a.relevance_score || a.index - b.index)
      .slice(0, body.top_n);
    send(res, 200, JSON.stringify({ id: 'fake', results }));
  }
}

function send(res: ServerResponse, status: number, body: string) {
  res.writeHead(status, { 'content-type': 'application/json' }).end(body);
}
