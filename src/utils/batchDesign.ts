import type {
  ShapeElement,
  Slide,
  SlideBackground,
  SlideElement,
  TableElement,
  TextElement,
} from '../types/slide';
import { SLIDE_HEIGHT } from '../types/slide';

export interface ExtractedSlideTheme {
  background: SlideBackground;
  decorativeShapes: ShapeElement[];
  titleStyle?: Pick<
    TextElement,
    | 'fontSize'
    | 'fontFamily'
    | 'color'
    | 'bold'
    | 'italic'
    | 'underline'
    | 'align'
    | 'backgroundColor'
    | 'borderRadius'
    | 'padding'
  >;
  bodyStyle?: Pick<
    TextElement,
    | 'fontSize'
    | 'fontFamily'
    | 'color'
    | 'bold'
    | 'italic'
    | 'underline'
    | 'backgroundColor'
    | 'borderRadius'
    | 'padding'
  >;
  shapeStyle?: Pick<
    ShapeElement,
    | 'fill'
    | 'stroke'
    | 'strokeWidth'
    | 'opacity'
    | 'textColor'
    | 'fontSize'
    | 'fontFamily'
    | 'bold'
    | 'italic'
    | 'underline'
  >;
  tableStyle?: Pick<
    TableElement,
    'headerBg' | 'cellBg' | 'borderColor' | 'textColor' | 'fontSize'
  >;
}

function isLayoutDecorativeShape(el: SlideElement): el is ShapeElement {
  return (
    el.type === 'shape' &&
    !el.text?.trim() &&
    (el.shapeKind === 'rect' ||
      el.shapeKind === 'roundedRect' ||
      el.shapeKind === 'line')
  );
}

function estimateMinTextHeight(
  text: string,
  fontSize: number,
  width: number,
  padding: number,
): number {
  const innerW = Math.max(40, width - padding * 2);
  const lines = text.split(/\r?\n/);
  let totalLines = 0;
  for (const line of lines) {
    if (!line) {
      totalLines += 1;
      continue;
    }
    let w = 0;
    for (let i = 0; i < line.length; i += 1) {
      w += line.charCodeAt(i) >= 0x1100 ? fontSize * 1.02 : fontSize * 0.6;
    }
    totalLines += Math.max(1, Math.ceil(w / innerW));
  }
  return Math.ceil(Math.max(1, totalLines) * (fontSize * 1.4) + padding * 2 + 6);
}

export function extractThemeFromSlide(source: Slide): ExtractedSlideTheme {
  const decorativeShapes = source.elements
    .filter(isLayoutDecorativeShape)
    .sort((a, b) => a.zIndex - b.zIndex)
    .map((el) => structuredClone(el));

  const textEls = source.elements
    .filter((el): el is TextElement => el.type === 'text')
    .sort((a, b) => b.fontSize - a.fontSize || a.y - b.y);

  const titleEl = textEls[0];
  const bodyEl = textEls[1];

  const contentShape =
    source.elements.find(
      (el): el is ShapeElement => el.type === 'shape' && Boolean(el.text?.trim()),
    ) ??
    source.elements.find((el): el is ShapeElement => el.type === 'shape');

  const tableEl = source.elements.find(
    (el): el is TableElement => el.type === 'table',
  );

  return {
    background: structuredClone(source.background),
    decorativeShapes,
    titleStyle: titleEl
      ? {
          fontSize: titleEl.fontSize,
          fontFamily: titleEl.fontFamily,
          color: titleEl.color,
          bold: titleEl.bold,
          italic: titleEl.italic,
          underline: titleEl.underline,
          align: titleEl.align,
          backgroundColor: titleEl.backgroundColor,
          borderRadius: titleEl.borderRadius,
          padding: titleEl.padding,
        }
      : undefined,
    bodyStyle: bodyEl
      ? {
          fontSize: bodyEl.fontSize,
          fontFamily: bodyEl.fontFamily,
          color: bodyEl.color,
          bold: bodyEl.bold,
          italic: bodyEl.italic,
          underline: bodyEl.underline,
          backgroundColor: bodyEl.backgroundColor,
          borderRadius: bodyEl.borderRadius,
          padding: bodyEl.padding,
        }
      : undefined,
    shapeStyle: contentShape
      ? {
          fill: contentShape.fill,
          stroke: contentShape.stroke,
          strokeWidth: contentShape.strokeWidth,
          opacity: contentShape.opacity,
          textColor: contentShape.textColor,
          fontSize: contentShape.fontSize,
          fontFamily: contentShape.fontFamily,
          bold: contentShape.bold,
          italic: contentShape.italic,
          underline: contentShape.underline,
        }
      : undefined,
    tableStyle: tableEl
      ? {
          headerBg: tableEl.headerBg,
          cellBg: tableEl.cellBg,
          borderColor: tableEl.borderColor,
          textColor: tableEl.textColor,
          fontSize: tableEl.fontSize,
        }
      : undefined,
  };
}

