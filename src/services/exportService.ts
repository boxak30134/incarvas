import PptxGenJS from 'pptxgenjs';
import JSZip from 'jszip';
import { jsPDF } from 'jspdf';
import type { DeckDocument, ShapeKind } from '../types/slide';
import { SLIDE_HEIGHT, SLIDE_WIDTH } from '../types/slide';
import {
  renderInkLayerToDataUrl,
  renderSlideToDataUrl,
} from '../utils/strokeRenderer';
import { getEffectiveRuns } from '../utils/textRuns';
import { getTableColumnWidths, getTableRowHeights } from '../utils/tableLayout';
import {
  PPTX_CELL_MARGIN,
  PPTX_LINE_SPACING,
  computeAutoFitFontPt,
  computeTableFontPt,
  preparePptxSlideElements,
  toTextMarginPt,
} from '../utils/pptxExportLayout';

const PPTX_DPI = 96;
const PPTX_WIDTH_IN = SLIDE_WIDTH / PPTX_DPI; // 10 in
const PPTX_HEIGHT_IN = SLIDE_HEIGHT / PPTX_DPI; // 5.625 in
const KOREAN_PPTX_FONT = 'Malgun Gothic';
const KOREAN_PPTX_LANG = 'ko-KR';

function toInchX(px: number): number {
  return Number((px / PPTX_DPI).toFixed(3));
}

function toInchY(px: number): number {
  return Number((px / PPTX_DPI).toFixed(3));
}

function stripHash(hex: string | undefined, fallback = 'FFFFFF'): string {
  if (!hex) return fallback;
  const cleaned = hex.replace('#', '').trim();
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) return cleaned.toUpperCase();
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    return cleaned
      .split('')
      .map((c) => c + c)
      .join('')
      .toUpperCase();
  }
  return fallback;
}

function mapShapeKind(
  kind: ShapeKind,
  pres: PptxGenJS,
): PptxGenJS.ShapeType {
  switch (kind) {
    case 'rect':
      return pres.ShapeType.rect;
    case 'roundedRect':
      return pres.ShapeType.roundRect;
    case 'ellipse':
      return pres.ShapeType.ellipse;
    case 'triangle':
      return pres.ShapeType.triangle;
    case 'arrowRight':
      return pres.ShapeType.rightArrow;
    case 'line':
      return pres.ShapeType.line;
  }
}

