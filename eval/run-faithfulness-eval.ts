import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';
import { AnswerService } from '../src/answers/answer.service';
import { readEvalJson, runWithEvalApp, writeReport } from './eval-app';
import {
  AnswerExpectation,
  buildJudgeMessages,
  FaithfulnessScores,
  JudgedAnswer,
  JudgeVerdict,
  parseJudgeVerdict,
  scoreJudgedAnswers,
} from './faithfulness-judge';
import { EvalQuestion } from './retrieval-metrics';

const DEFAULT_JUDGE_MODEL = 'gpt-4.1';

interface JudgedCase extends JudgedAnswer {
  question: string;
  answer: string;
}

export async function main() {
  await runWithEvalApp({ fakeOpenAi: false }, async (app) => {
    const covered = await readEvalJson<EvalQuestion[]>('retrieval-questions.json');
    const notCovered = await readEvalJson<string[]>('unanswerable-questions.json');
    const cases: { question: string; expect: AnswerExpectation }[] = [
      ...covered.map(({ question }) => ({ question, expect: 'answer' as const })),
      ...notCovered.map((question) => ({ question, expect: 'decline' as const })),
    ];

    const answers = app.get(AnswerService);
    const openai = app.get(OpenAI);
    const judgeModel = process.env.EVAL_JUDGE_MODEL || DEFAULT_JUDGE_MODEL;
    const judged: JudgedCase[] = [];
    for (const { question, expect } of cases) {
      const response = await answers.answer({
        question,
        strategy: 'heading',
        mode: 'hybrid',
        limit: 5,
        rerank: true,
      });
      const verdict = await judge(
        openai,
        judgeModel,
        question,
        response.answer,
        response.citations
      );
      judged.push({ question, expect, answer: response.answer, verdict });
    }

    const scores = scoreJudgedAnswers(judged);
    const chatModel = app.get(ConfigService).getOrThrow<string>('CHAT_MODEL');
    await writeReport(formatReport(scores, judged, chatModel, judgeModel));
    return meetsThreshold(scores);
  });
}

async function judge(
  openai: OpenAI,
  model: string,
  question: string,
  answer: string,
  citations: { number: number; source: string; content: string }[]
): Promise<JudgeVerdict | null> {
  try {
    const completion = await openai.chat.completions.create({
      model,
      messages: buildJudgeMessages(question, answer, citations),
      response_format: { type: 'json_object' },
    });
    return parseJudgeVerdict(completion.choices[0]?.message.content ?? '');
  } catch (error) {
    console.error(
      `judge failed for "${question}": ${error instanceof Error ? error.message : String(error)}`
    );
    return null;
  }
}

function formatReport(
  scores: FaithfulnessScores,
  judged: JudgedCase[],
  chatModel: string,
  judgeModel: string
): string {
  const percent = (value: number) => `${(value * 100).toFixed(1)}%`;
  const lines = [
    '## Faithfulness eval',
    '',
    `${scores.answers} questions through \`AnswerService\` (hybrid / heading, top 5, rerank if configured).`,
    `Answers by \`${chatModel}\`, judged by \`${judgeModel}\` against the sources each answer cites.`,
    '',
    '| faithful | answered when covered | declined when not covered | judge errors |',
    '| ---: | ---: | ---: | ---: |',
    `| ${percent(scores.faithful)} | ${percent(scores.answeredWhenCovered)} | ${percent(scores.declinedWhenNotCovered)} | ${scores.judgeErrors} |`,
  ];

  const problems = judged.filter(
    ({ expect, verdict }) =>
      !verdict || !verdict.faithful || verdict.declined !== (expect === 'decline')
  );
  for (const { question, expect, answer, verdict } of problems) {
    const issue = !verdict
      ? 'judge error'
      : !verdict.faithful
        ? `unsupported: ${verdict.unsupportedClaims.join('; ') || '(no claims listed)'}`
        : expect === 'decline'
          ? 'answered a question the docs do not cover'
          : 'declined a question the docs cover';
    lines.push('', `- **${question}** (${issue})`, `  > ${answer.replace(/\s+/g, ' ')}`);
  }
  return lines.join('\n');
}

function meetsThreshold(scores: FaithfulnessScores): boolean {
  const minimum = Number(process.env.EVAL_MIN_FAITHFULNESS ?? 0);
  if (scores.faithful < minimum) {
    console.error(`faithfulness ${scores.faithful.toFixed(3)} is below ${minimum}`);
    return false;
  }
  return true;
}

if (require.main === module) {
  void main();
}
