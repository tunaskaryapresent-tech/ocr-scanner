import type {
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

export function movePageContent(
  content: { annotations: PdfAnnotation[]; ocrWords?: OcrWordBox[] },
  from: Frame,
  to: Frame,
): { annotations: PdfAnnotation[]; ocrWords?: OcrWordBox[] } {
  const fromMesh = from.untidied ? null : from.mesh;
  const toMesh = to.untidied ? null : to.mesh;
  const toPhoto = cropMatrix(from.quad);
  const toPage = invert(cropMatrix(to.quad));
  const quarterTurns = (((to.rotation - from.rotation) / 90) % 4 + 4) % 4;

  const move = (p: Point2D): Point2D => {
    let q = fromMesh ? meshToPhoto(fromMesh, p) : apply(toPhoto, p);
    for (let i = 0; i < quarterTurns; i++) q = rotateClockwise(q);
    return toMesh ? photoToMesh(toMesh, q) : apply(toPage, q);
  };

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
