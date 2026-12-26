import type {
  BrushStroke,
  DocumentQuad,
  OcrWordBox,
  PdfAnnotation,
  Point2D,
  PreprocessOptions,
} from '../types/ocr';
import { meshToPhoto, photoToMesh } from './flattenPage';
import { isFullQuad, solveInverseHomography } from './perspectiveCorrection';

/**
 * Annotations and OCR words are stored in 0..1 coordinates of the cropped page. These helpers move
 * them along when the page is rotated or cropped again, so a signature or a privacy block always
 * stays on the same spot of the paper.
 */
type Frame = Pick<PreprocessOptions, 'rotation' | 'quad' | 'mesh' | 'untidied'>;
type Matrix = number[];

const UNIT: Matrix = [1, 0, 0, 0, 1, 0, 0, 0, 1];

function apply(m: Matrix, p: Point2D): Point2D {
  const d = m[6] * p.x + m[7] * p.y + m[8];
  return {
    x: (m[0] * p.x + m[1] * p.y + m[2]) / d,
    y: (m[3] * p.x + m[4] * p.y + m[5]) / d,
  };
}

function invert(m: Matrix): Matrix {
  const [a, b, c, d, e, f, g, h, i] = m;
  return [
    e * i - f * h,
    c * h - b * i,
    b * f - c * e,
    f * g - d * i,
    a * i - c * g,
    c * d - a * f,
    d * h - e * g,
    b * g - a * h,
    a * e - b * d,
  ];
}

const cropMatrix = (quad: DocumentQuad | null): Matrix =>
  !quad || isFullQuad(quad) ? UNIT : solveInverseHomography(quad, 1, 1);

const rotateClockwise = (p: Point2D): Point2D => ({ x: 1 - p.y, y: p.x });

/** Turns crop corners a quarter turn clockwise, together with the photo. */
export function rotateQuadClockwise(quad: DocumentQuad): DocumentQuad {
  const [tl, tr, br, bl] = quad.map(rotateClockwise);
  return [bl, tl, tr, br];
}

function boundingBox(points: Point2D[]) {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

const corners = (x: number, y: number, width: number, height: number): Point2D[] => [
  { x, y },
  { x: x + width, y },
  { x: x + width, y: y + height },
  { x, y: y + height },
];

/** Finds where a spot of the page lies after the page was rotated or cropped again */
function pageMover(from: Frame, to: Frame): (p: Point2D) => Point2D {
  const fromMesh = from.untidied ? null : from.mesh;
  const toMesh = to.untidied ? null : to.mesh;
  const toPhoto = cropMatrix(from.quad);
  const toPage = invert(cropMatrix(to.quad));
  const quarterTurns = (((to.rotation - from.rotation) / 90) % 4 + 4) % 4;

  return (p) => {
    let q = fromMesh ? meshToPhoto(fromMesh, p) : apply(toPhoto, p);
    for (let i = 0; i < quarterTurns; i++) q = rotateClockwise(q);
    return toMesh ? photoToMesh(toMesh, q) : apply(toPage, q);
  };
}

/** Brush strokes keep their spot on the paper, and their width grows and shrinks with it */
export function moveBrushStrokes(strokes: BrushStroke[], from: Frame, to: Frame): BrushStroke[] {
  const move = pageMover(from, to);
  const step = 0.01;
  return strokes.map(({ radius, points }) => {
    const middle = points[Math.floor(points.length / 2)];
    const at = move(middle);
    const right = move({ x: middle.x + step, y: middle.y });
    const below = move({ x: middle.x, y: middle.y + step });
    // How much larger the same piece of paper is on the new page
    const growth = Math.abs((right.x - at.x) * (below.y - at.y) - (right.y - at.y) * (below.x - at.x)) / step ** 2;
    return { radius: radius * Math.sqrt(growth), points: points.map(move) };
  });
}

export function movePageContent(
  content: { annotations: PdfAnnotation[]; ocrWords?: OcrWordBox[] },
  from: Frame,
  to: Frame,
): { annotations: PdfAnnotation[]; ocrWords?: OcrWordBox[] } {
  const move = pageMover(from, to);

  return {
    annotations: content.annotations.map((ann) => {
      if (ann.type === 'draw') return { ...ann, points: ann.points?.map(move) };
      const box = boundingBox(corners(ann.x, ann.y, ann.width, ann.height).map(move));
      // Typed text stays upright and keeps its size
      return ann.type === 'text' ? { ...ann, x: box.x, y: box.y } : { ...ann, ...box };
    }),
    ocrWords: content.ocrWords?.map((word) => {
      const box = boundingBox(
        corners(word.x0, word.y0, word.x1 - word.x0, word.y1 - word.y0).map(move),
      );
      return { ...word, x0: box.x, y0: box.y, x1: box.x + box.width, y1: box.y + box.height };
    }),
  };
}
