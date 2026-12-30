import { Folder } from 'lucide-react';

interface FolderChipsProps {
  /** Folder of each document, by document id; documents in no folder are left out */
  folderById: Map<string, string>;
  /** The folder being shown, or null for all documents */
  selected: string | null;
  onSelect: (folder: string | null) => void;
}

/** The folders in use with their number of documents; tapping the open one shows everything again */
export function FolderChips({ folderById, selected, onSelect }: FolderChipsProps) {
  const counts = new Map<string, number>();
  folderById.forEach((folder) => counts.set(folder, (counts.get(folder) ?? 0) + 1));
  if (counts.size === 0) return null;
  return (
    <div className="kd-folder-row" role="group" aria-label="Folder">
      {[...counts.keys()]
        .sort((a, b) => a.localeCompare(b, 'id'))
        .map((folder) => (
          <button
            key={folder}
            type="button"
            className={`kd-folder-chip ${selected === folder ? 'active' : ''}`}
            aria-pressed={selected === folder}
            onClick={() => onSelect(selected === folder ? null : folder)}
          >
            <Folder size={15} />
            <span>{folder}</span>
            <small>{counts.get(folder)}</small>
          </button>
        ))}
    </div>
  );
}
