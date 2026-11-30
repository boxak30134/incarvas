import type { TableElement } from '../types/slide';

function normalizeProportions(
  raw: number[] | undefined,
  count: number,
  totalSize: number,
): number[] {
  const safeCount = Math.max(1, count);
  if (!raw || raw.length !== safeCount) {
    return Array.from({ length: safeCount }, () => totalSize / safeCount);
  }
  const sum = raw.reduce((acc, v) => acc + (v > 0 ? v : 0), 0);
  if (sum <= 0) {
    return Array.from({ length: safeCount }, () => totalSize / safeCount);
  }
  return raw.map((v) => ((v > 0 ? v : 0) / sum) * totalSize);
}

export function getTableColumnWidths(el: TableElement): number[] {
  return normalizeProportions(
    el.colWidths,
    Math.max(1, el.rows[0]?.length ?? 1),
    el.w,
  );
}

export function getTableRowHeights(el: TableElement): number[] {
  return normalizeProportions(el.rowHeights, Math.max(1, el.rows.length), el.h);
}
