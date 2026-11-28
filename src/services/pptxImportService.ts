import JSZip from 'jszip';
import type {
  DeckDocument,
  ShapeKind,
  Slide,
  SlideElement,
  TextAlign,
} from '../types/slide';
import { SLIDE_HEIGHT, SLIDE_WIDTH } from '../types/slide';

const DEFAULT_EMU_W = 9_144_000;
const DEFAULT_EMU_H = 5_143_500;

function makeImportId(prefix: string, idx: number): string {
  return `${prefix}-imp-${Date.now().toString(36)}-${idx}`;
}

function parseXml(xmlStr: string): Document {
  const parser = new DOMParser();
  return parser.parseFromString(xmlStr, 'application/xml');
}

function elementsByLocalName(
  root: Document | Element,
  localName: string,
): Element[] {
  const all = root.getElementsByTagName('*');
  const out: Element[] = [];
  for (let i = 0; i < all.length; i += 1) {
    const el = all[i];
    if (el.localName === localName) {
      out.push(el);
    }
  }
  return out;
}

function firstChildByLocalName(
  parent: Element,
  localName: string,
): Element | undefined {
  for (let i = 0; i < parent.children.length; i += 1) {
    const child = parent.children[i];
    if (child.localName === localName) return child;
  }
  return undefined;
}

function findDescendant(
  parent: Element,
  localName: string,
): Element | undefined {
  return elementsByLocalName(parent, localName)[0];
}

function resolveRelPath(baseDir: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const baseParts = baseDir.split('/').filter(Boolean);
  for (const part of target.split('/')) {
    if (part === '..') {
      baseParts.pop();
    } else if (part && part !== '.') {
      baseParts.push(part);
    }
  }
  return baseParts.join('/');
}

function getMimeFromFilename(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase() ?? 'png';
  switch (ext) {
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'gif':
      return 'image/gif';
    case 'webp':
      return 'image/webp';
    case 'svg':
      return 'image/svg+xml';
    default:
      return 'image/png';
  }
}

function normalizeHex(raw: string | null | undefined, fallback: string): string {
  if (!raw) return fallback;
  const cleaned = raw.replace('#', '').trim();
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return `#${cleaned.toLowerCase()}`;
  }
  return fallback;
}

function extractSolidColor(parent: Element | undefined): string | undefined {
  if (!parent) return undefined;
  const solidFill = firstChildByLocalName(parent, 'solidFill');
  if (!solidFill) return undefined;
  const srgb = firstChildByLocalName(solidFill, 'srgbClr');
  const val = srgb?.getAttribute('val');
  if (val && /^[0-9a-fA-F]{6}$/.test(val)) {
    return `#${val.toLowerCase()}`;
  }
  const scheme = firstChildByLocalName(solidFill, 'schemeClr');
  const schemeVal = scheme?.getAttribute('val');
  if (schemeVal === 'bg1' || schemeVal === 'lt1') return '#ffffff';
  if (schemeVal === 'tx1' || schemeVal === 'dk1') return '#0f172a';
  if (schemeVal === 'accent1') return '#1e3a8a';
  if (schemeVal === 'accent2') return '#3b82f6';
  return undefined;
}

function mapPresetGeometry(prst: string | null): ShapeKind {
  switch (prst) {
    case 'roundRect':
    case 'snip1Rect':
    case 'snip2SameRect':
      return 'roundedRect';
    case 'ellipse':
    case 'oval':
      return 'ellipse';
    case 'triangle':
    case 'rtTriangle':
      return 'triangle';
    case 'rightArrow':
    case 'stripedRightArrow':
    case 'notchedRightArrow':
      return 'arrowRight';
    case 'line':
    case 'straightConnector1':
      return 'line';
    default:
      return 'rect';
  }
}

interface TextExtraction {
  text: string;
  fontSize: number;
  color: string;
  bold: boolean;
  italic: boolean;
  align: TextAlign;
}

