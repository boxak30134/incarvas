import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Maximize2,
  Minimize2,
  Moon,
  RotateCcw,
  Sparkles,
  StickyNote,
  X,
} from 'lucide-react';
import { useDeckStore } from '../store/useDeckStore';
import { SLIDE_HEIGHT, SLIDE_WIDTH } from '../types/slide';
import { renderInkLayerToDataUrl } from '../utils/strokeRenderer';
import { getTableColumnWidths, getTableRowHeights } from '../utils/tableLayout';
import { getEffectiveRuns } from '../utils/textRuns';

interface SlideshowModalProps {
  isOpen: boolean;
  startIndex: number;
  onClose: () => void;
}

export const SlideshowModal: React.FC<SlideshowModalProps> = ({
  isOpen,
  startIndex,
  onClose,
}) => {
  const slides = useDeckStore((s) => s.deck.slides);
  const [currentIdx, setCurrentIdx] = useState(startIndex);
  const [scale, setScale] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [blackout, setBlackout] = useState(false);
  const [showNotes, setShowNotes] = useState(false);
  const [laserEnabled, setLaserEnabled] = useState(false);
  const [laserPos, setLaserPos] = useState<{ x: number; y: number } | null>(
    null,
  );
  const [showHud, setShowHud] = useState(true);
  const [endedScreen, setEndedScreen] = useState(false);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const hudTimerRef = useRef<number | null>(null);
  const touchStartXRef = useRef<number | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setCurrentIdx(Math.max(0, Math.min(slides.length - 1, startIndex)));
    setBlackout(false);
    setEndedScreen(false);
    setShowHud(true);

    const el = rootRef.current;
    if (el?.requestFullscreen) {
      el.requestFullscreen().catch(() => {
        // Fallback to fixed full-viewport overlay if fullscreen is blocked
      });
    }

    return () => {
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }
    };
  }, [isOpen, startIndex, slides.length]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const updateScale = () => {
      const s = Math.min(
        window.innerWidth / SLIDE_WIDTH,
        window.innerHeight / SLIDE_HEIGHT,
      );
      setScale(Math.max(0.2, s));
    };
    updateScale();
    window.addEventListener('resize', updateScale);
    return () => window.removeEventListener('resize', updateScale);
  }, [isOpen]);

  const bumpHud = () => {
    setShowHud(true);
    if (hudTimerRef.current) window.clearTimeout(hudTimerRef.current);
    hudTimerRef.current = window.setTimeout(() => {
      setShowHud(false);
    }, 2600);
  };

  useEffect(() => {
    if (!isOpen) return;
    bumpHud();
    return () => {
      if (hudTimerRef.current) window.clearTimeout(hudTimerRef.current);
    };
  }, [isOpen]);

  const goNext = () => {
    if (blackout) {
      setBlackout(false);
      return;
    }
    if (endedScreen) {
      onClose();
      return;
    }
    if (currentIdx < slides.length - 1) {
      setCurrentIdx((i) => i + 1);
    } else {
      setEndedScreen(true);
    }
  };

  const goPrev = () => {
    if (blackout) {
      setBlackout(false);
      return;
    }
    if (endedScreen) {
      setEndedScreen(false);
      return;
    }
    setCurrentIdx((i) => Math.max(0, i - 1));
  };

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (
        e.key === 'ArrowRight' ||
        e.key === 'ArrowDown' ||
        e.key === ' ' ||
        e.key === 'Enter' ||
        e.key === 'PageDown'
      ) {
        e.preventDefault();
        goNext();
      } else if (
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowUp' ||
        e.key === 'PageUp' ||
        e.key === 'Backspace'
      ) {
        e.preventDefault();
        goPrev();
      } else if (e.key === 'Home') {
        e.preventDefault();
        setEndedScreen(false);
        setBlackout(false);
        setCurrentIdx(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        setEndedScreen(false);
        setBlackout(false);
        setCurrentIdx(Math.max(0, slides.length - 1));
      } else if (e.key.toLowerCase() === 'l') {
        e.preventDefault();
        setLaserEnabled((prev) => !prev);
      } else if (e.key.toLowerCase() === 'b' || e.key === '.') {
        e.preventDefault();
        setBlackout((prev) => !prev);
      } else if (e.key.toLowerCase() === 'n') {
        e.preventDefault();
        setShowNotes((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, currentIdx, slides.length, blackout, endedScreen]);

  const activeSlide = slides[currentIdx] ?? slides[0];

  const inkOverlayUrl = useMemo(() => {
    if (!isOpen || !activeSlide || activeSlide.strokes.length === 0) return '';
    return renderInkLayerToDataUrl(activeSlide.strokes);
  }, [isOpen, activeSlide]);

  if (!isOpen || !activeSlide) return null;

  const patternClass =
    activeSlide.background.pattern === 'grid'
      ? 'slide-pattern-grid'
      : activeSlide.background.pattern === 'dots'
        ? 'slide-pattern-dots'
        : activeSlide.background.pattern === 'lined'
          ? 'slide-pattern-lined'
          : '';

  const toggleFullscreen = () => {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else if (rootRef.current?.requestFullscreen) {
      rootRef.current.requestFullscreen().catch(() => {});
    }
  };

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label="슬라이드쇼 발표 화면"
      onMouseMove={(e) => {
        bumpHud();
        if (laserEnabled) {
          setLaserPos({ x: e.clientX, y: e.clientY });
        }
      }}
      onTouchStart={(e) => {
        bumpHud();
        touchStartXRef.current = e.touches[0]?.clientX ?? null;
      }}
      onTouchEnd={(e) => {
        const startX = touchStartXRef.current;
        const endX = e.changedTouches[0]?.clientX ?? null;
        touchStartXRef.current = null;
        if (startX !== null && endX !== null) {
          const delta = endX - startX;
          if (delta < -48) {
            goNext();
            return;
          }
          if (delta > 48) {
            goPrev();
            return;
          }
        }
      }}
      className={`fixed inset-0 z-50 flex select-none items-center justify-center bg-slate-950 ${
        laserEnabled ? 'cursor-none' : ''
      }`}
    >
      {blackout ? (
        <div
          onClick={() => setBlackout(false)}
          className="flex h-full w-full cursor-pointer items-center justify-center bg-black text-xs text-slate-600"
        >
          검은 화면 일시정지 중 (클릭 또는 B 키로 복귀)
        </div>
      ) : endedScreen ? (
        <div
          onClick={onClose}
          className="flex h-full w-full cursor-pointer flex-col items-center justify-center gap-3 bg-black text-white"
        >
          <p className="text-lg font-semibold text-slate-200">
            슬라이드쇼가 끝났습니다.
          </p>
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <span>클릭하거나 Esc를 누르면 편집기로 돌아갑니다.</span>
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setEndedScreen(false);
              setCurrentIdx(0);
            }}
            className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-500"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            처음부터 다시 보기
          </button>
        </div>
      ) : (
        <div
          onClick={goNext}
          style={{
            width: SLIDE_WIDTH * scale,
            height: SLIDE_HEIGHT * scale,
          }}
          className="relative shrink-0 overflow-hidden shadow-2xl"
        >
          <div
            className={`relative origin-top-left overflow-hidden ${patternClass}`}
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
              .map((el) => (
                <div
                  key={el.id}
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
                >
                  {el.type === 'text' && (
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
                      {getEffectiveRuns(el).map((run, rIdx) => (
                        <span
                          key={rIdx}
                          style={{
                            fontSize: run.fontSize,
                            fontFamily: run.fontFamily,
                            color: run.color,
                            fontWeight: run.bold ? 700 : 400,
                            fontStyle: run.italic ? 'italic' : 'normal',
                            textDecoration: run.underline
                              ? 'underline'
                              : 'none',
                          }}
                        >
                          {run.text}
                        </span>
                      ))}
                    </div>
                  )}

                  {el.type === 'shape' && (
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
                      {el.text && (
                        <span
                          style={{
                            color: el.textColor ?? '#0f172a',
                            fontSize: el.fontSize ?? 16,
                            fontFamily:
                              el.fontFamily || 'Pretendard, sans-serif',
                            fontWeight: el.bold === false ? 400 : 600,
                            fontStyle: el.italic ? 'italic' : 'normal',
                            textDecoration: el.underline ? 'underline' : 'none',
                            whiteSpace: 'pre-wrap',
                            wordBreak: 'break-word',
                          }}
                          className="relative z-10 max-w-full px-2 text-center leading-snug"
                        >
                          {getEffectiveRuns(el).map((run, rIdx) => (
                            <span
                              key={rIdx}
                              style={{
                                fontSize: run.fontSize,
                                fontFamily: run.fontFamily,
                                color: run.color,
                                fontWeight: run.bold ? 700 : 400,
                                fontStyle: run.italic ? 'italic' : 'normal',
                                textDecoration: run.underline
                                  ? 'underline'
                                  : 'none',
                              }}
                            >
                              {run.text}
                            </span>
                          ))}
                        </span>
                      )}
                    </div>
                  )}

                  {el.type === 'image' && (
                    <img
                      src={el.src}
                      alt={el.alt || '슬라이드 이미지'}
                      className="h-full w-full object-cover"
                      style={{ borderRadius: el.borderRadius ?? 8 }}
                    />
                  )}

                  {el.type === 'table' &&
                    (() => {
                      const colWidths = getTableColumnWidths(el);
                      const rowHeights = getTableRowHeights(el);
                      return (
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
                                  const cs = el.cellStyles?.[`${rIdx}:${cIdx}`];
                                  const cellBg =
                                    cs?.bg ??
                                    (rIdx === 0 ? el.headerBg : el.cellBg);
                                  const cellColor =
                                    cs?.color ??
                                    (rIdx === 0 ? '#ffffff' : el.textColor);
                                  return (
                                    <td
                                      key={cIdx}
                                      style={{
                                        backgroundColor: cellBg,
                                        color: cellColor,
                                        borderColor: el.borderColor,
                                        fontSize: cs?.fontSize ?? el.fontSize,
                                        fontFamily:
                                          cs?.fontFamily ??
                                          'Pretendard, sans-serif',
                                        fontWeight:
                                          (cs?.bold !== undefined
                                            ? cs.bold
                                            : rIdx === 0)
                                            ? 700
                                            : 400,
                                        fontStyle: cs?.italic
                                          ? 'italic'
                                          : 'normal',
                                        textDecoration: cs?.underline
                                          ? 'underline'
                                          : 'none',
                                        textAlign: cs?.align ?? 'center',
                                        whiteSpace: 'pre-wrap',
                                        wordBreak: 'break-word',
                                      }}
                                      className="border p-1 leading-snug"
                                    >
                                      {cell}
                                    </td>
                                  );
                                })}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      );
                    })()}
                </div>
              ))}

            {inkOverlayUrl && (
              <img
                src={inkOverlayUrl}
                alt=""
                className="pointer-events-none absolute inset-0 h-full w-full"
                style={{ zIndex: 35 }}
              />
            )}
          </div>
        </div>
      )}

      {/* 발표자 노트 오버레이 */}
      {showNotes && !blackout && !endedScreen && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="fixed right-6 bottom-18 left-6 z-50 mx-auto max-w-2xl rounded-xl border border-slate-700 bg-slate-900/90 px-4 py-3 text-sm text-slate-100 shadow-xl backdrop-blur"
        >
          <div className="mb-1 text-[11px] font-semibold text-blue-400">
            발표자 노트 · {currentIdx + 1}. {activeSlide.title}
          </div>
          <p className="whitespace-pre-wrap text-xs leading-relaxed text-slate-200">
            {activeSlide.notes?.trim() || '등록된 발표자 노트가 없습니다.'}
          </p>
        </div>
      )}

      {/* 레이저 포인터 */}
      {laserEnabled && laserPos && (
        <div
          style={{
            left: laserPos.x,
            top: laserPos.y,
          }}
          className="pointer-events-none fixed z-50 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full bg-rose-500 shadow-[0_0_16px_6px_rgba(244,63,94,0.85)] ring-2 ring-white"
        />
      )}

      {/* 하단 플로팅 컨트롤 HUD */}
      <div
        onClick={(e) => e.stopPropagation()}
        className={`fixed bottom-4 left-1/2 z-50 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-white/15 bg-slate-900/85 px-3 py-1.5 text-xs text-white shadow-2xl backdrop-blur transition-opacity duration-200 ${
          showHud ? 'opacity-100' : 'pointer-events-none opacity-0'
        }`}
      >
        <button
          type="button"
          onClick={goPrev}
          disabled={currentIdx === 0 && !endedScreen && !blackout}
          title="이전 슬라이드 (←)"
          className="rounded-full p-1.5 hover:bg-white/15 disabled:opacity-30"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>

        <select
          aria-label="슬라이드 이동"
          value={currentIdx}
          onChange={(e) => {
            setEndedScreen(false);
            setBlackout(false);
            setCurrentIdx(Number(e.target.value));
          }}
          className="cursor-pointer rounded bg-transparent px-1.5 py-0.5 text-center text-xs font-semibold text-white outline-none hover:bg-white/10"
        >
          {slides.map((s, idx) => (
            <option key={s.id} value={idx} className="bg-slate-900 text-white">
              {idx + 1} / {slides.length} · {s.title}
            </option>
          ))}
        </select>

        <button
          type="button"
          onClick={goNext}
          title="다음 슬라이드 (→ / Space)"
          className="rounded-full p-1.5 hover:bg-white/15"
        >
          <ChevronRight className="h-4 w-4" />
        </button>

        <div className="mx-1 h-4 w-px bg-white/20" />

        <button
          type="button"
          onClick={() => setLaserEnabled((v) => !v)}
          title="레이저 포인터 (L)"
          className={`rounded-full p-1.5 transition ${
            laserEnabled
              ? 'bg-rose-600 text-white'
              : 'text-slate-300 hover:bg-white/15'
          }`}
        >
          <Sparkles className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={() => setShowNotes((v) => !v)}
          title="발표자 노트 보기 (N)"
          className={`rounded-full p-1.5 transition ${
            showNotes
              ? 'bg-blue-600 text-white'
              : 'text-slate-300 hover:bg-white/15'
          }`}
        >
          <StickyNote className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={() => setBlackout((v) => !v)}
          title="검은 화면 일시정지 (B)"
          className={`rounded-full p-1.5 transition ${
            blackout
              ? 'bg-amber-600 text-white'
              : 'text-slate-300 hover:bg-white/15'
          }`}
        >
          <Moon className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={toggleFullscreen}
          title="전체 화면 전환"
          className="rounded-full p-1.5 text-slate-300 hover:bg-white/15"
        >
          {isFullscreen ? (
            <Minimize2 className="h-3.5 w-3.5" />
          ) : (
            <Maximize2 className="h-3.5 w-3.5" />
          )}
        </button>

        <button
          type="button"
          onClick={onClose}
          title="슬라이드쇼 종료 (Esc)"
          className="ml-0.5 inline-flex items-center gap-1 rounded-full bg-rose-600/90 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-500"
        >
          <X className="h-3.5 w-3.5" />
          종료
        </button>
      </div>
    </div>
  );
};
