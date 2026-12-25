import { useEffect } from 'react';
import { BrandLogo } from './BrandLogo';
import { LEGAL_META, LEGAL_PATHS, LegalText } from './LegalText';

type PublicLegalKind = keyof typeof LEGAL_PATHS;

export function legalKindFromPath(path: string): PublicLegalKind | null {
  const clean = path.toLowerCase().replace(/\/+$/, '');
  if (clean === LEGAL_PATHS.privacy) return 'privacy';
  if (clean === LEGAL_PATHS.terms) return 'terms';
  return null;
}

/** Public page with its own address, readable without opening the app or signing in */
export function LegalPage({ kind }: { kind: PublicLegalKind }) {
  const meta = LEGAL_META[kind];
  const other = kind === 'privacy' ? 'terms' : 'privacy';

  useEffect(() => {
    document.title = `${meta.title} | KlikDo`;
  }, [meta.title]);

  return (
    <main className="kd-legal-page">
      <a href="/" className="kd-legal-page-home">
        <BrandLogo size={36} />
        <span>KlikDo</span>
      </a>
      <h1>{meta.title}</h1>
      <p className="kd-legal-page-subtitle">{meta.subtitle}</p>
      <LegalText kind={kind} />
      <nav className="kd-legal-page-links" aria-label="Tautan lain">
        <a href={LEGAL_PATHS[other]}>{LEGAL_META[other].title}</a>
        <a href="/">Buka KlikDo</a>
      </nav>
    </main>
  );
}