function extractTextBody(txBody: Element | undefined, scaleY: number): TextExtraction {
  if (!txBody) {
    return {
      text: '',
      fontSize: 18,
      color: '#0f172a',
      bold: false,
      italic: false,
      align: 'left',
    };
  }

  const paragraphs = elementsByLocalName(txBody, 'p');
  const lines: string[] = [];
  let fontSize = 18;
  let color = '#0f172a';
  let bold = false;
  let italic = false;
  let align: TextAlign = 'left';
  let capturedStyle = false;

  for (const p of paragraphs) {
    const pPr = firstChildByLocalName(p, 'pPr');
    const algn = pPr?.getAttribute('algn');
    if (!capturedStyle && algn) {
      if (algn === 'ctr') align = 'center';
      else if (algn === 'r') align = 'right';
      else align = 'left';
    }

    const runs = elementsByLocalName(p, 'r');
    let pText = '';
    for (const r of runs) {
      const rPr = firstChildByLocalName(r, 'rPr');
      if (!capturedStyle && rPr) {
        const szAttr = rPr.getAttribute('sz');
        if (szAttr) {
          const pt = Number(szAttr) / 100;
          if (!Number.isNaN(pt) && pt > 0) {
            fontSize = Math.round(
              Math.min(64, Math.max(11, pt * (914400 / 72) * scaleY)),
            );
          }
        }
        if (rPr.getAttribute('b') === '1') bold = true;
        if (rPr.getAttribute('i') === '1') italic = true;
        const rColor = extractSolidColor(rPr);
        if (rColor) color = rColor;
        capturedStyle = true;
      }
      const tNodes = elementsByLocalName(r, 't');
      for (const t of tNodes) {
        pText += t.textContent ?? '';
      }
    }

    if (!pText) {
      const directTs = elementsByLocalName(p, 't');
      for (const t of directTs) {
        pText += t.textContent ?? '';
      }
    }
    lines.push(pText);
  }

  return {
    text: lines.join('\n').trim(),
    fontSize,
    color,
    bold,
    italic,
    align,
  };
}

function readXfrmBounds(
  container: Element,
  scaleX: number,
  scaleY: number,
): { x: number; y: number; w: number; h: number } | null {
  const xfrm = findDescendant(container, 'xfrm');
  if (!xfrm) return null;
  const off = firstChildByLocalName(xfrm, 'off');
  const ext = firstChildByLocalName(xfrm, 'ext');
  if (!off || !ext) return null;

  const rawX = Number(off.getAttribute('x') ?? 0);
  const rawY = Number(off.getAttribute('y') ?? 0);
  const rawCx = Number(ext.getAttribute('cx') ?? 0);
  const rawCy = Number(ext.getAttribute('cy') ?? 0);

  if (
    Number.isNaN(rawX) ||
    Number.isNaN(rawY) ||
    Number.isNaN(rawCx) ||
    Number.isNaN(rawCy)
  ) {
    return null;
  }

  const x = Math.max(0, Math.min(SLIDE_WIDTH - 24, Math.round(rawX * scaleX)));
  const y = Math.max(0, Math.min(SLIDE_HEIGHT - 20, Math.round(rawY * scaleY)));
  const w = Math.max(28, Math.min(SLIDE_WIDTH - x, Math.round(rawCx * scaleX)));
  const h = Math.max(20, Math.min(SLIDE_HEIGHT - y, Math.round(rawCy * scaleY)));
  return { x, y, w, h };
}

async function parseRelationships(
  zip: JSZip,
  relsPath: string,
): Promise<Map<string, { target: string; type: string }>> {
  const map = new Map<string, { target: string; type: string }>();
  const file = zip.file(relsPath);
  if (!file) return map;

  const xml = parseXml(await file.async('string'));
  for (const rel of elementsByLocalName(xml, 'Relationship')) {
    const id = rel.getAttribute('Id');
    const target = rel.getAttribute('Target');
    const type = rel.getAttribute('Type') ?? '';
    if (id && target) {
      map.set(id, { target, type });
    }
  }
  return map;
}

