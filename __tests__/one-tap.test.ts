import type { GestureResponderEvent } from 'react-native';
import { DOUBLE_TAP_MS, ignoreRepeat } from '../src/ui/useSaveLock';

const at = (pageX: number, pageY: number) => ({ nativeEvent: { pageX, pageY } }) as GestureResponderEvent;

describe('A button that acts on the first tap', () => {
  let rows: string[];
  /** Taps the first row: its button removes the row, and the next one moves up into its place. */
  const tapFirst = (event = at(300, 400)) => ignoreRepeat(() => { rows.shift(); })(event);

  beforeEach(() => {
    jest.useFakeTimers();
    rows = ['a', 'b', 'c'];
  });
  afterEach(() => {
    jest.runAllTimers();
    jest.useRealTimers();
  });

  it('leaves the next row alone when it is tapped twice', () => {
    tapFirst();
    jest.advanceTimersByTime(130);
    tapFirst(at(306, 391));
    expect(rows).toEqual(['b', 'c']);
  });

  it('does the same when the next row comes up late', () => {
    tapFirst();
    jest.setSystemTime(Date.now() + 3000);
    tapFirst();
    expect(rows).toEqual(['b', 'c']);
  });

  it('is not held up when the clock is set back', () => {
    tapFirst();
    jest.setSystemTime(Date.now() - 3_600_000);
    jest.advanceTimersByTime(DOUBLE_TAP_MS);
    tapFirst();
    expect(rows).toEqual(['c']);
  });

  it('takes a later tap in the same place', () => {
    tapFirst();
    jest.advanceTimersByTime(DOUBLE_TAP_MS);
    tapFirst();
    expect(rows).toEqual(['c']);
  });

  it('takes a quick tap on another row', () => {
    tapFirst();
    tapFirst(at(300, 480));
    expect(rows).toEqual(['c']);
  });

  it('takes key presses, which have no place on the screen', () => {
    tapFirst({} as GestureResponderEvent);
    tapFirst({} as GestureResponderEvent);
    expect(rows).toEqual(['c']);
  });
});
