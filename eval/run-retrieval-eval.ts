import { RerankService } from '../src/reranking/rerank.service';
import { SearchService } from '../src/search/search.service';
import { readEvalJson, runWithEvalApp, writeReport } from './eval-app';
import { EvalQuestion, firstRelevantRank, RetrievalScores, scoreRanks } from './retrieval-metrics';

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

export async function main() {
  const fakeOpenAi = process.env.EVAL_FAKE_OPENAI === '1';
  await runWithEvalApp({ fakeOpenAi }, async (app) => {
    const questions = await readEvalJson<EvalQuestion[]>('retrieval-questions.json');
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

    await writeReport(formatReport(results, questions.length, fakeOpenAi));
    return meetsThreshold(results);
  });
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

if (require.main === module) {
  void main();
}
