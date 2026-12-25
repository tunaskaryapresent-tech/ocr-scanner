import { X } from 'lucide-react';
import { LEGAL_META, LegalText, type LegalKind } from './LegalText';

export type LegalDocKind = LegalKind | null;

interface LegalHelpModalProps {
  kind: LegalDocKind;
  onClose: () => void;
}

export function LegalHelpModal({ kind, onClose }: LegalHelpModalProps) {
  if (!kind) return null;

  const meta = LEGAL_META[kind];

  const Icon = meta.icon;

  return (
    <div className="cs-sheet-backdrop" role="dialog" aria-modal="true" aria-label={meta.title}>
      <div className="cs-sheet kd-pro-modal">
        <div className="cs-sheet-handle" aria-hidden="true" />

        <div className="kd-pro-modal-top">
          <div className="kd-pro-modal-title">
            <span className="kd-pro-icon-badge">
              <Icon size={19} />
            </span>
            <div>
              <h3>{meta.title}</h3>
              <p>{meta.subtitle}</p>
            </div>
          </div>
          <button type="button" className="cs-icon-btn" onClick={onClose} aria-label="Tutup">
            <X size={18} />
          </button>
        </div>

        <LegalText kind={kind} />

        <button type="button" className="kd-save-primary-btn" onClick={onClose}>
          Mengerti
        </button>
      </div>
    </div>
  );
}
