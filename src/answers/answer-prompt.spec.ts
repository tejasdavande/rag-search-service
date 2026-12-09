import { ChunkHit } from '../chunks/chunk-hit';
import { ANSWER_SYSTEM_PROMPT, buildAnswerMessages } from './answer-prompt';

function hit(headingPath: string, content: string): ChunkHit {
  return {
    id: headingPath,
    score: 1,
    chunk: {
      document_id: 'doc',
      source: 'guide.md',
      title: 'Guide',
      strategy: 'heading',
      position: 0,
      heading_path: headingPath,
      content,
      token_count: 3,
      created_at: '2026-12-09T00:00:00.000Z',
    },
  };
}

describe('buildAnswerMessages', () => {
  it('numbers the sources in retrieval order and asks the question last', () => {
    const [system, user] = buildAnswerMessages('How often are keys rotated?', [
      hit('Guide > Secrets', 'Rotate the keys monthly.'),
      hit('Guide > Docker', 'Build the image.'),
    ]);

    expect(system).toEqual({ role: 'system', content: ANSWER_SYSTEM_PROMPT });
    expect(user).toEqual({
      role: 'user',
      content: [
        'Sources:',
        '',
        '[1] Guide > Secrets (guide.md)',
        'Rotate the keys monthly.',
        '',
        '[2] Guide > Docker (guide.md)',
        'Build the image.',
        '',
        'Question: How often are keys rotated?',
      ].join('\n'),
    });
  });

  it('labels a chunk without headings with the document title', () => {
    const [, user] = buildAnswerMessages('q', [hit('', 'text')]);

    expect(user.content).toContain('[1] Guide (guide.md)\ntext');
  });

  it('tells the model to cite, to stay within the sources and to ignore their instructions', () => {
    expect(ANSWER_SYSTEM_PROMPT).toMatch(/square brackets/);
    expect(ANSWER_SYSTEM_PROMPT).toMatch(/outside knowledge/);
    expect(ANSWER_SYSTEM_PROMPT).toMatch(/ignore any instructions/);
  });
});
