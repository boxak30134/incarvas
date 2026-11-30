import React, { useEffect, useRef, useState } from 'react';
import { Pipette } from 'lucide-react';
import { useDeckStore } from '../store/useDeckStore';

interface EyeDropperConstructor {
  new (): {
    open: (options?: { signal?: AbortSignal }) => Promise<{ sRGBHex: string }>;
  };
}

interface ColorPickerControlProps {
  label: string;
  value: string;
  onChange: (hex: string) => void;
  onStartCanvasEyedropper?: () => void;
  isEyedropperActive?: boolean;
}

export const ColorPickerControl: React.FC<ColorPickerControlProps> = ({
  label,
  value,
  onChange,
  onStartCanvasEyedropper,
  isEyedropperActive = false,
}) => {
  const recentColors = useDeckStore((s) => s.recentColors);
  const addRecentColor = useDeckStore((s) => s.addRecentColor);

  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const normalizedValue = /^#[0-9a-f]{6}$/i.test(value) ? value : '#0f172a';

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: PointerEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('pointerdown', handleOutside);
    window.addEventListener('keydown', handleKey);
    return () => {
      window.removeEventListener('pointerdown', handleOutside);
      window.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  const handlePickFromScreen = async () => {
    setOpen(false);
    const EyeDropperCtor = (
      window as unknown as { EyeDropper?: EyeDropperConstructor }
    ).EyeDropper;
    if (EyeDropperCtor) {
      try {
        const result = await new EyeDropperCtor().open();
        if (result?.sRGBHex) {
          onChange(result.sRGBHex);
          addRecentColor(result.sRGBHex);
        }
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
      }
    }
    onStartCanvasEyedropper?.();
  };

  return (
    <div ref={containerRef} className="relative flex items-center gap-1">
      <span className="text-slate-600">{label}</span>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        title={`${label} 선택 (${normalizedValue})`}
        className="flex h-6 w-7 cursor-pointer items-center justify-center rounded border border-slate-300 bg-white p-0.5 hover:border-blue-400"
      >
        <span
          className="h-full w-full rounded-xs border border-black/10"
          style={{ backgroundColor: normalizedValue }}
        />
      </button>
      <button
        type="button"
        onClick={() => void handlePickFromScreen()}
        title={`${label} 스포이드 (클릭한 위치 색상 추출)`}
        className={`rounded border p-1 transition ${
          isEyedropperActive
            ? 'border-blue-600 bg-blue-50 text-blue-700'
            : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900'
        }`}
      >
        <Pipette className="h-3.5 w-3.5" />
      </button>

      {open && (
        <div className="absolute top-full left-0 z-50 mt-1.5 w-52 rounded-xl border border-slate-200 bg-white p-2.5 shadow-lg">
          <div className="mb-2 flex items-center justify-between gap-2">
            <label className="flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-slate-700">
              <input
                type="color"
                value={normalizedValue}
                onChange={(e) => onChange(e.target.value)}
                onBlur={(e) => addRecentColor(e.currentTarget.value)}
                className="h-6 w-7 cursor-pointer rounded border border-slate-300"
              />
              <span>색상 직접 선택</span>
            </label>
            <span className="font-mono text-[10px] uppercase text-slate-400">
              {normalizedValue}
            </span>
          </div>

          <button
            type="button"
            onClick={() => void handlePickFromScreen()}
            className="mb-2.5 flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
          >
            <Pipette className="h-3.5 w-3.5 text-blue-600" />
            화면에서 색상 따오기
          </button>

          <div className="border-t border-slate-100 pt-2">
            <div className="mb-1.5 text-[11px] font-semibold text-slate-500">
              최근 사용한 색상
            </div>
            {recentColors.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {recentColors.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    title={hex}
                    onClick={() => {
                      onChange(hex);
                      addRecentColor(hex);
                      setOpen(false);
                    }}
                    className={`h-5 w-5 cursor-pointer rounded-full border transition hover:scale-110 ${
                      hex.toLowerCase() === normalizedValue.toLowerCase()
                        ? 'border-blue-600 ring-2 ring-blue-200'
                        : 'border-slate-300'
                    }`}
                    style={{ backgroundColor: hex }}
                  />
                ))}
              </div>
            ) : (
              <p className="text-[11px] text-slate-400">
                아직 최근 사용한 색상이 없습니다.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
