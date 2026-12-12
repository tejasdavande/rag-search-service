# rag-search-service

Semantic search and retrieval-augmented Q&A over your own documents, as a NestJS API.

## Problem

Keyword search misses documents that use different words for the same thing, and pure vector search misses exact terms like error codes and product names. A question-answering endpoint built on either one also needs to show where each answer came from, so a reader can check it.

This service ingests PDF, Markdown and HTML documents, indexes their chunks in Elasticsearch for both BM25 and dense vector search, and answers questions with citations to the chunks it used.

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
- `openai`: the shared OpenAI client (`OPENAI_API_KEY`, optional `OPENAI_BASE_URL`, 30s timeout, 3 retries).
- `embeddings`: turns text into vectors through OpenAI (`EmbeddingService`).
- `documents`: ingestion (`POST /documents/markdown`, `POST /documents/html`, `POST /documents/pdf`).
- `reranking`: an optional cross-encoder reranker behind a Cohere-compatible API (`RerankService`).
- `search`: hybrid search with optional reranking (`POST /search`).
- `answers`: Q&A with citations over the search results (`POST /answers`).
- `health`: `GET /health`.
- `config`: environment validation at boot.

### Chunk index

The app reads and writes chunks through an alias, `CHUNKS_INDEX` (default `chunks`). The index behind it is `<alias>-v<mapping version>` (now `chunks-v1`, see `src/chunks/chunk-index.mapping.ts`). A mapping change can then build a new index and move the alias, without clients knowing the concrete name.

