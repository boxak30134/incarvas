import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type {
  AiChatMessage,
  AiProvider,
  AiStreamStatus,
  DeckDocument,
  EditorTool,
  InkStroke,
  ShapeKind,
  Slide,
  SlideBackground,
  SlideElement,
  TextAlign,
  TextRun,
} from '../types/slide';
import { SLIDE_HEIGHT, SLIDE_WIDTH } from '../types/slide';
import { applyStyleToRange } from '../utils/textRuns';
import {
  applyThemeToTargetSlide,
  extractThemeFromSlide,
} from '../utils/batchDesign';
import {
  loadDeckFromIndexedDb,
  saveDeckToIndexedDb,
} from '../services/cryptoStorage';

const DEFAULT_DECK_ID = 'incarvas-active-deck';
const MAX_HISTORY = 40;
const MAX_CHAT_MESSAGES = 200;

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export function createBlankSlide(index = 1): Slide {
  return {
    id: makeId('slide'),
    title: `슬라이드 ${index}`,
    background: {
      color: '#ffffff',
      pattern: 'none',
    },
    elements: [
      {
        id: makeId('txt'),
        type: 'text',
        x: 72,
        y: 64,
        w: 816,
        h: 72,
        zIndex: 1,
        text: index === 1 ? '수업 주제를 입력하세요' : `슬라이드 ${index} 제목`,
        fontSize: 34,
        fontFamily: 'Pretendard, sans-serif',
        color: '#0f172a',
        bold: true,
        align: 'left',
        padding: 8,
      },
      {
        id: makeId('txt'),
        type: 'text',
        x: 72,
        y: 152,
        w: 816,
        h: 120,
        zIndex: 2,
        text: '도형·텍스트를 배치하거나 S-Pen으로 스케치한 뒤,\n우측 AI 프롬프트 창에 원하는 디자인 스타일을 요청해 보세요.',
        fontSize: 20,
        fontFamily: 'Pretendard, sans-serif',
        color: '#475569',
        bold: false,
        align: 'left',
        padding: 8,
      },
    ],
    strokes: [],
    notes: '',
  };
}

function createInitialDeck(): DeckDocument {
  return {
    id: DEFAULT_DECK_ID,
    title: '새 교육용 프레젠테이션',
    updatedAt: Date.now(),
    slides: [createBlankSlide(1)],
  };
}

let saveTimer: number | null = null;
function scheduleDeckPersist(deck: DeckDocument): void {
  if (saveTimer !== null) {
    window.clearTimeout(saveTimer);
  }
  saveTimer = window.setTimeout(() => {
    void saveDeckToIndexedDb(deck);
  }, 300);
}

interface DeckState {
  deck: DeckDocument;
  hydrated: boolean;
  activeSlideId: string;
  selectedElementId: string | null;
  selectedElementIds: string[];
  clipboardElements: SlideElement[];
  activeTool: EditorTool;
  penColor: string;
  penWidth: number;
  recentColors: string[];
  past: DeckDocument[];
  future: DeckDocument[];

  aiProvider: AiProvider;
  aiModelId: string;
  aiMessages: AiChatMessage[];
  aiStatus: AiStreamStatus;
  aiStatusDetail: string;

  hydrate: () => Promise<void>;
  setDeckTitle: (title: string) => void;
  createNewProject: () => void;
  replaceDeck: (newDeck: DeckDocument) => void;
  setActiveSlide: (slideId: string) => void;
  addSlide: () => void;
  duplicateSlide: (slideId: string) => void;
  deleteSlide: (slideId: string) => void;
  reorderSlide: (fromIndex: number, toIndex: number) => void;

  setActiveTool: (tool: EditorTool) => void;
  setPenColor: (color: string) => void;
  setPenWidth: (width: number) => void;
  addRecentColor: (color: string) => void;
  setSelectedElementId: (id: string | null) => void;
  setSelectedElementIds: (ids: string[]) => void;
  toggleSelectedElementId: (id: string) => void;
  deleteSelectedElements: () => void;
  copySelectedElements: () => void;
  pasteClipboardElements: () => void;
  duplicateSelectedElements: () => void;
  bringSelectedToFront: () => void;
  sendSelectedToBack: () => void;
  updateSelectedTextStyle: (style: {
    fontFamily?: string;
    fontSize?: number;
    color?: string;
    bold?: boolean;
    italic?: boolean;
    underline?: boolean;
    align?: TextAlign;
  }) => void;
  updateTextRangeStyle: (
    elementId: string,
    start: number,
    end: number,
    style: Partial<Omit<TextRun, 'text'>>,
  ) => void;

