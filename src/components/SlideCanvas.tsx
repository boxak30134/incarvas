import React, { useEffect, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  BringToFront,
  ClipboardPaste,
  Copy,
  CopyPlus,
  Italic,
  RotateCcw,
  RotateCw,
  SendToBack,
  Trash2,
  Underline,
} from 'lucide-react';
import { useDeckStore } from '../store/useDeckStore';
import type {
  DeckDocument,
  ShapeElement,
  SlideElement,
  TableCellStyle,
  TextElement,
  TextRun,
} from '../types/slide';
import { SLIDE_HEIGHT, SLIDE_WIDTH } from '../types/slide';
import { focusWithoutScroll, isImeComposing } from '../utils/koreanIme';
import { renderSlideToDataUrl } from '../utils/strokeRenderer';
import { getTableColumnWidths, getTableRowHeights } from '../utils/tableLayout';
import type { AlignmentGuide, SpacingGuide } from '../utils/smartGuides';
import {
  computeSmartMoveSnap,
  computeSmartResizeSnap,
} from '../utils/smartGuides';
import {
  getEffectiveRuns,
  getStyleAtSelection,
  reconcileTextRuns,
} from '../utils/textRuns';
import { ColorPickerControl } from './ColorPickerControl';
import { StylusOverlay } from './StylusOverlay';

interface DragState {
  mode: 'move' | 'resize';
  elementId: string;
  startClientX: number;
  startClientY: number;
  origX: number;
  origY: number;
  origW: number;
  origH: number;
  origPositions: Record<string, { x: number; y: number; w: number; h: number }>;
  snapshot: DeckDocument;
}

interface MarqueeBox {
  startX: number;
  startY: number;
  curX: number;
  curY: number;
}

const FONT_OPTIONS = [
  { label: 'Pretendard (기본)', value: 'Pretendard, sans-serif' },
  { label: '맑은 고딕', value: "'Malgun Gothic', '맑은 고딕', sans-serif" },
  { label: 'Noto Sans KR', value: "'Noto Sans KR', sans-serif" },
  { label: '나눔고딕', value: "'Nanum Gothic', '나눔고딕', sans-serif" },
  { label: '명조체 (Serif)', value: "'Noto Serif KR', Georgia, serif" },
  { label: '고정폭 (Code)', value: "'D2Coding', 'Consolas', monospace" },
];

