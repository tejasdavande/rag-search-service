import { randomBytes } from 'node:crypto';
import { appendFile, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { NestFactory } from '@nestjs/core';
import { FakeOpenAi } from '../test/fake-openai';
import { dropChunkIndexes } from '../test/drop-chunk-index';
import { EvalQuestion, firstRelevantRank, RetrievalScores, scoreRanks } from './retrieval-metrics';

const CORPUS_DIR = join(__dirname, 'corpus');
const QUESTIONS_FILE = join(__dirname, 'retrieval-questions.json');
const LIMIT = 10;
const KS = [1, 3, 5, 10];

interface EvalRun {
  label: string;
  strategy: 'heading' | 'fixed';
  mode: 'hybrid' | 'bm25' | 'knn';
  rerank: boolean;
}

interface RunResult {
  run: EvalRun;
  scores: RetrievalScores;
  missedAt5: string[];
}

async function main() {
  const fake = process.env.EVAL_FAKE_OPENAI === '1' ? new FakeOpenAi() : undefined;
  if (fake) {
    await fake.start();
    process.env.OPENAI_BASE_URL = fake.baseUrl;
    process.env.OPENAI_API_KEY = 'sk-fake';
  }
  const alias = `eval-chunks-${randomBytes(4).toString('hex')}`;
  process.env.CHUNKS_INDEX = alias;

  const { AppModule } = await import('../src/app.module');
  const { ChunkIndexService } = await import('../src/chunks/chunk-index.service');
  const { DocumentIngestionService } = await import('../src/documents/document-ingestion.service');
  const { SearchService } = await import('../src/search/search.service');
  const { RerankService } = await import('../src/reranking/rerank.service');

  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['warn', 'error'] });
  let failed = false;
  try {
    await app.get(ChunkIndexService).ensureIndex();
    const ingestion = app.get(DocumentIngestionService);
    for (const file of (await readdir(CORPUS_DIR)).filter((name) => name.endsWith('.md')).sort()) {
      const content = await readFile(join(CORPUS_DIR, file), 'utf8');
      await ingestion.ingestMarkdown({ source: file, content });
    }

    const questions = JSON.parse(await readFile(QUESTIONS_FILE, 'utf8')) as EvalQuestion[];
    const search = app.get(SearchService);
    const results: RunResult[] = [];
    for (const run of evalRuns(app.get(RerankService).enabled)) {
      const ranks: (number | null)[] = [];
      const missedAt5: string[] = [];
      for (const question of questions) {
        const { hits } = await search.retrieve(question.question, { ...run, limit: LIMIT });
        const rank = firstRelevantRank(
          question,
          hits.map((hit) => ({ source: hit.chunk.source, content: hit.chunk.content }))
        );
        ranks.push(rank);
        if (rank === null || rank > 5) {
          missedAt5.push(question.question);
        }
      }
      results.push({ run, scores: scoreRanks(ranks, KS), missedAt5 });
    }

    const report = formatReport(results, questions.length, fake !== undefined);
    console.log(report);
    if (process.env.GITHUB_STEP_SUMMARY) {
      await appendFile(process.env.GITHUB_STEP_SUMMARY, `${report}\n`);
    }
    failed = !meetsThreshold(results);
  } finally {
    await app.close();
    await dropChunkIndexes(alias);
    await fake?.stop();
  }

  if (failed) {
    process.exitCode = 1;
  }
}

function evalRuns(rerankerEnabled: boolean): EvalRun[] {
  const runs: EvalRun[] = [];
  for (const strategy of ['heading', 'fixed'] as const) {
    for (const mode of ['bm25', 'knn', 'hybrid'] as const) {
      runs.push({ label: `${mode} / ${strategy}`, strategy, mode, rerank: false });
    }
    if (rerankerEnabled) {
      runs.push({ label: `hybrid + rerank / ${strategy}`, strategy, mode: 'hybrid', rerank: true });
    }
  }
  return runs;
}

function formatReport(
  results: RunResult[],
  questionCount: number,
  fakeEmbeddings: boolean
): string {
  const percent = (value: number) => `${(value * 100).toFixed(1)}%`;
  const lines = [
    '## Retrieval eval',
    '',
    `${questionCount} questions, top ${LIMIT} per query.` +
      (fakeEmbeddings
        ? ' Fake bag-of-words embeddings, so knn and hybrid scores say little about real semantic search.'
        : ''),
    '',
    `| run | ${KS.map((k) => `recall@${k}`).join(' | ')} | MRR@${LIMIT} |`,
    `| --- | ${KS.map(() => '---:').join(' | ')} | ---: |`,
    ...results.map(
      ({ run, scores }) =>
        `| ${run.label} | ${KS.map((k) => percent(scores.recallAt[k])).join(' | ')} | ${scores.mrr.toFixed(3)} |`
    ),
  ];

  const hybridMisses = results.filter(
    ({ run, missedAt5 }) => run.mode === 'hybrid' && missedAt5.length
  );
  for (const { run, missedAt5 } of hybridMisses) {
    lines.push(
      '',
      `Not in the top 5 for ${run.label}:`,
      ...missedAt5.map((question) => `- ${question}`)
    );
  }
  return lines.join('\n');
}

function meetsThreshold(results: RunResult[]): boolean {
  const minimum = Number(process.env.EVAL_MIN_HYBRID_RECALL_AT_5 ?? 0);
  const below = results.filter(
    ({ run, scores }) => run.mode === 'hybrid' && !run.rerank && scores.recallAt[5] < minimum
  );
  for (const { run, scores } of below) {
    console.error(`${run.label}: recall@5 ${scores.recallAt[5].toFixed(3)} is below ${minimum}`);
  }
  return below.length === 0;
}

void main();
