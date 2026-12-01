import type {
  ShapeElement,
  SlideElement,
  TableElement,
  TextElement,
} from '../types/slide';
import { SLIDE_HEIGHT, SLIDE_WIDTH } from '../types/slide';
import { sanitizeSlideLayout } from './layoutSanitizer';

export const PPTX_FONT_SCALE = 0.91;
export const PPTX_LINE_SPACING = 1.12;
export const PPTX_CELL_MARGIN: [number, number, number, number] = [2, 4, 2, 4];
const FOOTER_THRESHOLD_PX = 450; // bottom ~16.7% of 540px
const FOOTER_SAFE_MARGIN_PX = 8;
const FOOTER_TEXT_MAX_Y_PX = 524; // ~97.0% of 540px (equivalent to 7.35/7.5 in)

export function toTextMarginPt(
  paddingPx?: number,
): [number, number, number, number] {
  if (typeof paddingPx !== 'number' || Number.isNaN(paddingPx)) {
    return PPTX_CELL_MARGIN;
  }
  const padPt = Math.max(1, Math.min(6, Math.round(paddingPx * 0.75)));
  return [Math.min(3, padPt), Math.min(4, padPt), Math.min(3, padPt), Math.min(4, padPt)];
}

export function estimateTextRenderHeightPx(
  text: string,
  fontPt: number,
  boxWidthPx: number,
  marginPt: [number, number, number, number] = PPTX_CELL_MARGIN,
  lineSpacing = PPTX_LINE_SPACING,
): { heightPx: number; lineCount: number } {
  const horizMarginPt = marginPt[1] + marginPt[3];
  const vertMarginPt = marginPt[0] + marginPt[2];
  const innerWidthPt = Math.max(18, boxWidthPx * 0.75 - horizMarginPt);
  const rawLines = (text || ' ').split(/\r?\n/);
  let totalLines = 0;

  for (const line of rawLines) {
    if (!line) {
      totalLines += 1;
      continue;
    }
    let widthPt = 0;
    for (let i = 0; i < line.length; i += 1) {
      widthPt += line.charCodeAt(i) >= 0x1100 ? fontPt * 1.03 : fontPt * 0.56;
    }
    totalLines += Math.max(1, Math.ceil(widthPt / innerWidthPt));
  }

  const heightPt = totalLines * fontPt * lineSpacing + vertMarginPt;
  return {
    heightPx: heightPt / 0.75,
    lineCount: totalLines,
  };
}

export function computeAutoFitFontPt(
  text: string,
  basePxFontSize: number,
  boxWidthPx: number,
  boxHeightPx: number,
  marginPt: [number, number, number, number] = PPTX_CELL_MARGIN,
): { fontPt: number; estimatedHeightPx: number; scaleRatio: number } {
  const scaledBasePt = Math.max(
    7,
    Math.round(basePxFontSize * 0.75 * PPTX_FONT_SCALE * 10) / 10,
  );
  let candidatePt = scaledBasePt;
  let est = estimateTextRenderHeightPx(text, candidatePt, boxWidthPx, marginPt);

  let steps = 0;
  while (
    est.heightPx > boxHeightPx &&
    candidatePt > Math.max(7, scaledBasePt * 0.65) &&
    steps < 8
  ) {
    candidatePt = Math.max(7, candidatePt - 1);
    est = estimateTextRenderHeightPx(text, candidatePt, boxWidthPx, marginPt);
    steps += 1;
  }

  return {
    fontPt: Number(candidatePt.toFixed(1)),
    estimatedHeightPx: est.heightPx,
    scaleRatio: scaledBasePt > 0 ? candidatePt / scaledBasePt : 1,
  };
}

export function computeTableFontPt(el: TableElement, cellFontPx: number): number {
  const basePt = cellFontPx * 0.75 * PPTX_FONT_SCALE;
  const rowCount = el.rows.length;
  const maxCellLen = el.rows.reduce(
    (max, r) =>
      Math.max(
        max,
        r.reduce((rm, c) => Math.max(rm, c.length), 0),
      ),
    0,
  );
  const densityPenaltyPt =
    rowCount >= 4 || maxCellLen >= 30 ? 1.75 : maxCellLen >= 18 ? 1.0 : 0;
  return Number(Math.max(7.5, basePt - densityPenaltyPt).toFixed(1));
}

function isFooterCandidate(el: SlideElement): boolean {
  if (el.y < FOOTER_THRESHOLD_PX) return false;
  if (el.type === 'text') return true;
  if (el.type === 'shape' && el.shapeKind === 'line') return true;
  if (el.type === 'shape' && !el.text?.trim() && el.h <= 10) return true;
  return false;
}

function findEnclosingCardBottom(
  el: TextElement,
  shapes: ShapeElement[],
): number | null {
  const cx = el.x + el.w / 2;
  const cy = el.y + el.h / 2;
  let bestBottom: number | null = null;
  for (const sh of shapes) {
    if (sh.shapeKind === 'line') continue;
    if (
      cx >= sh.x &&
      cx <= sh.x + sh.w &&
      cy >= sh.y &&
      cy <= sh.y + sh.h
    ) {
      const b = sh.y + sh.h;
      if (bestBottom === null || b < bestBottom) {
        bestBottom = b;
      }
    }
  }
  return bestBottom;
}

