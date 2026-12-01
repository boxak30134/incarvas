import { SLIDE_HEIGHT, SLIDE_WIDTH } from '../types/slide';

export interface RectBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface AlignmentGuide {
  orientation: 'vertical' | 'horizontal';
  pos: number;
  start: number;
  end: number;
  kind: 'canvas-center' | 'element';
  label?: string;
}

export interface SpacingGuide {
  orientation: 'horizontal' | 'vertical';
  from: number;
  to: number;
  crossPos: number;
  gap: number;
}

export interface SmartSnapResult {
  dx: number;
  dy: number;
  guides: AlignmentGuide[];
  spacings: SpacingGuide[];
}

const SNAP_THRESHOLD = 6;
const MIN_RESIZE_W = 12;
const MIN_RESIZE_H = 12;

interface AxisTarget {
  value: number;
  kind: 'canvas-center' | 'element';
  spanStart: number;
  spanEnd: number;
  label?: string;
}

function findBestAxisSnap(
  candPoints: Array<{ pos: number; offsetFromOrigin: number }>,
  targets: AxisTarget[],
  threshold: number,
): { snappedOriginOffset: number; matchedValue: number } | null {
  let bestDist = threshold + 0.001;
  let bestMatch: { snappedOriginOffset: number; matchedValue: number } | null =
    null;

  for (const pt of candPoints) {
    for (const target of targets) {
      const dist = Math.abs(pt.pos - target.value);
      if (dist < bestDist) {
        bestDist = dist;
        bestMatch = {
          snappedOriginOffset: target.value - pt.offsetFromOrigin,
          matchedValue: target.value,
        };
      }
    }
  }
  return bestMatch;
}

function buildAxisGuides(
  orientation: 'vertical' | 'horizontal',
  matchedValue: number,
  targets: AxisTarget[],
  movingSpanStart: number,
  movingSpanEnd: number,
): AlignmentGuide[] {
  const matching = targets.filter(
    (t) => Math.abs(t.value - matchedValue) <= 0.5,
  );
  if (matching.length === 0) return [];

  const canvasCenter = matching.find((t) => t.kind === 'canvas-center');
  if (canvasCenter) {
    return [
      {
        orientation,
        pos: canvasCenter.value,
        start: canvasCenter.spanStart,
        end: canvasCenter.spanEnd,
        kind: 'canvas-center',
        label: canvasCenter.label,
      },
    ];
  }

  let minSpan = movingSpanStart;
  let maxSpan = movingSpanEnd;
  for (const t of matching) {
    minSpan = Math.min(minSpan, t.spanStart);
    maxSpan = Math.max(maxSpan, t.spanEnd);
  }
  return [
    {
      orientation,
      pos: matchedValue,
      start: minSpan,
      end: maxSpan,
      kind: 'element',
    },
  ];
}

function findEqualSpacing(
  boxPos: number,
  boxSize: number,
  boxCrossStart: number,
  boxCrossEnd: number,
  others: Array<{
    pos: number;
    size: number;
    crossStart: number;
    crossEnd: number;
  }>,
  orientation: 'horizontal' | 'vertical',
  threshold: number,
): { snappedPos: number; spacings: SpacingGuide[] } | null {
  const overlapping = others
    .filter((o) => o.crossStart < boxCrossEnd && o.crossEnd > boxCrossStart)
    .sort((a, b) => a.pos - b.pos);

  if (overlapping.length < 2) return null;

  const crossMid = (boxCrossStart + boxCrossEnd) / 2;

  for (let i = 0; i < overlapping.length - 1; i += 1) {
    const a = overlapping[i];
    const b = overlapping[i + 1];
    const gapAB = b.pos - (a.pos + a.size);
    if (gapAB < 4) continue;

    // Case 1: box is to the right of b
    if (boxPos >= b.pos + b.size - threshold) {
      const ideal = b.pos + b.size + gapAB;
      if (Math.abs(boxPos - ideal) <= threshold) {
        return {
          snappedPos: ideal,
          spacings: [
            {
              orientation,
              from: a.pos + a.size,
              to: b.pos,
              crossPos: (Math.max(a.crossStart, b.crossStart) + Math.min(a.crossEnd, b.crossEnd)) / 2,
              gap: Math.round(gapAB),
            },
            {
              orientation,
              from: b.pos + b.size,
              to: ideal,
              crossPos: crossMid,
              gap: Math.round(gapAB),
            },
          ],
        };
      }
    }

    // Case 2: box is to the left of a
    if (boxPos + boxSize <= a.pos + threshold) {
      const ideal = a.pos - gapAB - boxSize;
      if (Math.abs(boxPos - ideal) <= threshold) {
        return {
          snappedPos: ideal,
          spacings: [
            {
              orientation,
              from: ideal + boxSize,
              to: a.pos,
              crossPos: crossMid,
              gap: Math.round(gapAB),
            },
            {
              orientation,
              from: a.pos + a.size,
              to: b.pos,
              crossPos: (Math.max(a.crossStart, b.crossStart) + Math.min(a.crossEnd, b.crossEnd)) / 2,
              gap: Math.round(gapAB),
            },
          ],
        };
      }
    }

    // Case 3: box is centered between a and b
    if (boxPos > a.pos + a.size - threshold && boxPos + boxSize < b.pos + threshold) {
      const totalSpace = b.pos - (a.pos + a.size);
      const equalGap = (totalSpace - boxSize) / 2;
      if (equalGap >= 4) {
        const ideal = a.pos + a.size + equalGap;
        if (Math.abs(boxPos - ideal) <= threshold) {
          return {
            snappedPos: ideal,
            spacings: [
              {
                orientation,
                from: a.pos + a.size,
                to: ideal,
                crossPos: crossMid,
                gap: Math.round(equalGap),
              },
              {
                orientation,
                from: ideal + boxSize,
                to: b.pos,
                crossPos: crossMid,
                gap: Math.round(equalGap),
              },
            ],
          };
        }
      }
    }
  }

  return null;
}