export const SlideCanvas: React.FC = () => {
  const deck = useDeckStore((s) => s.deck);
  const activeSlideId = useDeckStore((s) => s.activeSlideId);
  const selectedElementIds = useDeckStore((s) => s.selectedElementIds);
  const clipboardElements = useDeckStore((s) => s.clipboardElements);
  const activeTool = useDeckStore((s) => s.activeTool);
  const penColor = useDeckStore((s) => s.penColor);
  const penWidth = useDeckStore((s) => s.penWidth);

  const setSelectedElementId = useDeckStore((s) => s.setSelectedElementId);
  const setSelectedElementIds = useDeckStore((s) => s.setSelectedElementIds);
  const toggleSelectedElementId = useDeckStore(
    (s) => s.toggleSelectedElementId,
  );
  const deleteSelectedElements = useDeckStore(
    (s) => s.deleteSelectedElements,
  );
  const copySelectedElements = useDeckStore((s) => s.copySelectedElements);
  const pasteClipboardElements = useDeckStore(
    (s) => s.pasteClipboardElements,
  );
  const duplicateSelectedElements = useDeckStore(
    (s) => s.duplicateSelectedElements,
  );
  const bringSelectedToFront = useDeckStore((s) => s.bringSelectedToFront);
  const sendSelectedToBack = useDeckStore((s) => s.sendSelectedToBack);
  const addRecentColor = useDeckStore((s) => s.addRecentColor);
  const updateSelectedTextStyle = useDeckStore(
    (s) => s.updateSelectedTextStyle,
  );
  const updateTextRangeStyle = useDeckStore((s) => s.updateTextRangeStyle);
  const updateElement = useDeckStore((s) => s.updateElement);
  const commitSnapshotForUndo = useDeckStore((s) => s.commitSnapshotForUndo);
  const deleteElement = useDeckStore((s) => s.deleteElement);
  const addTextElement = useDeckStore((s) => s.addTextElement);
  const addShapeElement = useDeckStore((s) => s.addShapeElement);
  const addTableElement = useDeckStore((s) => s.addTableElement);
  const addInkStroke = useDeckStore((s) => s.addInkStroke);
  const eraseStrokesByIds = useDeckStore((s) => s.eraseStrokesByIds);
  const updateSlideNotes = useDeckStore((s) => s.updateSlideNotes);

  const activeSlide =
    deck.slides.find((s) => s.id === activeSlideId) ?? deck.slides[0];

  const containerRef = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(0.8);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [marquee, setMarquee] = useState<MarqueeBox | null>(null);
  const [activeGuides, setActiveGuides] = useState<{
    guides: AlignmentGuide[];
    spacings: SpacingGuide[];
  }>({ guides: [], spacings: [] });
  const marqueePointerIdRef = useRef<number | null>(null);
  const marqueeBaseIdsRef = useRef<string[]>([]);
  const dragRef = useRef<DragState | null>(null);

  useEffect(() => {
    const updateScale = () => {
      const container = containerRef.current;
      if (!container) return;
      const padX = 32;
      const padY = 32;
      const availW = Math.max(260, container.clientWidth - padX);
      const availH = Math.max(180, container.clientHeight - padY);
      const next = Math.min(availW / SLIDE_WIDTH, availH / SLIDE_HEIGHT, 1.25);
      setScale(Math.max(0.28, next));
    };

    updateScale();
    const ro = new ResizeObserver(updateScale);
    if (containerRef.current) ro.observe(containerRef.current);

    let reflowTimer: number | null = null;
    const onViewportChange = () => {
      if (reflowTimer) window.clearTimeout(reflowTimer);
      reflowTimer = window.setTimeout(updateScale, 120);
    };
    window.addEventListener('orientationchange', onViewportChange);
    window.visualViewport?.addEventListener('resize', onViewportChange);

    return () => {
      ro.disconnect();
      if (reflowTimer) window.clearTimeout(reflowTimer);
      window.removeEventListener('orientationchange', onViewportChange);
      window.visualViewport?.removeEventListener('resize', onViewportChange);
    };
  }, []);

  useEffect(() => {
    setEditingId(null);
  }, [activeSlideId]);

  const selectedElement =
    selectedElementIds.length === 1
      ? activeSlide.elements.find((el) => el.id === selectedElementIds[0])
      : undefined;

  const toSlideCoords = (
    el: HTMLDivElement,
    clientX: number,
    clientY: number,
  ) => {
    const rect = el.getBoundingClientRect();
    const x = Math.max(
      0,
      Math.min(SLIDE_WIDTH, ((clientX - rect.left) / rect.width) * SLIDE_WIDTH),
    );
    const y = Math.max(
      0,
      Math.min(SLIDE_HEIGHT, ((clientY - rect.top) / rect.height) * SLIDE_HEIGHT),
    );
    return { x, y };
  };

  const handleCanvasBackgroundClick = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    setEditingId(null);

    const { x: rawX, y: rawY } = toSlideCoords(
      e.currentTarget,
      e.clientX,
      e.clientY,
    );
    const x = Math.round(rawX);
    const y = Math.round(rawY);

    if (activeTool === 'text') {
      addTextElement(Math.min(x, SLIDE_WIDTH - 240), Math.min(y, SLIDE_HEIGHT - 80));
      return;
    }
    if (
      activeTool === 'rect' ||
      activeTool === 'roundedRect' ||
      activeTool === 'ellipse' ||
      activeTool === 'triangle' ||
      activeTool === 'arrowRight'
    ) {
      addShapeElement(
        activeTool,
        Math.min(x, SLIDE_WIDTH - 200),
        Math.min(y, SLIDE_HEIGHT - 120),
      );
      return;
    }
    if (activeTool === 'table') {
      addTableElement(3, 3);
      return;
    }

    if (activeTool === 'select') {
      e.currentTarget.setPointerCapture(e.pointerId);
      marqueePointerIdRef.current = e.pointerId;
      const additive = e.shiftKey || e.ctrlKey || e.metaKey;
      const baseIds = additive ? selectedElementIds : [];
      marqueeBaseIdsRef.current = baseIds;
      if (!additive) {
        setSelectedElementIds([]);
      }
      setMarquee({ startX: rawX, startY: rawY, curX: rawX, curY: rawY });
    } else {
      setSelectedElementId(null);
    }
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (marqueePointerIdRef.current !== e.pointerId || !marquee) return;
    const { x, y } = toSlideCoords(e.currentTarget, e.clientX, e.clientY);
    const nextMarquee: MarqueeBox = {
      ...marquee,
      curX: x,
      curY: y,
    };
    setMarquee(nextMarquee);

    const dist = Math.hypot(x - marquee.startX, y - marquee.startY);
    if (dist > 6) {
      const minX = Math.min(nextMarquee.startX, nextMarquee.curX);
      const maxX = Math.max(nextMarquee.startX, nextMarquee.curX);
      const minY = Math.min(nextMarquee.startY, nextMarquee.curY);
      const maxY = Math.max(nextMarquee.startY, nextMarquee.curY);
      const hitIds = activeSlide.elements
        .filter(
          (el) =>
            el.x < maxX &&
            el.x + el.w > minX &&
            el.y < maxY &&
            el.y + el.h > minY,
        )
        .map((el) => el.id);
      setSelectedElementIds([...marqueeBaseIdsRef.current, ...hitIds]);
    }
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (marqueePointerIdRef.current !== e.pointerId) return;
    marqueePointerIdRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setMarquee(null);
  };

  const startDrag = (
    e: React.PointerEvent,
    el: SlideElement,
    mode: 'move' | 'resize',
  ) => {
    if (activeTool !== 'select' || editingId === el.id) return;
    e.stopPropagation();

    if ((e.shiftKey || e.ctrlKey || e.metaKey) && mode === 'move') {
      toggleSelectedElementId(el.id);
      return;
    }

    const activeSelection =
      mode === 'move' && selectedElementIds.includes(el.id)
        ? selectedElementIds
        : [el.id];

    if (!selectedElementIds.includes(el.id) || mode === 'resize') {
      setSelectedElementIds([el.id]);
    }

    const origPositions: DragState['origPositions'] = {};
    for (const item of activeSlide.elements) {
      if (activeSelection.includes(item.id)) {
        origPositions[item.id] = {
          x: item.x,
          y: item.y,
          w: item.w,
          h: item.h,
        };
      }
    }

    const target = e.currentTarget as HTMLElement;
    target.setPointerCapture(e.pointerId);

    dragRef.current = {
      mode,
      elementId: el.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: el.x,
      origY: el.y,
      origW: el.w,
      origH: el.h,
      origPositions,
      snapshot: structuredClone(useDeckStore.getState().deck),
    };
  };

  const moveDrag = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag) return;
    e.stopPropagation();

    const dx = (e.clientX - drag.startClientX) / scale;
    const dy = (e.clientY - drag.startClientY) / scale;
    const movingIds = new Set(Object.keys(drag.origPositions));
    const others = activeSlide.elements.filter(
      (item) => !movingIds.has(item.id),
    );

    if (drag.mode === 'move') {
      const origList = Object.values(drag.origPositions);
      const minX = Math.min(...origList.map((o) => o.x));
      const minY = Math.min(...origList.map((o) => o.y));
      const maxX = Math.max(...origList.map((o) => o.x + o.w));
      const maxY = Math.max(...origList.map((o) => o.y + o.h));
      const snap = computeSmartMoveSnap(
        { x: minX, y: minY, w: maxX - minX, h: maxY - minY },
        others,
        dx,
        dy,
        e.altKey,
      );

      for (const id of Object.keys(drag.origPositions)) {
        const orig = drag.origPositions[id];
        updateElement(
          id,
          {
            x: Math.round(orig.x + snap.dx),
            y: Math.round(orig.y + snap.dy),
          },
          false,
        );
      }
      setActiveGuides({ guides: snap.guides, spacings: snap.spacings });
    } else {
      const snap = computeSmartResizeSnap(
        { x: drag.origX, y: drag.origY, w: drag.origW, h: drag.origH },
        others,
        dx,
        dy,
        e.altKey,
      );
      updateElement(
        drag.elementId,
        { w: Math.round(snap.w), h: Math.round(snap.h) },
        false,
      );
      setActiveGuides({ guides: snap.guides, spacings: [] });
    }
  };

  const endDrag = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    setActiveGuides({ guides: [], spacings: [] });
    const target = e.currentTarget as HTMLElement;
    if (target.hasPointerCapture(e.pointerId)) {
      target.releasePointerCapture(e.pointerId);
    }
    const moved =
      Math.abs(e.clientX - drag.startClientX) > 2 ||
      Math.abs(e.clientY - drag.startClientY) > 2;
    if (moved) {
      commitSnapshotForUndo(drag.snapshot);
    }
  };

  const patternClass =
    activeSlide.background.pattern === 'grid'
      ? 'slide-pattern-grid'
      : activeSlide.background.pattern === 'dots'
        ? 'slide-pattern-dots'
        : activeSlide.background.pattern === 'lined'
          ? 'slide-pattern-lined'
          : '';

  const selectedElements = activeSlide.elements.filter((el) =>
    selectedElementIds.includes(el.id),
  );
  const firstTextStyled = selectedElements.find(
    (el): el is TextElement | ShapeElement =>
      el.type === 'text' || el.type === 'shape',
  );

  const [textSelection, setTextSelection] = useState<{
    elementId: string;
    start: number;
    end: number;
  } | null>(null);

  useEffect(() => {
    setTextSelection(null);
  }, [editingId]);

  const hasRangeSelection = Boolean(
    editingId &&
      textSelection &&
      textSelection.elementId === editingId &&
      textSelection.start < textSelection.end &&
      selectedElement &&
      (selectedElement.type === 'text' || selectedElement.type === 'shape'),
  );

  const selectionStyle =
    hasRangeSelection &&
    selectedElement &&
    (selectedElement.type === 'text' || selectedElement.type === 'shape') &&
    textSelection
      ? getStyleAtSelection(selectedElement, textSelection.start)
      : null;

  const applyTextStyle = (
    style: Partial<Omit<TextRun, 'text'>> & { align?: 'left' | 'center' | 'right' },
  ) => {
    if (
      hasRangeSelection &&
      textSelection &&
      selectedElement &&
      (style.fontFamily !== undefined ||
        style.fontSize !== undefined ||
        style.color !== undefined ||
        style.bold !== undefined ||
        style.italic !== undefined ||
        style.underline !== undefined)
    ) {
      const { align: _align, ...runStyle } = style;
      updateTextRangeStyle(
        selectedElement.id,
        textSelection.start,
        textSelection.end,
        runStyle,
      );
      if (style.align !== undefined) {
        updateSelectedTextStyle({ align: style.align });
      }
      return;
    }
    updateSelectedTextStyle(style);
  };

  const currentFontFamily =
    selectionStyle?.fontFamily ??
    (firstTextStyled?.fontFamily || 'Pretendard, sans-serif');
  const currentFontSize =
    selectionStyle?.fontSize ??
    (firstTextStyled?.type === 'text'
      ? firstTextStyled.fontSize
      : (firstTextStyled?.fontSize ?? 16));
  const currentTextColor =
    selectionStyle?.color ??
    (firstTextStyled?.type === 'text'
      ? firstTextStyled.color
      : (firstTextStyled?.textColor ?? '#0f172a'));
  const currentBold =
    selectionStyle?.bold !== undefined
      ? selectionStyle.bold
      : firstTextStyled?.type === 'text'
        ? Boolean(firstTextStyled.bold)
        : firstTextStyled?.bold !== false;
  const currentItalic =
    selectionStyle?.italic !== undefined
      ? selectionStyle.italic
      : Boolean(firstTextStyled?.italic);
  const currentUnderline =
    selectionStyle?.underline !== undefined
      ? selectionStyle.underline
      : Boolean(firstTextStyled?.underline);

  const renderTextStyleControls = () => {
    if (!firstTextStyled) return null;
    return (
      <>
        {hasRangeSelection && textSelection && (
          <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-semibold text-amber-700 ring-1 ring-amber-200">
            부분 선택 ({textSelection.end - textSelection.start}자)
          </span>
        )}
        <select
          aria-label="글자 폰트"
          value={
            FONT_OPTIONS.some((f) => f.value === currentFontFamily)
              ? currentFontFamily
              : 'Pretendard, sans-serif'
          }
          onChange={(e) => applyTextStyle({ fontFamily: e.target.value })}
          className="max-w-32 rounded border border-slate-300 bg-white px-1.5 py-1 text-xs text-slate-700 outline-none focus:border-blue-500"
        >
          {FONT_OPTIONS.map((f) => (
            <option key={f.value} value={f.value}>
              {f.label}
            </option>
          ))}
        </select>

        <label className="flex items-center gap-1 text-slate-600">
          크기
          <input
            type="number"
            min={11}
            max={72}
            value={currentFontSize}
            onChange={(e) =>
              applyTextStyle({
                fontSize: Number(e.target.value) || 18,
              })
            }
            className="w-13 rounded border border-slate-300 px-1.5 py-0.5 text-xs"
          />
        </label>

        <ColorPickerControl
          label="폰트색"
          value={currentTextColor}
          onChange={(hex) => applyTextStyle({ color: hex })}
          onStartCanvasEyedropper={() => void startCanvasEyedropper('textColor')}
          isEyedropperActive={eyedropperTarget === 'textColor'}
        />

        <div className="flex items-center gap-0.5">
          <button
            type="button"
            title="진하기 (Bold)"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => applyTextStyle({ bold: !currentBold })}
            className={`rounded border px-1.5 py-1 ${
              currentBold
                ? 'border-blue-600 bg-blue-50 text-blue-700'
                : 'border-slate-300 text-slate-700'
            }`}
          >
            <Bold className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="기울기 (Italic)"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => applyTextStyle({ italic: !currentItalic })}
            className={`rounded border px-1.5 py-1 ${
              currentItalic
                ? 'border-blue-600 bg-blue-50 text-blue-700'
                : 'border-slate-300 text-slate-700'
            }`}
          >
            <Italic className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="밑줄 (Underline)"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => applyTextStyle({ underline: !currentUnderline })}
            className={`rounded border px-1.5 py-1 ${
              currentUnderline
                ? 'border-blue-600 bg-blue-50 text-blue-700'
                : 'border-slate-300 text-slate-700'
            }`}
          >
            <Underline className="h-3.5 w-3.5" />
          </button>
        </div>

        {firstTextStyled.type === 'text' && (
          <div className="flex overflow-hidden rounded border border-slate-300">
            {(['left', 'center', 'right'] as const).map((al) => (
              <button
                key={al}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => applyTextStyle({ align: al })}
                className={`p-1 ${
                  firstTextStyled.align === al
                    ? 'bg-blue-600 text-white'
                    : 'bg-white text-slate-600'
                }`}
              >
                {al === 'left' ? (
                  <AlignLeft className="h-3.5 w-3.5" />
                ) : al === 'center' ? (
                  <AlignCenter className="h-3.5 w-3.5" />
                ) : (
                  <AlignRight className="h-3.5 w-3.5" />
                )}
              </button>
            ))}
          </div>
        )}
      </>
    );
  };

  const [selectedTableCell, setSelectedTableCell] = useState<{
    elementId: string;
    row: number;
    col: number;
  } | null>(null);
  const [editingCellKey, setEditingCellKey] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedElement || selectedElement.type !== 'table') {
      setSelectedTableCell(null);
      setEditingCellKey(null);
    } else if (
      selectedTableCell &&
      selectedTableCell.elementId !== selectedElement.id
    ) {
      setSelectedTableCell(null);
      setEditingCellKey(null);
    }
  }, [selectedElement?.id, selectedElement?.type]);

  const [eyedropperTarget, setEyedropperTarget] = useState<
    | 'textColor'
    | 'shapeFill'
    | 'shapeStroke'
    | 'tableCellBg'
    | 'tableCellColor'
    | null
  >(null);
  const eyedropperCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const startCanvasEyedropper = async (
    target:
      | 'textColor'
      | 'shapeFill'
      | 'shapeStroke'
      | 'tableCellBg'
      | 'tableCellColor',
  ) => {
    setEyedropperTarget(target);
    try {
      const dataUrl = await renderSlideToDataUrl(activeSlide, {
        scale: 2,
        mimeType: 'image/png',
        includeInk: true,
      });
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0);
          eyedropperCanvasRef.current = canvas;
        }
      };
      img.src = dataUrl;
    } catch {
      setEyedropperTarget(null);
    }
  };

  useEffect(() => {
    if (!eyedropperTarget) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setEyedropperTarget(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [eyedropperTarget]);

  const handleCanvasEyedropperClick = (
    e: React.PointerEvent<HTMLDivElement>,
  ) => {
    e.stopPropagation();
    const canvas = eyedropperCanvasRef.current;
    if (!canvas || !eyedropperTarget) {
      setEyedropperTarget(null);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = ((e.clientX - rect.left) / rect.width) * canvas.width;
    const sy = ((e.clientY - rect.top) / rect.height) * canvas.height;
    const px = Math.max(0, Math.min(canvas.width - 1, Math.floor(sx)));
    const py = Math.max(0, Math.min(canvas.height - 1, Math.floor(sy)));
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const [r, g, b] = ctx.getImageData(px, py, 1, 1).data;
      const hex = `#${[r, g, b]
        .map((n) => n.toString(16).padStart(2, '0'))
        .join('')}`;
      if (eyedropperTarget === 'textColor') {
        updateSelectedTextStyle({ color: hex });
      } else if (eyedropperTarget === 'shapeFill' && selectedElement) {
        updateElement(selectedElement.id, { fill: hex }, true);
      } else if (eyedropperTarget === 'shapeStroke' && selectedElement) {
        updateElement(selectedElement.id, { stroke: hex }, true);
      } else if (
        (eyedropperTarget === 'tableCellBg' ||
          eyedropperTarget === 'tableCellColor') &&
        selectedElement?.type === 'table' &&
        selectedTableCell?.elementId === selectedElement.id
      ) {
        const key = `${selectedTableCell.row}:${selectedTableCell.col}`;
        const prev = selectedElement.cellStyles?.[key] ?? {};
        updateElement(
          selectedElement.id,
          {
            cellStyles: {
              ...(selectedElement.cellStyles ?? {}),
              [key]: {
                ...prev,
                ...(eyedropperTarget === 'tableCellBg'
                  ? { bg: hex }
                  : { color: hex }),
              },
            },
          },
          true,
        );
      }
      addRecentColor(hex);
    }
    setEyedropperTarget(null);
  };

  const tableSplitDragRef = useRef<{
    elementId: string;
    axis: 'col' | 'row';
    index: number;
    startClient: number;
    origSizes: number[];
    snapshot: DeckDocument;
  } | null>(null);

  const startTableDividerDrag = (
    e: React.PointerEvent<HTMLDivElement>,
    el: Extract<SlideElement, { type: 'table' }>,
    axis: 'col' | 'row',
    index: number,
  ) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    tableSplitDragRef.current = {
      elementId: el.id,
      axis,
      index,
      startClient: axis === 'col' ? e.clientX : e.clientY,
      origSizes:
        axis === 'col' ? getTableColumnWidths(el) : getTableRowHeights(el),
      snapshot: structuredClone(deck),
    };
  };

  const moveTableDividerDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = tableSplitDragRef.current;
    if (!st) return;
    e.stopPropagation();
    const minSize = st.axis === 'col' ? 32 : 24;
    const rawDelta =
      ((st.axis === 'col' ? e.clientX : e.clientY) - st.startClient) / scale;
    const curA = st.origSizes[st.index];
    const curB = st.origSizes[st.index + 1];
    const clampedDelta = Math.max(
      minSize - curA,
      Math.min(curB - minSize, rawDelta),
    );
    const nextSizes = st.origSizes.map((v, idx) => {
      if (idx === st.index) return curA + clampedDelta;
      if (idx === st.index + 1) return curB - clampedDelta;
      return v;
    });
    const total = nextSizes.reduce((acc, v) => acc + v, 0) || 1;
    const ratios = nextSizes.map((v) => v / total);
    updateElement(
      st.elementId,
      st.axis === 'col' ? { colWidths: ratios } : { rowHeights: ratios },
      false,
    );
  };

  const endTableDividerDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = tableSplitDragRef.current;
    if (!st) return;
    e.stopPropagation();
    tableSplitDragRef.current = null;
    commitSnapshotForUndo(st.snapshot);
  };

  const rotateDragRef = useRef<{
    elementId: string;
    centerClientX: number;
    centerClientY: number;
    snapshot: DeckDocument;
  } | null>(null);

  const startRotateDrag = (
    e: React.PointerEvent<HTMLDivElement>,
    el: ShapeElement,
  ) => {
    e.stopPropagation();
    const surface = e.currentTarget.closest('.slide-canvas-surface');
    if (!surface) return;
    const rect = surface.getBoundingClientRect();
    const centerClientX = rect.left + (el.x + el.w / 2) * scale;
    const centerClientY = rect.top + (el.y + el.h / 2) * scale;
    e.currentTarget.setPointerCapture(e.pointerId);
    rotateDragRef.current = {
      elementId: el.id,
      centerClientX,
      centerClientY,
      snapshot: structuredClone(useDeckStore.getState().deck),
    };
  };

  const moveRotateDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = rotateDragRef.current;
    if (!st) return;
    e.stopPropagation();
    const rad = Math.atan2(
      e.clientY - st.centerClientY,
      e.clientX - st.centerClientX,
    );
    let deg = ((rad * 180) / Math.PI + 90 + 360) % 360;
    if (e.shiftKey) {
      deg = Math.round(deg / 15) * 15;
    } else {
      const nearest45 = Math.round(deg / 45) * 45;
      if (Math.abs(deg - nearest45) <= 4) {
        deg = nearest45;
      }
    }
    deg = ((Math.round(deg) % 360) + 360) % 360;
    updateElement(st.elementId, { rotation: deg }, false);
  };

  const endRotateDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = rotateDragRef.current;
    if (!st) return;
    e.stopPropagation();
    rotateDragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    commitSnapshotForUndo(st.snapshot);
  };

  const updateSelectedTableCellStyle = (patch: Partial<TableCellStyle>) => {
    if (
      !selectedElement ||
      selectedElement.type !== 'table' ||
      !selectedTableCell ||
      selectedTableCell.elementId !== selectedElement.id
    ) {
      return;
    }
    const key = `${selectedTableCell.row}:${selectedTableCell.col}`;
    const prev = selectedElement.cellStyles?.[key] ?? {};
    updateElement(
      selectedElement.id,
      {
        cellStyles: {
          ...(selectedElement.cellStyles ?? {}),
          [key]: { ...prev, ...patch },
        },
      },
      true,
    );
  };

  const renderTableCellStyleControls = () => {
    if (!selectedElement || selectedElement.type !== 'table') return null;
    const hasCell =
      selectedTableCell && selectedTableCell.elementId === selectedElement.id;
    if (!hasCell) {
      return (
        <span className="text-slate-500">
          셀을 클릭하면 셀별 배경색·폰트색·폰트 스타일을 설정할 수 있습니다.
        </span>
      );
    }
    const { row, col } = selectedTableCell;
    const cellStyle = selectedElement.cellStyles?.[`${row}:${col}`];
    const cellBg =
      cellStyle?.bg ??
      (row === 0 ? selectedElement.headerBg : selectedElement.cellBg);
    const cellColor =
      cellStyle?.color ?? (row === 0 ? '#ffffff' : selectedElement.textColor);
    const cellFontFamily = cellStyle?.fontFamily ?? 'Pretendard, sans-serif';
    const cellFontSize = cellStyle?.fontSize ?? selectedElement.fontSize;
    const cellBold =
      cellStyle?.bold !== undefined ? cellStyle.bold : row === 0;
    const cellItalic = Boolean(cellStyle?.italic);
    const cellUnderline = Boolean(cellStyle?.underline);
    const cellAlign = cellStyle?.align ?? 'center';
    const colWidths = getTableColumnWidths(selectedElement);
    const rowHeights = getTableRowHeights(selectedElement);
    const curColW = Math.round(colWidths[col] ?? 100);
    const curRowH = Math.round(rowHeights[row] ?? 40);

    const handleColWidthInput = (nextPx: number) => {
      const safePx = Math.max(32, Math.min(SLIDE_WIDTH - selectedElement.x, nextPx));
      const nextSizes = colWidths.map((v, i) => (i === col ? safePx : v));
      const nextTotalW = Math.min(
        SLIDE_WIDTH - selectedElement.x,
        Math.max(60, nextSizes.reduce((a, b) => a + b, 0)),
      );
      const sum = nextSizes.reduce((a, b) => a + b, 0) || 1;
      updateElement(
        selectedElement.id,
        {
          w: Math.round(nextTotalW),
          colWidths: nextSizes.map((v) => v / sum),
        },
        true,
      );
    };

    const handleRowHeightInput = (nextPx: number) => {
      const safePx = Math.max(24, Math.min(SLIDE_HEIGHT - selectedElement.y, nextPx));
      const nextSizes = rowHeights.map((v, i) => (i === row ? safePx : v));
      const nextTotalH = Math.min(
        SLIDE_HEIGHT - selectedElement.y,
        Math.max(40, nextSizes.reduce((a, b) => a + b, 0)),
      );
      const sum = nextSizes.reduce((a, b) => a + b, 0) || 1;
      updateElement(
        selectedElement.id,
        {
          h: Math.round(nextTotalH),
          rowHeights: nextSizes.map((v) => v / sum),
        },
        true,
      );
    };

    return (
      <>
        <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[11px] font-semibold text-indigo-700 ring-1 ring-indigo-200">
          셀 {row + 1}행 {col + 1}열
        </span>

        <label className="flex items-center gap-1 text-slate-600">
          열너비
          <input
            type="number"
            min={32}
            max={900}
            value={curColW}
            onChange={(e) =>
              handleColWidthInput(Number(e.target.value) || 32)
            }
            className="w-13 rounded border border-slate-300 px-1 py-0.5 text-xs"
          />
        </label>

        <label className="flex items-center gap-1 text-slate-600">
          행높이
          <input
            type="number"
            min={24}
            max={500}
            value={curRowH}
            onChange={(e) =>
              handleRowHeightInput(Number(e.target.value) || 24)
            }
            className="w-13 rounded border border-slate-300 px-1 py-0.5 text-xs"
          />
        </label>

        <select
          aria-label="셀 글자 폰트"
          value={
            FONT_OPTIONS.some((f) => f.value === cellFontFamily)
              ? cellFontFamily
              : 'Pretendard, sans-serif'
          }
          onChange={(e) =>
            updateSelectedTableCellStyle({ fontFamily: e.target.value })
          }
          className="max-w-32 rounded border border-slate-300 bg-white px-1.5 py-1 text-xs text-slate-700 outline-none focus:border-blue-500"
        >
          {FONT_OPTIONS.map((f) => (
            <option key={f.value} value={f.value}>
              {f.label}
            </option>
          ))}
        </select>

        <label className="flex items-center gap-1 text-slate-600">
          크기
          <input
            type="number"
            min={10}
            max={48}
            value={cellFontSize}
            onChange={(e) =>
              updateSelectedTableCellStyle({
                fontSize: Number(e.target.value) || 14,
              })
            }
            className="w-13 rounded border border-slate-300 px-1.5 py-0.5 text-xs"
          />
        </label>

        <ColorPickerControl
          label="폰트색"
          value={cellColor}
          onChange={(hex) => updateSelectedTableCellStyle({ color: hex })}
          onStartCanvasEyedropper={() =>
            void startCanvasEyedropper('tableCellColor')
          }
          isEyedropperActive={eyedropperTarget === 'tableCellColor'}
        />

        <ColorPickerControl
          label="셀 배경"
          value={cellBg}
          onChange={(hex) => updateSelectedTableCellStyle({ bg: hex })}
          onStartCanvasEyedropper={() =>
            void startCanvasEyedropper('tableCellBg')
          }
          isEyedropperActive={eyedropperTarget === 'tableCellBg'}
        />

        <div className="flex items-center gap-0.5">
          <button
            type="button"
            title="진하기 (Bold)"
            onClick={() => updateSelectedTableCellStyle({ bold: !cellBold })}
            className={`rounded border px-1.5 py-1 ${
              cellBold
                ? 'border-blue-600 bg-blue-50 text-blue-700'
                : 'border-slate-300 text-slate-700'
            }`}
          >
            <Bold className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="기울기 (Italic)"
            onClick={() =>
              updateSelectedTableCellStyle({ italic: !cellItalic })
            }
            className={`rounded border px-1.5 py-1 ${
              cellItalic
                ? 'border-blue-600 bg-blue-50 text-blue-700'
                : 'border-slate-300 text-slate-700'
            }`}
          >
            <Italic className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="밑줄 (Underline)"
            onClick={() =>
              updateSelectedTableCellStyle({ underline: !cellUnderline })
            }
            className={`rounded border px-1.5 py-1 ${
              cellUnderline
                ? 'border-blue-600 bg-blue-50 text-blue-700'
                : 'border-slate-300 text-slate-700'
            }`}
          >
            <Underline className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="flex overflow-hidden rounded border border-slate-300">
          {(['left', 'center', 'right'] as const).map((al) => (
            <button
              key={al}
              type="button"
              onClick={() => updateSelectedTableCellStyle({ align: al })}
              className={`p-1 ${
                cellAlign === al
                  ? 'bg-blue-600 text-white'
                  : 'bg-white text-slate-600'
              }`}
            >
              {al === 'left' ? (
                <AlignLeft className="h-3.5 w-3.5" />
              ) : al === 'center' ? (
                <AlignCenter className="h-3.5 w-3.5" />
              ) : (
                <AlignRight className="h-3.5 w-3.5" />
              )}
            </button>
          ))}
        </div>
      </>
    );
  };

  const renderLayerOrderControls = () => (
    <>
      <button
        type="button"
        onClick={bringSelectedToFront}
        title="맨 앞으로 보내기"
        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 py-1 font-medium text-slate-700 hover:bg-slate-50"
      >
        <BringToFront className="h-3.5 w-3.5" />
        맨 앞으로
      </button>
      <button
        type="button"
        onClick={sendSelectedToBack}
        title="맨 뒤로 보내기"
        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 py-1 font-medium text-slate-700 hover:bg-slate-50"
      >
        <SendToBack className="h-3.5 w-3.5" />
        맨 뒤로
      </button>
    </>
  );

  return (
    <div className="flex min-w-0 flex-1 flex-col bg-slate-100">
      {/* 선택된 요소 속성 바 (호버 없이 상시 노출) */}
      <div
        data-text-toolbar="true"
        className="flex min-h-11 flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-3 py-1.5 text-xs"
      >
        {selectedElementIds.length > 1 ? (
          <>
            <span className="rounded bg-blue-50 px-2 py-0.5 font-semibold text-blue-700">
              선택 {selectedElementIds.length}개
            </span>
            {renderTextStyleControls()}
            {renderTableCellStyleControls()}
            <div className="ml-auto flex flex-wrap items-center gap-1.5">
              {renderLayerOrderControls()}
              <button
                type="button"
                onClick={copySelectedElements}
                title="선택 요소 복사 (Ctrl+C)"
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 py-1 font-medium text-slate-700 hover:bg-slate-50"
              >
                <Copy className="h-3.5 w-3.5" />
                복사
              </button>
              <button
                type="button"
                onClick={duplicateSelectedElements}
                title="선택 요소 바로 복제 (Ctrl+D)"
                className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2 py-1 font-medium text-blue-700 hover:bg-blue-100"
              >
                <CopyPlus className="h-3.5 w-3.5" />
                바로 복제
              </button>
              {clipboardElements.length > 0 && (
                <button
                  type="button"
                  onClick={pasteClipboardElements}
                  title="붙여넣기 (Ctrl+V)"
                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-1 font-medium text-emerald-700 hover:bg-emerald-100"
                >
                  <ClipboardPaste className="h-3.5 w-3.5" />
                  붙여넣기 ({clipboardElements.length})
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedElementIds([])}
                className="rounded-lg border border-slate-300 bg-white px-2 py-1 font-medium text-slate-700 hover:bg-slate-50"
              >
                선택 해제
              </button>
              <button
                type="button"
                onClick={deleteSelectedElements}
                className="inline-flex items-center gap-1 rounded-lg bg-rose-50 px-2 py-1 font-medium text-rose-700 hover:bg-rose-100"
              >
                <Trash2 className="h-3.5 w-3.5" />
                일괄 삭제
              </button>
            </div>
          </>
        ) : selectedElement ? (
          <>
            <span className="rounded bg-blue-50 px-2 py-0.5 font-semibold text-blue-700">
              {selectedElement.type === 'text'
                ? '텍스트'
                : selectedElement.type === 'shape'
                  ? '도형'
                  : selectedElement.type === 'table'
                    ? '표'
                    : '이미지'}
            </span>

            {renderTextStyleControls()}
            {renderTableCellStyleControls()}

            {selectedElement.type === 'shape' && (
              <>
                <ColorPickerControl
                  label="채우기"
                  value={selectedElement.fill}
                  onChange={(hex) =>
                    updateElement(selectedElement.id, { fill: hex }, true)
                  }
                  onStartCanvasEyedropper={() =>
                    void startCanvasEyedropper('shapeFill')
                  }
                  isEyedropperActive={eyedropperTarget === 'shapeFill'}
                />
                <ColorPickerControl
                  label="테두리"
                  value={selectedElement.stroke}
                  onChange={(hex) =>
                    updateElement(selectedElement.id, { stroke: hex }, true)
                  }
                  onStartCanvasEyedropper={() =>
                    void startCanvasEyedropper('shapeStroke')
                  }
                  isEyedropperActive={eyedropperTarget === 'shapeStroke'}
                />
                <div className="flex items-center gap-1 border-l border-slate-200 pl-2">
                  <button
                    type="button"
                    title="반시계 방향 90° 회전"
                    onClick={() =>
                      updateElement(
                        selectedElement.id,
                        {
                          rotation:
                            (((selectedElement.rotation ?? 0) - 90) % 360 +
                              360) %
                            360,
                        },
                        true,
                      )
                    }
                    className="rounded border border-slate-300 bg-white p-1 text-slate-700 hover:bg-slate-50"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    title="시계 방향 90° 회전"
                    onClick={() =>
                      updateElement(
                        selectedElement.id,
                        {
                          rotation: ((selectedElement.rotation ?? 0) + 90) % 360,
                        },
                        true,
                      )
                    }
                    className="rounded border border-slate-300 bg-white p-1 text-slate-700 hover:bg-slate-50"
                  >
                    <RotateCw className="h-3.5 w-3.5" />
                  </button>
                  <label className="flex items-center gap-0.5 text-slate-600">
                    각도
                    <input
                      type="number"
                      min={0}
                      max={359}
                      value={Math.round(selectedElement.rotation ?? 0)}
                      onChange={(e) =>
                        updateElement(
                          selectedElement.id,
                          {
                            rotation:
                              ((Number(e.target.value) || 0) % 360 + 360) % 360,
                          },
                          true,
                        )
                      }
                      className="w-12 rounded border border-slate-300 px-1 py-0.5 text-xs"
                    />
                    <span>°</span>
                  </label>
                </div>
              </>
            )}

            <div className="ml-auto flex flex-wrap items-center gap-1.5">
              {renderLayerOrderControls()}
              <button
                type="button"
                onClick={copySelectedElements}
                title="요소 복사 (Ctrl+C)"
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 py-1 font-medium text-slate-700 hover:bg-slate-50"
              >
                <Copy className="h-3.5 w-3.5" />
                복사
              </button>
              <button
                type="button"
                onClick={duplicateSelectedElements}
                title="요소 바로 복제 (Ctrl+D)"
                className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2 py-1 font-medium text-blue-700 hover:bg-blue-100"
              >
                <CopyPlus className="h-3.5 w-3.5" />
                복제
              </button>
              {clipboardElements.length > 0 && (
                <button
                  type="button"
                  onClick={pasteClipboardElements}
                  title="붙여넣기 (Ctrl+V)"
                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-1 font-medium text-emerald-700 hover:bg-emerald-100"
                >
                  <ClipboardPaste className="h-3.5 w-3.5" />
                  붙여넣기 ({clipboardElements.length})
                </button>
              )}
              <button
                type="button"
                onClick={() => deleteElement(selectedElement.id)}
                className="inline-flex items-center gap-1 rounded-lg bg-rose-50 px-2.5 py-1 font-medium text-rose-700 hover:bg-rose-100"
              >
                <Trash2 className="h-3.5 w-3.5" />
                삭제
              </button>
            </div>
          </>
        ) : (
          <div className="flex w-full items-center justify-between gap-2">
            <span className="text-slate-500">
              마우스·S-Pen 드래그(또는 Ctrl/Shift+클릭)로 여러 요소를 선택해 서식 변경·복사·AI 디자인을 적용할 수 있습니다.
            </span>
            {clipboardElements.length > 0 && (
              <button
                type="button"
                onClick={pasteClipboardElements}
                title="붙여넣기 (Ctrl+V)"
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-700 hover:bg-emerald-100"
              >
                <ClipboardPaste className="h-3.5 w-3.5" />
                붙여넣기 ({clipboardElements.length})
              </button>
            )}
          </div>
        )}
      </div>

      {/* 중앙 16:9 슬라이드 작업 영역 */}
      <div
        ref={containerRef}
        className="flex flex-1 items-center justify-center overflow-hidden p-4"
      >
        <div
          style={{
            width: SLIDE_WIDTH * scale,
            height: SLIDE_HEIGHT * scale,
          }}
          className="relative shrink-0 shadow-xl ring-1 ring-slate-300"
        >
          <div
            onPointerDown={handleCanvasBackgroundClick}
            onPointerMove={handleCanvasPointerMove}
            onPointerUp={handleCanvasPointerUp}
            onPointerCancel={handleCanvasPointerUp}
            className={`slide-canvas-surface relative origin-top-left overflow-hidden ${patternClass}`}
            style={{
              width: SLIDE_WIDTH,
              height: SLIDE_HEIGHT,
              transform: `scale(${scale})`,
              backgroundColor: activeSlide.background.color || '#ffffff',
              backgroundImage: activeSlide.background.gradient || undefined,
            }}
          >
            {activeSlide.elements
              .slice()
              .sort((a, b) => a.zIndex - b.zIndex)
              .map((el) => {
                const isSelected = selectedElementIds.includes(el.id);
                const isEditing = el.id === editingId;

                return (
                  <div
                    key={el.id}
                    onPointerDown={(e) => startDrag(e, el, 'move')}
                    onPointerMove={moveDrag}
                    onPointerUp={endDrag}
                    onPointerCancel={endDrag}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      if (el.type === 'text' || el.type === 'shape') {
                        setSelectedElementId(el.id);
                        setEditingId(el.id);
                      }
                    }}
                    style={{
                      position: 'absolute',
                      left: el.x,
                      top: el.y,
                      width: el.w,
                      height: el.h,
                      zIndex: el.zIndex,
                      opacity: el.opacity ?? 1,
                      transform:
                        el.type === 'shape' && el.rotation
                          ? `rotate(${el.rotation}deg)`
                          : undefined,
                    }}
                    className={`select-none ${
                      isSelected
                        ? 'ring-2 ring-blue-600 ring-offset-1'
                        : 'hover:ring-1 hover:ring-blue-400/60'
                    }`}
                  >
                    {el.type === 'text' && (
                      <TextBoxItem
                        el={el}
                        isEditing={isEditing}
                        onSelectionChange={(start, end) =>
                          setTextSelection({ elementId: el.id, start, end })
                        }
                        onCommit={(text) => {
                          const textRuns = el.textRuns
                            ? reconcileTextRuns(el.textRuns, el.text, text)
                            : undefined;
                          updateElement(el.id, { text, textRuns }, true);
                          setEditingId(null);
                        }}
                      />
                    )}

                    {el.type === 'shape' && (
                      <ShapeBoxItem
                        el={el}
                        isEditing={isEditing}
                        onSelectionChange={(start, end) =>
                          setTextSelection({ elementId: el.id, start, end })
                        }
                        onCommitText={(text) => {
                          const textRuns = el.textRuns
                            ? reconcileTextRuns(
                                el.textRuns,
                                el.text ?? '',
                                text,
                              )
                            : undefined;
                          updateElement(el.id, { text, textRuns }, true);
                          setEditingId(null);
                        }}
                      />
                    )}

                    {el.type === 'image' && (
                      <img
                        src={el.src}
                        alt={el.alt || '슬라이드 이미지'}
                        draggable={false}
                        className="h-full w-full object-cover"
                        style={{ borderRadius: el.borderRadius ?? 8 }}
                      />
                    )}

                    {el.type === 'table' &&
                      (() => {
                        const colWidths = getTableColumnWidths(el);
                        const rowHeights = getTableRowHeights(el);
                        let accX = 0;
                        let accY = 0;
                        return (
                          <div className="relative h-full w-full overflow-hidden">
                            <table
                              className="h-full w-full border-collapse table-fixed"
                              style={{ fontSize: el.fontSize }}
                            >
                              <colgroup>
                                {colWidths.map((cw, cIdx) => (
                                  <col
                                    key={cIdx}
                                    style={{
                                      width: `${(cw / Math.max(1, el.w)) * 100}%`,
                                    }}
                                  />
                                ))}
                              </colgroup>
                              <tbody>
                                {el.rows.map((row, rIdx) => (
                                  <tr
                                    key={rIdx}
                                    style={{
                                      height: `${((rowHeights[rIdx] ?? el.h / Math.max(1, el.rows.length)) / Math.max(1, el.h)) * 100}%`,
                                    }}
                                  >
                                    {row.map((cell, cIdx) => {
                                      const cs =
                                        el.cellStyles?.[`${rIdx}:${cIdx}`];
                                      const cellBg =
                                        cs?.bg ??
                                        (rIdx === 0 ? el.headerBg : el.cellBg);
                                      const cellColor =
                                        cs?.color ??
                                        (rIdx === 0 ? '#ffffff' : el.textColor);
                                      const cellFontSize =
                                        cs?.fontSize ?? el.fontSize;
                                      const cellFontFamily =
                                        cs?.fontFamily ??
                                        'Pretendard, sans-serif';
                                      const cellBold =
                                        cs?.bold !== undefined
                                          ? cs.bold
                                          : rIdx === 0;
                                      const cellItalic = Boolean(cs?.italic);
                                      const cellUnderline = Boolean(
                                        cs?.underline,
                                      );
                                      const cellAlign = cs?.align ?? 'center';
                                      const isCellActive =
                                        selectedTableCell?.elementId ===
                                          el.id &&
                                        selectedTableCell.row === rIdx &&
                                        selectedTableCell.col === cIdx;
                                      const cellKey = `${el.id}:${rIdx}:${cIdx}`;
                                      const isCellEditing =
                                        editingCellKey === cellKey;

                                      return (
                                        <td
                                          key={cIdx}
                                          onClick={(ev) => {
                                            if (
                                              ev.ctrlKey ||
                                              ev.metaKey ||
                                              ev.shiftKey
                                            ) {
                                              return;
                                            }
                                            ev.stopPropagation();
                                            setSelectedElementId(el.id);
                                            if (isCellActive) {
                                              setEditingCellKey(cellKey);
                                            } else {
                                              setSelectedTableCell({
                                                elementId: el.id,
                                                row: rIdx,
                                                col: cIdx,
                                              });
                                            }
                                          }}
                                          onDoubleClick={(ev) => {
                                            ev.stopPropagation();
                                            setSelectedElementId(el.id);
                                            setSelectedTableCell({
                                              elementId: el.id,
                                              row: rIdx,
                                              col: cIdx,
                                            });
                                            setEditingCellKey(cellKey);
                                          }}
                                          style={{
                                            backgroundColor: cellBg,
                                            color: cellColor,
                                            borderColor: el.borderColor,
                                          }}
                                          className={`border p-1 ${
                                            isCellActive
                                              ? 'ring-2 ring-inset ring-blue-500'
                                              : ''
                                          }`}
                                        >
                                          {isCellEditing ? (
                                            <TableCellTextarea
                                              value={cell}
                                              style={{
                                                fontSize: cellFontSize,
                                                fontFamily: cellFontFamily,
                                                color: cellColor,
                                                fontWeight: cellBold
                                                  ? 700
                                                  : 400,
                                                fontStyle: cellItalic
                                                  ? 'italic'
                                                  : 'normal',
                                                textDecoration: cellUnderline
                                                  ? 'underline'
                                                  : 'none',
                                                textAlign: cellAlign,
                                              }}
                                              onCommitValue={(nextVal) => {
                                                const nextRows = el.rows.map(
                                                  (r, ri) =>
                                                    ri === rIdx
                                                      ? r.map((c, ci) =>
                                                          ci === cIdx
                                                            ? nextVal
                                                            : c,
                                                        )
                                                      : r,
                                                );
                                                updateElement(
                                                  el.id,
                                                  { rows: nextRows },
                                                  false,
                                                );
                                              }}
                                              onClose={() =>
                                                setEditingCellKey(null)
                                              }
                                            />
                                          ) : (
                                            <div
                                              style={{
                                                fontSize: cellFontSize,
                                                fontFamily: cellFontFamily,
                                                color: cellColor,
                                                fontWeight: cellBold
                                                  ? 700
                                                  : 400,
                                                fontStyle: cellItalic
                                                  ? 'italic'
                                                  : 'normal',
                                                textDecoration: cellUnderline
                                                  ? 'underline'
                                                  : 'none',
                                                textAlign: cellAlign,
                                                whiteSpace: 'pre-wrap',
                                                wordBreak: 'break-word',
                                              }}
                                              className="w-full leading-snug select-none"
                                            >
                                              {cell || '\u00A0'}
                                            </div>
                                          )}
                                        </td>
                                      );
                                    })}
                                  </tr>
                                ))}
                              </tbody>
                            </table>

                            {isSelected &&
                              selectedElementIds.length === 1 &&
                              activeTool === 'select' && (
                                <>
                                  {colWidths.slice(0, -1).map((cw, cIdx) => {
                                    accX += cw;
                                    return (
                                      <div
                                        key={`col-split-${cIdx}`}
                                        title="드래그하여 열 너비 조절"
                                        onPointerDown={(ev) =>
                                          startTableDividerDrag(
                                            ev,
                                            el,
                                            'col',
                                            cIdx,
                                          )
                                        }
                                        onPointerMove={moveTableDividerDrag}
                                        onPointerUp={endTableDividerDrag}
                                        onPointerCancel={endTableDividerDrag}
                                        style={{ left: accX - 3 }}
                                        className="absolute top-0 bottom-0 z-10 w-1.5 cursor-col-resize hover:bg-blue-500/40"
                                      />
                                    );
                                  })}
                                  {rowHeights.slice(0, -1).map((rh, rIdx) => {
                                    accY += rh;
                                    return (
                                      <div
                                        key={`row-split-${rIdx}`}
                                        title="드래그하여 행 높이 조절"
                                        onPointerDown={(ev) =>
                                          startTableDividerDrag(
                                            ev,
                                            el,
                                            'row',
                                            rIdx,
                                          )
                                        }
                                        onPointerMove={moveTableDividerDrag}
                                        onPointerUp={endTableDividerDrag}
                                        onPointerCancel={endTableDividerDrag}
                                        style={{ top: accY - 3 }}
                                        className="absolute right-0 left-0 z-10 h-1.5 cursor-row-resize hover:bg-blue-500/40"
                                      />
                                    );
                                  })}
                                </>
                              )}
                          </div>
                        );
                      })()}

                    {isSelected &&
                      selectedElementIds.length === 1 &&
                      activeTool === 'select' &&
                      !isEditing && (
                        <>
                          {el.type === 'shape' && (
                            <div
                              data-overlay="rotate-handle"
                              title="드래그하여 방향 회전 (Shift: 15° 스냅)"
                              onPointerDown={(e) => startRotateDrag(e, el)}
                              onPointerMove={moveRotateDrag}
                              onPointerUp={endRotateDrag}
                              onPointerCancel={endRotateDrag}
                              className="absolute -top-7 left-1/2 flex h-5 w-5 -translate-x-1/2 cursor-grab items-center justify-center rounded-full border border-blue-600 bg-white text-blue-600 shadow active:cursor-grabbing"
                            >
                              <RotateCw className="h-3 w-3" />
                            </div>
                          )}
                          <div
                            data-overlay="resize-handle"
                            onPointerDown={(e) => startDrag(e, el, 'resize')}
                            onPointerMove={moveDrag}
                            onPointerUp={endDrag}
                            onPointerCancel={endDrag}
                            className="absolute -right-2 -bottom-2 h-4 w-4 cursor-nwse-resize rounded-full border-2 border-white bg-blue-600 shadow"
                          />
                        </>
                      )}
                  </div>
                );
              })}

            {marquee &&
              Math.hypot(
                marquee.curX - marquee.startX,
                marquee.curY - marquee.startY,
              ) > 6 && (
                <div
                  className="pointer-events-none absolute border-2 border-dashed border-blue-600 bg-blue-500/10"
                  style={{
                    left: Math.min(marquee.startX, marquee.curX),
                    top: Math.min(marquee.startY, marquee.curY),
                    width: Math.abs(marquee.curX - marquee.startX),
                    height: Math.abs(marquee.curY - marquee.startY),
                    zIndex: 40,
                  }}
                />
              )}

            {(activeGuides.guides.length > 0 ||
              activeGuides.spacings.length > 0) && (
              <svg
                viewBox={`0 0 ${SLIDE_WIDTH} ${SLIDE_HEIGHT}`}
                style={{ zIndex: 42 }}
                className="pointer-events-none absolute inset-0 h-full w-full"
              >
                {activeGuides.guides.map((g, idx) => {
                  const strokeColor =
                    g.kind === 'canvas-center' ? '#e11d48' : '#2563eb';
                  const isVert = g.orientation === 'vertical';
                  const x1 = isVert ? g.pos : g.start;
                  const y1 = isVert ? g.start : g.pos;
                  const x2 = isVert ? g.pos : g.end;
                  const y2 = isVert ? g.end : g.pos;
                  return (
                    <g key={`guide-${idx}`}>
                      <line
                        x1={x1}
                        y1={y1}
                        x2={x2}
                        y2={y2}
                        stroke={strokeColor}
                        strokeWidth={g.kind === 'canvas-center' ? 1.5 : 1.25}
                        strokeDasharray="4 3"
                      />
                      {g.kind === 'element' && (
                        <>
                          <circle cx={x1} cy={y1} r={2.5} fill={strokeColor} />
                          <circle cx={x2} cy={y2} r={2.5} fill={strokeColor} />
                        </>
                      )}
                      {g.label && (
                        <g
                          transform={`translate(${
                            isVert ? g.pos : 48
                          }, ${isVert ? 18 : g.pos})`}
                        >
                          <rect
                            x={-26}
                            y={-9}
                            width={52}
                            height={18}
                            rx={9}
                            fill="#e11d48"
                          />
                          <text
                            x={0}
                            y={3.5}
                            textAnchor="middle"
                            fontSize={10}
                            fontWeight={700}
                            fill="#ffffff"
                          >
                            {g.label}
                          </text>
                        </g>
                      )}
                    </g>
                  );
                })}

                {activeGuides.spacings.map((sp, idx) => {
                  const isHoriz = sp.orientation === 'horizontal';
                  const x1 = isHoriz ? sp.from : sp.crossPos;
                  const y1 = isHoriz ? sp.crossPos : sp.from;
                  const x2 = isHoriz ? sp.to : sp.crossPos;
                  const y2 = isHoriz ? sp.crossPos : sp.to;
                  const midX = (x1 + x2) / 2;
                  const midY = (y1 + y2) / 2;
                  return (
                    <g key={`spacing-${idx}`}>
                      <line
                        x1={x1}
                        y1={y1}
                        x2={x2}
                        y2={y2}
                        stroke="#d97706"
                        strokeWidth={1.25}
                      />
                      {isHoriz ? (
                        <>
                          <line
                            x1={x1}
                            y1={y1 - 5}
                            x2={x1}
                            y2={y1 + 5}
                            stroke="#d97706"
                            strokeWidth={1.25}
                          />
                          <line
                            x1={x2}
                            y1={y2 - 5}
                            x2={x2}
                            y2={y2 + 5}
                            stroke="#d97706"
                            strokeWidth={1.25}
                          />
                        </>
                      ) : (
                        <>
                          <line
                            x1={x1 - 5}
                            y1={y1}
                            x2={x1 + 5}
                            y2={y1}
                            stroke="#d97706"
                            strokeWidth={1.25}
                          />
                          <line
                            x1={x2 - 5}
                            y1={y2}
                            x2={x2 + 5}
                            y2={y2}
                            stroke="#d97706"
                            strokeWidth={1.25}
                          />
                        </>
                      )}
                      <rect
                        x={midX - 15}
                        y={midY - 8}
                        width={30}
                        height={16}
                        rx={4}
                        fill="#d97706"
                      />
                      <text
                        x={midX}
                        y={midY + 3.5}
                        textAnchor="middle"
                        fontSize={9.5}
                        fontWeight={700}
                        fill="#ffffff"
                      >
                        {sp.gap}
                      </text>
                    </g>
                  );
                })}
              </svg>
            )}

            <StylusOverlay
              slideId={activeSlide.id}
              strokes={activeSlide.strokes}
              activeTool={activeTool}
              penColor={penColor}
              penWidth={penWidth}
              scale={scale}
              onAddStroke={addInkStroke}
              onEraseStrokes={eraseStrokesByIds}
            />

            {eyedropperTarget && (
              <div
                onPointerDown={handleCanvasEyedropperClick}
                style={{ zIndex: 45 }}
                className="absolute inset-0 cursor-crosshair bg-blue-950/5"
              >
                <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 rounded-full bg-slate-900/85 px-3 py-1 text-xs font-medium text-white shadow">
                  색상을 추출할 위치를 클릭하세요 (ESC 취소)
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 발표자 노트 */}
      <div className="border-t border-slate-200 bg-white px-4 py-2">
        <input
          type="text"
          lang="ko"
          inputMode="text"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          value={activeSlide.notes ?? ''}
          onChange={(e) => updateSlideNotes(e.target.value)}
          placeholder="발표자 노트 (PPTX 내보내기 시 포함됩니다)"
          className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-700 outline-none focus:border-blue-500 focus:bg-white"
        />
      </div>
    </div>
  );
};

