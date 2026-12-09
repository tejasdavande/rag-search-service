import { citedSourceNumbers } from './citations';

describe('citedSourceNumbers', () => {
  it('returns each cited source once, in order of first citation', () => {
    expect(citedSourceNumbers('Rotate keys [2]. Deploy with docker [1][2].', 3)).toEqual([2, 1]);
  });

  it('reads comma-separated citations', () => {
    expect(citedSourceNumbers('Both apply [3, 1].', 3)).toEqual([3, 1]);
  });

  it('drops numbers that point at no source', () => {
    expect(citedSourceNumbers('See [0], [4] and [2].', 3)).toEqual([2]);
  });

  it('ignores brackets that are not citations', () => {
    expect(citedSourceNumbers('Run [docker build] or set [x, 1].', 3)).toEqual([]);
  });

  it('returns nothing for an answer without citations', () => {
    expect(citedSourceNumbers("The documents don't cover it.", 3)).toEqual([]);
  });
});