  addTextElement: (x?: number, y?: number) => void;
  addShapeElement: (shapeKind: ShapeKind, x?: number, y?: number) => void;
  addImageElement: (src: string, alt?: string) => void;
  addTableElement: (rows?: number, cols?: number) => void;
  updateElement: (
    elementId: string,
    patch: Partial<SlideElement>,
    recordHistory?: boolean,
  ) => void;
  commitSnapshotForUndo: (snapshotBeforeEdit: DeckDocument) => void;
  deleteElement: (elementId: string) => void;
  updateSlideBackground: (bg: Partial<SlideBackground>) => void;
  updateSlideTitle: (slideId: string, title: string) => void;
  updateSlideNotes: (notes: string) => void;

  addInkStroke: (stroke: InkStroke) => void;
  eraseStrokesByIds: (strokeIds: string[]) => void;
  clearSlideInk: () => void;

  applyAiDesignPatch: (
    patch: {
      title?: string;
      background?: Partial<SlideBackground>;
      elements?: SlideElement[];
    },
    targetElementIds?: string[],
  ) => void;
  applyBatchAiDesignPatch: (
    patch: {
      title?: string;
      background?: Partial<SlideBackground>;
      elements?: SlideElement[];
    },
    sourceSlideId: string,
    targetSlideIds: string[],
  ) => void;

  undo: () => void;
  redo: () => void;

  setAiModel: (provider: AiProvider, modelId: string) => void;
  setAiStatus: (status: AiStreamStatus, detail?: string) => void;
  appendAiMessage: (msg: Omit<AiChatMessage, 'id' | 'createdAt'>) => string;
  updateAiMessageContent: (id: string, content: string, extra?: Partial<AiChatMessage>) => void;
  clearAiMessages: () => void;
}

const initialDeck = createInitialDeck();

function cloneElementsWithOffset(
  source: SlideElement[],
  existingElements: SlideElement[],
  offset = 20,
): SlideElement[] {
  const maxZ = existingElements.reduce((m, e) => Math.max(m, e.zIndex), 0);
  return source
    .slice()
    .sort((a, b) => a.zIndex - b.zIndex)
    .map((el, idx) => {
      const cloned = structuredClone(el);
      const nx = Math.max(0, Math.min(SLIDE_WIDTH - cloned.w, cloned.x + offset));
      const ny = Math.max(0, Math.min(SLIDE_HEIGHT - cloned.h, cloned.y + offset));
      return {
        ...cloned,
        id: makeId(cloned.type.slice(0, 3)),
        x: Math.round(nx),
        y: Math.round(ny),
        zIndex: maxZ + idx + 1,
      };
    });
}

function pushHistory(
  state: DeckState,
  nextDeck: DeckDocument,
): { deck: DeckDocument; past: DeckDocument[]; future: DeckDocument[] } {
  const stamped: DeckDocument = { ...nextDeck, updatedAt: Date.now() };
  scheduleDeckPersist(stamped);
  return {
    deck: stamped,
    past: [...state.past.slice(-(MAX_HISTORY - 1)), state.deck],
    future: [],
  };
}

function reorderSelectedLayer(
  state: DeckState,
  direction: 'front' | 'back',
): DeckState | Partial<DeckState> {
  if (state.selectedElementIds.length === 0) return state;
  const idSet = new Set(state.selectedElementIds);
  let changed = false;

  const slides = state.deck.slides.map((s) => {
    if (s.id !== state.activeSlideId) return s;
    const sorted = [...s.elements].sort((a, b) => a.zIndex - b.zIndex);
    const targets = sorted.filter((el) => idSet.has(el.id));
    const others = sorted.filter((el) => !idSet.has(el.id));
    if (targets.length === 0 || others.length === 0) return s;

    const reordered =
      direction === 'front' ? [...others, ...targets] : [...targets, ...others];
    const alreadyOrdered =
      sorted.every((el, idx) => el.id === reordered[idx].id) &&
      sorted.every(
        (el, idx) => idx === 0 || el.zIndex > sorted[idx - 1].zIndex,
      );
    if (alreadyOrdered) return s;

    changed = true;
    return {
      ...s,
      elements: reordered.map((el, idx) => ({ ...el, zIndex: idx + 1 })),
    };
  });

  if (!changed) return state;
  return pushHistory(state, { ...state.deck, slides });
}