const TableCellTextarea: React.FC<{
  value: string;
  style: React.CSSProperties;
  onCommitValue: (nextVal: string) => void;
  onClose: () => void;
}> = ({ value, style, onCommitValue, onClose }) => {
  const [draft, setDraft] = useState(value);
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const isComposingRef = useRef(false);

  useEffect(() => {
    if (!isComposingRef.current) {
      setDraft(value);
    }
  }, [value]);

  useEffect(() => {
    const raf = window.requestAnimationFrame(() => {
      focusWithoutScroll(ref.current);
    });
    return () => window.cancelAnimationFrame(raf);
  }, []);

  return (
    <textarea
      ref={ref}
      lang="ko"
      inputMode="text"
      autoCapitalize="off"
      autoCorrect="off"
      spellCheck={false}
      rows={Math.max(1, draft.split('\n').length)}
      value={draft}
      onPointerDown={(ev) => ev.stopPropagation()}
      onCompositionStart={() => {
        isComposingRef.current = true;
      }}
      onCompositionEnd={(ev) => {
        isComposingRef.current = false;
        const val = ev.currentTarget.value;
        setDraft(val);
        onCommitValue(val);
      }}
      onChange={(ev) => {
        const val = ev.target.value;
        setDraft(val);
        if (!isComposingRef.current) {
          onCommitValue(val);
        }
      }}
      onBlur={(ev) => {
        onCommitValue(ev.currentTarget.value);
        if (
          ev.relatedTarget instanceof HTMLElement &&
          ev.relatedTarget.closest('[data-text-toolbar="true"]')
        ) {
          return;
        }
        onClose();
      }}
      onKeyDown={(ev) => {
        if (isImeComposing(ev)) return;
        if ((ev.key === 'Enter' && !ev.shiftKey) || ev.key === 'Escape') {
          ev.preventDefault();
          onCommitValue(ev.currentTarget.value);
          onClose();
        }
      }}
      style={style}
      className="w-full resize-none bg-transparent leading-snug outline-none"
    />
  );
};

