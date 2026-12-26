import { useRef, useState } from 'react';
import type { DragEvent, ReactNode } from 'react';
import { FileInput } from 'lucide-react';
import { MenuBar, type Menu } from './DesktopMenu';

interface DesktopFrameProps {
  menus: Menu[];
  /** Middle and right end of the menu bar */
  title?: ReactNode;
  corner?: ReactNode;
  status: ReactNode;
  dropLabel: string;
  onDropFiles: (files: File[]) => void;
  children: ReactNode;
}

/** Window frame of KlikDo for Windows: menu bar, content, status bar, and files dropped from Explorer */
export function DesktopFrame({
  menus,
  title,
  corner,
  status,
  dropLabel,
  onDropFiles,
  children,
}: DesktopFrameProps) {
  const [isDragging, setIsDragging] = useState(false);
  const hasFiles = (e: DragEvent) => e.dataTransfer.types.includes('Files');

  return (
    <div
      className="kw-app"
      onDragOver={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setIsDragging(false);
      }}
      onDrop={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        setIsDragging(false);
        onDropFiles(Array.from(e.dataTransfer.files));
      }}
    >
      <header className="kw-menubar">
        <MenuBar menus={menus} />
        <div className="kw-menubar-title">{title}</div>
        <div className="kw-menubar-corner">{corner}</div>
      </header>
      {children}
      <footer className="kw-statusbar">{status}</footer>
      {isDragging && (
        <div className="kw-drop" aria-hidden="true">
          <FileInput size={34} />
          <strong>{dropLabel}</strong>
        </div>
      )}
    </div>
  );
}

/** A hidden file field for PDF files and pictures, and the function that opens it */
export function useFilePicker(onFiles: (files: File[]) => void): [ReactNode, () => void] {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const field = (
    <input
      ref={inputRef}
      type="file"
      accept="image/*,application/pdf,.pdf"
      multiple
      className="sr-only"
      tabIndex={-1}
      aria-label="Buka PDF atau gambar"
      onChange={(e) => {
        const files = Array.from(e.target.files ?? []);
        e.target.value = '';
        if (files.length > 0) onFiles(files);
      }}
    />
  );
  return [field, () => inputRef.current?.click()];
}
