import {
  buildJudgeMessages,
  JudgeVerdict,
  parseJudgeVerdict,
  scoreJudgedAnswers,
} from './faithfulness-judge';

const faithful: JudgeVerdict = { declined: false, faithful: true, unsupportedClaims: [] };
const unfaithful: JudgeVerdict = { declined: false, faithful: false, unsupportedClaims: ['x'] };
const declined: JudgeVerdict = { declined: true, faithful: true, unsupportedClaims: [] };

describe('buildJudgeMessages', () => {
  it('puts the question, the numbered cited sources and the answer in the user message', () => {
    const [system, user] = buildJudgeMessages('How long?', 'Ten days [2].', [
      { number: 2, source: 'billing.md', content: 'Refunds take ten days.' },
    ]);

    expect(system.role).toBe('system');
    expect(user.content).toBe(
      'Question: How long?\n\nCited sources:\n\n[2] (billing.md)\nRefunds take ten days.\n\nAnswer:\nTen days [2].'
    );
  });

  it('says so when the answer cites nothing', () => {
    const [, user] = buildJudgeMessages('q', 'a', []);

    expect(user.content).toContain('(the answer cites no sources)');
  });
});

describe('parseJudgeVerdict', () => {
  it('reads the verdict', () => {
    expect(
      parseJudgeVerdict('{"declined": false, "faithful": false, "unsupported_claims": ["a"]}')
    ).toEqual({ declined: false, faithful: false, unsupportedClaims: ['a'] });
  });

  it.each([
    'not json',
    'null',
    '{"declined": "no", "faithful": true, "unsupported_claims": []}',
    '{"declined": false, "faithful": true}',
    '{"declined": false, "faithful": true, "unsupported_claims": [1]}',
  ])('rejects %s', (text) => {
    expect(() => parseJudgeVerdict(text)).toThrow(/judge reply/);
  });
});

describe('scoreJudgedAnswers', () => {
  it('scores faithfulness over all answers and answering or declining per expectation', () => {
    expect(
      scoreJudgedAnswers([
        { expect: 'answer', verdict: faithful },
        { expect: 'answer', verdict: unfaithful },
        { expect: 'answer', verdict: declined },
        { expect: 'answer', verdict: null },
        { expect: 'decline', verdict: declined },
        { expect: 'decline', verdict: faithful },
        { expect: 'decline', verdict: null },
      ])
    ).toEqual({
      answers: 7,
      faithful: 4 / 7,
      answeredWhenCovered: 2 / 4,
      declinedWhenNotCovered: 1 / 3,
      judgeErrors: 2,
    });
  });

  it('scores an empty run as zero', () => {
    expect(scoreJudgedAnswers([])).toEqual({
      answers: 0,
      faithful: 0,
      answeredWhenCovered: 0,
      declinedWhenNotCovered: 0,
      judgeErrors: 0,
    });
  });
});