export function computeSmartMoveSnap(
  origBox: RectBox,
  others: RectBox[],
  rawDx: number,
  rawDy: number,
  disableSnap = false,
): SmartSnapResult {
  const clampedX = Math.max(
    0,
    Math.min(SLIDE_WIDTH - origBox.w, origBox.x + rawDx),
  );
  const clampedY = Math.max(
    0,
    Math.min(SLIDE_HEIGHT - origBox.h, origBox.y + rawDy),
  );

  if (disableSnap) {
    return {
      dx: clampedX - origBox.x,
      dy: clampedY - origBox.y,
      guides: [],
      spacings: [],
    };
  }

  const xTargets: AxisTarget[] = [
    {
      value: SLIDE_WIDTH / 2,
      kind: 'canvas-center',
      spanStart: 0,
      spanEnd: SLIDE_HEIGHT,
      label: '가로 중앙',
    },
  ];
  const yTargets: AxisTarget[] = [
    {
      value: SLIDE_HEIGHT / 2,
      kind: 'canvas-center',
      spanStart: 0,
      spanEnd: SLIDE_WIDTH,
      label: '세로 중앙',
    },
  ];

  for (const o of others) {
    xTargets.push(
      { value: o.x, kind: 'element', spanStart: o.y, spanEnd: o.y + o.h },
      {
        value: o.x + o.w / 2,
        kind: 'element',
        spanStart: o.y,
        spanEnd: o.y + o.h,
      },
      {
        value: o.x + o.w,
        kind: 'element',
        spanStart: o.y,
        spanEnd: o.y + o.h,
      },
    );
    yTargets.push(
      { value: o.y, kind: 'element', spanStart: o.x, spanEnd: o.x + o.w },
      {
        value: o.y + o.h / 2,
        kind: 'element',
        spanStart: o.x,
        spanEnd: o.x + o.w,
      },
      {
        value: o.y + o.h,
        kind: 'element',
        spanStart: o.x,
        spanEnd: o.x + o.w,
      },
    );
  }

  const xMatch = findBestAxisSnap(
    [
      { pos: clampedX, offsetFromOrigin: 0 },
      { pos: clampedX + origBox.w / 2, offsetFromOrigin: origBox.w / 2 },
      { pos: clampedX + origBox.w, offsetFromOrigin: origBox.w },
    ],
    xTargets,
    SNAP_THRESHOLD,
  );
  const yMatch = findBestAxisSnap(
    [
      { pos: clampedY, offsetFromOrigin: 0 },
      { pos: clampedY + origBox.h / 2, offsetFromOrigin: origBox.h / 2 },
      { pos: clampedY + origBox.h, offsetFromOrigin: origBox.h },
    ],
    yTargets,
    SNAP_THRESHOLD,
  );

  let snappedX = xMatch
    ? Math.max(0, Math.min(SLIDE_WIDTH - origBox.w, xMatch.snappedOriginOffset))
    : clampedX;
  let snappedY = yMatch
    ? Math.max(0, Math.min(SLIDE_HEIGHT - origBox.h, yMatch.snappedOriginOffset))
    : clampedY;

  const spacings: SpacingGuide[] = [];

  if (!xMatch) {
    const hSpace = findEqualSpacing(
      snappedX,
      origBox.w,
      snappedY,
      snappedY + origBox.h,
      others.map((o) => ({
        pos: o.x,
        size: o.w,
        crossStart: o.y,
        crossEnd: o.y + o.h,
      })),
      'horizontal',
      SNAP_THRESHOLD,
    );
    if (hSpace && hSpace.snappedPos >= 0 && hSpace.snappedPos <= SLIDE_WIDTH - origBox.w) {
      snappedX = hSpace.snappedPos;
      spacings.push(...hSpace.spacings);
    }
  }

  if (!yMatch) {
    const vSpace = findEqualSpacing(
      snappedY,
      origBox.h,
      snappedX,
      snappedX + origBox.w,
      others.map((o) => ({
        pos: o.y,
        size: o.h,
        crossStart: o.x,
        crossEnd: o.x + o.w,
      })),
      'vertical',
      SNAP_THRESHOLD,
    );
    if (vSpace && vSpace.snappedPos >= 0 && vSpace.snappedPos <= SLIDE_HEIGHT - origBox.h) {
      snappedY = vSpace.snappedPos;
      spacings.push(...vSpace.spacings);
    }
  }

  const guides: AlignmentGuide[] = [];
  if (xMatch) {
    guides.push(
      ...buildAxisGuides(
        'vertical',
        xMatch.matchedValue,
        xTargets,
        snappedY,
        snappedY + origBox.h,
      ),
    );
  }
  if (yMatch) {
    guides.push(
      ...buildAxisGuides(
        'horizontal',
        yMatch.matchedValue,
        yTargets,
        snappedX,
        snappedX + origBox.w,
      ),
    );
  }

  return {
    dx: snappedX - origBox.x,
    dy: snappedY - origBox.y,
    guides,
    spacings,
  };
}

