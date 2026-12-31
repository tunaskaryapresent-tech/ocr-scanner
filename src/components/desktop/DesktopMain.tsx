import { useState } from 'react';
import type { ReactNode } from 'react';
import {
  AlertTriangle,
  FileInput,
  FolderOpen,
  Gift,
  House,
  LayoutDashboard,
  LayoutGrid,
  MonitorSmartphone,
  ScanLine,
  Search,
  Settings,
  ShieldCheck,
  X,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import type { ScanHistoryItem } from '../../types/ocr';
import type { DocumentSummary } from '../../utils/documentLibrary';
import { formatPlanLabel, type LicenseStatus, type MonthlyUsage } from '../../utils/licenseManager';
import { BrandLogo } from '../BrandLogo';
import { FolderChips } from '../FolderChips';
import { InfoBanner } from '../InfoBanner';
import { ProReminderBanner } from '../ProReminderBanner';
import { DesktopFrame, useFilePicker } from './DesktopFrame';
import type { Menu } from './DesktopMenu';
import { TASK_GROUPS, startTasks, type DesktopTask, type DesktopTaskActions } from './desktopTasks';
import { DocumentTable, type DocumentTableProps } from './DocumentTable';
import { ScanSourceView, SourceCards, type ScanSource } from './ScanSourceView';

export type DesktopTab = 'home' | 'scan' | 'files' | 'tools' | 'settings';

interface DesktopMainProps extends DesktopTaskActions {
  tab: DesktopTab;
  onTabChange: (tab: DesktopTab) => void;
  scanSource: ScanSource;
  license: LicenseStatus;
  usage: MonthlyUsage;
  documents: DocumentSummary[];
  history: ScanHistoryItem[];
  /** Folder of each document that is in one */
  folderById: Map<string, string>;
  openDocumentId: string | null;
  /** Title of the open document, if there is one */
  openDocTitle: string | null;
  /** Menu shared with the editor */
  helpMenu: Menu;
  error: string | null;
  settings: ReactNode;
  onDismissError: () => void;
  onChooseScanSource: (source: ScanSource) => void;
  onOpenCamera: (batchMode: boolean) => void;
  onOpenFiles: (files: File[]) => void;
  onScanned: (files: File[], addToOpenDocument: boolean) => void;
  onScanningChange: (isScanning: boolean) => void;
  onOpenDocument: (id: string) => void;
  onSendDocument: (id: string) => void;
  onFileDocument: (id: string) => void;
  onDeleteDocument: (id: string) => void;
  onSelectHistory: (item: ScanHistoryItem) => void;
  onDeleteHistory: (id: string) => void;
  onOpenDeviceLink: () => void;
  onOpenInvite: () => void;
  onOpenUpgradeModal: () => void;
  /** Only for admins */
  onOpenAdmin?: () => void;
  /** Proofs of transfer an admin still has to check */
  transfersWaiting: number;
  onNotify: (message: string) => void;
}

const RECENT_COUNT = 6;

const NAV: { id: DesktopTab; label: string; icon: LucideIcon }[] = [
  { id: 'home', label: 'Mulai', icon: House },
  { id: 'scan', label: 'Scan', icon: ScanLine },
  { id: 'files', label: 'Dokumen', icon: FolderOpen },
  { id: 'tools', label: 'Alat PDF', icon: LayoutGrid },
  { id: 'settings', label: 'Pengaturan', icon: Settings },
];

/** Start screen, scan screen, documents and tools of KlikDo for Windows */
export function DesktopMain(props: DesktopMainProps) {
  const { tab, license, usage, documents, history, openDocumentId, openDocTitle } = props;
  const [query, setQuery] = useState('');
  const [chosenFolder, setFolder] = useState<string | null>(null);
  // The last document may have left the folder
  const folder = [...props.folderById.values()].includes(chosenFolder ?? '') ? chosenFolder : null;
  const [isScanning, setIsScanning] = useState(false);
  const [fileField, openFilePicker] = useFilePicker(props.onOpenFiles);

  // Leaving the scan screen would lose the pages that are still coming
  const goTo = (next: DesktopTab) => {
    if (isScanning) props.onNotify('Mesin masih memindai. Tunggu selesai atau tekan Hentikan.');
    else props.onTabChange(next);
  };

  const orphanHistory = history.filter(
    (item) => !item.documentId || !documents.some((d) => d.id === item.documentId),
  );

  const table: Omit<DocumentTableProps, 'documents' | 'emptyText'> = {
    folderById: props.folderById,
    openDocumentId,
    onOpenDocument: props.onOpenDocument,
    onSendDocument: props.onSendDocument,
    onFileDocument: props.onFileDocument,
    onDeleteDocument: props.onDeleteDocument,
    onSelectHistory: props.onSelectHistory,
    onDeleteHistory: props.onDeleteHistory,
  };

  const taskEntry = (task: DesktopTask) => ({ label: task.label, onSelect: () => task.run(props) });
  const menus: Menu[] = [
    {
      label: 'File',
      entries: [
        { label: 'Scan baru', shortcut: 'Ctrl+N', disabled: isScanning, onSelect: () => goTo('scan') },
        {
          label: 'Buka PDF atau gambar...',
          shortcut: 'Ctrl+O',
          disabled: isScanning,
          onSelect: openFilePicker,
        },
        null,
        { label: 'Dokumen saya', onSelect: () => goTo('files') },
        { label: 'Kirim ke perangkat lain...', onSelect: props.onOpenDeviceLink },
        null,
        { label: 'Pengaturan', onSelect: () => goTo('settings') },
      ],
    },
    {
      label: 'Alat',
      entries: TASK_GROUPS.flatMap((group, i) => [
        ...(i > 0 ? [null] : []),
        ...group.tasks.map(taskEntry),
      ]),
    },
    props.helpMenu,
  ];

  const q = query.trim().toLowerCase();
  const matches = (name: string, text: string) =>
    !q || name.toLowerCase().includes(q) || text.toLowerCase().includes(q);

  return (
    <DesktopFrame
      menus={menus}
      dropLabel="Lepas untuk membuka di KlikDo"
      onDropFiles={(files) => {
        if (isScanning) goTo('home');
        else props.onOpenFiles(files);
      }}
      status={
        <>
          <span>{documents.length} dokumen di komputer ini</span>
          <span>
            {license.isPro
              ? `KlikDo ${formatPlanLabel(license)}`
              : `Gratis, ${usage.count} dari ${usage.limit} dokumen bulan ini`}
          </span>
        </>
      }
    >
      {fileField}
      <div className="kw-body">
        <aside className="kw-rail">
          <div className="kw-brand">
            <BrandLogo size={28} />
            <div className="kd-wordmark-text">
              Klik<strong>Do</strong>
            </div>
          </div>
          <nav aria-label="Navigasi utama">
            {NAV.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                className={`kw-rail-item ${tab === id ? 'active' : ''}`}
                aria-current={tab === id ? 'page' : undefined}
                onClick={() => goTo(id)}
              >
                <Icon size={18} />
                <span>{label}</span>
              </button>
            ))}
            <hr />
            <button type="button" className="kw-rail-item" onClick={props.onOpenDeviceLink}>
              <MonitorSmartphone size={18} />
              <span>Kirim ke Perangkat</span>
            </button>
            <button type="button" className="kw-rail-item" onClick={props.onOpenInvite}>
              <Gift size={18} />
              <span>Ajak Teman</span>
            </button>
            {props.onOpenAdmin && (
              <button
                type="button"
                className="kw-rail-item"
                disabled={isScanning}
                onClick={props.onOpenAdmin}
              >
                <LayoutDashboard size={18} />
                <span>Portal Admin{props.transfersWaiting > 0 && ` (${props.transfersWaiting})`}</span>
              </button>
            )}
          </nav>
          <button type="button" className="kw-plan" onClick={props.onOpenUpgradeModal}>
            {license.isPro ? <ShieldCheck size={18} /> : <Zap size={18} />}
            <span>
              <strong>{license.isPro ? formatPlanLabel(license) : 'Upgrade ke Pro'}</strong>
              <small>
                {license.isPro ? 'Aktif, tanpa batas' : `Gratis ${usage.count}/${usage.limit} dokumen`}
              </small>
            </span>
          </button>
        </aside>

        <main className="kw-main">
          {props.error && (
            <div className="kd-error-banner" role="alert">
              <AlertTriangle size={16} />
              <span>{props.error}</span>
              <button type="button" onClick={props.onDismissError} aria-label="Tutup pesan">
                ×
              </button>
            </div>
          )}

          {tab === 'home' && (
            <div className="kw-page">
              <h1>Mulai scan</h1>
              <SourceCards
                chosen={null}
                hasMachinePlan={license.machineScan}
                onChoose={props.onChooseScanSource}
              />

              <div className="kw-news">
                <ProReminderBanner license={license} onRenew={props.onOpenUpgradeModal} />
                {/* Its Windows news is for people who do not have this app yet */}
                <InfoBanner canInstallWindowsApp={false} onOpen={props.onOpenInvite} />
              </div>

              <div className="kw-section-head">
                <h2>Buka dan konversi</h2>
                <button type="button" className="kw-link" onClick={() => goTo('tools')}>
                  Semua alat
                </button>
              </div>
              <div className="kw-tasks">
                <button type="button" className="kw-task" onClick={openFilePicker}>
                  <FileInput size={21} />
                  <span>
                    <strong>Buka PDF atau gambar</strong>
                    <small>Edit, kenali teks, dan simpan</small>
                  </span>
                </button>
                {startTasks.map((task) => (
                  <TaskButton key={task.id} task={task} isPro={license.isPro} actions={props} />
                ))}
              </div>

              <div className="kw-section-head">
                <h2>Dokumen terakhir</h2>
                {documents.length > RECENT_COUNT && (
                  <button type="button" className="kw-link" onClick={() => goTo('files')}>
                    Lihat semua ({documents.length})
                  </button>
                )}
              </div>
              <DocumentTable
                {...table}
                documents={documents.slice(0, RECENT_COUNT)}
                emptyText="Dokumen yang Anda scan atau buka akan tersimpan di sini."
              />
            </div>
          )}

          {tab === 'scan' && (
            <ScanSourceView
              source={props.scanSource}
              hasMachinePlan={license.machineScan}
              openDocTitle={openDocTitle}
              onChooseSource={props.onChooseScanSource}
              onOpenCamera={props.onOpenCamera}
              onScanned={props.onScanned}
              onScanningChange={(next) => {
                setIsScanning(next);
                props.onScanningChange(next);
              }}
              onNotify={props.onNotify}
            />
          )}

          {tab === 'files' && (
            <div className="kw-page">
              <div className="kw-section-head first">
                <h1>Dokumen</h1>
                <div className="kw-search">
                  <Search size={16} />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Cari nama atau isi teks"
                    aria-label="Cari dokumen"
                  />
                  {query && (
                    <button type="button" onClick={() => setQuery('')} aria-label="Kosongkan pencarian">
                      <X size={15} />
                    </button>
                  )}
                </div>
              </div>
              <div className="kw-folders">
                <FolderChips folderById={props.folderById} selected={folder} onSelect={setFolder} />
              </div>
              <DocumentTable
                {...table}
                documents={documents.filter(
                  (d) =>
                    (!folder || props.folderById.get(d.id) === folder) && matches(d.title, d.text),
                )}
                history={
                  folder ? [] : orphanHistory.filter((h) => matches(h.fileName, h.text))
                }
                emptyText={
                  q ? 'Tidak ada dokumen yang cocok.' : 'Dokumen yang Anda scan atau buka akan tersimpan di sini.'
                }
              />
            </div>
          )}

          {tab === 'tools' && (
            <div className="kw-page">
              <h1>Alat PDF</h1>
              {TASK_GROUPS.map((group) => (
                <section key={group.title}>
                  <div className="kw-section-head">
                    <h2>{group.title}</h2>
                  </div>
                  <div className="kw-tasks">
                    {group.tasks.map((task) => (
                      <TaskButton key={task.id} task={task} isPro={license.isPro} actions={props} />
                    ))}
                  </div>
                </section>
              ))}
            </div>
          )}

          {tab === 'settings' && <div className="kw-page kw-settings">{props.settings}</div>}
        </main>
      </div>
    </DesktopFrame>
  );
}

interface TaskButtonProps {
  task: DesktopTask;
  isPro: boolean;
  actions: DesktopTaskActions;
}

function TaskButton({ task, isPro, actions }: TaskButtonProps) {
  const Icon = task.icon;
  return (
    <button type="button" className="kw-task" onClick={() => task.run(actions)}>
      <Icon size={21} />
      <span>
        <strong>
          {task.label}
          {task.isPro && !isPro && <em className="kd-pro-pill">PRO</em>}
        </strong>
        <small>{task.detail}</small>
      </span>
    </button>
  );
}
