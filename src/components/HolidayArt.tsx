import type { ReactNode } from 'react';
import type { HolidayArtKind } from '../utils/holidays';

const GOLD = '#fbbf24';
const WHITE = '#ffffff';

const star = (x: number, y: number, r: number, fill = GOLD) => (
  <path
    key={`${x}-${y}`}
    d={`M${x} ${y - r}l${r * 0.28} ${r * 0.72}l${r * 0.72} ${r * 0.28}l${-r * 0.72} ${r * 0.28}l${-r * 0.28} ${r * 0.72}l${-r * 0.28} ${-r * 0.72}l${-r * 0.72} ${-r * 0.28}l${r * 0.72} ${-r * 0.28}z`}
    fill={fill}
  />
);

const burst = (x: number, y: number, r: number, color: string) => (
  <g key={`${x}-${y}`} stroke={color} strokeWidth="3" strokeLinecap="round">
    {Array.from({ length: 12 }, (_, i) => {
      const a = (i * Math.PI) / 6;
      const [c, s] = [Math.cos(a), Math.sin(a)];
      const end = i % 2 ? r * 0.72 : r;
      return <line key={i} x1={x + c * r * 0.32} y1={y + s * r * 0.32} x2={x + c * end} y2={y + s * end} />;
    })}
  </g>
);

const moon = (x: number, y: number, r: number) => (
  <path
    d={`M${x + r * 0.45} ${y - r * 0.9}A${r} ${r} 0 1 0 ${x + r * 0.45} ${y + r * 0.9}A${r * 0.78} ${r * 0.78} 0 1 1 ${x + r * 0.45} ${y - r * 0.9}z`}
    fill={GOLD}
  />
);

const lantern = (x: number, top: number, s: number) => (
  <g key={x} transform={`translate(${x} ${top}) scale(${s})`}>
    <line x1="0" y1={-top / s} x2="0" y2="0" stroke={GOLD} strokeWidth="2" />
    <rect x="-12" y="0" width="24" height="7" rx="2" fill={GOLD} />
    <ellipse cx="0" cy="30" rx="31" ry="25" fill="#ef4444" />
    <path d="M-12 8q-10 22 0 44M12 8q10 22 0 44M0 6v48" stroke="#fca5a5" strokeWidth="2" fill="none" />
    <rect x="-12" y="53" width="24" height="7" rx="2" fill={GOLD} />
    <path d="M-6 60v16M0 60v21M6 60v16" stroke={GOLD} strokeWidth="2.5" strokeLinecap="round" />
  </g>
);

const ketupat = (x: number, y: number, s: number) => (
  <g key={x} transform={`translate(${x} ${y}) scale(${s})`}>
    <line x1="0" y1={-y / s} x2="0" y2="-34" stroke="#bbf7d0" strokeWidth="2.5" />
    <path d="M-7 32q-8 14-3 24M7 32q8 14 3 24" stroke="#bbf7d0" strokeWidth="4" fill="none" strokeLinecap="round" />
    <g transform="rotate(45)">
      <rect x="-25" y="-25" width="50" height="50" rx="5" fill="#16a34a" />
      {[0, 1, 2, 3].flatMap((row) =>
        [0, 1, 2, 3].map((col) =>
          (row + col) % 2 ? null : (
            <rect
              key={`${row}${col}`}
              x={-23 + col * 11.75}
              y={-23 + row * 11.75}
              width="10.75"
              height="10.75"
              rx="1.5"
              fill="#bbf7d0"
            />
          ),
        ),
      )}
    </g>
  </g>
);

const petal = (angle: number, fill: string) => (
  <path key={angle} d="M160 122q-19-34 0-68q19 34 0 68z" fill={fill} transform={`rotate(${angle} 160 122)`} />
);

