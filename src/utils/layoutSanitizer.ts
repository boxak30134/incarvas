import type { ShapeElement, ShapeKind, SlideElement } from '../types/slide';
import { SLIDE_HEIGHT, SLIDE_WIDTH } from '../types/slide';

const PX_PER_INCH = SLIDE_WIDTH / 10; // 96 px/in (10in x 5.625in)
const LINE_SNAP_MIN_PX = 0.15 * PX_PER_INCH; // 14.4 px
const LINE_SNAP_DEG = 5;
const ROW_SNAP_TOLERANCE_PX = 0.2 * PX_PER_INCH; // 19.2 px

const ALLOWED_NATIVE_SHAPES: readonly ShapeKind[] = [
  'rect',
  'roundedRect',
  'ellipse',
  'triangle',
  'arrowRight',
  'line',
];

function isCardCandidate(el: SlideElement): boolean {
  if (el.type === 'shape') {
    return (
      (el.shapeKind === 'rect' || el.shapeKind === 'roundedRect') &&
      el.w >= 80 &&
      el.h >= 48 &&
      el.w < SLIDE_WIDTH * 0.65
    );
  }
  if (el.type === 'text' && el.backgroundColor) {
    return el.w >= 80 && el.h >= 48 && el.w < SLIDE_WIDTH * 0.65;
  }
  return false;
}

function snapLineElement(el: ShapeElement): ShapeElement {
  const absW = Math.max(0, el.w);
  const absH = Math.max(0, el.h);
  const angleToHorizDeg =
    absW > 0 ? (Math.atan2(absH, absW) * 180) / Math.PI : 90;
  const angleToVertDeg =
    absH > 0 ? (Math.atan2(absW, absH) * 180) / Math.PI : 90;

  if (absH < LINE_SNAP_MIN_PX || angleToHorizDeg <= LINE_SNAP_DEG) {
    return {
      ...el,
      y: Math.round(el.y + absH / 2),
      h: 0,
    };
  }
  if (absW < LINE_SNAP_MIN_PX || angleToVertDeg <= LINE_SNAP_DEG) {
    return {
      ...el,
      x: Math.round(el.x + absW / 2),
      w: 0,
    };
  }
  return el;
}

export function sanitizeSlideLayout(elements: SlideElement[]): SlideElement[] {
  const step1 = elements.map((raw): SlideElement => {
    if (raw.type !== 'shape') return structuredClone(raw);
    const shapeKind: ShapeKind = ALLOWED_NATIVE_SHAPES.includes(raw.shapeKind)
      ? raw.shapeKind
      : 'roundedRect';
    const normalized: ShapeElement = { ...structuredClone(raw), shapeKind };
    if (shapeKind === 'line') {
      return snapLineElement(normalized);
    }
    return normalized;
  });

  // Group horizontal parallel cards by Y within 0.2in (19.2px)
  const cards = step1
    .filter(isCardCandidate)
    .sort((a, b) => a.y - b.y || a.x - b.x);

  const rows: SlideElement[][] = [];
  for (const card of cards) {
    const targetRow = rows.find(
      (r) => Math.abs(r[0].y - card.y) <= ROW_SNAP_TOLERANCE_PX,
    );
    if (targetRow) {
      targetRow.push(card);
    } else {
      rows.push([card]);
    }
  }

  const cardDeltas = new Map<
    string,
    { dx: number; dy: number; nextX: number; nextY: number; nextH: number; orig: SlideElement }
  >();

  for (const row of rows) {
    if (row.length < 2) continue;
    const sorted = [...row].sort((a, b) => a.x - b.x);

    // Ensure items in this row are horizontally distinct (side-by-side)
    let isHorizontalRow = true;
    for (let i = 1; i < sorted.length; i += 1) {
      if (sorted[i].x < sorted[i - 1].x + sorted[i - 1].w - 16) {
        isHorizontalRow = false;
        break;
      }
    }
    if (!isHorizontalRow) continue;

    const avgY =
      sorted.reduce((sum, c) => sum + c.y, 0) / sorted.length;
    const commonY = Math.max(
      12,
      Math.min(SLIDE_HEIGHT - 60, Math.round(avgY)),
    );
    const commonH = Math.min(
      SLIDE_HEIGHT - commonY - 12,
      Math.round(Math.max(...sorted.map((c) => c.h))),
    );

    const leftEdge = Math.max(24, Math.round(sorted[0].x));
    const rightEdge = Math.min(
      SLIDE_WIDTH - 24,
      Math.round(sorted[sorted.length - 1].x + sorted[sorted.length - 1].w),
    );
    const margin = Math.max(24, Math.min(leftEdge, SLIDE_WIDTH - rightEdge));
    const availSpan = SLIDE_WIDTH - margin * 2;
    const totalCardsW = sorted.reduce((sum, c) => sum + c.w, 0);

    let curX = margin;
    const gap =
      sorted.length > 1 && availSpan > totalCardsW
        ? Math.round((availSpan - totalCardsW) / (sorted.length - 1))
        : 16;

    const canDistribute =
      totalCardsW + gap * (sorted.length - 1) <= SLIDE_WIDTH - 48;

    for (const card of sorted) {
      const nextX = canDistribute ? Math.round(curX) : Math.round(card.x);
      cardDeltas.set(card.id, {
        dx: nextX - card.x,
        dy: commonY - card.y,
        nextX,
        nextY: commonY,
        nextH: commonH,
        orig: card,
      });
      curX += card.w + gap;
    }
  }

  if (cardDeltas.size === 0) return step1;

  return step1.map((el) => {
    const own = cardDeltas.get(el.id);
    if (own) {
      return {
        ...el,
        x: own.nextX,
        y: own.nextY,
        h: own.nextH,
      };
    }

    // Shift child text/icons sitting inside a snapped card by the same (dx, dy)
    const cx = el.x + el.w / 2;
    const cy = el.y + el.h / 2;
    for (const delta of cardDeltas.values()) {
      const o = delta.orig;
      if (
        el.zIndex >= o.zIndex &&
        cx >= o.x &&
        cx <= o.x + o.w &&
        cy >= o.y &&
        cy <= o.y + o.h
      ) {
        return {
          ...el,
          x: Math.max(0, Math.min(SLIDE_WIDTH - el.w, Math.round(el.x + delta.dx))),
          y: Math.max(0, Math.min(SLIDE_HEIGHT - el.h, Math.round(el.y + delta.dy))),
        };
      }
    }

    return el;
  });
}