const TextBoxItem: React.FC<{
  el: TextElement;
  isEditing: boolean;
  onSelectionChange?: (start: number, end: number) => void;
  onCommit: (nextText: string) => void;
}> = ({ el, isEditing, onSelectionChange, onCommit }) => {
  const [draft, setDraft] = useState(el.text);
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const committedRef = useRef(false);
  const isComposingRef = useRef(false);

  useEffect(() => {
    if (!isComposingRef.current) {
      setDraft(el.text);
    }
  }, [el.text]);

  useEffect(() => {
    if (!isEditing) return;
    committedRef.current = false;
    setDraft(el.text);
    const raf = window.requestAnimationFrame(() => {
      focusWithoutScroll(ref.current);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [isEditing]);

  const commitOnce = (value: string) => {
    if (committedRef.current) return;
    committedRef.current = true;
    onCommit(value);
  };

  const handleSelectReport = (e: React.SyntheticEvent<HTMLTextAreaElement>) => {
    if (isComposingRef.current) return;
    onSelectionChange?.(
      e.currentTarget.selectionStart ?? 0,
      e.currentTarget.selectionEnd ?? 0,
    );
  };

  if (isEditing) {
    return (
      <textarea
        ref={ref}
        lang="ko"
        inputMode="text"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        value={draft}
        onPointerDown={(e) => e.stopPropagation()}
        onCompositionStart={() => {
          isComposingRef.current = true;
        }}
        onCompositionEnd={(e) => {
          isComposingRef.current = false;
          setDraft(e.currentTarget.value);
        }}
        onChange={(e) => setDraft(e.target.value)}
        onSelect={handleSelectReport}
        onKeyUp={handleSelectReport}
        onMouseUp={handleSelectReport}
        onBlur={(e) => {
          if (
            e.relatedTarget instanceof HTMLElement &&
            e.relatedTarget.closest('[data-text-toolbar="true"]')
          ) {
            return;
          }
          commitOnce(e.currentTarget.value);
        }}
        onKeyDown={(e) => {
          if (isImeComposing(e)) return;
          if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Escape') {
            e.preventDefault();
            commitOnce(e.currentTarget.value);
          }
        }}
        style={{
          fontSize: el.fontSize,
          fontFamily: el.fontFamily,
          color: el.color,
          fontWeight: el.bold ? 700 : 400,
          fontStyle: el.italic ? 'italic' : 'normal',
          textDecoration: el.underline ? 'underline' : 'none',
          textAlign: el.align,
          backgroundColor: el.backgroundColor || 'rgba(255,255,255,0.92)',
          borderRadius: el.borderRadius ?? 6,
          padding: el.padding ?? 8,
        }}
        className="h-full w-full resize-none border border-blue-500 outline-none"
      />
    );
  }

  return (
    <div
      style={{
        fontSize: el.fontSize,
        fontFamily: el.fontFamily,
        color: el.color,
        fontWeight: el.bold ? 700 : 400,
        fontStyle: el.italic ? 'italic' : 'normal',
        textDecoration: el.underline ? 'underline' : 'none',
        textAlign: el.align,
        backgroundColor: el.backgroundColor,
        borderRadius: el.borderRadius ?? 6,
        padding: el.padding ?? 8,
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-word',
      }}
      className={`h-full w-full leading-snug ${
        el.backgroundColor ? 'overflow-hidden' : 'overflow-visible'
      }`}
    >
      {getEffectiveRuns(el).map((run, idx) => (
        <span
          key={idx}
          style={{
            fontSize: run.fontSize,
            fontFamily: run.fontFamily,
            color: run.color,
            fontWeight: run.bold ? 700 : 400,
            fontStyle: run.italic ? 'italic' : 'normal',
            textDecoration: run.underline ? 'underline' : 'none',
          }}
        >
          {run.text}
        </span>
      ))}
    </div>
  );
};

const ShapeBoxItem: React.FC<{
  el: ShapeElement;
  isEditing: boolean;
  onSelectionChange?: (start: number, end: number) => void;
  onCommitText: (text: string) => void;
}> = ({ el, isEditing, onSelectionChange, onCommitText }) => {
  const [draft, setDraft] = useState(el.text ?? '');
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const committedRef = useRef(false);
  const isComposingRef = useRef(false);

  useEffect(() => {
    if (!isComposingRef.current) {
      setDraft(el.text ?? '');
    }
  }, [el.text]);

  useEffect(() => {
    if (!isEditing) return;
    committedRef.current = false;
    setDraft(el.text ?? '');
    const raf = window.requestAnimationFrame(() => {
      focusWithoutScroll(ref.current);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [isEditing]);

  const commitOnce = (value: string) => {
    if (committedRef.current) return;
    committedRef.current = true;
    onCommitText(value);
  };

  return (
    <div className="relative flex h-full w-full items-center justify-center">
      <svg
        viewBox={`0 0 ${el.w} ${el.h}`}
        className="pointer-events-none absolute inset-0 h-full w-full"
        preserveAspectRatio="none"
      >
        {el.shapeKind === 'rect' && (
          <rect
            x={el.strokeWidth / 2}
            y={el.strokeWidth / 2}
            width={Math.max(1, el.w - el.strokeWidth)}
            height={Math.max(1, el.h - el.strokeWidth)}
            fill={el.fill}
            stroke={el.stroke}
            strokeWidth={el.strokeWidth}
          />
        )}
        {el.shapeKind === 'roundedRect' && (
          <rect
            x={el.strokeWidth / 2}
            y={el.strokeWidth / 2}
            width={Math.max(1, el.w - el.strokeWidth)}
            height={Math.max(1, el.h - el.strokeWidth)}
            rx={14}
            fill={el.fill}
            stroke={el.stroke}
            strokeWidth={el.strokeWidth}
          />
        )}
        {el.shapeKind === 'ellipse' && (
          <ellipse
            cx={el.w / 2}
            cy={el.h / 2}
            rx={Math.max(1, el.w / 2 - el.strokeWidth)}
            ry={Math.max(1, el.h / 2 - el.strokeWidth)}
            fill={el.fill}
            stroke={el.stroke}
            strokeWidth={el.strokeWidth}
          />
        )}
        {el.shapeKind === 'triangle' && (
          <polygon
            points={`${el.w / 2},${el.strokeWidth} ${el.w - el.strokeWidth},${el.h - el.strokeWidth} ${el.strokeWidth},${el.h - el.strokeWidth}`}
            fill={el.fill}
            stroke={el.stroke}
            strokeWidth={el.strokeWidth}
          />
        )}
        {el.shapeKind === 'arrowRight' && (
          <polygon
            points={`0,${el.h * 0.25} ${Math.max(20, el.w - Math.min(el.w * 0.35, 42))},${el.h * 0.25} ${Math.max(20, el.w - Math.min(el.w * 0.35, 42))},0 ${el.w},${el.h / 2} ${Math.max(20, el.w - Math.min(el.w * 0.35, 42))},${el.h} ${Math.max(20, el.w - Math.min(el.w * 0.35, 42))},${el.h * 0.75} 0,${el.h * 0.75}`}
            fill={el.fill}
            stroke={el.stroke}
            strokeWidth={el.strokeWidth}
          />
        )}
        {el.shapeKind === 'line' && (
          <line
            x1={0}
            y1={el.h / 2}
            x2={el.w}
            y2={el.h / 2}
            stroke={el.stroke}
            strokeWidth={Math.max(2, el.strokeWidth)}
          />
        )}
      </svg>

      {isEditing ? (
        <textarea
          ref={ref}
          rows={3}
          lang="ko"
          inputMode="text"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          value={draft}
          onPointerDown={(e) => e.stopPropagation()}
          onCompositionStart={() => {
            isComposingRef.current = true;
          }}
          onCompositionEnd={(e) => {
            isComposingRef.current = false;
            setDraft(e.currentTarget.value);
          }}
          onChange={(e) => setDraft(e.target.value)}
          onSelect={(e) => {
            if (!isComposingRef.current) {
              onSelectionChange?.(
                e.currentTarget.selectionStart ?? 0,
                e.currentTarget.selectionEnd ?? 0,
              );
            }
          }}
          onKeyUp={(e) => {
            if (!isComposingRef.current) {
              onSelectionChange?.(
                e.currentTarget.selectionStart ?? 0,
                e.currentTarget.selectionEnd ?? 0,
              );
            }
          }}
          onMouseUp={(e) => {
            if (!isComposingRef.current) {
              onSelectionChange?.(
                e.currentTarget.selectionStart ?? 0,
                e.currentTarget.selectionEnd ?? 0,
              );
            }
          }}
          onBlur={(e) => {
            if (
              e.relatedTarget instanceof HTMLElement &&
              e.relatedTarget.closest('[data-text-toolbar="true"]')
            ) {
              return;
            }
            commitOnce(e.currentTarget.value);
          }}
          onKeyDown={(e) => {
            if (isImeComposing(e)) return;
            if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Escape') {
              e.preventDefault();
              commitOnce(e.currentTarget.value);
            }
          }}
          style={{
            color: el.textColor ?? '#0f172a',
            fontSize: el.fontSize ?? 16,
            fontFamily: el.fontFamily || 'Pretendard, sans-serif',
            fontWeight: el.bold === false ? 400 : 600,
            fontStyle: el.italic ? 'italic' : 'normal',
            textDecoration: el.underline ? 'underline' : 'none',
          }}
          className="relative z-10 max-h-[85%] w-4/5 resize-none rounded bg-white/90 px-2 py-1 text-center leading-snug outline-none ring-1 ring-blue-500"
        />
      ) : (
        el.text && (
          <span
            style={{
              color: el.textColor ?? '#0f172a',
              fontSize: el.fontSize ?? 16,
              fontFamily: el.fontFamily || 'Pretendard, sans-serif',
              fontWeight: el.bold === false ? 400 : 600,
              fontStyle: el.italic ? 'italic' : 'normal',
              textDecoration: el.underline ? 'underline' : 'none',
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
            }}
            className="relative z-10 max-w-full px-2 text-center leading-snug"
          >
            {getEffectiveRuns(el).map((run, idx) => (
              <span
                key={idx}
                style={{
                  fontSize: run.fontSize,
                  fontFamily: run.fontFamily,
                  color: run.color,
                  fontWeight: run.bold ? 700 : 400,
                  fontStyle: run.italic ? 'italic' : 'normal',
                  textDecoration: run.underline ? 'underline' : 'none',
                }}
              >
                {run.text}
              </span>
            ))}
          </span>
        )
      )}
    </div>
  );
};
