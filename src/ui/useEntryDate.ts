import { useState } from 'react';

/** The date of a form that is always open: today, until another day is chosen. A form being filled in over midnight keeps its day. */
export function useEntryDate(today: string, filling: boolean, start: string | null = null): [string, (date: string) => void] {
  const [chosen, setChosen] = useState(start);
  const [filledOn, setFilledOn] = useState<string | null>(null);
  if (filling !== (filledOn !== null)) setFilledOn(filling ? today : null);

  function choose(date: string) {
    setChosen(date === today ? null : date);
    if (filling) setFilledOn(today);
  }

  return [chosen ?? filledOn ?? today, choose];
}
