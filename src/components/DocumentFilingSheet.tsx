import { useState } from 'react';
import { Folder, FolderInput, X } from 'lucide-react';
import { AUTOMATIC_FOLDERS } from '../utils/documentKind';

const MAX_FOLDER_LENGTH = 30;

interface DocumentFilingSheetProps {
  title: string;
  /** Empty while the document is in no folder */
  folder: string;
  /** Folders in use now */
  folders: string[];
  onSave: (title: string, folder: string) => void;
  onClose: () => void;
}

/** Changes the name and folder of a stored document */
export function DocumentFilingSheet({ title, folder, folders, onSave, onClose }: DocumentFilingSheetProps) {
  const [name, setName] = useState(title);
  const [chosen, setChosen] = useState(folder);
  const [newFolder, setNewFolder] = useState('');
  const options = [...new Set([...AUTOMATIC_FOLDERS, ...folders])];
  const typed = newFolder.replace(/\s+/g, ' ').trim();
  // "surat" is the same folder as "Surat"
  const wanted = typed
    ? options.find((option) => option.toLowerCase() === typed.toLowerCase()) ?? typed
    : chosen;

  return (
    <div className="cs-sheet-backdrop" role="dialog" aria-modal="true" aria-label="Nama dan folder">
      <form
        className="cs-sheet kd-pro-modal"
        onSubmit={(e) => {
          e.preventDefault();
          onSave(name.trim() || title, wanted);
        }}
      >
        <div className="cs-sheet-handle" aria-hidden="true" />
        <div className="kd-pro-modal-top">
          <div className="kd-pro-modal-title">
            <span className="kd-pro-icon-badge">
              <FolderInput size={19} />
            </span>
            <div>
              <h3>Nama dan folder</h3>
            </div>
          </div>
          <button type="button" className="cs-icon-btn" onClick={onClose} aria-label="Tutup">
            <X size={18} />
          </button>
        </div>

        <label className="kd-filing-field">
          <span>Nama dokumen</span>
          <input type="text" value={name} onChange={(e) => setName(e.target.value)} />
        </label>

        <div className="kd-filing-field" role="group" aria-label="Folder">
          <span>Folder</span>
          <div className="kd-folder-row">
            {['', ...options].map((option) => (
              <button
                key={option}
                type="button"
                className={`kd-folder-chip ${wanted === option ? 'active' : ''}`}
                aria-pressed={wanted === option}
                onClick={() => {
                  setChosen(option);
                  setNewFolder('');
                }}
              >
                {option && <Folder size={15} />}
                <span>{option || 'Tanpa folder'}</span>
              </button>
            ))}
          </div>
        </div>

        <label className="kd-filing-field">
          <span>Atau folder baru</span>
          <input
            type="text"
            value={newFolder}
            maxLength={MAX_FOLDER_LENGTH}
            onChange={(e) => setNewFolder(e.target.value)}
            placeholder="Contoh: Sekolah Anak"
          />
        </label>

        <button type="submit" className="kd-btn kd-btn-primary">
          Simpan
        </button>
      </form>
    </div>
  );
}
