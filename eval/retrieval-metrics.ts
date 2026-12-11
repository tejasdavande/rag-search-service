export interface EvalQuestion {
  question: string;
  source: string;
  evidence: string;
}

export interface RetrievedChunk {
  source: string;
  content: string;
}

export interface RetrievalScores {
  questions: number;
  recallAt: Record<number, number>;
  mrr: number;
}

function normalize(text: string): string {
  return text.replace(/\s+/g, ' ').trim().toLowerCase();
}

// A result counts when it comes from the expected document and contains the evidence,
// which works for fixed-window chunks too (they have no heading to match on).
export function firstRelevantRank(
  question: EvalQuestion,
  results: RetrievedChunk[]
): number | null {
  const evidence = normalize(question.evidence);
  const index = results.findIndex(
    (result) => result.source === question.source && normalize(result.content).includes(evidence)
  );

  return index === -1 ? null : index + 1;
}

export function scoreRanks(ranks: (number | null)[], ks: number[]): RetrievalScores {
  const recallAt: Record<number, number> = {};
  for (const k of ks) {
    recallAt[k] = share(ranks, (rank) => rank !== null && rank <= k);
  }
  const reciprocal = ranks.reduce<number>((sum, rank) => sum + (rank === null ? 0 : 1 / rank), 0);

  return { questions: ranks.length, recallAt, mrr: ranks.length ? reciprocal / ranks.length : 0 };
}

function share(ranks: (number | null)[], matches: (rank: number | null) => boolean): number {
  return ranks.length ? ranks.filter(matches).length / ranks.length : 0;
}
