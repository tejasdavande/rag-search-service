import { reciprocalRankFusion } from './reciprocal-rank-fusion';

function ranked(...ids: string[]) {
  return ids.map((id, i) => ({ id, score: 100 - i, label: `doc ${id}` }));
}

describe('reciprocalRankFusion', () => {
  it('scores each item 1/(k + rank) per ranking and sums across rankings', () => {
    const fused = reciprocalRankFusion([ranked('a', 'b'), ranked('b', 'c')], 60);

    expect(fused.map((item) => item.id)).toEqual(['b', 'a', 'c']);
    expect(fused[0].score).toBeCloseTo(1 / 62 + 1 / 61);
    expect(fused[1].score).toBeCloseTo(1 / 61);
    expect(fused[2].score).toBeCloseTo(1 / 62);
  });

  it('ignores the original scores, only the ranks count', () => {
    const text = [
      { id: 'a', score: 900 },
      { id: 'b', score: 1 },
    ];
    const vector = [
      { id: 'b', score: 0.99 },
      { id: 'a', score: 0.98 },
    ];

    const fused = reciprocalRankFusion([text, vector], 60);

    expect(fused[0].score).toBeCloseTo(fused[1].score);
  });

  it('keeps items found by only one ranking', () => {
    const fused = reciprocalRankFusion([ranked('a'), []], 60);

    expect(fused.map((item) => item.id)).toEqual(['a']);
  });

  it('keeps the other fields of the first ranking that had the item', () => {
    const fused = reciprocalRankFusion(
      [[{ id: 'a', score: 5, label: 'from text' }], [{ id: 'a', score: 1, label: 'from vector' }]],
      60
    );

    expect(fused).toEqual([{ id: 'a', score: 2 / 61, label: 'from text' }]);
  });

  it('breaks ties by id so the order is stable', () => {
    const fused = reciprocalRankFusion([ranked('b', 'a'), ranked('a', 'b')], 60);

    expect(fused.map((item) => item.id)).toEqual(['a', 'b']);
  });

  it('favours one top rank with a small constant and agreement with a large one', () => {
    const rankings = [ranked('top', 'p', 'q', 'both'), ranked('r', 's', 't', 'both')];
    const order = (k: number) => reciprocalRankFusion(rankings, k).map((item) => item.id);

    expect(order(1).indexOf('top')).toBeLessThan(order(1).indexOf('both'));
    expect(order(60).indexOf('both')).toBeLessThan(order(60).indexOf('top'));
  });

  it('returns nothing for empty rankings', () => {
    expect(reciprocalRankFusion([[], []], 60)).toEqual([]);
  });
});
