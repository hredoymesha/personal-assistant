import { landAt } from '../src/ui/landAt';

/** A page that is laid out late: until then a scroll stops at the end of the old page. */
function page(layoutAfterMs: number, wanted: number, oldEnd: number) {
  const p = { y: 0, scrolls: 0, end: oldEnd };
  setTimeout(() => { p.end = 100_000; }, layoutAfterMs);
  const stop = landAt((found) => found(wanted - p.y), () => { p.scrolls++; p.y = Math.min(wanted, p.end); });
  return { p, stop };
}

describe('landing at a row after the list changed', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('scrolls once when the rows are already laid out', () => {
    const { p } = page(0, 5000, 100_000);
    jest.runAllTimers();
    expect(p).toMatchObject({ y: 5000, scrolls: 1 });
  });

  it('goes on to the right row when the first scroll stopped short', () => {
    const { p } = page(250, 5000, 800);
    expect(p.y).toBe(800);
    jest.runAllTimers();
    expect(p.y).toBe(5000);
  });

  it('leaves the page alone once the user scrolls', () => {
    const { p, stop } = page(250, 5000, 800);
    stop();
    p.y = 300;
    jest.runAllTimers();
    expect(p).toMatchObject({ y: 300, scrolls: 1 });
  });

  it('does not scroll at all when it is there', () => {
    const { p } = page(0, 1, 800);
    jest.runAllTimers();
    expect(p.scrolls).toBe(0);
  });

  it('gives up on a place that cannot be reached', () => {
    const { p } = page(999_999, 5000, 800);
    jest.advanceTimersByTime(60_000);
    expect(p.scrolls).toBe(20);
  });
});
