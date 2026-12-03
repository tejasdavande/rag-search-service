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
- `health`: `GET /health`.
- `config`: environment validation at boot.

## Tech stack

- Node.js 22, TypeScript, NestJS 11
- Elasticsearch 9.5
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

The e2e suite boots the real app against Elasticsearch, so it needs `PORT` and `ELASTICSEARCH_URL` set (for example from `.env`, with Elasticsearch running). CI runs lint, the prettier check, the build, unit tests and e2e tests against an Elasticsearch service container.

## License

MIT
