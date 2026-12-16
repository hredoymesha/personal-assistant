/** Text that is still unread. Each step takes what it understands out of `rest`. */
export interface Scan { rest: string }

export function take(st: Scan, re: RegExp): RegExpMatchArray | null {
  const m = st.rest.match(re);
  if (!m || m.index === undefined) return null;
  st.rest = st.rest.slice(0, m.index) + ' ' + st.rest.slice(m.index + m[0].length);
  return m;
}

export function takeAll(st: Scan, re: RegExp): RegExpMatchArray[] {
  const ms = [...st.rest.matchAll(re)];
  if (ms.length) st.rest = st.rest.replace(re, ' ');
  return ms;
}