export async function parsePptxArrayBuffer(
  buffer: ArrayBuffer,
  fileName: string,
): Promise<DeckDocument> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new Error('유효한 PPTX(ZIP) 파일이 아닙니다.');
  }

  const presFile = zip.file('ppt/presentation.xml');
  if (!presFile) {
    throw new Error('PPTX 내부에서 presentation.xml을 찾을 수 없습니다.');
  }

  const presDoc = parseXml(await presFile.async('string'));
  const presRels = await parseRelationships(
    zip,
    'ppt/_rels/presentation.xml.rels',
  );

  const sldSz = findDescendant(presDoc.documentElement, 'sldSz');
  const emuW = Number(sldSz?.getAttribute('cx')) || DEFAULT_EMU_W;
  const emuH = Number(sldSz?.getAttribute('cy')) || DEFAULT_EMU_H;
  const scaleX = SLIDE_WIDTH / emuW;
  const scaleY = SLIDE_HEIGHT / emuH;

  const orderedSlidePaths: string[] = [];
  for (const sldId of elementsByLocalName(presDoc, 'sldId')) {
    const rId =
      sldId.getAttribute('r:id') ??
      sldId.getAttributeNS(
        'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
        'id',
      );
    if (rId) {
      const rel = presRels.get(rId);
      if (rel?.target) {
        orderedSlidePaths.push(resolveRelPath('ppt', rel.target));
      }
    }
  }

  if (orderedSlidePaths.length === 0) {
    const fallbackPaths = Object.keys(zip.files)
      .filter((p) => /^ppt\/slides\/slide\d+\.xml$/i.test(p))
      .sort((a, b) => {
        const na = Number(a.match(/slide(\d+)\.xml/i)?.[1] ?? 0);
        const nb = Number(b.match(/slide(\d+)\.xml/i)?.[1] ?? 0);
        return na - nb;
      });
    orderedSlidePaths.push(...fallbackPaths);
  }

  if (orderedSlidePaths.length === 0) {
    throw new Error('슬라이드를 찾을 수 없는 빈 PPTX 파일입니다.');
  }

  const slides: Slide[] = [];

  for (let sIdx = 0; sIdx < orderedSlidePaths.length; sIdx += 1) {
    const slidePath = orderedSlidePaths[sIdx];
    const slideEntry = zip.file(slidePath);
    if (!slideEntry) continue;

    const slideDoc = parseXml(await slideEntry.async('string'));
    const slideFileName = slidePath.split('/').pop() ?? '';
    const relsPath = `ppt/slides/_rels/${slideFileName}.rels`;
    const slideRels = await parseRelationships(zip, relsPath);

    let bgColor = '#ffffff';
    const bgNode = findDescendant(slideDoc.documentElement, 'bg');
    if (bgNode) {
      const bgPr = firstChildByLocalName(bgNode, 'bgPr');
      const foundBg = extractSolidColor(bgPr);
      if (foundBg) bgColor = foundBg;
    }

    const elements: SlideElement[] = [];
    let elCounter = 0;

    const spTree = findDescendant(slideDoc.documentElement, 'spTree');
    const nodesToScan: Element[] = spTree
      ? Array.from(spTree.children)
      : [];

    const processNode = async (node: Element) => {
      if (node.localName === 'grpSp') {
        for (let c = 0; c < node.children.length; c += 1) {
          await processNode(node.children[c]);
        }
        return;
      }

      if (node.localName === 'sp') {
        const spPr = firstChildByLocalName(node, 'spPr');
        if (!spPr) return;
        const bounds = readXfrmBounds(spPr, scaleX, scaleY);
        if (!bounds) return;

        const nvSpPr = firstChildByLocalName(node, 'nvSpPr');
        const cNvSpPr = nvSpPr
          ? firstChildByLocalName(nvSpPr, 'cNvSpPr')
          : undefined;
        const isTextBox = cNvSpPr?.getAttribute('txBox') === '1';

        const fill = extractSolidColor(spPr);
        const ln = firstChildByLocalName(spPr, 'ln');
        const stroke = extractSolidColor(ln);
        const rawLnW = Number(ln?.getAttribute('w') ?? 0);
        const strokeWidth = stroke
          ? Math.max(1, Math.min(8, Math.round((rawLnW / 12700) || 1)))
          : 0;

        const prstGeom = firstChildByLocalName(spPr, 'prstGeom');
        const prst = prstGeom?.getAttribute('prst') ?? 'rect';

        const txBody = firstChildByLocalName(node, 'txBody');
        const extracted = extractTextBody(txBody, scaleY);

        elCounter += 1;
        const zIndex = elCounter;

        if ((isTextBox || (!fill && !stroke)) && extracted.text) {
          elements.push({
            id: makeImportId('txt', sIdx * 100 + elCounter),
            type: 'text',
            ...bounds,
            zIndex,
            text: extracted.text,
            fontSize: extracted.fontSize,
            fontFamily: 'Pretendard, sans-serif',
            color: extracted.color,
            bold: extracted.bold,
            italic: extracted.italic,
            align: extracted.align,
            backgroundColor: fill,
            padding: 6,
          });
          return;
        }

        if (fill || stroke || prst !== 'rect') {
          elements.push({
            id: makeImportId('shp', sIdx * 100 + elCounter),
            type: 'shape',
            shapeKind: mapPresetGeometry(prst),
            ...bounds,
            zIndex,
            fill: fill ?? (prst === 'line' ? 'transparent' : '#e2e8f0'),
            stroke: stroke ?? (prst === 'line' ? '#334155' : fill ?? '#64748b'),
            strokeWidth: prst === 'line' ? Math.max(2, strokeWidth) : strokeWidth,
            text: extracted.text || undefined,
            textColor: extracted.color,
            fontSize: extracted.fontSize,
          });
        }
        return;
      }

      if (node.localName === 'pic') {
        const spPr = firstChildByLocalName(node, 'spPr');
        if (!spPr) return;
        const bounds = readXfrmBounds(spPr, scaleX, scaleY);
        if (!bounds) return;

        const blip = findDescendant(node, 'blip');
        const embedId =
          blip?.getAttribute('r:embed') ??
          blip?.getAttributeNS(
            'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
            'embed',
          );
        if (!embedId) return;

        const rel = slideRels.get(embedId);
        if (!rel?.target) return;
        const mediaPath = resolveRelPath('ppt/slides', rel.target);
        const mediaEntry = zip.file(mediaPath);
        if (!mediaEntry) return;

        const base64 = await mediaEntry.async('base64');
        const mime = getMimeFromFilename(mediaPath);
        elCounter += 1;

        elements.push({
          id: makeImportId('img', sIdx * 100 + elCounter),
          type: 'image',
          ...bounds,
          zIndex: elCounter,
          src: `data:${mime};base64,${base64}`,
          alt: mediaPath.split('/').pop() ?? 'PPTX 이미지',
          borderRadius: 4,
        });
        return;
      }

      if (node.localName === 'graphicFrame') {
        const bounds = readXfrmBounds(node, scaleX, scaleY);
        const tbl = findDescendant(node, 'tbl');
        if (!bounds || !tbl) return;

        const trNodes = elementsByLocalName(tbl, 'tr');
        const rows: string[][] = [];
        let headerBg = '#1e3a8a';

        trNodes.slice(0, 10).forEach((tr, rIdx) => {
          const tcNodes = elementsByLocalName(tr, 'tc');
          const rowCells: string[] = [];
          tcNodes.slice(0, 8).forEach((tc, cIdx) => {
            if (rIdx === 0 && cIdx === 0) {
              const tcPr = firstChildByLocalName(tc, 'tcPr');
              const hBg = extractSolidColor(tcPr);
              if (hBg) headerBg = hBg;
            }
            const txBody = firstChildByLocalName(tc, 'txBody');
            rowCells.push(extractTextBody(txBody, scaleY).text);
          });
          if (rowCells.length > 0) rows.push(rowCells);
        });

        if (rows.length > 0) {
          elCounter += 1;
          elements.push({
            id: makeImportId('tbl', sIdx * 100 + elCounter),
            type: 'table',
            ...bounds,
            zIndex: elCounter,
            rows,
            headerBg: normalizeHex(headerBg, '#1e3a8a'),
            cellBg: '#ffffff',
            borderColor: '#cbd5e1',
            textColor: '#0f172a',
            fontSize: 14,
          });
        }
      }
    };

    for (const child of nodesToScan) {
      await processNode(child);
    }

    let notes = '';
    for (const rel of slideRels.values()) {
      if (rel.type.includes('notesSlide')) {
        const notesPath = resolveRelPath('ppt/slides', rel.target);
        const notesEntry = zip.file(notesPath);
        if (notesEntry) {
          const notesDoc = parseXml(await notesEntry.async('string'));
          const textParts = elementsByLocalName(notesDoc, 't')
            .map((t) => t.textContent ?? '')
            .filter(Boolean);
          notes = textParts.join(' ').trim();
        }
        break;
      }
    }

    const firstHeading = elements.find(
      (el) => el.type === 'text' && el.text.trim(),
    );
    const titleSnippet =
      firstHeading?.type === 'text'
        ? firstHeading.text.split('\n')[0].slice(0, 22)
        : `슬라이드 ${sIdx + 1}`;

    slides.push({
      id: makeImportId('slide', sIdx + 1),
      title: titleSnippet || `슬라이드 ${sIdx + 1}`,
      background: {
        color: bgColor,
        pattern: 'none',
      },
      elements,
      strokes: [],
      notes,
    });
  }

  if (slides.length === 0) {
    throw new Error('읽어올 수 있는 슬라이드가 없습니다.');
  }

  const cleanTitle = fileName
    .replace(/\.(pptx|incarvas\.json|json)$/i, '')
    .trim();

  return {
    id: 'incarvas-active-deck',
    title: cleanTitle || '불러온 프레젠테이션',
    updatedAt: Date.now(),
    slides,
  };
}

export async function parseDeckFromFile(file: File): Promise<DeckDocument> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.json')) {
    const text = await file.text();
    const parsed = JSON.parse(text) as DeckDocument;
    if (!parsed || !Array.isArray(parsed.slides) || parsed.slides.length === 0) {
      throw new Error('올바른 InCarvas JSON 프레젠테이션 파일이 아닙니다.');
    }
    return parsed;
  }

  if (lower.endsWith('.pptx')) {
    const buffer = await file.arrayBuffer();
    return parsePptxArrayBuffer(buffer, file.name);
  }

  throw new Error('지원하지 않는 파일 형식입니다. (.pptx 또는 .incarvas.json만 지원)');
}
