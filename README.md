# rag-search-service

Semantic search and retrieval-augmented Q&A over your own documents, as a NestJS API.

## Problem

Keyword search misses documents that use different words for the same thing, and pure vector search misses exact terms like error codes and product names. A question-answering endpoint built on either one also needs to show where each answer came from, so a reader can check it.

This service is being built to ingest PDF, Markdown and HTML documents, index their chunks in Elasticsearch for both BM25 and dense vector search, and answer questions with citations to the chunks it used.

## Architecture

```mermaid
flowchart LR
  client[Client] --> api[NestJS API]
  api --> es[(Elasticsearch)]
```

Elasticsearch holds the chunks, their embeddings and the BM25 index. The API talks to it through the official `@elastic/elasticsearch` client, registered once in a global `ElasticsearchModule` and closed on shutdown.

Modules:

- `elasticsearch`: the shared client (`ELASTICSEARCH_URL`, optional `ELASTICSEARCH_API_KEY`, 10s request timeout, 2 retries).
- `chunking`: the two chunking strategies (plain functions, no Elasticsearch).
- `chunks`: the chunk index (`ChunkIndexService`).
- `embeddings`: turns text into vectors through OpenAI (`EmbeddingService`).
- `health`: `GET /health`.
- `config`: environment validation at boot.

### Chunk index

The app reads and writes chunks through an alias, `CHUNKS_INDEX` (default `chunks`). The index behind it is `<alias>-v<mapping version>` (now `chunks-v1`, see `src/chunks/chunk-index.mapping.ts`). A mapping change can then build a new index and move the alias, without clients knowing the concrete name.

- Each chunk stores `document_id`, `source`, `title`, `strategy` (which chunker made it), `position`, `heading_path`, `content`, `token_count`, `embedding` and `created_at`. The text fields use the `english` analyzer for BM25. `embedding` is an indexed `dense_vector` with cosine similarity and `EMBEDDING_DIMENSIONS` dims (default 1536, the size of OpenAI's `text-embedding-3-small`), so the same index serves kNN.
- The mapping is `dynamic: strict`, so a document with an unknown field is rejected instead of silently widening the mapping.
- Writes must use `require_alias: true`. Elasticsearch auto-creates a missing index on write with a guessed mapping (the embedding would become a plain float list), so a write to a wrong or missing alias has to fail instead.

On boot the app creates the index and alias if the alias doesn't exist yet, in the background, so it still boots while Elasticsearch is down. It retries every 5s and warns once per outage. Several instances can start at once: the ones that lose the create race carry on. If the existing index has different embedding dims than `EMBEDDING_DIMENSIONS`, it logs an error and stops, because every write would fail. The fix is a new index, not a retry.

### Chunking

Two strategies, so retrieval quality can be compared between them. Both take `maxTokens` and `overlapTokens`, and both count tokens with OpenAI's `cl100k_base` encoding (`js-tiktoken`), the one the embedding model uses, so a chunk's size is measured the way the embedding API measures it.

- `fixed` (`src/chunking/fixed-window.chunker.ts`): ignores structure. It packs whole words into windows of at most `maxTokens`, and each window starts with the last words of the previous one, up to `overlapTokens`.
- `heading` (`src/chunking/markdown-heading.chunker.ts`): parses Markdown with `markdown-it` (CommonMark) and splits it into sections at headings. Each chunk keeps its heading path (e.g. `Guide > Install > Docker`). A section that's too big splits between blocks (paragraphs, lists, code fences, tables), and only a single block that alone exceeds `maxTokens` splits between words. Chunks are sliced from the original source lines, so code and tables keep their formatting, and a `#` comment inside a code fence isn't a heading. A heading with no text of its own before the next heading makes no chunk, only a part of its children's paths.

In both, overlap only carries whole units, never the whole previous chunk, and shrinks when the next unit needs the room, so no chunk goes over `maxTokens`. A single word longer than `maxTokens` (a base64 blob, a minified line) is cut in halves until each piece fits. Special-token text such as `<|endoftext|>` inside a document is counted as plain text (`js-tiktoken` throws on it by default).

### Embeddings

`EmbeddingService.embed(texts)` returns one vector per text, in input order, from OpenAI's embeddings API (`openai` SDK, `EMBEDDING_MODEL`, default `text-embedding-3-small`). It asks for `EMBEDDING_DIMENSIONS` dims, the same setting as the index mapping, so the vectors always fit the index. A response with the wrong number of vectors or the wrong size fails instead of reaching Elasticsearch.

- Texts go in batches of at most 256 inputs and 100k tokens (OpenAI allows 2048 inputs and 300k tokens per request). Batches are sent one after another, which is gentler on rate limits. A text must have 1-8191 tokens, the model's input limit.
- The SDK retries 429s, 5xx and connection errors 3 times with backoff, with a 30s timeout per request. Anything left over becomes an `EmbeddingFailedError`, so callers don't depend on SDK error types.
- `OPENAI_BASE_URL` points the client at any OpenAI-compatible endpoint. The tests use it to run against a small fake server (`test/fake-openai.ts`) that hashes words into vector buckets, so similar texts get similar vectors and no real API key is needed.

## Tech stack

- Node.js 22, TypeScript, NestJS 11
- Elasticsearch 9.5
- OpenAI embeddings (`openai` SDK)
- markdown-it, js-tiktoken
- Jest + supertest
- Docker, Docker Compose, GitHub Actions

## API

| Method | Path      | Description                                                                                                      |
| ------ | --------- | ---------------------------------------------------------------------------------------------------------------- |
| GET    | `/health` | `{status, elasticsearch}` with the cluster status (`green`/`yellow`). 503 when the cluster is red or unreachable. |

The health check asks the cluster with a 1s timeout and no retries, so it answers quickly while Elasticsearch is down. The app boots even when Elasticsearch is down.

## Quick start

```bash
cp .env.example .env
docker compose up -d --build
curl localhost:3000/health
```

To run the API on the host instead, start only Elasticsearch with `docker compose up -d elasticsearch`, then run `npm install` and `npm run start:dev`.

Compose turns off Elasticsearch's disk watermark check, because a nearly full dev laptop disk would otherwise make the indices read-only.

## Tests

```bash
npm test
npm run test:e2e
```

The e2e suite boots the real app against Elasticsearch, so it needs `PORT`, `ELASTICSEARCH_URL` and `OPENAI_API_KEY` (any value) set (for example from `.env`, with Elasticsearch running). Each suite gets a random `CHUNKS_INDEX` (`test/setup-env.ts`) and drops its index afterwards, so suites running in parallel don't share chunks. CI runs lint, the prettier check, the build, unit tests and e2e tests against an Elasticsearch service container.

## License

MIT