export function applyThemeToTargetSlide(
  target: Slide,
  theme: ExtractedSlideTheme,
  makeUniqueId: (prefix: string) => string,
): Slide {
  const kept = target.elements.filter((el) => {
    if (
      isLayoutDecorativeShape(el) &&
      (el.id.startsWith('ai-') || el.id.startsWith('theme-deco-'))
    ) {
      return false;
    }
    return true;
  });

  const textSorted = kept
    .filter((el): el is TextElement => el.type === 'text')
    .sort((a, b) => b.fontSize - a.fontSize || a.y - b.y);
  const titleId = textSorted[0]?.id;

  const styledContent = kept
    .slice()
    .sort((a, b) => a.zIndex - b.zIndex)
    .map((el) => {
      if (el.type === 'text') {
        const isTitle = el.id === titleId;
        const style = isTitle
          ? theme.titleStyle
          : (theme.bodyStyle ?? theme.titleStyle);
        if (!style) return el;
        const nextFontSize = isTitle
          ? style.fontSize
          : (theme.bodyStyle?.fontSize ?? el.fontSize);
        const nextPadding = style.padding ?? el.padding ?? 8;
        const minH = estimateMinTextHeight(
          el.text,
          nextFontSize,
          el.w,
          nextPadding,
        );
        return {
          ...el,
          fontSize: nextFontSize,
          fontFamily: style.fontFamily,
          color: style.color,
          bold: isTitle ? (style.bold ?? true) : (theme.bodyStyle?.bold ?? el.bold),
          italic: style.italic,
          underline: style.underline,
          backgroundColor: style.backgroundColor,
          borderRadius: style.borderRadius,
          padding: nextPadding,
          h: Math.max(el.h, Math.min(SLIDE_HEIGHT - el.y, minH)),
          ...(el.textRuns
            ? {
                textRuns: el.textRuns.map((r) => ({
                  ...r,
                  fontFamily: style.fontFamily,
                  color: style.color,
                })),
              }
            : {}),
        };
      }

      if (el.type === 'shape' && theme.shapeStyle) {
        return {
          ...el,
          fill: theme.shapeStyle.fill,
          stroke: theme.shapeStyle.stroke,
          strokeWidth: theme.shapeStyle.strokeWidth,
          textColor: theme.shapeStyle.textColor ?? el.textColor,
          fontFamily: theme.shapeStyle.fontFamily ?? el.fontFamily,
        };
      }

      if (el.type === 'table' && theme.tableStyle) {
        return {
          ...el,
          headerBg: theme.tableStyle.headerBg,
          cellBg: theme.tableStyle.cellBg,
          borderColor: theme.tableStyle.borderColor,
          textColor: theme.tableStyle.textColor,
          fontSize: theme.tableStyle.fontSize,
        };
      }

      return el;
    });

  const deco = theme.decorativeShapes.map((shape, idx) => ({
    ...structuredClone(shape),
    id: makeUniqueId('theme-deco'),
    zIndex: idx + 1,
  }));

  const contentWithZ = styledContent.map((el, idx) => ({
    ...el,
    zIndex: deco.length + idx + 1,
  }));

  return {
    ...target,
    background: structuredClone(theme.background),
    elements: [...deco, ...contentWithZ],
  };
}
