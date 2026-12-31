/** "1 goal", "2 goals", "1 entry", "3 entries". */
export function countOf(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Ends a message with one full stop, also when it brings its own. */
export const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);
