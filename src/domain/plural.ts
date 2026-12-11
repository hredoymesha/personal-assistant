/** "1 goal", "2 goals", "1 entry", "3 entries". */
export function countOf(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}