const ART: Record<HolidayArtKind, ReactNode> = {
  fireworks: (
    <>
      {burst(160, 66, 48, GOLD)}
      {burst(64, 58, 30, WHITE)}
      {burst(258, 54, 32, '#bae6fd')}
      {star(108, 112, 9)}
      {star(214, 116, 8, WHITE)}
      {star(24, 112, 6)}
      {star(298, 112, 6)}
    </>
  ),
  lantern: (
    <>
      {lantern(160, 22, 1.15)}
      {lantern(72, 16, 0.85)}
      {lantern(248, 16, 0.85)}
      {star(116, 116, 7)}
      {star(206, 118, 7)}
    </>
  ),
  ketupat: (
    <>
      {ketupat(76, 62, 1)}
      {ketupat(244, 62, 1)}
      {moon(158, 68, 36)}
      {star(182, 62, 14)}
      {star(118, 26, 6, WHITE)}
      {star(206, 118, 6, WHITE)}
    </>
  ),
  crescent: (
    <>
      {moon(150, 70, 46)}
      {star(186, 62, 17)}
      {star(72, 44, 8, WHITE)}
      {star(96, 104, 6)}
      {star(248, 38, 7)}
      {star(228, 104, 9, WHITE)}
    </>
  ),
  night: (
    <>
      <circle cx="160" cy="62" r="32" fill="#e0f2fe" />
      <path d="M0 140V112L52 82l38 24 44-34 58 40 46-26 82 34v20z" fill="#0b2f96" />
      {star(60, 36, 7, WHITE)}
      {star(104, 24, 5, WHITE)}
      {star(236, 32, 7, WHITE)}
      {star(284, 62, 5, WHITE)}
    </>
  ),
  sunrise: (
    <>
      {burst(160, 100, 78, '#fde68a')}
      <circle cx="160" cy="100" r="30" fill={GOLD} />
      <path d="M0 140V116q80-34 160-14t160 4v34z" fill="#0b2f96" />
    </>
  ),
  lotus: (
    <>
      {[-72, 72].map((a) => petal(a, '#f9a8d4'))}
      {[-48, 48].map((a) => petal(a, '#fbcfe8'))}
      {[-24, 24].map((a) => petal(a, '#fce7f3'))}
      {petal(0, WHITE)}
      <ellipse cx="160" cy="126" rx="70" ry="6" fill="#0b2f96" />
      {star(60, 40, 7)}
      {star(260, 40, 7)}
    </>
  ),
  flags: (
    <>
      <path d="M0 16Q160 70 320 16" stroke={WHITE} strokeWidth="2.5" fill="none" />
      {[28, 80, 132, 188, 240, 292].map((x) => {
        const t = x / 320;
        const y = 16 + 108 * t * (1 - t);
        return (
          <g key={x}>
            <path d={`M${x - 19} ${y}h38l-6 22h-26z`} fill="#dc2626" />
            <path d={`M${x - 13} ${y + 22}h26l-13 26z`} fill={WHITE} />
          </g>
        );
      })}
      {star(70, 112, 8)}
      {star(160, 118, 10)}
      {star(250, 112, 8)}
    </>
  ),
  tree: (
    <>
      <rect x="152" y="116" width="16" height="18" fill="#92400e" />
      <path d="M160 24l28 36h-14l26 30h-16l26 30H110l26-30h-16l26-30h-14z" fill="#16a34a" />
      {star(160, 20, 14)}
      <circle cx="150" cy="66" r="4.5" fill={GOLD} />
      <circle cx="172" cy="82" r="4.5" fill="#ef4444" />
      <circle cx="142" cy="104" r="4.5" fill="#ef4444" />
      <circle cx="176" cy="108" r="4.5" fill={GOLD} />
      {star(66, 42, 7, WHITE)}
      {star(92, 96, 6, WHITE)}
      {star(252, 38, 7, WHITE)}
      {star(236, 98, 6, WHITE)}
    </>
  ),
};

export function HolidayArt({ kind }: { kind: HolidayArtKind }) {
  return (
    <svg viewBox="0 0 320 140" fill="none" aria-hidden="true">
      {ART[kind]}
    </svg>
  );
}