export function preparePptxSlideElements(
  rawElements: SlideElement[],
): SlideElement[] {
  const elements = sanitizeSlideLayout(rawElements);

  // Rule 4: Footer Safe Zone & clean bottom positioning
  const footerIndices = new Set<number>();
  elements.forEach((el, idx) => {
    if (isFooterCandidate(el)) footerIndices.add(idx);
  });

  if (footerIndices.size > 0) {
    const footerTexts = Array.from(footerIndices)
      .map((idx) => elements[idx])
      .filter((el): el is TextElement => el.type === 'text');

    if (footerTexts.length > 0) {
      const minOrigTextY = Math.min(...footerTexts.map((t) => t.y));
      const maxFooterH = Math.max(...footerTexts.map((t) => t.h));
      const targetAnchorY = Math.max(
        FOOTER_THRESHOLD_PX + 10,
        Math.min(FOOTER_TEXT_MAX_Y_PX, SLIDE_HEIGHT - Math.max(22, maxFooterH) - 6),
      );
      const deltaY = targetAnchorY - minOrigTextY;
      if (deltaY > 0) {
        for (const idx of footerIndices) {
          const item = elements[idx];
          if (item.type === 'text') {
            elements[idx] = {
              ...item,
              y: Math.min(SLIDE_HEIGHT - 16, Math.round(item.y + deltaY)),
              h: Math.min(item.h, Math.max(16, SLIDE_HEIGHT - Math.round(item.y + deltaY))),
            };
          } else {
            elements[idx] = {
              ...item,
              y: Math.min(SLIDE_HEIGHT - 18, Math.round(item.y + deltaY)),
            };
          }
        }
      }
    }

    const footerStartY = Math.min(
      ...Array.from(footerIndices).map((idx) => elements[idx].y),
    );
    const maxAllowedBottom = footerStartY - FOOTER_SAFE_MARGIN_PX;

    for (let idx = 0; idx < elements.length; idx += 1) {
      if (footerIndices.has(idx)) continue;
      const el = elements[idx];
      if (el.y < footerStartY && el.y + el.h > maxAllowedBottom) {
        elements[idx] = {
          ...el,
          h: Math.max(24, Math.round(maxAllowedBottom - el.y)),
        };
      }
    }
  }

  // Rule 2: Vertical Flow Guard between stacked text elements
  const shapes = elements.filter(
    (el): el is ShapeElement => el.type === 'shape',
  );
  const textIndices = elements
    .map((el, idx) => ({ el, idx }))
    .filter(
      (entry): entry is { el: TextElement; idx: number } =>
        entry.el.type === 'text' && !footerIndices.has(entry.idx),
    )
    .sort((a, b) => a.el.y - b.el.y || a.el.x - b.el.x);

  const upperLimitBottom =
    footerIndices.size > 0
      ? Math.min(...Array.from(footerIndices).map((idx) => elements[idx].y)) -
        FOOTER_SAFE_MARGIN_PX
      : SLIDE_HEIGHT - 12;

  for (let i = 0; i < textIndices.length - 1; i += 1) {
    const prevRef = textIndices[i];
    const prev = elements[prevRef.idx] as TextElement;

    for (let j = i + 1; j < textIndices.length; j += 1) {
      const currRef = textIndices[j];
      const curr = elements[currRef.idx] as TextElement;

      const overlapX =
        Math.min(prev.x + prev.w, curr.x + curr.w) -
        Math.max(prev.x, curr.x);
      if (overlapX <= 12) continue;

      const prevMargin = toTextMarginPt(prev.padding);
      const prevFit = computeAutoFitFontPt(
        prev.text,
        prev.fontSize,
        prev.w + 2.5,
        prev.h,
        prevMargin,
      );
      const prevRenderedH = Math.max(prev.h, prevFit.estimatedHeightPx);
      const requiredNextY = Math.round(prev.y + prevRenderedH + 5);

      if (requiredNextY > curr.y) {
        const cardBottom = findEnclosingCardBottom(curr, shapes);
        const maxBottom = Math.min(
          upperLimitBottom,
          cardBottom !== null ? cardBottom - 6 : upperLimitBottom,
        );
        const maxCurrY = Math.max(curr.y, maxBottom - Math.min(curr.h, 28));

        if (requiredNextY <= maxCurrY) {
          const shift = requiredNextY - curr.y;
          elements[currRef.idx] = {
            ...curr,
            y: requiredNextY,
            h: Math.max(20, Math.min(curr.h, maxBottom - requiredNextY)),
          };
          // Keep any immediately following blocks inside the same column shifted if needed
          void shift;
        } else {
          // Not enough vertical room to push down: shrink both blocks' fontSize slightly
          const shrunkPrevSize = Math.max(10, prev.fontSize - 2);
          const shrunkCurrSize = Math.max(10, curr.fontSize - 2);
          elements[prevRef.idx] = {
            ...prev,
            fontSize: shrunkPrevSize,
            ...(prev.textRuns
              ? {
                  textRuns: prev.textRuns.map((r) => ({
                    ...r,
                    fontSize: r.fontSize
                      ? Math.max(10, r.fontSize - 2)
                      : undefined,
                  })),
                }
              : {}),
          };
          elements[currRef.idx] = {
            ...curr,
            fontSize: shrunkCurrSize,
            ...(curr.textRuns
              ? {
                  textRuns: curr.textRuns.map((r) => ({
                    ...r,
                    fontSize: r.fontSize
                      ? Math.max(10, r.fontSize - 2)
                      : undefined,
                  })),
                }
              : {}),
          };
        }
      }
      break; // Guard immediate next vertical sibling per column
    }
  }

  return elements.map((el) => {
    if (el.type === 'text' && el.x + el.w > SLIDE_WIDTH) {
      return { ...el, w: Math.max(24, SLIDE_WIDTH - el.x) };
    }
    return el;
  });
}