export const useDeckStore = create<DeckState>()(
  persist(
    (set) => ({
      deck: initialDeck,
      hydrated: false,
      activeSlideId: initialDeck.slides[0].id,
      selectedElementId: null,
      selectedElementIds: [],
      clipboardElements: [],
      activeTool: 'select',
      penColor: '#ef4444',
      penWidth: 3,
      recentColors: [],
      past: [],
      future: [],

      aiProvider: 'google',
      aiModelId: 'gemini-3-flash-preview',
      aiMessages: [],
      aiStatus: 'idle',
      aiStatusDetail: '',

      hydrate: async () => {
        const stored = await loadDeckFromIndexedDb(DEFAULT_DECK_ID);
        if (stored && stored.slides.length > 0) {
          set({
            deck: stored,
            activeSlideId: stored.slides[0].id,
            selectedElementId: null,
            selectedElementIds: [],
            hydrated: true,
          });
        } else {
          set({ hydrated: true });
        }
      },

      setDeckTitle: (title) =>
        set((state) => {
          const nextDeck: DeckDocument = {
            ...state.deck,
            title,
            updatedAt: Date.now(),
          };
          scheduleDeckPersist(nextDeck);
          return { deck: nextDeck };
        }),

      createNewProject: () =>
        set((state) => {
          const fresh = createInitialDeck();
          return {
            ...pushHistory(state, fresh),
            activeSlideId: fresh.slides[0].id,
            selectedElementId: null,
            selectedElementIds: [],
          };
        }),

      replaceDeck: (newDeck) =>
        set((state) => {
          const normalized: DeckDocument = {
            ...newDeck,
            id: DEFAULT_DECK_ID,
            updatedAt: Date.now(),
          };
          return {
            ...pushHistory(state, normalized),
            activeSlideId: normalized.slides[0]?.id ?? '',
            selectedElementId: null,
            selectedElementIds: [],
          };
        }),

      setActiveSlide: (slideId) =>
        set({
          activeSlideId: slideId,
          selectedElementId: null,
          selectedElementIds: [],
        }),

      addSlide: () =>
        set((state) => {
          const newSlide = createBlankSlide(state.deck.slides.length + 1);
          const nextDeck: DeckDocument = {
            ...state.deck,
            slides: [...state.deck.slides, newSlide],
          };
          return {
            ...pushHistory(state, nextDeck),
            activeSlideId: newSlide.id,
            selectedElementId: null,
            selectedElementIds: [],
          };
        }),

      duplicateSlide: (slideId) =>
        set((state) => {
          const idx = state.deck.slides.findIndex((s) => s.id === slideId);
          if (idx < 0) return state;
          const orig = state.deck.slides[idx];
          const copy: Slide = {
            ...structuredClone(orig),
            id: makeId('slide'),
            title: `${orig.title} (복사)`,
          };
          const slides = [...state.deck.slides];
          slides.splice(idx + 1, 0, copy);
          return {
            ...pushHistory(state, { ...state.deck, slides }),
            activeSlideId: copy.id,
            selectedElementId: null,
            selectedElementIds: [],
          };
        }),

      deleteSlide: (slideId) =>
        set((state) => {
          if (state.deck.slides.length <= 1) return state;
          const idx = state.deck.slides.findIndex((s) => s.id === slideId);
          if (idx < 0) return state;
          const slides = state.deck.slides.filter((s) => s.id !== slideId);
          const nextActive =
            state.activeSlideId === slideId
              ? slides[Math.max(0, idx - 1)].id
              : state.activeSlideId;
          return {
            ...pushHistory(state, { ...state.deck, slides }),
            activeSlideId: nextActive,
            selectedElementId: null,
            selectedElementIds: [],
          };
        }),

      reorderSlide: (fromIndex, toIndex) =>
        set((state) => {
          const total = state.deck.slides.length;
          if (
            fromIndex === toIndex ||
            fromIndex < 0 ||
            toIndex < 0 ||
            fromIndex >= total ||
            toIndex >= total
          ) {
            return state;
          }
          const slides = [...state.deck.slides];
          const [moved] = slides.splice(fromIndex, 1);
          slides.splice(toIndex, 0, moved);
          return pushHistory(state, { ...state.deck, slides });
        }),

      setActiveTool: (tool) => set({ activeTool: tool }),
      setPenColor: (penColor) => set({ penColor }),
      setPenWidth: (penWidth) => set({ penWidth }),
      setSelectedElementId: (selectedElementId) =>
        set({
          selectedElementId,
          selectedElementIds: selectedElementId ? [selectedElementId] : [],
        }),
      setSelectedElementIds: (ids) => {
        const unique = Array.from(new Set(ids));
        set({
          selectedElementIds: unique,
          selectedElementId: unique[0] ?? null,
        });
      },
      toggleSelectedElementId: (id) =>
        set((state) => {
          const exists = state.selectedElementIds.includes(id);
          const next = exists
            ? state.selectedElementIds.filter((item) => item !== id)
            : [...state.selectedElementIds, id];
          return {
            selectedElementIds: next,
            selectedElementId: next[0] ?? null,
          };
        }),
      deleteSelectedElements: () =>
        set((state) => {
          if (state.selectedElementIds.length === 0) return state;
          const removeSet = new Set(state.selectedElementIds);
          const slides = state.deck.slides.map((s) => {
            if (s.id !== state.activeSlideId) return s;
            return {
              ...s,
              elements: s.elements.filter((el) => !removeSet.has(el.id)),
            };
          });
          return {
            ...pushHistory(state, { ...state.deck, slides }),
            selectedElementId: null,
            selectedElementIds: [],
          };
        }),

      copySelectedElements: () =>
        set((state) => {
          if (state.selectedElementIds.length === 0) return state;
          const active = state.deck.slides.find(
            (s) => s.id === state.activeSlideId,
          );
          if (!active) return state;
          const idSet = new Set(state.selectedElementIds);
          const copied = active.elements
            .filter((el) => idSet.has(el.id))
            .sort((a, b) => a.zIndex - b.zIndex)
            .map((el) => structuredClone(el));
          return { clipboardElements: copied };
        }),

      pasteClipboardElements: () =>
        set((state) => {
          if (state.clipboardElements.length === 0) return state;
          let pastedIds: string[] = [];
          const slides = state.deck.slides.map((s) => {
            if (s.id !== state.activeSlideId) return s;
            const clones = cloneElementsWithOffset(
              state.clipboardElements,
              s.elements,
              20,
            );
            pastedIds = clones.map((c) => c.id);
            return { ...s, elements: [...s.elements, ...clones] };
          });
          return {
            ...pushHistory(state, { ...state.deck, slides }),
            selectedElementIds: pastedIds,
            selectedElementId: pastedIds[0] ?? null,
            activeTool: 'select',
          };
        }),

      duplicateSelectedElements: () =>
        set((state) => {
          if (state.selectedElementIds.length === 0) return state;
          const idSet = new Set(state.selectedElementIds);
          let dupIds: string[] = [];
          const slides = state.deck.slides.map((s) => {
            if (s.id !== state.activeSlideId) return s;
            const targets = s.elements.filter((el) => idSet.has(el.id));
            if (targets.length === 0) return s;
            const clones = cloneElementsWithOffset(targets, s.elements, 20);
            dupIds = clones.map((c) => c.id);
            return { ...s, elements: [...s.elements, ...clones] };
          });
          if (dupIds.length === 0) return state;
          return {
            ...pushHistory(state, { ...state.deck, slides }),
            selectedElementIds: dupIds,
            selectedElementId: dupIds[0] ?? null,
            activeTool: 'select',
          };
        }),

      bringSelectedToFront: () =>
        set((state) => reorderSelectedLayer(state, 'front')),

      sendSelectedToBack: () =>
        set((state) => reorderSelectedLayer(state, 'back')),

      updateSelectedTextStyle: (style) =>
        set((state) => {
          if (state.selectedElementIds.length === 0) return state;
          const idSet = new Set(state.selectedElementIds);
          const slides = state.deck.slides.map((s) => {
            if (s.id !== state.activeSlideId) return s;
            return {
              ...s,
              elements: s.elements.map((el) => {
                if (!idSet.has(el.id)) return el;
                if (el.type === 'text') {
                  const nextRuns = el.textRuns
                    ? el.textRuns.map((run) => ({
                        ...run,
                        ...(style.fontFamily !== undefined
                          ? { fontFamily: style.fontFamily }
                          : {}),
                        ...(style.fontSize !== undefined
                          ? { fontSize: style.fontSize }
                          : {}),
                        ...(style.color !== undefined
                          ? { color: style.color }
                          : {}),
                        ...(style.bold !== undefined
                          ? { bold: style.bold }
                          : {}),
                        ...(style.italic !== undefined
                          ? { italic: style.italic }
                          : {}),
                        ...(style.underline !== undefined
                          ? { underline: style.underline }
                          : {}),
                      }))
                    : undefined;
                  return {
                    ...el,
                    ...(style.fontFamily !== undefined
                      ? { fontFamily: style.fontFamily }
                      : {}),
                    ...(style.fontSize !== undefined
                      ? { fontSize: style.fontSize }
                      : {}),
                    ...(style.color !== undefined ? { color: style.color } : {}),
                    ...(style.bold !== undefined ? { bold: style.bold } : {}),
                    ...(style.italic !== undefined
                      ? { italic: style.italic }
                      : {}),
                    ...(style.underline !== undefined
                      ? { underline: style.underline }
                      : {}),
                    ...(style.align !== undefined ? { align: style.align } : {}),
                    ...(nextRuns ? { textRuns: nextRuns } : {}),
                  };
                }
                if (el.type === 'shape') {
                  const nextRuns = el.textRuns
                    ? el.textRuns.map((run) => ({
                        ...run,
                        ...(style.fontFamily !== undefined
                          ? { fontFamily: style.fontFamily }
                          : {}),
                        ...(style.fontSize !== undefined
                          ? { fontSize: style.fontSize }
                          : {}),
                        ...(style.color !== undefined
                          ? { color: style.color }
                          : {}),
                        ...(style.bold !== undefined
                          ? { bold: style.bold }
                          : {}),
                        ...(style.italic !== undefined
                          ? { italic: style.italic }
                          : {}),
                        ...(style.underline !== undefined
                          ? { underline: style.underline }
                          : {}),
                      }))
                    : undefined;
                  return {
                    ...el,
                    ...(style.fontFamily !== undefined
                      ? { fontFamily: style.fontFamily }
                      : {}),
                    ...(style.fontSize !== undefined
                      ? { fontSize: style.fontSize }
                      : {}),
                    ...(style.color !== undefined
                      ? { textColor: style.color }
                      : {}),
                    ...(style.bold !== undefined ? { bold: style.bold } : {}),
                    ...(style.italic !== undefined
                      ? { italic: style.italic }
                      : {}),
                    ...(style.underline !== undefined
                      ? { underline: style.underline }
                      : {}),
                    ...(nextRuns ? { textRuns: nextRuns } : {}),
                  };
                }
                return el;
              }),
            };
          });
          return pushHistory(state, { ...state.deck, slides });
        }),

      updateTextRangeStyle: (elementId, start, end, style) =>
        set((state) => {
          if (start >= end) return state;
          const slides = state.deck.slides.map((s) => {
            if (s.id !== state.activeSlideId) return s;
            return {
              ...s,
              elements: s.elements.map((el) => {
                if (el.id !== elementId) return el;
                if (el.type !== 'text' && el.type !== 'shape') return el;
                return {
                  ...el,
                  textRuns: applyStyleToRange(el, start, end, style),
                };
              }),
            };
          });
          return pushHistory(state, { ...state.deck, slides });
        }),

      addTextElement: (x = 120, y = 180) =>
        set((state) => {
          const id = makeId('txt');
          const slides = state.deck.slides.map((s) => {
            if (s.id !== state.activeSlideId) return s;
            const maxZ = s.elements.reduce((m, e) => Math.max(m, e.zIndex), 0);
            const newEl: SlideElement = {
              id,
              type: 'text',
              x,
              y,
              w: 360,
              h: 96,
              zIndex: maxZ + 1,
              text: '텍스트를 입력하세요',
              fontSize: 22,
              fontFamily: 'Pretendard, sans-serif',
              color: '#0f172a',
              align: 'left',
              padding: 8,
            };
            return { ...s, elements: [...s.elements, newEl] };
          });
          return {
            ...pushHistory(state, { ...state.deck, slides }),
            selectedElementId: id,
            selectedElementIds: [id],
            activeTool: 'select',
          };
        }),

      addShapeElement: (shapeKind, x = 220, y = 180) =>
        set((state) => {
          const id = makeId('shp');
          const slides = state.deck.slides.map((s) => {
            if (s.id !== state.activeSlideId) return s;
            const maxZ = s.elements.reduce((m, e) => Math.max(m, e.zIndex), 0);
            const newEl: SlideElement = {
              id,
              type: 'shape',
              shapeKind,
              x,
              y,
              w: shapeKind === 'line' ? 260 : 200,
              h: shapeKind === 'line' ? 24 : 120,
              zIndex: maxZ + 1,
              fill: '#dbeafe',
              stroke: '#2563eb',
              strokeWidth: 2,
              text: '',
              textColor: '#1e3a8a',
              fontSize: 16,
            };
            return { ...s, elements: [...s.elements, newEl] };
          });
          return {
            ...pushHistory(state, { ...state.deck, slides }),
            selectedElementId: id,
            selectedElementIds: [id],
            activeTool: 'select',
          };
        }),

      addImageElement: (src, alt = '업로드 이미지') =>
        set((state) => {
          const id = makeId('img');
          const slides = state.deck.slides.map((s) => {
            if (s.id !== state.activeSlideId) return s;
            const maxZ = s.elements.reduce((m, e) => Math.max(m, e.zIndex), 0);
            const newEl: SlideElement = {
              id,
              type: 'image',
              x: 240,
              y: 130,
              w: 360,
              h: 240,
              zIndex: maxZ + 1,
              src,
              alt,
              borderRadius: 8,
            };
            return { ...s, elements: [...s.elements, newEl] };
          });
          return {
            ...pushHistory(state, { ...state.deck, slides }),
            selectedElementId: id,
            selectedElementIds: [id],
            activeTool: 'select',
          };
        }),

      addTableElement: (rows = 3, cols = 3) =>
        set((state) => {
          const safeRows = Math.max(1, Math.min(12, Math.round(rows)));
          const safeCols = Math.max(1, Math.min(12, Math.round(cols)));
          const id = makeId('tbl');
          const matrix = Array.from({ length: safeRows }, (_, r) =>
            Array.from({ length: safeCols }, (_, c) =>
              r === 0 ? `항목 ${c + 1}` : `내용 ${r}-${c + 1}`,
            ),
          );
          const w = Math.min(780, Math.max(240, safeCols * 130));
          const h = Math.min(400, Math.max(96, safeRows * 52));
          const x = Math.round((SLIDE_WIDTH - w) / 2);
          const slides = state.deck.slides.map((s) => {
            if (s.id !== state.activeSlideId) return s;
            const maxZ = s.elements.reduce((m, e) => Math.max(m, e.zIndex), 0);
            const newEl: SlideElement = {
              id,
              type: 'table',
              x,
              y: 120,
              w,
              h,
              zIndex: maxZ + 1,
              rows: matrix,
              headerBg: '#1e3a8a',
              cellBg: '#ffffff',
              borderColor: '#cbd5e1',
              textColor: '#0f172a',
              fontSize: 15,
            };
            return { ...s, elements: [...s.elements, newEl] };
          });
          return {
            ...pushHistory(state, { ...state.deck, slides }),
            selectedElementId: id,
            selectedElementIds: [id],
            activeTool: 'select',
          };
        }),

      updateElement: (elementId, patch, recordHistory = false) =>
        set((state) => {
          const slides = state.deck.slides.map((s) => {
            if (s.id !== state.activeSlideId) return s;
            return {
              ...s,
              elements: s.elements.map((el) =>
                el.id === elementId ? ({ ...el, ...patch } as SlideElement) : el,
              ),
            };
          });
          const nextDeck: DeckDocument = {
            ...state.deck,
            slides,
            updatedAt: Date.now(),
          };
          if (recordHistory) {
            return pushHistory(state, nextDeck);
          }
          scheduleDeckPersist(nextDeck);
          return { deck: nextDeck };
        }),

      commitSnapshotForUndo: (snapshotBeforeEdit) =>
        set((state) => {
          scheduleDeckPersist(state.deck);
          return {
            past: [...state.past.slice(-(MAX_HISTORY - 1)), snapshotBeforeEdit],
            future: [],
          };
        }),

      deleteElement: (elementId) =>
        set((state) => {
          const slides = state.deck.slides.map((s) => {
            if (s.id !== state.activeSlideId) return s;
            return {
              ...s,
              elements: s.elements.filter((el) => el.id !== elementId),
            };
          });
          const nextIds = state.selectedElementIds.filter(
            (id) => id !== elementId,
          );
          return {
            ...pushHistory(state, { ...state.deck, slides }),
            selectedElementIds: nextIds,
            selectedElementId:
              state.selectedElementId === elementId
                ? (nextIds[0] ?? null)
                : state.selectedElementId,
          };
        }),

      updateSlideBackground: (bg) =>
        set((state) => {
          const slides = state.deck.slides.map((s) =>
            s.id === state.activeSlideId
              ? { ...s, background: { ...s.background, ...bg } }
              : s,
          );
          return pushHistory(state, { ...state.deck, slides });
        }),

      updateSlideTitle: (slideId, title) =>
        set((state) => {
          const trimmed = title.trim();
          if (!trimmed) return state;
          const target = state.deck.slides.find((s) => s.id === slideId);
          if (!target || target.title === trimmed) return state;
          const slides = state.deck.slides.map((s) =>
            s.id === slideId ? { ...s, title: trimmed } : s,
          );
          return pushHistory(state, { ...state.deck, slides });
        }),

      updateSlideNotes: (notes) =>
        set((state) => {
          const slides = state.deck.slides.map((s) =>
            s.id === state.activeSlideId ? { ...s, notes } : s,
          );
          const nextDeck = { ...state.deck, slides, updatedAt: Date.now() };
          scheduleDeckPersist(nextDeck);
          return { deck: nextDeck };
        }),

      addInkStroke: (stroke) =>
        set((state) => {
          const slides = state.deck.slides.map((s) =>
            s.id === state.activeSlideId
              ? { ...s, strokes: [...s.strokes, stroke] }
              : s,
          );
          return pushHistory(state, { ...state.deck, slides });
        }),

      eraseStrokesByIds: (strokeIds) =>
        set((state) => {
          if (strokeIds.length === 0) return state;
          const idSet = new Set(strokeIds);
          const slides = state.deck.slides.map((s) =>
            s.id === state.activeSlideId
              ? { ...s, strokes: s.strokes.filter((st) => !idSet.has(st.id)) }
              : s,
          );
          return pushHistory(state, { ...state.deck, slides });
        }),

      clearSlideInk: () =>
        set((state) => {
          const active = state.deck.slides.find(
            (s) => s.id === state.activeSlideId,
          );
          if (!active || active.strokes.length === 0) return state;
          const slides = state.deck.slides.map((s) =>
            s.id === state.activeSlideId ? { ...s, strokes: [] } : s,
          );
          return pushHistory(state, { ...state.deck, slides });
        }),

      applyAiDesignPatch: (patch, targetElementIds) =>
        set((state) => {
          const isScoped =
            Boolean(targetElementIds && targetElementIds.length > 0) &&
            Boolean(patch.elements && patch.elements.length > 0);
          let nextSelectedIds: string[] = [];

          const slides = state.deck.slides.map((s) => {
            if (s.id !== state.activeSlideId) return s;

            if (isScoped && targetElementIds && patch.elements) {
              const targetSet = new Set(targetElementIds);
              const kept = s.elements.filter((el) => !targetSet.has(el.id));
              const keptIds = new Set(kept.map((el) => el.id));
              const maxZ = kept.reduce((m, e) => Math.max(m, e.zIndex), 0);

              const normalizedNewElements = patch.elements.map((el, idx) => {
                const uniqueId = keptIds.has(el.id)
                  ? makeId('ai')
                  : el.id;
                keptIds.add(uniqueId);
                return {
                  ...el,
                  id: uniqueId,
                  zIndex: maxZ + idx + 1,
                };
              });

              nextSelectedIds = normalizedNewElements.map((e) => e.id);
              return {
                ...s,
                elements: [...kept, ...normalizedNewElements],
              };
            }

            const nextBg: SlideBackground = patch.background
              ? {
                  color: patch.background.color || s.background.color || '#ffffff',
                  gradient: patch.background.gradient || undefined,
                  pattern: patch.background.pattern ?? 'none',
                }
              : s.background;
            return {
              ...s,
              title: patch.title ?? s.title,
              background: nextBg,
              elements: patch.elements ?? s.elements,
            };
          });
          return {
            ...pushHistory(state, { ...state.deck, slides }),
            selectedElementIds: nextSelectedIds,
            selectedElementId: nextSelectedIds[0] ?? null,
          };
        }),

      applyBatchAiDesignPatch: (patch, sourceSlideId, targetSlideIds) =>
        set((state) => {
          const targetSet = new Set(targetSlideIds);
          const sourceOrig = state.deck.slides.find(
            (s) => s.id === sourceSlideId,
          );
          if (!sourceOrig || targetSet.size === 0) return state;

          const nextBg: SlideBackground = patch.background
            ? {
                color:
                  patch.background.color ||
                  sourceOrig.background.color ||
                  '#ffffff',
                gradient: patch.background.gradient || undefined,
                pattern: patch.background.pattern ?? 'none',
              }
            : sourceOrig.background;

          const patchedSource: Slide = {
            ...sourceOrig,
            title: patch.title ?? sourceOrig.title,
            background: nextBg,
            elements: patch.elements ?? sourceOrig.elements,
          };

          const theme = extractThemeFromSlide(patchedSource);

          const slides = state.deck.slides.map((s) => {
            if (!targetSet.has(s.id)) return s;
            if (s.id === sourceSlideId) return patchedSource;
            return applyThemeToTargetSlide(s, theme, makeId);
          });

          return {
            ...pushHistory(state, { ...state.deck, slides }),
            selectedElementIds: [],
            selectedElementId: null,
          };
        }),

      undo: () =>
        set((state) => {
          if (state.past.length === 0) return state;
          const prev = state.past[state.past.length - 1];
          const nextPast = state.past.slice(0, -1);
          const nextFuture = [state.deck, ...state.future].slice(0, MAX_HISTORY);
          scheduleDeckPersist(prev);
          const activeExists = prev.slides.some(
            (s) => s.id === state.activeSlideId,
          );
          return {
            deck: prev,
            past: nextPast,
            future: nextFuture,
            activeSlideId: activeExists
              ? state.activeSlideId
              : prev.slides[0]?.id ?? '',
            selectedElementId: null,
            selectedElementIds: [],
          };
        }),

      redo: () =>
        set((state) => {
          if (state.future.length === 0) return state;
          const next = state.future[0];
          const nextFuture = state.future.slice(1);
          const nextPast = [...state.past, state.deck].slice(-MAX_HISTORY);
          scheduleDeckPersist(next);
          const activeExists = next.slides.some(
            (s) => s.id === state.activeSlideId,
          );
          return {
            deck: next,
            past: nextPast,
            future: nextFuture,
            activeSlideId: activeExists
              ? state.activeSlideId
              : next.slides[0]?.id ?? '',
            selectedElementId: null,
            selectedElementIds: [],
          };
        }),

      setAiModel: (aiProvider, aiModelId) => set({ aiProvider, aiModelId }),
      setAiStatus: (aiStatus, aiStatusDetail = '') =>
        set({ aiStatus, aiStatusDetail }),

      appendAiMessage: (msg) => {
        const id = makeId('msg');
        set((state) => ({
          aiMessages: [
            ...state.aiMessages.slice(-(MAX_CHAT_MESSAGES - 1)),
            { ...msg, id, createdAt: Date.now() },
          ],
        }));
        return id;
      },

      updateAiMessageContent: (id, content, extra) =>
        set((state) => ({
          aiMessages: state.aiMessages.map((m) =>
            m.id === id ? { ...m, content, ...(extra ?? {}) } : m,
          ),
        })),

      clearAiMessages: () => set({ aiMessages: [] }),

      addRecentColor: (color) =>
        set((state) => {
          const normalized = color.trim().toLowerCase();
          if (!/^#[0-9a-f]{6}$/i.test(normalized)) return state;
          const next = [
            normalized,
            ...state.recentColors.filter((c) => c.toLowerCase() !== normalized),
          ].slice(0, 8);
          return { recentColors: next };
        }),
    }),
    {
      name: 'incarvas-ai-chat-persist-v1',
      partialize: (state) => ({
        aiProvider: state.aiProvider,
        aiModelId: state.aiModelId,
        aiMessages: state.aiMessages,
        recentColors: state.recentColors,
      }),
    },
  ),
);

export function getActiveSlide(): Slide {
  const { deck, activeSlideId } = useDeckStore.getState();
  return (
    deck.slides.find((s) => s.id === activeSlideId) ?? deck.slides[0]
  );
}
