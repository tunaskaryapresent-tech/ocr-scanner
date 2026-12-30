import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, X, ZoomIn, ZoomOut } from 'lucide-react';
import { fontFamily, loadPageFonts } from '../engine/pageFonts';
import type { PrintedPage, StructuredOcrDocument } from '../types/ocr';
import { drawPage, textAt, withTextAt, type TextKey } from '../utils/pageDrawing';

interface OcrPageViewProps {
  doc: StructuredOcrDocument & { page: PrintedPage };
  onChangeDoc: (doc: StructuredOcrDocument) => void;
}

const MM_PER_PT = 25.4 / 72;

const isSame = (a: TextKey | null, b: TextKey) => a !== null && a.block === b.block && a.row === b.row && a.col === b.col;

/** The page as Word, Excel and PDF will show it. A tap on a text opens it for correction. */
export function OcrPageView({ doc, onChangeDoc }: OcrPageViewProps) {
  const [areFontsReady, setAreFontsReady] = useState(false);
  const [selected, setSelected] = useState<TextKey | null>(null);
  const [draft, setDraft] = useState('');
  const [isLarge, setIsLarge] = useState(false);
  const editorRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    let isGone = false;
    void loadPageFonts().then(() => {
      if (!isGone) setAreFontsReady(true);
    });
    return () => {
      isGone = true;
    };
  }, []);

  const drawing = useMemo(() => (areFontsReady ? drawPage(doc) : null), [areFontsReady, doc]);
  const pictures = useMemo(
    () =>
      doc.page.pictures.map((p) => ({
        ...p,
        url: URL.createObjectURL(new Blob([p.png as BlobPart], { type: 'image/png' })),
      })),
    [doc.page.pictures],
  );
  useEffect(() => () => pictures.forEach((p) => URL.revokeObjectURL(p.url)), [pictures]);

  const select = (key: TextKey) => {
    setSelected(key);
    setDraft(textAt(doc, key));
    window.setTimeout(() => editorRef.current?.focus(), 0);
  };
  const save = () => {
    if (selected && draft.trim() && draft !== textAt(doc, selected)) onChangeDoc(withTextAt(doc, selected, draft));
    setSelected(null);
  };

  const { widthMm, heightMm } = doc.page;
  return (
    <div className="kd-ocr-result">
      <div className="kd-ocr-paper-scroll">
        <svg
          className="kd-ocr-paper"
          viewBox={`0 0 ${widthMm} ${heightMm}`}
          style={{ width: isLarge ? '220%' : undefined, aspectRatio: `${widthMm} / ${heightMm}` }}
          role="group"
          aria-label="Pratinjau hasil"
        >
          {drawing && (
            <>
              {drawing.fills.map((f, i) => (
                <rect key={`f${i}`} x={f.x} y={f.y} width={f.width} height={f.height} fill={f.color} />
              ))}
              {pictures.map((p) => (
                <image key={p.url} href={p.url} x={p.x} y={p.y} width={p.width} height={p.height} preserveAspectRatio="none" />
              ))}
              {drawing.lines.map((l, i) => (
                <line key={`l${i}`} x1={l.x0} y1={l.y0} x2={l.x1} y2={l.y1} stroke={l.color} strokeWidth={l.thickness} />
              ))}
              {drawing.texts.map((t, i) =>
                t.isUnsure ? (
                  <rect
                    key={`u${i}`}
                    className="kd-ocr-unsure"
                    x={t.x - 0.4}
                    y={t.baseline - t.sizePt * MM_PER_PT * 0.85}
                    width={t.width + 0.8}
                    height={t.sizePt * MM_PER_PT * 1.12}
                    rx={0.5}
                  />
                ) : null,
              )}
              {drawing.texts.map((t, i) => (
                <text
                  key={`t${i}`}
                  x={t.x}
                  y={t.baseline}
                  fontFamily={fontFamily(t.font)}
                  fontSize={t.sizePt * MM_PER_PT}
                  fontWeight={t.bold ? 700 : 400}
                  fontStyle={t.italic ? 'italic' : undefined}
                  fill={t.color}
                  textLength={t.text.length > 1 ? t.width : undefined}
                  lengthAdjust="spacingAndGlyphs"
                >
                  {t.text}
                </text>
              ))}
              {drawing.areas.map((a) => (
                <rect
                  key={`a${a.key.block}-${a.key.row}-${a.key.col}`}
                  className={`kd-ocr-area${isSame(selected, a.key) ? ' active' : ''}`}
                  x={a.x - 1}
                  y={a.y - 1}
                  width={a.width + 2}
                  height={a.height + 2}
                  rx={0.8}
                  role="button"
                  tabIndex={0}
                  aria-label={`Perbaiki: ${textAt(doc, a.key).slice(0, 80)}`}
                  onClick={() => select(a.key)}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter' && e.key !== ' ') return;
                    e.preventDefault();
                    select(a.key);
                  }}
                />
              ))}
            </>
          )}
        </svg>
      </div>

      {selected ? (
        <div className="kd-ocr-edit">
          <textarea
            ref={editorRef}
            value={draft}
            rows={Math.min(4, Math.max(1, Math.ceil(draft.length / 45)))}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                setSelected(null);
              } else if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                save();
              }
            }}
            aria-label="Perbaiki teks"
          />
          <button type="button" className="cs-btn cs-btn-ghost cs-btn-sm" onClick={() => setSelected(null)} aria-label="Batal">
            <X size={16} />
          </button>
          <button type="button" className="cs-btn cs-btn-primary cs-btn-sm" onClick={save} disabled={!draft.trim()}>
            <Check size={16} />
            <span>Simpan</span>
          </button>
        </div>
      ) : (
        <div className="kd-ocr-paper-bar">
          <span>Ketuk tulisan untuk memperbaikinya</span>
          <button type="button" className="cs-btn cs-btn-ghost cs-btn-sm" onClick={() => setIsLarge((v) => !v)}>
            {isLarge ? <ZoomOut size={15} /> : <ZoomIn size={15} />}
            <span>{isLarge ? 'Perkecil' : 'Perbesar'}</span>
          </button>
        </div>
      )}
    </div>
  );
}