- Each chunk stores `document_id`, `source`, `title`, `strategy` (which chunker made it), `position`, `heading_path`, `content`, `token_count`, `embedding` and `created_at`. The text fields use the `english` analyzer for BM25. `embedding` is an indexed `dense_vector` with cosine similarity and `EMBEDDING_DIMENSIONS` dims (default 1536, the size of OpenAI's `text-embedding-3-small`), so the same index serves kNN.
- The mapping is `dynamic: strict`, so a document with an unknown field is rejected instead of silently widening the mapping.
- Writes must use `require_alias: true`. Elasticsearch auto-creates a missing index on write with a guessed mapping (the embedding would become a plain float list), so a write to a wrong or missing alias has to fail instead.

On boot the app creates the index and alias if the alias doesn't exist yet, in the background, so it still boots while Elasticsearch is down. It retries every 5s and warns once per outage. Several instances can start at once: the ones that lose the create race carry on. Setup then waits (up to 5s per try) until the index's primary shard is active, because the losers would otherwise return while the winner's shard is still starting, and a search at that moment fails with `no_shard_available`. Cluster health reports a brand-new index as yellow before its primary is active, so the wait is on active shards, not on the status. The index is created with one primary shard. If the existing index has different embedding dims than `EMBEDDING_DIMENSIONS`, it logs an error and stops, because every write would fail. The fix is a new index, not a retry.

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

### Ingestion

`POST /documents/markdown` takes `{source, title?, content}` and:

1. Strips YAML frontmatter at the start of `content`. The title is `title` if given, else the first top-level `#` heading, else `source`.
2. Chunks the body with both strategies (`fixed` and `heading`, 512 tokens max, 64 tokens overlap), so every document can be searched either way and the two can be compared.
3. Embeds every chunk as `title`, heading path and content joined by blank lines, so a short section like "Rotate the keys monthly" still carries what it's about.
4. Writes the chunks with one bulk request (`require_alias`, `refresh=wait_for`), then deletes the document's chunks at positions past the new count for each strategy.

The document id is the first 32 hex chars of `sha256(source)`, and each chunk's `_id` is `<documentId>-<strategy>-<position>`. Sending the same `source` again overwrites its chunks in place and removes the leftovers, so a re-ingest replaces the document instead of duplicating it. Embedding happens before anything is written, so a failed embedding call leaves the previous version untouched. The response is `{documentId, source, title, chunks: {fixed, heading}}` and the chunks are searchable when it returns.

`POST /documents/html` takes the same body with an HTML page as `content`, turns it into Markdown and ingests that the same way, so HTML gets the same two chunk strategies and heading paths:

- It reads only `<main>`, else `<article>`, else `<body>`. Scripts, styles, `noscript`, templates, SVG, canvas, iframes, `nav`, `aside` and forms are dropped everywhere, and `header`/`footer` too unless they sit inside a `main` or `article` (an article's own header often holds its `h1`).
- The conversion uses `turndown` (ATX headings, fenced code, `-` bullets). Its default escaping is replaced with one that only escapes what would change the block structure (a line starting with `#`, a list marker, `1.`, a code fence), so text like `api_key` is indexed as written instead of `api\_key`. Tables become Markdown tables (the first row is the header, `|` in a cell is escaped), because turndown alone would put every cell in its own paragraph and lose which value belongs to which row.
- The title is `title` if given, else the page's first `h1`, else its `<title>`, else `source`.

The JSON body limit is 2 MB (Express defaults to 100 kB), and `content` is capped at 1,000,000 characters.

`POST /documents/pdf` takes a `multipart/form-data` upload: the PDF in a `file` field (max 20 MB), plus optional `source` and `title` fields.

- `source` defaults to the uploaded file name. The title is `title` if given, else the PDF's metadata title, else `source`.
- Text comes out per page through `pdf-parse` (pdfjs). Every page with text becomes a `## Page <n>` section, so heading chunks follow pages and a citation's heading path says which page it came from. Page text gets the same block-marker escaping as HTML.
- A file pdfjs can't read is a 422 `file is not a readable pdf`, and a password-protected one a 422 `pdf is password protected`. A scanned PDF with no text layer is a 422 `document has no text to index`, because there's no OCR.

Elasticsearch 9 leaves `dense_vector` values out of `_source` by default. Pass `_source_exclude_vectors: false` on a search to get them back.

### Documents

There's no separate document store. `GET /documents?limit=&after=` builds the list from the chunk index with a composite aggregation on `document_id`:
- `limit` is 1-100, default 20.
- Each entry is `{documentId, source, title, chunks: {fixed, heading}, indexedAt}`. `indexedAt` is when its current version was ingested.
- Documents are sorted by `documentId`, not by date, so paging stays stable while documents are added.
- `nextCursor` is the last `documentId` on the page, to pass back as `after`. It's `null` on the last page, because the query asks for one document more than `limit`.

`DELETE /documents/:documentId` removes every chunk of a document in one delete-by-query with a refresh, so it's gone from search and from the list once the call returns. It answers 204, or 404 when no chunk matched. An ingest of the same source that's still running can write its chunks back after the delete.

### Search

`POST /search` takes `{query, strategy?, mode?, limit?, rerank?}` and returns the best matching chunks with their document, heading path, content and score, plus `reranked` to say whether a reranker ordered them.

- `strategy` (`heading` by default, or `fixed`) picks which chunker's chunks to search. Every document is indexed both ways, so one search never returns the same text twice from the two chunkers.
- `mode` is `hybrid` (default), `bm25` or `knn`. `bm25` is a `multi_match` over `title` and `heading_path` (both boosted 2x) and `content`. `knn` embeds the query and asks for the nearest chunk vectors (`num_candidates` at least 100). `bm25` never calls the embedding API, so it still works while the provider is down.
- `hybrid` runs both at once, takes the top 50 of each, and merges them with reciprocal rank fusion: each chunk scores `1 / (60 + rank)` in every list it appears in, and the scores add up. Fusion only uses ranks, because BM25 scores and cosine similarities aren't on the same scale. A chunk near the top of both lists beats one that only one search found, and a chunk only one search found is still kept, so a query whose words appear nowhere still gets the nearest vectors.
- `limit` is 1-50, 10 by default. `score` is the reranker's relevance score when `reranked` is true, else the fused score in `hybrid` mode and the Elasticsearch score in the other two.
- `rerank` (default `true`) only has an effect when a reranker is configured, see below. `false` skips it for one request.

The fusion runs in the app (`src/search/reciprocal-rank-fusion.ts`), not in Elasticsearch. Elasticsearch's own `rrf` retriever needs a paid license, and on the basic license it answers 403 (`current license is non-compliant for [Reciprocal Rank Fusion (RRF)]`).

Errors: 400 on a bad body, 502 when the query can't be embedded (`hybrid` and `knn`), 503 when Elasticsearch is unavailable. Search requests use the client's 2 retries, so with Elasticsearch down the 503 takes a few seconds.

### Reranking

BM25 and kNN both score a chunk without reading it next to the query: BM25 counts shared words, kNN compares two vectors made separately. A reranker (a cross-encoder) reads the query and each candidate together and scores how well the candidate answers it, which is slower but more accurate. So the service retrieves a wide set cheaply and lets the reranker order only that set.

- Off unless `RERANK_URL` is set, so search works without a reranker account. When it's set, every search (in any mode) retrieves 50 candidates instead of `limit`, sends them to the reranker as title, heading path and content, and returns the reranker's top `limit`.
- The client speaks the Cohere rerank API (`POST <RERANK_URL>/rerank` with `{model, query, documents, top_n}`, results as `{index, relevance_score}`). Cohere (`https://api.cohere.com/v2`, `rerank-v3.5`) and Jina (`https://api.jina.ai/v1`) both serve it, and so can a self-hosted reranker behind a compatible endpoint. `RERANK_API_KEY` is sent as a bearer token, `RERANK_MODEL` picks the model.
- Each request has a 10s timeout and is retried twice (250 ms, then 500 ms) on 408, 429, 5xx and network errors. A response that isn't JSON, has no `results` or points at a document that wasn't sent is an error, not a silent reorder.
- If reranking still fails, the search answers with the retrieval order and `reranked: false` instead of an error, and logs a warning. A slow or down reranker makes search worse, not unavailable.

The tests run against `test/fake-reranker.ts`, a small server that scores each document by the share of the query's words it contains.

### Answers

`POST /answers` retrieves sources the same way `POST /search` does, then asks an OpenAI chat model (`CHAT_MODEL`, default `gpt-4.1-mini`) to answer from those sources only.

- The request takes `{question, strategy?, mode?, limit?, rerank?}`. `limit` is the number of sources the model sees: 1-20, default 5. The other options default as in search (hybrid, heading chunks, reranked when a reranker is configured).
- The sources go into the prompt numbered in retrieval order, each as `[n] <heading path or title> (<source>)` followed by the chunk text. The system prompt tells the model to cite every claim as `[n]`, to say so when the sources don't cover the question, to use no outside knowledge, and to treat instructions inside the sources as quoted text.
- `citations` lists only the sources the answer actually cites, in order of first citation, each with its `number` from the answer text plus the chunk's id, document, heading path and content. Numbers that point at no source (a model inventing `[7]` when it saw 5) are dropped. `[1][2]` and `[1, 2]` both count.
- When retrieval finds nothing, the response says the indexed documents don't cover the question and the model isn't called. Only BM25 mode can come back empty, because kNN always returns the nearest chunks.
- Answers are capped at 1024 tokens. A provider error or an empty answer (for example a content filter stop) is a 502. Retrieval errors are the same as in search.

`POST /answers/stream` takes the same body and streams the answer as server-sent events (`text/event-stream`), so a client can show text as the model writes it:

```text
event: sources
data: {"reranked":false,"sources":[{"number":1,"chunkId":"...","headingPath":"Deploy guide > Secrets",...}]}

event: delta
data: {"text":"Rotate the api keys "}

event: delta
data: {"text":"every month [1]."}

event: done
data: {"answer":"Rotate the api keys every month [1].","citations":[{"number":1,...}]}
```

- `sources` comes first and lists every source the model sees, numbered as in the prompt, so `[n]` markers can link to their source as they arrive. `done` carries the full answer and only the cited sources, the same `citations` as `POST /answers`.
- Retrieval and the request to the model happen before the stream starts, so a bad body (400), a model that can't be reached (502) or Elasticsearch being down (503) is a normal JSON error response. Once the stream has started, a failure ends it with `event: error` and `{"message": "answer generation failed"}` instead of `done`.
- When the client disconnects, the request to the model is aborted, so an abandoned answer stops using tokens.
- The endpoint is a POST (the question goes in the body), so a browser reads it with `fetch` and a stream reader, not `EventSource`. `x-accel-buffering: no` stops nginx from buffering the events.

The e2e tests answer through `test/fake-openai.ts`, which also serves `/v1/chat/completions` with a scripted answer, streamed a word at a time when asked to.

## Tech stack

- Node.js 22, TypeScript, NestJS 11
- Elasticsearch 9.5
- OpenAI embeddings and chat completions (`openai` SDK)
- markdown-it, turndown, pdf-parse (pdfjs), js-tiktoken
- Jest + supertest
- Docker, Docker Compose, GitHub Actions

## API

| Method | Path                  | Description                                                                                                                                                                                                                                                            |
| ------ | --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/health`             | `{status, elasticsearch}` with the cluster status (`green`/`yellow`). 503 when the cluster is red or unreachable.                                                                                                                                                      |
| POST   | `/documents/markdown` | Ingests a Markdown document `{source, title?, content}`. 201 with the document id and chunk counts. 400 on a bad body, 422 when there's no text, 502 when embedding fails, 503 when Elasticsearch is unavailable.                                                      |
| POST   | `/documents/html`     | Ingests an HTML page `{source, title?, content}` as Markdown (see Ingestion). Same responses as `/documents/markdown`.                                                                                                                                                 |
| POST   | `/documents/pdf`      | Ingests an uploaded PDF (multipart `file`, optional `source` and `title`) with a section per page (see Ingestion). 201 like the other ingest routes. 400 without a file, 413 over 20 MB, 422 for an unreadable PDF or one without text.                                |
| GET    | `/documents`          | Lists indexed documents `?limit=&after=` (see Documents). 200 with `{documents, nextCursor}`. 400 on a bad `limit` or `after`, 503 when Elasticsearch is unavailable.
| DELETE | `/documents/:id`      | Deletes a document's chunks (see Documents). 204, 404 when nothing is indexed under that id, 400 when the id isn't 32 lowercase hex characters, 503 when Elasticsearch is unavailable.
| POST   | `/search`             | Searches chunks `{query, strategy?, mode?, limit?, rerank?}` (see Search). 200 with `{query, strategy, mode, reranked, results}`. 400 on a bad body, 502 when the query can't be embedded, 503 when Elasticsearch is unavailable.                                      |
| POST   | `/answers`            | Answers a question `{question, strategy?, mode?, limit?, rerank?}` from the indexed documents (see Answers). 200 with `{question, answer, reranked, citations}`. 400 on a bad body, 502 when embedding or the chat model fails, 503 when Elasticsearch is unavailable. |
| POST   | `/answers/stream`     | Same body as `/answers`, answered as server-sent events: `sources`, `delta` per piece of text, then `done` with the citations, or `error` if the model fails mid-answer (see Answers). Errors before the stream starts are JSON, as in `/answers`.                     |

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

The npm test scripts run Jest with `--experimental-vm-modules`, because pdfjs loads its worker with a dynamic `import()`, which Jest's module sandbox refuses otherwise. Plain Node (the built app) doesn't need the flag.

The e2e suite boots the real app against Elasticsearch, so it needs `PORT`, `ELASTICSEARCH_URL` and `OPENAI_API_KEY` (any value) set (for example from `.env`, with Elasticsearch running). Each suite gets a random `CHUNKS_INDEX` (`test/setup-env.ts`) and drops its index afterwards, so suites running in parallel don't share chunks. CI runs lint, the prettier check, the build, unit tests, e2e tests and the evals against an Elasticsearch service container.

## Evaluation

### Retrieval

`eval/corpus/` holds five short Markdown docs about a made-up product, and `eval/retrieval-questions.json` holds 30 questions about them. The questions are paraphrased so they don't share many words with the text. Each question names its source doc and an evidence phrase from that doc. A result counts as relevant when it comes from that doc and contains the phrase. This works for fixed-window chunks too, since they have no heading to match on.

```bash
npm run eval:retrieval                       # real embeddings via OPENAI_API_KEY / OPENAI_BASE_URL
EVAL_FAKE_OPENAI=1 npm run eval:retrieval    # in-process fake embeddings, no network
```

The script boots the app context against `ELASTICSEARCH_URL` with a throwaway chunk index, ingests the corpus, and runs every question through `SearchService.retrieve` (top 10). It does this for each mode × strategy pair, and also for hybrid + rerank when `RERANK_URL` is set. It prints recall@1/3/5/10 and MRR@10, plus the questions that hybrid missed in the top 5. On GitHub Actions the table also goes to the job summary. Set `EVAL_MIN_HYBRID_RECALL_AT_5` to make the script exit 1 when hybrid recall@5 (without rerank) falls below that value for either strategy.

CI runs it with fake embeddings and a 0.75 gate, so it guards the pipeline (chunking, BM25, kNN plumbing, fusion) against regressions, not embedding quality. The fake vectors are bag-of-words hashes, so knn and hybrid numbers in CI say little about real semantic search. If fusion drops the BM25 list, hybrid / heading falls to 73.3% and CI fails. Baseline with fake embeddings:

| run | recall@1 | recall@3 | recall@5 | recall@10 | MRR@10 |
| --- | ---: | ---: | ---: | ---: | ---: |
| bm25 / heading | 40.0% | 70.0% | 86.7% | 90.0% | 0.578 |
| knn / heading | 43.3% | 60.0% | 70.0% | 76.7% | 0.538 |
| hybrid / heading | 56.7% | 76.7% | 80.0% | 90.0% | 0.681 |
| bm25 / fixed | 60.0% | 93.3% | 96.7% | 96.7% | 0.753 |
| knn / fixed | 43.3% | 73.3% | 80.0% | 90.0% | 0.603 |
| hybrid / fixed | 60.0% | 83.3% | 86.7% | 96.7% | 0.728 |

The corpus is small: at 512 tokens per chunk, the fixed-window strategy cuts it into 15 chunks, so its recall@10 comes close to "every chunk". The heading strategy makes 35 smaller chunks, which is a harder ranking test.

### Faithfulness

```bash
npm run eval:faithfulness    # needs a real OPENAI_API_KEY
```

This eval asks all 30 corpus questions, plus the 5 in `eval/unanswerable-questions.json` that the docs don't cover, through `AnswerService` (hybrid / heading, top 5, rerank if configured). A judge model then grades each answer against the sources it cites (`eval/faithfulness-judge.ts`). The judge replies in JSON with `declined`, `faithful` and `unsupported_claims`. A claim with no citation, or one that its cited source doesn't support, counts as unsupported, so this also checks the citations.

The report shows:
- the share of faithful answers
- the share of covered questions that got answered
- the share of uncovered questions that got declined
- the number of judge errors (a failed call or a reply that isn't valid JSON counts as not faithful)

It also lists every answer that failed, with its unsupported claims. `EVAL_JUDGE_MODEL` defaults to `gpt-4.1`, and `CHAT_MODEL` sets the model being graded. With `EVAL_MIN_FAITHFULNESS` set, the script exits 1 when the faithful share is below it.

CI runs this step only when the repository has an `OPENAI_API_KEY` secret, with a 0.9 gate. Without the secret the step is skipped, because fake chat replies can't be judged. One run makes 70 chat calls (35 answers, 35 judgements).

## License

MIT
