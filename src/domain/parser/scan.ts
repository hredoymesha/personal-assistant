/** Text that is still unread. Each step takes what it understands out of `rest`. */
export interface Scan { rest: string }

export function take(st: Scan, re: RegExp): RegExpMatchArray | null {
  const m = st.rest.match(re);
  if (!m || m.index === undefined) return null;
  st.rest = st.rest.slice(0, m.index) + ' ' + st.rest.slice(m.index + m[0].length);
  return m;
}

export function takeAll(st: Scan, re: RegExp): RegExpMatchArray[] {
  const ms: RegExpMatchArray[] = [];
  // matchAll compiles the pattern again on every call, which is slow on a phone.
  re.lastIndex = 0;
  for (let m = re.exec(st.rest); m; m = re.exec(st.rest)) {
    ms.push(m);
    if (!m[0]) re.lastIndex++;
  }
  if (ms.length) st.rest = st.rest.replace(re, ' ');
  return ms;
}
