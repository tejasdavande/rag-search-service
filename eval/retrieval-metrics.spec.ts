import { EvalQuestion, firstRelevantRank, scoreRanks } from './retrieval-metrics';

const question: EvalQuestion = {
  question: 'How long until a refund arrives?',
  source: 'billing.md',
  evidence: 'within ten  business days',
};

describe('firstRelevantRank', () => {
  it('returns the 1-based rank of the first result from the source that holds the evidence', () => {
    expect(
      firstRelevantRank(question, [
        { source: 'billing.md', content: 'Invoices are emailed monthly.' },
        { source: 'other.md', content: 'Arrives within ten business days.' },
        { source: 'billing.md', content: 'A refund normally arrives\nWithin Ten business days.' },
      ])
    ).toBe(3);
  });

  it('returns null when no result matches', () => {
    expect(firstRelevantRank(question, [{ source: 'billing.md', content: 'nothing' }])).toBeNull();
    expect(firstRelevantRank(question, [])).toBeNull();
  });
});

describe('scoreRanks', () => {
  it('computes recall at each k and the mean reciprocal rank', () => {
    expect(scoreRanks([1, 2, 5, null], [1, 3, 5])).toEqual({
      questions: 4,
      recallAt: { 1: 0.25, 3: 0.5, 5: 0.75 },
      mrr: (1 + 0.5 + 0.2) / 4,
    });
  });

  it('scores an empty run as zero', () => {
    expect(scoreRanks([], [5])).toEqual({ questions: 0, recallAt: { 5: 0 }, mrr: 0 });
  });
});