export function computeSmartResizeSnap(
  origBox: RectBox,
  others: RectBox[],
  rawDx: number,
  rawDy: number,
  disableSnap = false,
): { w: number; h: number; guides: AlignmentGuide[] } {
  const clampedW = Math.max(
    MIN_RESIZE_W,
    Math.min(SLIDE_WIDTH - origBox.x, origBox.w + rawDx),
  );
  const clampedH = Math.max(
    MIN_RESIZE_H,
    Math.min(SLIDE_HEIGHT - origBox.y, origBox.h + rawDy),
  );

  if (disableSnap) {
    return { w: clampedW, h: clampedH, guides: [] };
  }

  const xTargets: AxisTarget[] = [
    {
      value: SLIDE_WIDTH / 2,
      kind: 'canvas-center',
      spanStart: 0,
      spanEnd: SLIDE_HEIGHT,
      label: '가로 중앙',
    },
  ];
  const yTargets: AxisTarget[] = [
    {
      value: SLIDE_HEIGHT / 2,
      kind: 'canvas-center',
      spanStart: 0,
      spanEnd: SLIDE_WIDTH,
      label: '세로 중앙',
    },
  ];

  for (const o of others) {
    xTargets.push(
      { value: o.x, kind: 'element', spanStart: o.y, spanEnd: o.y + o.h },
      { value: o.x + o.w, kind: 'element', spanStart: o.y, spanEnd: o.y + o.h },
    );
    yTargets.push(
      { value: o.y, kind: 'element', spanStart: o.x, spanEnd: o.x + o.w },
      { value: o.y + o.h, kind: 'element', spanStart: o.x, spanEnd: o.x + o.w },
    );
  }

  const rightMatch = findBestAxisSnap(
    [{ pos: origBox.x + clampedW, offsetFromOrigin: 0 }],
    xTargets,
    SNAP_THRESHOLD,
  );
  const bottomMatch = findBestAxisSnap(
    [{ pos: origBox.y + clampedH, offsetFromOrigin: 0 }],
    yTargets,
    SNAP_THRESHOLD,
  );

  const w = rightMatch
    ? Math.max(
        MIN_RESIZE_W,
        Math.min(SLIDE_WIDTH - origBox.x, rightMatch.matchedValue - origBox.x),
      )
    : clampedW;
  const h = bottomMatch
    ? Math.max(
        MIN_RESIZE_H,
        Math.min(SLIDE_HEIGHT - origBox.y, bottomMatch.matchedValue - origBox.y),
      )
    : clampedH;

  const guides: AlignmentGuide[] = [];
  if (rightMatch) {
    guides.push(
      ...buildAxisGuides(
        'vertical',
        rightMatch.matchedValue,
        xTargets,
        origBox.y,
        origBox.y + h,
      ),
    );
  }
  if (bottomMatch) {
    guides.push(
      ...buildAxisGuides(
        'horizontal',
        bottomMatch.matchedValue,
        yTargets,
        origBox.x,
        origBox.x + w,
      ),
    );
  }

  return { w, h, guides };
}