export async function buildPptxBlob(
  deck: DeckDocument,
  options: { includeInk?: boolean; onProgress?: (pct: number) => void } = {},
): Promise<{ blob: Blob; fileName: string }> {
  const includeInk = options.includeInk ?? true;
  const pres = new PptxGenJS();
  pres.layout = 'LAYOUT_16x9';
  pres.title = deck.title || 'InCarvas Presentation';

  const total = Math.max(1, deck.slides.length);

  for (let i = 0; i < deck.slides.length; i += 1) {
    const slideData = deck.slides[i];
    const pptSlide = pres.addSlide();
    pptSlide.background = {
      color: stripHash(slideData.background.color, 'FFFFFF'),
    };

    const sorted = [...preparePptxSlideElements(slideData.elements)].sort(
      (a, b) => a.zIndex - b.zIndex,
    );

    for (const el of sorted) {
      const x = toInchX(el.x);
      const y = toInchY(el.y);
      const isLine = el.type === 'shape' && el.shapeKind === 'line';
      const w = isLine ? toInchX(el.w) : Math.max(0.08, toInchX(el.w));
      const h = isLine ? toInchY(el.h) : Math.max(0.08, toInchY(el.h));

      if (el.type === 'shape') {
        pptSlide.addShape(mapShapeKind(el.shapeKind, pres), {
          x,
          y,
          w,
          h,
          rotate: el.rotation ?? 0,
          fill: { color: stripHash(el.fill, 'DBEAFE') },
          line:
            el.strokeWidth > 0
              ? {
                  color: stripHash(el.stroke, '2563EB'),
                  width: el.strokeWidth,
                }
              : { width: 0 },
        });
        if (el.text?.trim()) {
          const shapeMargin = PPTX_CELL_MARGIN;
          const baseShapePx = el.fontSize ?? 16;
          const fit = computeAutoFitFontPt(
            el.text,
            baseShapePx,
            el.w + 2.5,
            el.h,
            shapeMargin,
          );
          const textW = Math.min(
            PPTX_WIDTH_IN - x - 0.02,
            w + toInchX(2.5),
          );
          const content =
            el.textRuns && el.textRuns.length > 0
              ? getEffectiveRuns(el).map((r) => {
                  const runFit = computeAutoFitFontPt(
                    el.text ?? '',
                    r.fontSize ?? baseShapePx,
                    el.w + 2.5,
                    el.h,
                    shapeMargin,
                  );
                  return {
                    text: r.text,
                    options: {
                      fontSize: Math.max(
                        7,
                        Number((runFit.fontPt * fit.scaleRatio).toFixed(1)),
                      ),
                      color: stripHash(r.color ?? el.textColor, '0F172A'),
                      fontFace: KOREAN_PPTX_FONT,
                      lang: KOREAN_PPTX_LANG,
                      bold: r.bold ?? el.bold ?? true,
                      italic: Boolean(r.italic),
                      underline: r.underline
                        ? { style: 'sng' as const }
                        : undefined,
                    },
                  };
                })
              : el.text;
          pptSlide.addText(content, {
            x,
            y,
            w: textW,
            h,
            rotate: el.rotation ?? 0,
            fontSize: fit.fontPt,
            color: stripHash(el.textColor, '0F172A'),
            fontFace: KOREAN_PPTX_FONT,
            lang: KOREAN_PPTX_LANG,
            bold: el.bold ?? true,
            italic: Boolean(el.italic),
            underline: el.underline ? { style: 'sng' } : undefined,
            align: 'center',
            valign: 'middle',
            margin: shapeMargin,
            lineSpacingMultiple: PPTX_LINE_SPACING,
          });
        }
      } else if (el.type === 'text') {
        const textMargin = toTextMarginPt(el.padding);
        const fit = computeAutoFitFontPt(
          el.text,
          el.fontSize,
          el.w + 2.5,
          el.h,
          textMargin,
        );
        const textW = Math.min(
          PPTX_WIDTH_IN - x - 0.02,
          w + toInchX(2.5),
        );
        const content =
          el.textRuns && el.textRuns.length > 0
            ? getEffectiveRuns(el).map((r) => {
                const runScaled = Math.max(
                  7,
                  Number(
                    (
                      (r.fontSize ?? el.fontSize) *
                      0.75 *
                      0.91 *
                      fit.scaleRatio
                    ).toFixed(1),
                  ),
                );
                return {
                  text: r.text,
                  options: {
                    fontSize: runScaled,
                    color: stripHash(r.color ?? el.color, '0F172A'),
                    fontFace: KOREAN_PPTX_FONT,
                    lang: KOREAN_PPTX_LANG,
                    bold: Boolean(r.bold),
                    italic: Boolean(r.italic),
                    underline: r.underline
                      ? { style: 'sng' as const }
                      : undefined,
                  },
                };
              })
            : el.text || ' ';
        pptSlide.addText(content, {
          x,
          y,
          w: textW,
          h,
          fontSize: fit.fontPt,
          color: stripHash(el.color, '0F172A'),
          fontFace: KOREAN_PPTX_FONT,
          lang: KOREAN_PPTX_LANG,
          bold: Boolean(el.bold),
          italic: Boolean(el.italic),
          underline: el.underline ? { style: 'sng' } : undefined,
          align: el.align,
          valign: 'top',
          margin: textMargin,
          lineSpacingMultiple: PPTX_LINE_SPACING,
          fill: el.backgroundColor
            ? { color: stripHash(el.backgroundColor, 'FFFFFF') }
            : undefined,
        });
      } else if (el.type === 'image') {
        pptSlide.addImage({
          data: el.src,
          x,
          y,
          w,
          h,
        });
      } else if (el.type === 'table') {
        const colCount = Math.max(1, el.rows[0]?.length ?? 1);
        const colW =
          el.colWidths && el.colWidths.length === colCount
            ? getTableColumnWidths(el).map((px) => toInchX(px))
            : Array.from({ length: colCount }, () =>
                Number((w / colCount).toFixed(3)),
              );
        const rowH = getTableRowHeights(el).map((px) => toInchY(px));

        const tableRows: PptxGenJS.TableRow[] = el.rows.map((row, rIdx) =>
          row.map((cell, cIdx) => {
            const cs = el.cellStyles?.[`${rIdx}:${cIdx}`];
            const cellBg = cs?.bg ?? (rIdx === 0 ? el.headerBg : el.cellBg);
            const cellColor =
              cs?.color ?? (rIdx === 0 ? '#FFFFFF' : el.textColor);
            const cellFontPx = cs?.fontSize ?? el.fontSize;
            const cellBold = cs?.bold !== undefined ? cs.bold : rIdx === 0;
            return {
              text: cell,
              options: {
                fill: {
                  color: stripHash(cellBg, rIdx === 0 ? '1E3A8A' : 'FFFFFF'),
                },
                color: stripHash(cellColor, rIdx === 0 ? 'FFFFFF' : '0F172A'),
                bold: cellBold,
                italic: Boolean(cs?.italic),
                underline: cs?.underline ? { style: 'sng' as const } : undefined,
                fontSize: computeTableFontPt(el, cellFontPx),
                fontFace: KOREAN_PPTX_FONT,
                lang: KOREAN_PPTX_LANG,
                margin: PPTX_CELL_MARGIN,
                align: cs?.align ?? 'center',
                valign: 'middle',
                border: {
                  pt: 1,
                  color: stripHash(el.borderColor, 'CBD5E1'),
                },
              },
            };
          }),
        );
        pptSlide.addTable(tableRows, { x, y, w, h, colW, rowH });
      }
    }

    if (includeInk && slideData.strokes.length > 0) {
      const inkDataUrl = renderInkLayerToDataUrl(slideData.strokes);
      if (inkDataUrl) {
        pptSlide.addImage({
          data: inkDataUrl,
          x: 0,
          y: 0,
          w: PPTX_WIDTH_IN,
          h: PPTX_HEIGHT_IN,
        });
      }
    }

    if (slideData.notes?.trim()) {
      pptSlide.addNotes(slideData.notes);
    }

    options.onProgress?.(Math.round(((i + 1) / total) * 100));
    await new Promise((r) => setTimeout(r, 0));
  }

  const safeTitle = (deck.title || 'presentation').replace(/[^\w가-힣\-_ ]/g, '');
  const fileName = `${safeTitle || 'presentation'}.pptx`;
  const rawBlob = (await pres.write({ outputType: 'blob' })) as Blob;
  let finalBlob = rawBlob;

  try {
    const zip = await JSZip.loadAsync(rawBlob);
    zip.file('ppt/incarvas-deck.json', JSON.stringify(deck));
    const ctEntry = zip.file('[Content_Types].xml');
    if (ctEntry) {
      const ctXml = await ctEntry.async('string');
      if (!ctXml.includes('/ppt/incarvas-deck.json')) {
        const updatedCt = ctXml.replace(
          '</Types>',
          '<Override PartName="/ppt/incarvas-deck.json" ContentType="application/json"/></Types>',
        );
        zip.file('[Content_Types].xml', updatedCt);
      }
    }
    finalBlob = await zip.generateAsync({
      type: 'blob',
      mimeType:
        'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    });
  } catch {
    finalBlob = rawBlob;
  }

  return { blob: finalBlob, fileName };
}

export async function exportDeckToPptx(
  deck: DeckDocument,
  options: { includeInk?: boolean; onProgress?: (pct: number) => void } = {},
): Promise<void> {
  const { blob, fileName } = await buildPptxBlob(deck, options);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function exportDeckToPdf(
  deck: DeckDocument,
  options: { includeInk?: boolean; onProgress?: (pct: number) => void } = {},
): Promise<void> {
  const includeInk = options.includeInk ?? true;
  const pdf = new jsPDF({
    orientation: 'landscape',
    unit: 'px',
    format: [SLIDE_WIDTH, SLIDE_HEIGHT],
    hotfixes: ['px_scaling'],
  });

  const total = Math.max(1, deck.slides.length);

  for (let i = 0; i < deck.slides.length; i += 1) {
    if (i > 0) {
      pdf.addPage([SLIDE_WIDTH, SLIDE_HEIGHT], 'landscape');
    }
    const dataUrl = await renderSlideToDataUrl(deck.slides[i], {
      scale: 2,
      mimeType: 'image/png',
      includeInk,
    });
    if (dataUrl) {
      pdf.addImage(dataUrl, 'PNG', 0, 0, SLIDE_WIDTH, SLIDE_HEIGHT);
    }
    options.onProgress?.(Math.round(((i + 1) / total) * 100));
    await new Promise((r) => setTimeout(r, 0));
  }

  const safeTitle = (deck.title || 'presentation').replace(/[^\w가-힣\-_ ]/g, '');
  pdf.save(`${safeTitle || 'presentation'}.pdf`);
}
