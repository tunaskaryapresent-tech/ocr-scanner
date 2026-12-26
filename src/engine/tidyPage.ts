import { FULL_QUAD, type PageCover, type PageMesh, type PreprocessOptions } from '../types/ocr';
import { COVER_MODEL, findPageCover, removeCover } from './coverRemoval';
import { FLAT_MODEL, findPageMesh, warpMeshCanvas } from './flattenPage';
import { downloadModel } from './onDeviceModel';
import { isCardShaped } from './scannerFilters';
import { measureLevelness } from './straightenPage';
import { isFullQuad, renderRotatedCanvas, warpPerspectiveCanvas } from './perspectiveCorrection';
import type { PhotoSource } from './canvas';

export interface TidyResult {
  mesh: PageMesh | null;
  cover: PageCover | null;
}

/** Large enough for the networks, small enough to be quick */
const WORK_SIZE = 1400;

/**
 * Finds what is needed to turn a cropped photo into a clean, flat page: how the sheet is bent, and which parts
 * are hidden by hands or objects.
 */
export async function findTidy(
  img: PhotoSource,
  { rotation, quad }: Pick<PreprocessOptions, 'rotation' | 'quad'>,
): Promise<TidyResult> {
  const photo = renderRotatedCanvas(img, rotation, WORK_SIZE);
  photo.getContext('2d')?.resetTransform();
  const cropped = quad && !isFullQuad(quad) ? warpPerspectiveCanvas(photo, quad) : photo;
  // An upright page of that shape is more likely F4 or folio paper
  const isCard = cropped.width > cropped.height && isCardShaped(cropped.width, cropped.height);
  const bent = isCard ? null : await findPageMesh(photo, quad ?? FULL_QUAD);
  let mesh = bent?.mesh ?? null;
  let page = cropped;
  if (bent && mesh) {
    const flat = warpMeshCanvas(photo, mesh);
    const before = measureLevelness(cropped);
    const after = measureLevelness(flat);
    // On a page that is nearly flat, the lines of text must come out straighter than they were. The more a page
    // is bent, the more its shape says, and the less it matters that letters were level by chance.
    if (before !== null && after !== null && after < before * (1 - (bent.bend - 0.006) * 20)) mesh = null;
    else page = flat;
  }
  const cover = await findPageCover(page);
  return { mesh, cover };
}

const ids = new WeakMap<object, number>();
let lastId = 0;
function idOf(value: object | null | undefined): number {
  if (!value) return 0;
  let id = ids.get(value);
  if (!id) {
    id = ++lastId;
    ids.set(value, id);
  }
  return id;
}

type TidyOptions = Pick<PreprocessOptions, 'mesh' | 'cover' | 'untidied'>;

/** Differs whenever the flattening or cleaning of a page does, for caches of rendered pages */
export function tidyKey({ mesh, cover, untidied }: TidyOptions): string {
  return untidied ? 'as-is' : `${idOf(mesh)}/${idOf(cover)}`;
}

export const isTidied = ({ mesh, cover, untidied }: TidyOptions): boolean =>
  !untidied && Boolean(mesh || cover);

/** Draws the cropped page, flattened and cleaned */
export function renderTidyPage(
  img: PhotoSource,
  { rotation, quad, mesh, cover }: Pick<PreprocessOptions, 'rotation' | 'quad' | 'mesh' | 'cover'>,
  maxDimension?: number,
): HTMLCanvasElement {
  const photo = renderRotatedCanvas(img, rotation, maxDimension);
  photo.getContext('2d')?.resetTransform();
  const page = mesh
    ? warpMeshCanvas(photo, mesh)
    : quad && !isFullQuad(quad)
      ? warpPerspectiveCanvas(photo, quad)
      : photo;
  return cover ? removeCover(page, cover) : page;
}

/** Fetches the models in the background, so that the first photo does not have to wait for them */
export function downloadTidyModels(): Promise<unknown> {
  return Promise.all([downloadModel(COVER_MODEL), downloadModel(FLAT_MODEL)]);
}
