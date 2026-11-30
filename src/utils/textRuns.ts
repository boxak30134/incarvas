import type { ShapeElement, TextElement, TextRun } from '../types/slide';

type TextStyledElement = TextElement | ShapeElement;

function getBaseStyle(el: TextStyledElement): Omit<TextRun, 'text'> {
  if (el.type === 'text') {
    return {
      fontSize: el.fontSize,
      fontFamily: el.fontFamily,
      color: el.color,
      bold: Boolean(el.bold),
      italic: Boolean(el.italic),
      underline: Boolean(el.underline),
    };
  }
  return {
    fontSize: el.fontSize ?? 16,
    fontFamily: el.fontFamily || 'Pretendard, sans-serif',
    color: el.textColor ?? '#0f172a',
    bold: el.bold !== false,
    italic: Boolean(el.italic),
    underline: Boolean(el.underline),
  };
}

function sameRunStyle(a: Omit<TextRun, 'text'>, b: Omit<TextRun, 'text'>): boolean {
  return (
    a.fontSize === b.fontSize &&
    a.fontFamily === b.fontFamily &&
    a.color === b.color &&
    Boolean(a.bold) === Boolean(b.bold) &&
    Boolean(a.italic) === Boolean(b.italic) &&
    Boolean(a.underline) === Boolean(b.underline)
  );
}

export function mergeAdjacentRuns(runs: TextRun[]): TextRun[] {
  const result: TextRun[] = [];
  for (const run of runs) {
    if (!run.text) continue;
    const prev = result[result.length - 1];
    if (prev && sameRunStyle(prev, run)) {
      prev.text += run.text;
    } else {
      result.push({ ...run });
    }
  }
  return result;
}

export function getEffectiveRuns(el: TextStyledElement): TextRun[] {
  const base = getBaseStyle(el);
  const fullText = el.text ?? '';
  if (!el.textRuns || el.textRuns.length === 0) {
    return fullText ? [{ text: fullText, ...base }] : [];
  }
  const joined = el.textRuns.map((r) => r.text).join('');
  if (joined !== fullText) {
    return reconcileTextRuns(el.textRuns, joined, fullText, base);
  }
  return el.textRuns.map((r) => ({
    text: r.text,
    fontSize: r.fontSize ?? base.fontSize,
    fontFamily: r.fontFamily ?? base.fontFamily,
    color: r.color ?? base.color,
    bold: r.bold ?? base.bold,
    italic: r.italic ?? base.italic,
    underline: r.underline ?? base.underline,
  }));
}

export function applyStyleToRange(
  el: TextStyledElement,
  start: number,
  end: number,
  style: Partial<Omit<TextRun, 'text'>>,
): TextRun[] {
  const runs = getEffectiveRuns(el);
  const totalLen = runs.reduce((sum, r) => sum + r.text.length, 0);
  const s = Math.max(0, Math.min(start, totalLen));
  const e = Math.max(s, Math.min(end, totalLen));
  if (s === e) return runs;

  const next: TextRun[] = [];
  let cursor = 0;

  for (const run of runs) {
    const rStart = cursor;
    const rEnd = cursor + run.text.length;
    cursor = rEnd;

    if (rEnd <= s || rStart >= e) {
      next.push(run);
      continue;
    }

    const localStart = Math.max(0, s - rStart);
    const localEnd = Math.min(run.text.length, e - rStart);

    if (localStart > 0) {
      next.push({ ...run, text: run.text.slice(0, localStart) });
    }
    next.push({
      ...run,
      ...style,
      text: run.text.slice(localStart, localEnd),
    });
    if (localEnd < run.text.length) {
      next.push({ ...run, text: run.text.slice(localEnd) });
    }
  }

  return mergeAdjacentRuns(next);
}

export function reconcileTextRuns(
  prevRuns: TextRun[],
  prevText: string,
  nextText: string,
  fallbackStyle?: Omit<TextRun, 'text'>,
): TextRun[] {
  if (!nextText) return [];
  if (prevRuns.length === 0 || !prevText) {
    return [{ text: nextText, ...(fallbackStyle ?? {}) }];
  }
  if (prevText === nextText) {
    return prevRuns;
  }

  let prefix = 0;
  const minLen = Math.min(prevText.length, nextText.length);
  while (prefix < minLen && prevText[prefix] === nextText[prefix]) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    prevText[prevText.length - 1 - suffix] ===
      nextText[nextText.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const inserted = nextText.slice(prefix, nextText.length - suffix);
  const prevCutEnd = prevText.length - suffix;

  const result: TextRun[] = [];
  let cursor = 0;
  let insertedDone = false;
  let insertStyle: Omit<TextRun, 'text'> = fallbackStyle ?? prevRuns[0];

  for (const run of prevRuns) {
    const rStart = cursor;
    const rEnd = cursor + run.text.length;
    cursor = rEnd;

    if (prefix >= rStart && prefix <= rEnd) {
      insertStyle = {
        fontSize: run.fontSize,
        fontFamily: run.fontFamily,
        color: run.color,
        bold: run.bold,
        italic: run.italic,
        underline: run.underline,
      };
    }

    if (rEnd <= prefix) {
      result.push(run);
      continue;
    }

    if (rStart < prefix && rEnd > prefix) {
      result.push({ ...run, text: run.text.slice(0, prefix - rStart) });
    }

    if (!insertedDone && rEnd >= prefix) {
      if (inserted) {
        result.push({ ...insertStyle, text: inserted });
      }
      insertedDone = true;
    }

    if (rEnd > prevCutEnd) {
      const tailStart = Math.max(0, prevCutEnd - rStart);
      result.push({ ...run, text: run.text.slice(tailStart) });
    }
  }

  if (!insertedDone && inserted) {
    result.push({ ...insertStyle, text: inserted });
  }

  return mergeAdjacentRuns(result);
}

export function getStyleAtSelection(
  el: TextStyledElement,
  start: number,
): Omit<TextRun, 'text'> {
  const base = getBaseStyle(el);
  if (!el.textRuns || el.textRuns.length === 0) return base;
  let cursor = 0;
  for (const run of el.textRuns) {
    const rEnd = cursor + run.text.length;
    if (start < rEnd || rEnd === (el.text ?? '').length) {
      return {
        fontSize: run.fontSize ?? base.fontSize,
        fontFamily: run.fontFamily ?? base.fontFamily,
        color: run.color ?? base.color,
        bold: run.bold ?? base.bold,
        italic: run.italic ?? base.italic,
        underline: run.underline ?? base.underline,
      };
    }
    cursor = rEnd;
  }
  return base;
}
