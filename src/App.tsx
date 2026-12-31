import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  Folder,
  Home,
  LayoutDashboard,
  Loader2,
  Settings,
  ShieldCheck,
  Sparkles,
  Zap,
} from 'lucide-react';
import { AdminPortalView } from './components/AdminPortalView';
import { BrandLogo } from './components/BrandLogo';
import { CameraModal } from './components/CameraModal';
import { warmUpCamera } from './engine/cameraStream';
import type { EditorPane } from './components/desktop/DesktopEditor';
import type { DesktopTab } from './components/desktop/DesktopMain';
import type { Menu } from './components/desktop/DesktopMenu';
import type { ScanSource } from './components/desktop/ScanSourceView';
import { DeviceLinkSheet } from './components/DeviceLinkSheet';
import { DocumentFilingSheet } from './components/DocumentFilingSheet';
import { DocumentStudio } from './components/DocumentStudio';
import { FilesView } from './components/FilesView';
import { HomeView } from './components/HomeView';
import { IdCardSheet } from './components/IdCardSheet';
import { InviteSheet } from './components/InviteSheet';
import { MachineScanSheet } from './components/MachineScanSheet';
import { LegalHelpModal, type LegalDocKind } from './components/LegalHelpModal';
import { OcrSheet, type OcrPanelProps } from './components/OcrSheet';
import { PdfConverterSheet } from './components/PdfConverterSheet';
import { ProPopup } from './components/ProPopup';
import { preloadProPromo, ProPromoView } from './components/ProPromoView';
import { ShareSheet } from './components/ShareSheet';
import { SmartPdfToolsModal, type SmartPdfToolType } from './components/SmartPdfToolsModal';
import { FOUND_QUAD_MS, ScanProgressOverlay, type ScanJob } from './components/ScanProgressOverlay';
import { SettingsView, ToolsView } from './components/ToolsAndSettings';
import { UpgradeProModal } from './components/UpgradeProModal';
import { WelcomeView } from './components/WelcomeView';
import {
  FULL_QUAD,
  type BrushStroke,
  type DocumentQuad,
  type DefaultFilter,
  type FilterMode,
  type HandwritingEraserMode,
  type OcrLanguage,
  type OcrProgress,
  type PdfAnnotation,
  type PreprocessOptions,
  type ScanHistoryItem,
  type ScannedPage,
} from './types/ocr';
import {
  chooseBestFilter,
  createThumbnailDataUrl,
  detectDocumentQuadAsync,
  detectFlatScanQuad,
  downloadDocumentDetector,
  eraserStateOf,
  findPageTidy,
  flattenTransparentImage,
  loadImageFromSource,
  prepareEraser,
  prewarmDocumentDetector,
  renderEditorPage,
  renderPageThumbnail,
} from './utils/documentScanner';
import { useBackButton } from './utils/backButton';
import { rotateCoverClockwise } from './engine/coverRemoval';
import { rotateMeshClockwise } from './engine/flattenPage';
import { moveBrushStrokes, movePageContent, rotateQuadClockwise } from './engine/pageGeometry';
import { worksInBackground } from './engine/pageJobRunner';
import type { TidyResult } from './engine/tidyPage';
import { renderPageForOcr } from './utils/pdfBuilder';
import {
  detectDeviceInfo,
  isNotificationsEnabled,
  requestDeviceNotificationPermission,
  sendDeviceNotification,
  setNotificationsEnabled,
  type DeviceInfo,
} from './utils/deviceNotifier';
import {
  fetchMyAccount,
  trackCloudExport,
  type KlikDoAuthUser,
} from './utils/authAndBilling';
import {
  FREE_LICENSE_STATUS,
  buildWhatsAppSupportUrl,
  clearCachedLicense,
  formatPlanLabel,
  getMonthlyUsage,
  getOrCreateDeviceId,
  incrementMonthlyUsage,
  isClonedApp,
  loadCachedLicense,
  saveCachedLicense,
  type LicenseStatus,
  type MonthlyUsage,
  type PlanTier,
} from './utils/licenseManager';
import {
  handleNativeAuthCallback,
  hasStoredSession,
  signInWithGoogle,
  signOutGoogle,
  supabase,
} from './utils/supabaseClient';
import {
  captureInviteLink,
  claimPendingInvite,
  inviteFromAppLink,
  loadPendingInvite,
  rememberInvite,
} from './utils/referral';
import { cancelActiveOcr, cleanOcrText, readPagePreview, runOcrOnCanvas } from './utils/ocrEngine';
import {
  clearDocuments,
  deleteDocument,
  listDocuments,
  openDocument,
  saveDocument,
  updateDocument,
  type DocumentSnapshot,
  type DocumentSummary,
} from './utils/documentLibrary';
import { isProIntroDue, recordLogin, saveProIntroShown } from './utils/banners';
import { recogniseDocument, type DocumentKind } from './utils/documentKind';
import { hasAutomaticName, suggestDocumentName } from './utils/documentName';
import { useDesktopLayout } from './utils/useDesktopLayout';
import { useDeviceLink } from './utils/useDeviceLink';
import { expandPdfFiles, isPdf } from './utils/pdfTools';
import { useDriveBackup } from './utils/useDriveBackup';
import { useScannerFolder } from './utils/useScannerFolder';
import { syncFreeQuota } from './utils/freeQuota';
import { planProReminders } from './utils/proReminder';
import { useTransferAlerts } from './utils/useTransferAlerts';
import { isWindowsApp, sendToWindows, WINDOWS_APP_URL } from './utils/windowsApp';
import { forgetThisComputer } from './utils/windowsDevices';
import {
  loadAutoFiling,
  loadDefaultFilter,
  loadHistory,
  loadOcrLanguage,
  loadTheme,
  loadWelcomeDone,
  saveAutoFiling,
  saveDefaultFilter,
  saveHistory,
  saveOcrLanguage,
  saveTheme,
  saveWelcomeDone,
} from './utils/storage';

// Loaded on first use, so that the QR code library does not slow down the start of the app
const loadQrTools = {
  scan: () => import('./components/QrScannerView'),
  make: () => import('./components/QrMakerSheet'),
};
const loadPassPhoto = () => import('./components/PassPhotoSheet');
const PassPhotoSheet = lazy(() =>
  loadPassPhoto().then((m) => ({ default: m.PassPhotoSheet })),
);
const QrScannerView = lazy(() => loadQrTools.scan().then((m) => ({ default: m.QrScannerView })));
const QrMakerSheet = lazy(() => loadQrTools.make().then((m) => ({ default: m.QrMakerSheet })));

// Only KlikDo for Windows has these, so phones do not download them
const loadDesktop = () => import('./components/desktop');

/** 'scan' exists only in the desktop layout; elsewhere it shows the home tab */
type MainTab = DesktopTab;
type AppScreen = 'main' | 'studio' | 'admin';

function isAdminRoutePath(): boolean {
  if (typeof window === 'undefined') return false;
  const path = window.location.pathname.toLowerCase();
  const params = new URLSearchParams(window.location.search);
  return path === '/admin' || path.startsWith('/admin/') || params.get('admin') === '1';
}

function makeDefaultTitle(prefix = 'KlikDo'): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${prefix}_${pad(now.getDate())}-${pad(now.getMonth() + 1)}-${now.getFullYear()}_${pad(now.getHours())}.${pad(now.getMinutes())}`;
}

/** Shorter breaks, such as picking a photo or signing in with Google, are not a new visit */
const PRO_POPUP_AWAY_MS = 30 * 60 * 1000;

/** Quiet time after a photo before cropping starts where that holds up the screen, and so the next shot */
const SHUTTER_QUIET_MS = 700;

/** Pause before a new document is read in the background to name it */
const FILING_DELAY_MS = 900;
/** Longest side of the page for that, in pixels */
const FILING_PAGE_SIZE = 1800;

/** How long a new photo waits for flattening and cleaning before it opens without them */
const TIDY_WAIT_MS = 9000;

/** Kind of each stored document by its OCR text, so that a long list is not searched on every change */
const kindByDocument = new WeakMap<DocumentSummary, DocumentKind | null>();

function kindOf(doc: DocumentSummary): DocumentKind | null {
  let kind = kindByDocument.get(doc);
  if (kind === undefined) {
    kind = recogniseDocument(doc.text);
    kindByDocument.set(doc, kind);
  }
  return kind;
}

const HIDDEN_TEXT_NOTICE = 'Ada tulisan yang tertutup tangan atau benda. Foto ulang agar lengkap.';

/** The page with other settings; signatures and OCR words stay on the same spot of the paper */
function withOptions(page: ScannedPage, nextOptions: PreprocessOptions): ScannedPage {
  const options = nextOptions.brush
    ? { ...nextOptions, brush: moveBrushStrokes(nextOptions.brush, page.options, nextOptions) }
    : nextOptions;
  return { ...page, ...movePageContent(page, page.options, options), options };
}

function makeDocumentId(): string {
  return `doc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export default function App() {
  const [showSplash, setShowSplash] = useState(true);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => loadTheme());
  const [activeTab, setActiveTab] = useState<MainTab>('home');
  const [screen, setScreen] = useState<AppScreen>(() => (isAdminRoutePath() ? 'admin' : 'main'));

  const [defaultFilter, setDefaultFilter] = useState<DefaultFilter>(() => loadDefaultFilter());
  const [docTitle, setDocTitle] = useState<string>(() => makeDefaultTitle());
  const [pages, setPages] = useState<ScannedPage[]>([]);
  const [activePageId, setActivePageId] = useState<string | null>(null);
  const [documentId, setDocumentId] = useState<string | null>(null);
  const [documents, setDocuments] = useState<DocumentSummary[]>([]);
  const [language, setLanguage] = useState<OcrLanguage>(() => loadOcrLanguage());

  const [autoFiling, setAutoFiling] = useState<boolean>(() => loadAutoFiling());
  const [filingId, setFilingId] = useState<string | null>(null);

  const [isCameraOpen, setIsCameraOpen] = useState(false);
  const [cameraBatchMode, setCameraBatchMode] = useState(false);
  const [scanJob, setScanJob] = useState<ScanJob | null>(null);
  const [isPdfConverterOpen, setIsPdfConverterOpen] = useState(false);
  const [activeSmartTool, setActiveSmartTool] = useState<SmartPdfToolType | null>(null);
  const [isIdCardOpen, setIsIdCardOpen] = useState(false);
  const [isPassPhotoOpen, setIsPassPhotoOpen] = useState(false);
  const [qrTool, setQrTool] = useState<'scan' | 'make' | null>(null);
  const [isMachineScanOpen, setIsMachineScanOpen] = useState(false);
  // Desktop layout of KlikDo for Windows
  const isDesktopWide = useDesktopLayout();
  const [desktop, setDesktop] = useState<Awaited<ReturnType<typeof loadDesktop>> | null>(null);
  const [isMachineScanning, setIsMachineScanning] = useState(false);
  // A narrower window must not throw away the pages of a running scan
  const isDesktop = desktop !== null && (isDesktopWide || isMachineScanning);
  const [scanSource, setScanSource] = useState<ScanSource>('camera');
  const [editorPane, setEditorPane] = useState<EditorPane>('text');
  const [openingFile, setOpeningFile] = useState<string | null>(null);
  const [isOcrOpen, setIsOcrOpen] = useState(false);
  const [isShareOpen, setIsShareOpen] = useState(false);
  const [isDeviceLinkOpen, setIsDeviceLinkOpen] = useState(false);
  const [legalDoc, setLegalDoc] = useState<LegalDocKind>(null);
  const [installPromptEvent, setInstallPromptEvent] = useState<{
    prompt: () => Promise<void>;
    userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
  } | null>(null);

  const [isScanning, setIsScanning] = useState(false);
  const [ocrImages, setOcrImages] = useState<Record<string, string>>({});
  const [readingPageId, setReadingPageId] = useState<string | null>(null);
  const [progress, setProgress] = useState<OcrProgress | null>(null);
  const [historyOcrText, setHistoryOcrText] = useState('');
  const [historyOcrConfidence, setHistoryOcrConfidence] = useState<number | null>(null);
  const [historyOcrTitle, setHistoryOcrTitle] = useState('');
  const [historyOcrId, setHistoryOcrId] = useState<string | null>(null);

  const [history, setHistory] = useState<ScanHistoryItem[]>(() => loadHistory());
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // KlikDo Google Auth, Cloud Pro License, monthly quota, device detection & HP notifications
  const [deviceId] = useState<string>(() => getOrCreateDeviceId());
  const [deviceInfo] = useState<DeviceInfo>(() => detectDeviceInfo());
  const [notifEnabled, setNotifEnabled] = useState<boolean>(() => isNotificationsEnabled());
  const [authUser, setAuthUser] = useState<KlikDoAuthUser | null>(null);
  const [authLoading, setAuthLoading] = useState<boolean>(() => Boolean(supabase));
  const [authBusy, setAuthBusy] = useState(false);
  const [driveBackupReady, setDriveBackupReady] = useState(false);
  // The sign-in choice is asked once per device; anyone already signed in never sees it
  const [welcomeDone, setWelcomeDone] = useState<boolean>(
    () => loadWelcomeDone() || hasStoredSession(),
  );
  const [returnedFromGoogle] = useState<boolean>(() =>
    new URLSearchParams(window.location.search).has('code'),
  );
  // Opened through a friend's link: new devices see the gift on the first screen, others in the sheet
  const [isInvited, setIsInvited] = useState<boolean>(() => captureInviteLink() || loadPendingInvite() !== null);
  const [isInviteOpen, setIsInviteOpen] = useState<boolean>(
    () => isInvited && !returnedFromGoogle && loadWelcomeDone() && !hasStoredSession(),
  );
  // Two full-screen Pro pictures for free users: before and right after the first login
  const [proPromoOpen, setProPromoOpen] = useState(false);
  // The smaller Pro offer, each time a free user opens the app
  const [proPopupOpen, setProPopupOpen] = useState<boolean>(
    () =>
      screen === 'main' &&
      welcomeDone &&
      !returnedFromGoogle &&
      !isInviteOpen &&
      !loadCachedLicense().isPro,
  );
  // Someone already signed in when the app opens is not logging in now
  const wasSignedInRef = useRef(hasStoredSession());
  const [license, setLicense] = useState<LicenseStatus>(() => loadCachedLicense());
  const [usage, setUsage] = useState<MonthlyUsage>(() => getMonthlyUsage());
  const [upgradeModal, setUpgradeModal] = useState<{
    isOpen: boolean;
    reason: string | null;
    tier: PlanTier;
  }>({ isOpen: false, reason: null, tier: 'pro' });

  const upgradeOpenRef = useRef(false);
  upgradeOpenRef.current = upgradeModal.isOpen;

  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const objectUrlsRef = useRef<Set<string>>(new Set());
  const pendingAppendModeRef = useRef<boolean>(false);
  // Set while Google's scanner is open for the card sheet instead of a document
  // Pages being prepared one after another, keyed by their photo
  const preparedPagesRef = useRef<Map<File, Promise<ScannedPage>>>(new Map());
  const prepareQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  // Files that are not photos of a document
  const pageOriginsRef = useRef<WeakMap<File, 'machine' | 'pdf'>>(new WeakMap());
  // Batch photos taken but not yet confirmed with "Selesai"
  const cameraShotsRef = useRef<Set<File>>(new Set());
  const shutterBusyUntilRef = useRef(0);
  const scanJobIdRef = useRef(0);
  /** Flattening and cleaning that was ready only after its page had opened, by page id */
  const lateTidyRef = useRef(new Map<string, { asked: PreprocessOptions; tidy: TidyResult }>());
  const [lateTidyCount, setLateTidyCount] = useState(0);
  const pendingSaveRef = useRef<DocumentSnapshot | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const saveFailedRef = useRef(false);
  // Last opened document as loaded, so opening one does not count as a change
  const loadedPagesRef = useRef<ScannedPage[] | null>(null);
  const loadedTitleRef = useRef<string | null>(null);

  /** Page options whose handwriting is being looked for */
  const searchingHandwriting = useRef(new WeakSet<PreprocessOptions>());
  /** Page options that the page's thumbnail shows, or will show once it is drawn */
  const thumbnailOptions = useRef(new WeakSet<PreprocessOptions>());
  // For work that ends after another document may have been opened
  const latestDocRef = useRef({ documentId, documents, autoFiling });
  latestDocRef.current = { documentId, documents, autoFiling };
  const activePage = pages.find((p) => p.id === activePageId) || pages[0] || null;

  useEffect(() => {
    const t = window.setTimeout(() => setShowSplash(false), 650);
    return () => {
      window.clearTimeout(t);
    };
  }, []);

  useEffect(() => {
    if (!isWindowsApp()) return;
    // Without it, for example on a broken connection, the normal layout stays
    loadDesktop().then(setDesktop, (err) => console.error('[klikdo-desktop] Load failed:', err));
  }, []);

  useEffect(() => {
    // Fetched early, so that auto crop also works when the connection is slow or gone by the first photo
    const t = window.setTimeout(downloadDocumentDetector, 1500);
    return () => window.clearTimeout(t);
  }, []);

  const finishWelcome = useCallback(() => {
    saveWelcomeDone();
    setWelcomeDone(true);
  }, []);

  useEffect(() => {
    if (authUser) finishWelcome();
  }, [authUser, finishWelcome]);

  useEffect(() => {
    if (!loadCachedLicense().isPro) preloadProPromo();
  }, []);

  useEffect(() => {
    if (!proPromoOpen) return;
    saveProIntroShown();
    setProPopupOpen(false);
  }, [proPromoOpen]);

  useEffect(() => {
    // A file opened with KlikDo goes first; the offer does not come up afterwards
    if (screen !== 'main') setProPopupOpen(false);
  }, [screen]);

  const notify = useCallback((message: string, systemTitle?: string) => {
    setToast(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2600);
    if (systemTitle) {
      void sendDeviceNotification(systemTitle, message);
    }
  }, []);

  useEffect(() => planProReminders(license), [license]);

  const transfersWaiting = useTransferAlerts(authUser?.isAdmin === true, notify);

  const flushDocumentSave = useCallback(() => {
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = null;
    const snapshot = pendingSaveRef.current;
    pendingSaveRef.current = null;
    if (!snapshot) return;
    saveDocument(snapshot)
      .then((summary) => {
        saveFailedRef.current = false;
        setDocuments((prev) => [summary, ...prev.filter((d) => d.id !== summary.id)]);
        // Ask the browser not to evict saved documents when storage runs low
        void navigator.storage?.persist?.().catch(() => false);
      })
      .catch((err) => {
        console.error('[klikdo-library] Save failed:', err);
        if (saveFailedRef.current) return;
        saveFailedRef.current = true;
        notify('Dokumen gagal disimpan di Dokumen Saya. Unduh PDF agar tidak hilang.');
      });
  }, [notify]);

  const folderById = useMemo(() => {
    const folders = new Map<string, string>();
    for (const doc of documents) {
      // Documents whose text was read before there were folders are put in one too
      const folder = doc.folder ?? (autoFiling ? kindOf(doc)?.folder : '');
      if (folder) folders.set(doc.id, folder);
    }
    return folders;
  }, [documents, autoFiling]);

  const showUpdatedDocument = useCallback((summary: DocumentSummary) => {
    setDocuments((prev) => [summary, ...prev.filter((d) => d.id !== summary.id)]);
  }, []);

  /** Names a document after what its text says it is, and puts it in the folder for that */
  const fileByText = useCallback(
    async (id: string, text: string) => {
      const { autoFiling: isOn, documents: others } = latestDocRef.current;
      const kind = isOn ? recogniseDocument(text) : null;
      if (!kind) return;
      const otherNames = others.filter((d) => d.id !== id).map((d) => d.title);
      flushDocumentSave();
      let isNamed = false;
      try {
        const summary = await updateDocument(id, (doc) => {
          const title = suggestDocumentName(doc.title, text, otherNames);
          isNamed = title !== doc.title;
          return {
            ...(isNamed && { title }),
            ...(doc.folder === undefined && { folder: kind.folder }),
          };
        });
        if (!summary) return;
        showUpdatedDocument(summary);
        // A name typed in the meantime stays
        if (latestDocRef.current.documentId === id && isNamed) {
          setDocTitle((title) => (hasAutomaticName(title) ? summary.title : title));
        }
        if (isNamed) notify(`Disimpan sebagai ${summary.title}, folder ${summary.folder || kind.folder}`);
      } catch (err) {
        console.error('[klikdo-filing] Document not filed:', err);
      }
    },
    [flushDocumentSave, notify, showUpdatedDocument],
  );

  /** Reads part of the first page of a new document in the background, to file it */
  const fileNewDocument = useCallback(
    async (id: string, page: ScannedPage) => {
      const isLatin = page.language !== 'jpn' && page.language !== 'ara';
      if (!latestDocRef.current.autoFiling || !isLatin) return;
      try {
        // The editor opens first
        await new Promise((r) => window.setTimeout(r, FILING_DELAY_MS));
        const text = await readPagePreview(await renderPageForOcr(page, FILING_PAGE_SIZE));
        await fileByText(id, text);
      } catch (err) {
        // The user started OCR, whose text files the document instead
        if (!(err instanceof DOMException)) console.warn('[klikdo-filing] Page not read:', err);
      }
    },
    [fileByText],
  );

  const driveBackup = useDriveBackup({
    account: authUser,
    isPro: license.isPro,
    documents,
    openDocumentId: documentId,
    flushOpenDocument: flushDocumentSave,
    onRestored: () => {
      listDocuments().then(setDocuments).catch(() => undefined);
    },
    onNotify: notify,
  });
  const { handleSession: handleDriveSession, disconnect: disconnectDrive } = driveBackup;

  const showReceivedDocument = async (id: string) => {
    try {
      const stored = await listDocuments();
      setDocuments(stored);
      const summary = stored.find((d) => d.id === id);
      if (id !== documentId || !summary) return;
      // The open document has a newer version now: show it, and keep the user where they are
      const loaded = await openDocument(id);
      pages.forEach((p) => {
        URL.revokeObjectURL(p.sourceUrl);
        objectUrlsRef.current.delete(p.sourceUrl);
      });
      loaded.forEach((p) => objectUrlsRef.current.add(p.sourceUrl));
      loadedPagesRef.current = loaded;
      loadedTitleRef.current = summary.title;
      setPages(loaded);
      setActivePageId((prev) => (loaded.some((p) => p.id === prev) ? prev : loaded[0].id));
      setDocTitle(summary.title);
    } catch (err) {
      console.error('[klikdo-devices] Received document could not be shown:', err);
    }
  };

  const deviceLink = useDeviceLink({
    account: authUser,
    deviceId,
    deviceInfo,
    documents,
    flushOpenDocument: flushDocumentSave,
    onDocumentReceived: (id) => void showReceivedDocument(id),
    onNotify: notify,
  });

  const syncCloudAccount = useCallback(async () => {
    if (!supabase) {
      setAuthLoading(false);
      return;
    }
    try {
      const { data, error } = await supabase.auth.getSession();
      if (!data.session) {
        // Offline with an expired token is not a sign-out: keep the Pro status saved on this device
        if (error) return;
        setAuthUser(null);
        setLicense(FREE_LICENSE_STATUS);
        clearCachedLicense();
        forgetThisComputer();
        return;
      }
      await claimPendingInvite(deviceId, (outcome) => {
        notify(outcome.message);
        if (outcome.ok) setIsInviteOpen(false);
      });
      const me = await fetchMyAccount(`${deviceInfo.modelHint} (${deviceInfo.runtime})`);
      setAuthUser(me.user);
      setDriveBackupReady(Boolean(me.driveBackupReady));
      setLicense(me.license);
      saveCachedLicense(me.license);
      const isFirstLogin = recordLogin(me.user.id) && !wasSignedInRef.current;
      if (me.license.isPro) {
        setProPromoOpen(false);
        setProPopupOpen(false);
      } else if (isFirstLogin && !upgradeOpenRef.current) {
        // Not for someone who signs in from the Pro screen in order to buy
        setProPromoOpen(true);
      }
      if (typeof window !== 'undefined' && window.location.search.includes('code=')) {
        window.history.replaceState({}, '', window.location.pathname);
      }
    } catch (err) {
      // If Supabase session is valid but backend API temporarily fails, keep user visibly signed in
      const { data: sessionData } = await supabase.auth.getSession();
      const u = sessionData.session?.user;
      if (u) {
        const meta = (u.user_metadata || {}) as Record<string, unknown>;
        const email = (u.email || '').toLowerCase();
        setAuthUser((prev) =>
          prev || {
            id: u.id,
            email,
            fullName:
              (typeof meta.full_name === 'string' && meta.full_name) ||
              (typeof meta.name === 'string' && meta.name) ||
              email.split('@')[0] ||
              'Pengguna KlikDo',
            avatarUrl:
              (typeof meta.avatar_url === 'string' && meta.avatar_url) ||
              (typeof meta.picture === 'string' && meta.picture) ||
              null,
            role: 'user',
            isAdmin: false,
          },
        );
      }
      setErrorBanner(
        err instanceof Error
          ? `Sinkronisasi akun tertunda: ${err.message}`
          : 'Sinkronisasi akun server tertunda.',
      );
    } finally {
      setAuthLoading(false);
    }
  }, [deviceId, deviceInfo.modelHint, deviceInfo.runtime, notify]);

  /** A friend's code from outside a web link: typed in, or handed over by the Android or Windows app */
  const acceptInvite = useCallback(
    (raw: string): boolean => {
      if (!rememberInvite(raw)) return false;
      setIsInvited(true);
      if (hasStoredSession()) void syncCloudAccount();
      else if (loadWelcomeDone()) setIsInviteOpen(true);
      return true;
    },
    [syncCloudAccount],
  );

  useEffect(() => {
    const takeInvite = () => {
      const code = window.KlikDoAndroid?.consumeInviteCode?.();
      if (code) acceptInvite(code);
    };
    window.addEventListener('klikdo-invite', takeInvite);
    takeInvite();
    return () => window.removeEventListener('klikdo-invite', takeInvite);
  }, [acceptInvite]);

  useEffect(() => {
    void syncCloudAccount();
    if (!supabase) return;

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!session) {
        // Only a real sign-out ends the session here; syncCloudAccount handles the first check
        if (event !== 'SIGNED_OUT') return;
        wasSignedInRef.current = false;
        setAuthUser(null);
        setLicense(FREE_LICENSE_STATUS);
        clearCachedLicense();
        forgetThisComputer();
        disconnectDrive();
        setAuthLoading(false);
      } else {
        if (handleDriveSession(session)) setActiveTab('settings');
        void syncCloudAccount();
      }
    });

    const onNativeAuth = (e: Event) => {
      const detail = (e as CustomEvent<string>).detail;
      const invite = detail ? inviteFromAppLink(detail) : null;
      if (invite) {
        acceptInvite(invite);
      } else if (detail) {
        void handleNativeAuthCallback(detail).then((ok) => {
          if (ok) void syncCloudAccount();
        });
      }
    };
    window.addEventListener('klikdo-auth-callback', onNativeAuth);
    // Android may have closed the app while the browser was open: pick up the login it started with
    const pendingAuth = window.KlikDoAndroid?.consumeAuthCallback?.();
    if (pendingAuth) {
      window.dispatchEvent(new CustomEvent('klikdo-auth-callback', { detail: pendingAuth }));
    }

    return () => {
      subscription.unsubscribe();
      window.removeEventListener('klikdo-auth-callback', onNativeAuth);
    };
  }, [syncCloudAccount, handleDriveSession, disconnectDrive, acceptInvite]);

  useEffect(() => {
    const onPopState = () => {
      if (isAdminRoutePath()) {
        setScreen('admin');
      } else {
        setScreen((prev) => (prev === 'admin' ? 'main' : prev));
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigateToAdmin = useCallback(() => {
    if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/admin')) {
      window.history.pushState({}, '', '/admin');
    }
    setScreen('admin');
  }, []);

  const navigateBackFromAdmin = useCallback(() => {
    if (typeof window !== 'undefined' && isAdminRoutePath()) {
      window.history.pushState({}, '', '/');
    }
    setScreen('main');
  }, []);

  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPromptEvent(
        e as unknown as {
          prompt: () => Promise<void>;
          userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
        },
      );
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
    };
  }, []);

  const openUpgradeModal = useCallback((reason: string | null = null, tier: PlanTier = 'pro') => {
    setUpgradeModal({ isOpen: true, reason, tier });
  }, []);

  // Again after signing in, because the account has a count too
  const signedInUserId = authUser?.id;
  useEffect(() => {
    const sync = () => {
      if (!document.hidden && navigator.onLine) void syncFreeQuota().then(setUsage);
    };
    sync();
    window.addEventListener('online', sync);
    document.addEventListener('visibilitychange', sync);
    return () => {
      window.removeEventListener('online', sync);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [signedInUserId]);

  useEffect(() => {
    if (isClonedApp()) notify('Ini salinan KlikDo. Kuota gratis hanya berlaku di KlikDo utama.');
  }, [notify]);

  const handleDocumentExported = useCallback(() => {
    void trackCloudExport(`${deviceInfo.modelHint} (${deviceInfo.runtime})`);
    // Documents made with Pro do not use up the free quota
    if (license.isPro) return;
    const next = incrementMonthlyUsage();
    setUsage(next);
    void syncFreeQuota().then(setUsage);
    if (next.count === next.limit - 2) {
      void sendDeviceNotification(
        'Kuota Gratis Hampir Habis',
        `Sisa 2 dokumen gratis bulan ini (${next.count}/${next.limit}).`,
      );
    } else if (next.count === next.limit) {
      void sendDeviceNotification(
        'Kuota Gratis Bulan Ini Habis',
        'Upgrade KlikDo Pro Rp 9.900/bln untuk HD tanpa watermark.',
      );
    }
  }, [deviceInfo.modelHint, deviceInfo.runtime, license.isPro]);

  const handleOpenPdfConverter = useCallback(() => {
    if (!license.isPro) {
      openUpgradeModal(
        'Konversi PDF ke Word & Excel adalah fitur KlikDo Pro (Rp 9.900/bln atau Rp 99.000/thn).',
      );
      return;
    }
    setIsPdfConverterOpen(true);
  }, [license.isPro, openUpgradeModal]);

  const handleOpenQrTool = useCallback(
    async (tool: 'scan' | 'make') => {
      try {
        if (tool === 'scan') warmUpCamera();
        await loadQrTools[tool]();
        setQrTool(tool);
      } catch (err) {
        console.error('[klikdo-qr]', err);
        notify('Alat QR gagal dibuka. Periksa koneksi internet, lalu coba lagi.');
      }
    },
    [notify],
  );

  const handleOpenIdCard = useCallback(() => {
    if (!license.isPro) {
      openUpgradeModal(
        'KTP & Kartu ke A4 ukuran asli adalah fitur KlikDo Pro (Rp 9.900/bln atau Rp 99.000/thn).',
      );
      return;
    }
    setIsIdCardOpen(true);
  }, [license.isPro, openUpgradeModal]);

  const handleOpenPassPhoto = useCallback(async () => {
    if (!license.isPro) {
      openUpgradeModal(
        'Pas Foto siap cetak adalah fitur KlikDo Pro (Rp 9.900/bln atau Rp 99.000/thn).',
      );
      return;
    }
    try {
      await loadPassPhoto();
      setIsPassPhotoOpen(true);
    } catch {
      notify('Pas Foto gagal dibuka. Periksa koneksi internet, lalu coba lagi.');
    }
  }, [license.isPro, notify, openUpgradeModal]);

  const handleOpenMachineScan = useCallback(() => {
    // In a browser this only offers the Windows app, which anyone may download
    if (isWindowsApp() && !license.machineScan) {
      openUpgradeModal(
        'Scan dari Mesin ada di paket Pro Windows, untuk 2 komputer dalam satu akun.',
        'windows',
      );
      return;
    }
    setIsMachineScanOpen(true);
  }, [license.machineScan, openUpgradeModal]);

  const handleChooseScanSource = useCallback(
    (source: ScanSource) => {
      if (source === 'machine' && !license.machineScan) {
        handleOpenMachineScan();
        return;
      }
      setScanSource(source);
      setActiveTab('scan');
    },
    [license.machineScan, handleOpenMachineScan],
  );

  /** The desktop editor shows the text beside the page, everything else in a sheet */
  const openOcr = useCallback(() => {
    if (isDesktop) setEditorPane('text');
    else setIsOcrOpen(true);
  }, [isDesktop]);

  const handleOpenSmartTool = useCallback(
    (tool: SmartPdfToolType) => {
      // Gabung PDF & Foto->PDF Gratis; sisanya khusus KlikDo Pro
      if (tool !== 'merge' && tool !== 'img2pdf' && !license.isPro) {
        const labels: Record<SmartPdfToolType, string> = {
          merge: 'Gabung PDF',
          img2pdf: 'Foto ke PDF',
          split: 'Pisah Halaman PDF',
          compress: 'Kompres PDF Target Ukuran',
          organize: 'Putar & Hapus Halaman PDF',
          watermark: 'Watermark PDF',
          protect: 'Kunci Password PDF',
          pdf2jpg: 'PDF ke Gambar JPG',
        };
        openUpgradeModal(
          `${labels[tool]} adalah fitur KlikDo Pro. Mulai Rp 9.900/bln!`,
        );
        return;
      }
      setActiveSmartTool(tool);
    },
    [license.isPro, openUpgradeModal],
  );

  const cancelDocumentSave = useCallback((id: string) => {
    if (pendingSaveRef.current?.id === id) pendingSaveRef.current = null;
  }, []);

  // Autosave the open document to "Dokumen Saya" shortly after every change
  useEffect(() => {
    if (pendingSaveRef.current && pendingSaveRef.current.id !== documentId) flushDocumentSave();
    if (!documentId || pages.length === 0) return;
    if (loadedPagesRef.current === pages && loadedTitleRef.current === docTitle) return;
    pendingSaveRef.current = {
      id: documentId,
      title: docTitle.trim() || 'KlikDo-Dokumen',
      pages,
    };
    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(flushDocumentSave, 500);
  }, [documentId, docTitle, pages, flushDocumentSave]);

  useEffect(() => {
    listDocuments()
      .then((stored) =>
        setDocuments((prev) => [
          ...prev,
          ...stored.filter((doc) => !prev.some((p) => p.id === doc.id)),
        ]),
      )
      .catch((err) => console.error('[klikdo-library] Load failed:', err));

    const onHidden = () => {
      if (document.visibilityState === 'hidden') flushDocumentSave();
    };
    document.addEventListener('visibilitychange', onHidden);
    window.addEventListener('pagehide', flushDocumentSave);
    return () => {
      document.removeEventListener('visibilitychange', onHidden);
      window.removeEventListener('pagehide', flushDocumentSave);
    };
  }, [flushDocumentSave]);

  const handleSignInGoogle = useCallback(async () => {
    setAuthBusy(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Gagal memulai login Google.');
    } finally {
      setAuthBusy(false);
    }
  }, [notify]);

  const handleSignOutGoogle = useCallback(async () => {
    await signOutGoogle();
    setAuthUser(null);
    setLicense(FREE_LICENSE_STATUS);
    clearCachedLicense();
    forgetThisComputer();
    notify('Berhasil keluar dari akun Google');
  }, [notify]);

  const handleInstallPwa = useCallback(async () => {
    if (!installPromptEvent) return;
    try {
      await installPromptEvent.prompt();
      const choice = await installPromptEvent.userChoice;
      if (choice.outcome === 'accepted') {
        notify('KlikDo berhasil dipasang ke layar utama!');
        setInstallPromptEvent(null);
      }
    } catch {
      // ignore
    }
  }, [installPromptEvent, notify]);

  const handleToggleNotifications = useCallback(async () => {
    if (notifEnabled) {
      setNotificationsEnabled(false);
      setNotifEnabled(false);
      notify('Notifikasi HP dimatikan');
      return;
    }
    const granted = await requestDeviceNotificationPermission();
    setNotifEnabled(granted);
    if (granted) {
      notify('Notifikasi HP aktif!', 'KlikDo Notifikasi Aktif');
    } else {
      notify('Izin notifikasi ditolak browser. Aktifkan di pengaturan situs/HP.');
    }
  }, [notifEnabled, notify]);

  const handleTestNotification = useCallback(() => {
    void sendDeviceNotification(
      'Perangkat Terhubung — KlikDo',
      `${deviceInfo.modelHint} (${deviceId}) siap menerima notifikasi scan & OCR.`,
    );
    notify('Notifikasi tes dikirim ke HP Anda');
  }, [deviceId, deviceInfo.modelHint, notify]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    saveTheme(theme);
  }, [theme]);

  useEffect(() => saveDefaultFilter(defaultFilter), [defaultFilter]);
  useEffect(() => saveOcrLanguage(language), [language]);
  useEffect(() => saveAutoFiling(autoFiling), [autoFiling]);

  useBackButton(screen === 'studio', () => setScreen('main'));
  useBackButton(isCameraOpen, () => closeCamera());
  useBackButton(scanJob !== null, () => setScanJob(null));
  useBackButton(isOcrOpen, () => setIsOcrOpen(false));
  useBackButton(filingId !== null, () => setFilingId(null));
  useBackButton(isShareOpen, () => setIsShareOpen(false));
  useBackButton(upgradeModal.isOpen, () => setUpgradeModal((prev) => ({ ...prev, isOpen: false })));
  useBackButton(isInviteOpen, () => setIsInviteOpen(false));
  useBackButton(isDeviceLinkOpen, () => setIsDeviceLinkOpen(false));
  useBackButton(legalDoc !== null, () => setLegalDoc(null));

  useEffect(() => {
    return () => {
      objectUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
      void cancelActiveOcr();
    };
  }, []);

  const startScanJob = useCallback((job: Omit<ScanJob, 'id' | 'done' | 'foundQuad'>): number => {
    const id = ++scanJobIdRef.current;
    setScanJob({ ...job, id, done: 0, foundQuad: null });
    return id;
  }, []);

  const updateScanJob = useCallback((id: number, change: Partial<ScanJob> | null) => {
    // The user may have hidden it, or started another one
    setScanJob((prev) => (prev?.id === id ? change && { ...prev, ...change } : prev));
  }, []);

  const openCamera = useCallback((batch: boolean, appendToCurrent = false) => {
    // The camera starts here, before its screen is drawn. Do NOT prewarm WASM here: that would slow it down.
    warmUpCamera();
    setCameraBatchMode(batch);
    pendingAppendModeRef.current = appendToCurrent;
    setIsCameraOpen(true);
  }, []);

  /** Cleans a page that is open already, once the result is there */
  const tidyLater = useCallback((id: string, asked: PreprocessOptions, result: Promise<TidyResult>) => {
    result
      .then((tidy) => {
        if (!tidy.mesh && !tidy.cover) return;
        lateTidyRef.current.set(id, { asked, tidy });
        setLateTidyCount((n) => n + 1);
      })
      .catch((err) => console.error('[klikdo-tidy] Page left as it is:', err));
  }, []);

  useEffect(() => {
    const late = lateTidyRef.current;
    const ready = pages.filter((p) => late.has(p.id));
    if (ready.length === 0) return;
    const changed = new Map<string, ScannedPage>();
    for (const page of ready) {
      const { asked, tidy } = late.get(page.id)!;
      late.delete(page.id);
      if (page.options.quad === asked.quad && page.options.rotation === asked.rotation) {
        changed.set(page.id, withOptions(page, { ...page.options, ...tidy }));
      } else if (!page.options.mesh && !page.options.cover) {
        // Turned or cropped in the meantime
        tidyLater(page.id, page.options, findPageTidy(page.image, page.options));
      }
    }
    if (changed.size === 0) return;
    setPages((prev) => prev.map((p) => changed.get(p.id) ?? p));
    if ([...changed.values()].some((p) => p.options.cover?.hidesText)) notify(HIDDEN_TEXT_NOTICE);
  }, [pages, lateTidyCount, notify, tidyLater]);

  const buildPage = useCallback(
    async (
      src: string,
      name: string,
      fileSize: number,
      isBlob: boolean,
      filterOverride?: FilterMode,
      sourceBlob?: Blob,
      origin: 'photo' | 'machine' | 'pdf' = 'photo',
      onOutline?: (quad: DocumentQuad) => void,
    ): Promise<ScannedPage> => {
      if (isBlob) objectUrlsRef.current.add(src);
      const img = await loadImageFromSource(src);
      // A scanner already delivers exactly the page, so nothing is cropped off it
      const detected =
        origin === 'machine'
          ? { quad: FULL_QUAD, detected: false }
          : await (origin === 'pdf' ? detectFlatScanQuad(img) : detectDocumentQuadAsync(img, 0));
      if (detected.detected) onOutline?.(detected.quad);

      const id = `page-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const crop = { rotation: 0 as const, quad: detected.quad };
      // Pages from a scanner or a PDF are flat and clear already
      const tidying = origin !== 'photo' ? null : findPageTidy(img, crop);
      const tidy = await Promise.race([
        tidying?.catch(() => null) ?? null,
        new Promise<'late'>((r) => window.setTimeout(() => r('late'), TIDY_WAIT_MS)),
      ]);
      const shape = tidy && tidy !== 'late' ? { ...crop, ...tidy } : crop;

      const wantedFilter = filterOverride ?? defaultFilter;
      const options: PreprocessOptions = {
        filter:
          wantedFilter === 'auto'
            ? await chooseBestFilter(img, shape)
            : wantedFilter,
        contrast: 0,
        sharpness: 35,
        ...shape,
      };
      // Without the models yet (first use on a slow connection) the page opens now and is cleaned afterwards
      if (tidying && tidy === 'late') tidyLater(id, options, tidying);

      const thumbnailUrl = await renderPageThumbnail(img, options);
      thumbnailOptions.current.add(options);

      return {
        id,
        name,
        fileSize,
        sourceUrl: src,
        sourceBlob,
        image: img,
        options,
        autoDetected: detected.detected,
        ocrText: '',
        confidence: null,
        durationMs: null,
        language,
        annotations: [],
        thumbnailUrl,
      };
    },
    [defaultFilter, language, tidyLater],
  );

  /** @param onOutline called as soon as the paper is found, before the page is flattened and cleaned */
  const preparePage = useCallback(
    (file: File, onOutline?: (quad: DocumentQuad) => void): Promise<ScannedPage> => {
      const existing = preparedPagesRef.current.get(file);
      if (existing) return existing;
      const page = prepareQueueRef.current.then(async () => {
        // Yield between pages so the camera and mobile/Android UI never freeze on many pages
        await new Promise((r) => window.setTimeout(r, 0));
        // While the camera is open the shutter goes first: crop only between photos
        while (cameraShotsRef.current.has(file) && performance.now() < shutterBusyUntilRef.current) {
          await new Promise((r) => window.setTimeout(r, 100));
        }
        if (preparedPagesRef.current.get(file) !== page) throw new Error('Foto dihapus.');
        const photo = await flattenTransparentImage(file);
        const url = URL.createObjectURL(photo);
        try {
          return await buildPage(
            url,
            file.name || 'KlikDo.jpg',
            photo.size,
            true,
            undefined,
            photo,
            pageOriginsRef.current.get(file),
            onOutline,
          );
        } catch (err) {
          URL.revokeObjectURL(url);
          objectUrlsRef.current.delete(url);
          throw err;
        }
      });
      preparedPagesRef.current.set(file, page);
      prepareQueueRef.current = page.catch(() => undefined);
      return page;
    },
    [buildPage],
  );

  const discardPreparedPage = useCallback((file: File) => {
    const page = preparedPagesRef.current.get(file);
    preparedPagesRef.current.delete(file);
    page
      ?.then((p) => {
        URL.revokeObjectURL(p.sourceUrl);
        objectUrlsRef.current.delete(p.sourceUrl);
      })
      .catch(() => undefined);
  }, []);

  const handleShotAdded = useCallback(
    (file: File) => {
      cameraShotsRef.current.add(file);
      void preparePage(file);
    },
    [preparePage],
  );

  const handleShotRemoved = useCallback(
    (file: File) => {
      cameraShotsRef.current.delete(file);
      discardPreparedPage(file);
    },
    [discardPreparedPage],
  );

  const handleCapturingChange = useCallback((capturing: boolean) => {
    const quiet = worksInBackground() ? 0 : SHUTTER_QUIET_MS;
    shutterBusyUntilRef.current = capturing ? Infinity : performance.now() + quiet;
  }, []);

  const closeCamera = useCallback(() => {
    cameraShotsRef.current.forEach(discardPreparedPage);
    cameraShotsRef.current.clear();
    setIsCameraOpen(false);
  }, [discardPreparedPage]);

  const handleAddFiles = useCallback(
    async (
      incoming: FileList | File[],
      openOcrAfter = false,
      appendToCurrent = false,
      title = makeDefaultTitle('KlikDo'),
    ) => {
      setErrorBanner(null);
      // Some Android file pickers leave the type empty
      const files = Array.from(incoming).filter(
        (f) => f.type.startsWith('image/') || (!f.type && /\.(jpe?g|png|webp|heic|heif)$/i.test(f.name)),
      );
      if (files.length === 0) {
        if (Array.from(incoming).length > 0) notify('Pilih file gambar (JPG, PNG atau WebP).');
        return;
      }
      const jobId = startScanJob({ file: files[0], total: files.length });

      try {
        const created: ScannedPage[] = [];
        const failedNames: string[] = [];
        let outlineShownAt: number | null = null;
        const showOutline = (foundQuad: DocumentQuad) => {
          if (files.length > 1) return;
          outlineShownAt ??= performance.now();
          updateScanJob(jobId, { foundQuad });
        };
        for (const [index, file] of files.entries()) {
          updateScanJob(jobId, { file, done: index });
          try {
            created.push(await preparePage(file, showOutline));
          } catch (err) {
            // One unreadable photo must not throw away the others
            console.error('[klikdo-import] Photo failed:', err);
            failedNames.push(file.name || 'foto');
          } finally {
            preparedPagesRef.current.delete(file);
          }
        }

        const failedText =
          failedNames.length > 0
            ? `Gagal membuka ${failedNames.join(', ')}. Pakai foto JPG atau PNG.`
            : '';
        if (created.length === 0) {
          notify(failedText);
          return;
        }

        const target = created[0];
        // So that the editor opens with the page in it
        await renderEditorPage(target.image, target.options).catch(() => null);
        if (outlineShownAt !== null) {
          const left = outlineShownAt + FOUND_QUAD_MS - performance.now();
          if (left > 0) await new Promise((r) => window.setTimeout(r, left));
        }

        const wasEmpty = pages.length === 0;
        if (appendToCurrent) {
          setPages((prev) => [...prev, ...created]);
        } else {
          setPages((prev) => {
            prev.forEach((p) => {
              if (objectUrlsRef.current.has(p.sourceUrl)) {
                URL.revokeObjectURL(p.sourceUrl);
                objectUrlsRef.current.delete(p.sourceUrl);
              }
            });
            return created;
          });
        }
        setActivePageId(target.id);
        if (!appendToCurrent || wasEmpty) {
          const newId = makeDocumentId();
          setDocumentId(newId);
          setDocTitle(title);
          void fileNewDocument(newId, target);
        }
        setScreen('studio');
        if (openOcrAfter) openOcr();

        const autoCount = created.filter((p) => p.autoDetected).length;
        if (failedText) {
          notify(failedText);
        } else if (created.some((p) => p.options.cover?.hidesText)) {
          const covered = created.filter((p) => p.options.cover?.hidesText).length;
          notify(created.length > 1 ? `${covered} halaman: ${HIDDEN_TEXT_NOTICE}` : HIDDEN_TEXT_NOTICE);
        } else if (files.every((f) => pageOriginsRef.current.get(f) === 'machine')) {
          notify(`${created.length} halaman masuk dari mesin scanner`);
        } else if (created.length > 1) {
          notify(`${created.length} halaman otomatis dirapikan & sejajar!`);
        } else if (autoCount > 0) {
          notify('Dokumen otomatis sejajar, rapi & dijernihkan!');
        } else {
          notify('Dokumen siap diedit & disimpan');
        }
      } catch (err) {
        // The error banner only shows on the main screen, so use the toast
        notify(err instanceof Error ? err.message : 'Gagal memuat gambar.');
      } finally {
        updateScanJob(jobId, null);
      }
    },
    [fileNewDocument, notify, openOcr, pages.length, preparePage, startScanJob, updateScanJob],
  );

  const handleMachineScan = useCallback(
    (files: File[], addToOpenDocument: boolean) => {
      setIsMachineScanOpen(false);
      files.forEach((file) => pageOriginsRef.current.set(file, 'machine'));
      void handleAddFiles(files, false, addToOpenDocument);
    },
    [handleAddFiles],
  );

  /** Opens PDF files and pictures on the desktop. A PDF becomes one page per PDF page. */
  const handleOpenFiles = async (files: File[], addToOpenDocument: boolean) => {
    if (openingFile) return;
    if (!files.some((f) => isPdf(f) || f.type.startsWith('image/'))) {
      notify('Pilih file PDF atau gambar.');
      return;
    }
    setOpeningFile('Membuka file...');
    try {
      const pdfs = files.filter(isPdf);
      const pictures = new Set(files);
      const pagesToAdd = await expandPdfFiles(
        files,
        (file) => notify(`Gagal membuka ${file.name}. Pastikan PDF tidak rusak atau dikunci password.`),
        (file, page, total) => setOpeningFile(`Membuka ${file.name}, halaman ${page} dari ${total}`),
      );
      if (pagesToAdd.length === 0) return;
      // Pages of a PDF are already flat
      pagesToAdd.forEach((page) => {
        if (!pictures.has(page)) pageOriginsRef.current.set(page, 'pdf');
      });
      const title = pdfs.length === 1 ? pdfs[0].name.replace(/\.pdf$/i, '') : undefined;
      await handleAddFiles(pagesToAdd, false, addToOpenDocument, title);
    } finally {
      setOpeningFile(null);
    }
  };

  /** Another screen, sheet or task has the user's attention */
  const isBusy =
    screen !== 'main' ||
    !welcomeDone ||
    proPromoOpen ||
    proPopupOpen ||
    isCameraOpen ||
    scanJob !== null ||
    isPdfConverterOpen ||
    activeSmartTool !== null ||
    isIdCardOpen ||
    isPassPhotoOpen ||
    qrTool !== null ||
    isMachineScanOpen ||
    isMachineScanning ||
    openingFile !== null ||
    isOcrOpen ||
    isShareOpen ||
    filingId !== null ||
    isInviteOpen ||
    isDeviceLinkOpen ||
    upgradeModal.isOpen ||
    legalDoc !== null;

  const scannerFolder = useScannerFolder({
    canScan: license.machineScan,
    isBusy,
    onOpen: handleMachineScan,
    onNotify: notify,
  });

  // Phones keep the app alive in the background, so coming back after a while counts as opening it
  const canShowProPopupRef = useRef(false);
  canShowProPopupRef.current = !isBusy && !license.isPro;
  useEffect(() => {
    let hiddenAt: number | null = null;
    const onVisibility = () => {
      if (document.hidden) {
        hiddenAt = Date.now();
        return;
      }
      const wasAway = hiddenAt !== null && Date.now() - hiddenAt > PRO_POPUP_AWAY_MS;
      hiddenAt = null;
      if (wasAway && canShowProPopupRef.current) setProPopupOpen(true);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (blob) {
            e.preventDefault();
            const ext = item.type.split('/')[1] || 'png';
            const file = new File([blob], `Clipboard_${Date.now()}.${ext}`, { type: item.type });
            void handleAddFiles([file], false, screen === 'studio');
            break;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [handleAddFiles, screen]);

  const handleFilterChange = (filter: FilterMode) => {
    if (!activePage) return;
    setPages((prev) =>
      prev.map((p) => (p.id === activePage.id ? { ...p, options: { ...p.options, filter } } : p)),
    );
  };

  const handleEraserModeChange = (eraserMode: HandwritingEraserMode) => {
    if (!activePage) return;
    const nextOptions: PreprocessOptions = { ...activePage.options, eraserMode };
    setPages((prev) => prev.map((p) => (p.id === activePage.id ? { ...p, options: nextOptions } : p)));
    if (eraserMode === 'off') notify('Mode Hapus Coretan dimatikan');
    else if (eraserStateOf(activePage.image, nextOptions) === 'pending') notify('AI sedang mencari coretan...');
  };

  const handleBrushChange = (brush: BrushStroke[]) => {
    if (!activePage) return;
    const nextOptions: PreprocessOptions = { ...activePage.options, brush };
    if (activePage.ocrText.trim()) {
      notify('Teks OCR dibaca sebelum dihapus. Tekan OCR lalu Scan Ulang agar Word & Excel ikut bersih.');
    }
    // The page stays in the same place, so signatures and OCR words need not move
    setPages((prev) => prev.map((p) => (p.id === activePage.id ? { ...p, options: nextOptions } : p)));
  };

  // Handwriting is searched again for every page whose eraser is on and whose crop or rotation changed
  useEffect(() => {
    for (const page of pages) {
      if (eraserStateOf(page.image, page.options) !== 'pending') continue;
      if (searchingHandwriting.current.has(page.options)) continue;
      searchingHandwriting.current.add(page.options);
      void prepareEraser(page.image, page.options).then(() => {
        // The editor looks at the eraser again, and the thumbnail is drawn without the handwriting
        thumbnailOptions.current.delete(page.options);
        setPages((prev) => prev.map((p) => (p.id === page.id ? { ...p } : p)));
      });
    }
  }, [pages]);

  // Thumbnails follow every change to a page, without holding up the change itself
  useEffect(() => {
    // Those of a document that was just opened are stored with it
    if (loadedPagesRef.current === pages) pages.forEach((p) => thumbnailOptions.current.add(p.options));
    for (const { id, image, options } of pages) {
      if (thumbnailOptions.current.has(options)) continue;
      thumbnailOptions.current.add(options);
      renderPageThumbnail(image, options)
        .then((thumbnailUrl) =>
          setPages((prev) =>
            prev.map((p) => (p.id === id && p.options === options ? { ...p, thumbnailUrl } : p)),
          ),
        )
        .catch((err) => console.error('[klikdo-editor] Thumbnail failed:', err));
    }
  }, [pages]);

  const handleRotatePage = () => {
    if (!activePage) return;
    const prevOpts = activePage.options;
    const nextRot = ((prevOpts.rotation + 90) % 360) as 0 | 90 | 180 | 270;
    // The crop turns with the photo, so corners the user adjusted are kept
    const nextOptions: PreprocessOptions = {
      ...prevOpts,
      rotation: nextRot,
      quad: rotateQuadClockwise(prevOpts.quad ?? FULL_QUAD),
      mesh: prevOpts.mesh && rotateMeshClockwise(prevOpts.mesh),
      cover: prevOpts.cover && rotateCoverClockwise(prevOpts.cover),
    };
    setPages((prev) => prev.map((p) => (p.id === activePage.id ? withOptions(p, nextOptions) : p)));
  };

  const handleToggleTidy = () => {
    if (!activePage) return;
    const untidied = !activePage.options.untidied;
    const nextOptions: PreprocessOptions = { ...activePage.options, untidied };
    setPages((prev) => prev.map((p) => (p.id === activePage.id ? withOptions(p, nextOptions) : p)));
    notify(untidied ? 'Halaman ditampilkan seperti di foto' : 'Halaman dirapikan lagi');
  };

  const handleApplyCropQuad = (nextQuad: DocumentQuad) => {
    if (!activePage) return;
    // What was found belongs to the old crop, so the page is looked at again
    const nextOptions: PreprocessOptions = { ...activePage.options, quad: nextQuad, mesh: null, cover: null };
    if (!nextOptions.untidied) tidyLater(activePage.id, nextOptions, findPageTidy(activePage.image, nextOptions));
    setPages((prev) => prev.map((p) => (p.id === activePage.id ? withOptions(p, nextOptions) : p)));
    notify('Crop dokumen berhasil diterapkan');
  };

  const handleAnnotationsChange = (annotations: PdfAnnotation[]) => {
    if (!activePage) return;
    const countBlocks = (list: PdfAnnotation[]) => list.filter((a) => a.type === 'redact').length;
    if (
      activePage.ocrText.trim() &&
      countBlocks(annotations) > countBlocks(activePage.annotations)
    ) {
      notify('Teks OCR dibaca sebelum disensor. Tekan OCR lalu Scan Ulang agar Word & Excel ikut disensor.');
    }
    setPages((prev) =>
      prev.map((p) => (p.id === activePage.id ? { ...p, annotations } : p)),
    );
  };

  const handleMovePage = (id: string, dir: -1 | 1) => {
    setPages((prev) => {
      const idx = prev.findIndex((p) => p.id === id);
      const targetIdx = idx + dir;
      if (idx < 0 || targetIdx < 0 || targetIdx >= prev.length) return prev;
      const next = [...prev];
      [next[idx], next[targetIdx]] = [next[targetIdx], next[idx]];
      return next;
    });
  };

  const handleDeletePage = (id: string) => {
    if (pages.length === 1 && pages[0].id === id) {
      handleClearDocument();
      return;
    }
    setPages((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target && objectUrlsRef.current.has(target.sourceUrl)) {
        URL.revokeObjectURL(target.sourceUrl);
        objectUrlsRef.current.delete(target.sourceUrl);
      }
      const next = prev.filter((p) => p.id !== id);
      if (activePageId === id && next.length > 0) setActivePageId(next[0].id);
      return next;
    });
  };

  const removeStoredDocument = (id: string) => {
    cancelDocumentSave(id);
    setDocuments((prev) => prev.filter((d) => d.id !== id));
    driveBackup.noteDeleted(id);
    setHistory((prev) => {
      const next = prev.filter((item) => item.documentId !== id);
      saveHistory(next);
      return next;
    });
    deleteDocument(id).catch((err) => {
      console.error('[klikdo-library] Delete failed:', err);
      notify('Dokumen gagal dihapus dari perangkat. Coba lagi.');
      listDocuments().then(setDocuments).catch(() => undefined);
    });
  };

  const closeActiveDocument = () => {
    pages.forEach((p) => {
      if (objectUrlsRef.current.has(p.sourceUrl)) {
        URL.revokeObjectURL(p.sourceUrl);
        objectUrlsRef.current.delete(p.sourceUrl);
      }
    });
    setPages([]);
    setActivePageId(null);
    setDocumentId(null);
    setDocTitle(makeDefaultTitle());
    setScreen('main');
  };

  const confirmDelete = (title: string) =>
    window.confirm(
      driveBackup.state.connection
        ? `Hapus "${title}" dari perangkat ini dan dari backup Google Drive? Salinan di Drive masuk ke Sampah Drive selama 30 hari.`
        : `Hapus "${title}" dari perangkat ini? Dokumen tidak bisa dikembalikan.`,
    );

  const handleClearDocument = () => {
    if (!confirmDelete(docTitle)) return;
    if (documentId) removeStoredDocument(documentId);
    closeActiveDocument();
  };

  const handleDeleteDocument = (id: string) => {
    const title = documents.find((d) => d.id === id)?.title ?? 'dokumen ini';
    if (!confirmDelete(title)) return;
    removeStoredDocument(id);
  };

  const openShareSheet = (sharedPages: ScannedPage[]) => {
    if (autoFiling) {
      const others = documents.filter((d) => d.id !== documentId).map((d) => d.title);
      setDocTitle((title) => suggestDocumentName(title, sharedPages[0]?.ocrText ?? '', others));
    }
    setIsShareOpen(true);
  };

  const handleSaveFiling = (id: string, title: string, folder: string) => {
    setFilingId(null);
    const isOpen = id === documentId && pages.length > 0;
    // So that the open document is stored with its last changes before its name changes
    if (isOpen) flushDocumentSave();
    updateDocument(id, () => ({ title, folder }))
      .then((summary) => {
        if (!summary) return;
        if (isOpen && latestDocRef.current.documentId === id) setDocTitle(title);
        showUpdatedDocument(summary);
        notify(folder ? `Disimpan di folder ${folder}` : 'Nama dan folder disimpan');
      })
      .catch((err) => {
        console.error('[klikdo-filing] Change failed:', err);
        notify('Nama dan folder gagal disimpan. Coba lagi.');
      });
  };

  /** Opens a stored document. Returns its pages, or null if it could not be opened. */
  const handleOpenDocument = async (id: string): Promise<ScannedPage[] | null> => {
    const summary = documents.find((d) => d.id === id);
    if (!summary) return null;
    try {
      const loaded = await openDocument(id);
      closeActiveDocument();
      loaded.forEach((p) => objectUrlsRef.current.add(p.sourceUrl));
      loadedPagesRef.current = loaded;
      loadedTitleRef.current = summary.title;
      setPages(loaded);
      setActivePageId(loaded[0]?.id ?? null);
      setDocumentId(id);
      setDocTitle(summary.title);
      setScreen('studio');
      return loaded;
    } catch (err) {
      console.error('[klikdo-library] Open failed:', err);
      notify('Dokumen gagal dibuka. Coba lagi.');
      return null;
    }
  };

  const handleSendDocument = async (id?: string) => {
    if (id) {
      const loaded = await handleOpenDocument(id);
      if (loaded) openShareSheet(loaded);
    } else {
      setScreen('studio');
      openShareSheet(pages);
    }
  };

  /** Shows the page while it is read, and next to the result for checking */
  const showOcrPage = (id: string, canvas: HTMLCanvasElement) => {
    const url = createThumbnailDataUrl(canvas, 1400);
    setOcrImages((prev) => ({ ...prev, [id]: url }));
  };

  const handleStartOcr = async () => {
    if (!activePage || isScanning) return;
    const targetId = activePage.id;
    setIsScanning(true);
    setProgress({ status: 'Menyiapkan dokumen...', progress: 4 });

    try {
      // Feed the high-res cropped document (un-binarized) directly into our dedicated 8-stage OCR pipeline
      await prepareEraser(activePage.image, activePage.options);
      const croppedHighRes = await renderPageForOcr(activePage);
      showOcrPage(targetId, croppedHighRes);
      const result = await runOcrOnCanvas(croppedHighRes, language, (p) => setProgress(p));

      setPages((prev) =>
        prev.map((p) =>
          p.id === targetId
            ? {
                ...p,
                ocrText: result.text,
                ocrWords: result.wordsList,
                lowConfidenceCount: result.lowConfidenceCount,
                ocrEngineUsed: result.engineUsed,
                structuredDoc: result.structured,
                confidence: result.confidence,
                durationMs: result.durationMs,
                language: result.language,
              }
            : p,
        ),
      );

      if (documentId && targetId === pages[0].id) void fileByText(documentId, result.text);

      if (result.text.trim()) {
        const entry: ScanHistoryItem = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          timestamp: Date.now(),
          fileName: docTitle.trim() || activePage.name,
          language: result.language,
          text: result.text,
          confidence: result.confidence,
          thumbnail: createThumbnailDataUrl(croppedHighRes, 120),
          documentId: documentId ?? undefined,
        };
        setHistory((prev) => {
          const next = [entry, ...prev].slice(0, 20);
          saveHistory(next);
          return next;
        });
        notify(
          `OCR selesai (${result.words} kata • akurasi ${result.confidence}%)`,
          'OCR Selesai — KlikDo',
        );
      } else {
        notify('Tidak ada teks terdeteksi. Coba filter Putih Bersih.');
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        notify('OCR dibatalkan');
      } else {
        // errorBanner only renders on the main screen, so use the toast here
        notify(
          err instanceof Error
            ? `Gagal membaca teks: ${err.message}`
            : 'Gagal memproses OCR.',
        );
      }
    } finally {
      setIsScanning(false);
      setProgress(null);
    }
  };

  const handleStartBatchOcr = async () => {
    if (pages.length === 0 || isScanning) return;
    setIsScanning(true);
    let totalWords = 0;

    try {
      for (let idx = 0; idx < pages.length; idx++) {
        const target = pages[idx];
        setProgress({
          status: `Membaca halaman ${idx + 1} dari ${pages.length}...`,
          progress: Math.round((idx / pages.length) * 100),
        });
        await prepareEraser(target.image, target.options);
        const croppedHighRes = await renderPageForOcr(target);
        showOcrPage(target.id, croppedHighRes);
        setReadingPageId(target.id);
        const result = await runOcrOnCanvas(croppedHighRes, language, (p) => {
          const base = (idx / pages.length) * 100;
          const slice = p.progress / pages.length;
          setProgress({
            status: `Hal ${idx + 1}/${pages.length}: ${p.status}`,
            progress: Math.min(99, Math.round(base + slice)),
          });
        });

        totalWords += result.words;
        if (idx === 0 && documentId) void fileByText(documentId, result.text);
        setPages((prev) =>
          prev.map((p) =>
            p.id === target.id
              ? {
                  ...p,
                  ocrText: result.text,
                  ocrWords: result.wordsList,
                  lowConfidenceCount: result.lowConfidenceCount,
                  ocrEngineUsed: result.engineUsed,
                  structuredDoc: result.structured,
                  confidence: result.confidence,
                  durationMs: result.durationMs,
                  language: result.language,
                }
              : p,
          ),
        );
        await new Promise((r) => window.setTimeout(r, 0));
      }

      notify(
        `OCR ${pages.length} halaman selesai (${totalWords} kata terekstrak)`,
        'OCR Multi-Halaman Selesai',
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        notify('OCR dibatalkan');
      } else {
        notify(
          err instanceof Error ? `Gagal memproses OCR: ${err.message}` : 'Gagal memproses OCR.',
        );
      }
    } finally {
      setIsScanning(false);
      setProgress(null);
      setReadingPageId(null);
    }
  };

  const handleCancelOcr = async () => {
    await cancelActiveOcr();
    setIsScanning(false);
    setProgress(null);
    notify('OCR dibatalkan');
  };

  const handleSelectHistory = (item: ScanHistoryItem) => {
    setHistoryOcrText(item.text);
    setHistoryOcrConfidence(item.confidence);
    setHistoryOcrTitle(item.fileName);
    setHistoryOcrId(item.id);
    setIsOcrOpen(true);
  };

  const handleDeleteHistory = (id: string) => {
    setHistory((prev) => {
      const next = prev.filter((item) => item.id !== id);
      saveHistory(next);
      return next;
    });
  };

  const handleClearHistory = () => {
    const warning = driveBackup.state.connection
      ? 'Hapus semua dokumen dan riwayat dari perangkat ini? Backup di Google Drive tidak ikut dihapus.'
      : 'Hapus semua dokumen dan riwayat dari perangkat ini? Tidak bisa dikembalikan.';
    if (!window.confirm(warning)) return;
    if (documentId) cancelDocumentSave(documentId);
    closeActiveDocument();
    setHistory([]);
    saveHistory([]);
    setDocuments([]);
    clearDocuments()
      .then(() => notify('Semua dokumen dan riwayat dihapus'))
      .catch((err) => {
        console.error('[klikdo-library] Clear failed:', err);
        notify('Dokumen gagal dihapus dari perangkat. Coba lagi.');
        listDocuments().then(setDocuments).catch(() => undefined);
      });
  };

  const isViewingHistoryOcr = screen !== 'studio' || !activePage;
  const ocrText = isViewingHistoryOcr ? historyOcrText : activePage?.ocrText ?? historyOcrText;
  const ocrConfidence = isViewingHistoryOcr
    ? historyOcrConfidence
    : activePage?.confidence ?? historyOcrConfidence;
  const ocrTitle = isViewingHistoryOcr ? historyOcrTitle || docTitle : docTitle;

  const handleOcrTextChange = (val: string) => {
    if (activePage && screen === 'studio') {
      setPages((prev) =>
        prev.map((p) => (p.id === activePage.id ? { ...p, ocrText: val } : p)),
      );
    } else {
      setHistoryOcrText(val);
      setHistory((prev) => {
        const next = prev.map((item) => (item.id === historyOcrId ? { ...item, text: val } : item));
        saveHistory(next);
        return next;
      });
    }
  };

  const libraryCount =
    documents.length +
    history.filter((h) => !h.documentId || !documents.some((d) => d.id === h.documentId)).length;

  const ocrPanel: OcrPanelProps = {
    docTitle: ocrTitle,
    text: ocrText,
    structuredDoc: screen === 'studio' ? activePage?.structuredDoc : null,
    confidence: ocrConfidence,
    lowConfidenceCount: screen === 'studio' ? activePage?.lowConfidenceCount ?? 0 : 0,
    language,
    isScanning,
    progress,
    pageImage:
      screen === 'studio'
        ? ocrImages[(isScanning && readingPageId) || activePage?.id || ''] ||
          (activePage?.ocrText ? undefined : activePage?.thumbnailUrl)
        : undefined,
    canScan: Boolean(activePage && screen === 'studio'),
    totalPages: pages.length,
    isPro: license.isPro,
    onLanguageChange: setLanguage,
    onStartScan: () => void handleStartOcr(),
    onStartBatchScan: () => void handleStartBatchOcr(),
    onCancelScan: () => void handleCancelOcr(),
    onChangeText: handleOcrTextChange,
    onCleanText: () => {
      handleOcrTextChange(cleanOcrText(ocrText));
      notify('Teks dirapikan');
    },
    onDocumentExported: handleDocumentExported,
    onRequirePro: (reason) => openUpgradeModal(reason),
    onClose: () => setIsOcrOpen(false),
    onNotify: notify,
  };

  const filingDocument = documents.find((d) => d.id === filingId);

  const helpMenu: Menu = {
    label: 'Bantuan',
    entries: [
      { label: 'Panduan', onSelect: () => setLegalDoc('guide') },
      {
        label: 'Tanya lewat WhatsApp',
        onSelect: () => sendToWindows({ type: 'openUrl', url: buildWhatsAppSupportUrl(deviceId) }),
      },
      null,
      {
        label: 'Tampilan gelap',
        checked: theme === 'dark',
        onSelect: () => setTheme((t) => (t === 'light' ? 'dark' : 'light')),
      },
      null,
      { label: 'Syarat Layanan', onSelect: () => setLegalDoc('terms') },
      { label: 'Kebijakan Privasi', onSelect: () => setLegalDoc('privacy') },
    ],
  };

  const navItems: { id: MainTab; label: string; icon: typeof Home }[] = [
    { id: 'home', label: 'Beranda', icon: Home },
    { id: 'files', label: 'File', icon: Folder },
    { id: 'tools', label: 'Pintar', icon: Sparkles },
    { id: 'settings', label: 'Pengaturan', icon: Settings },
  ];

  const settingsView = (
    <SettingsView
      theme={theme}
      defaultFilter={defaultFilter}
      defaultLanguage={language}
      autoFiling={autoFiling}
      onAutoFilingChange={setAutoFiling}
      historyCount={libraryCount}
      authUser={authUser}
      authBusy={authBusy}
      driveBackup={driveBackupReady || driveBackup.state.connection ? driveBackup : null}
      license={license}
      usage={usage}
      deviceId={deviceId}
      deviceInfo={deviceInfo}
      notifEnabled={notifEnabled}
      canInstallPwa={Boolean(installPromptEvent)}
      onInstallPwa={() => void handleInstallPwa()}
      onSignInGoogle={() => void handleSignInGoogle()}
      onSignOut={() => void handleSignOutGoogle()}
      onOpenAdminPortal={navigateToAdmin}
      transfersWaiting={transfersWaiting}
      onOpenInvite={() => setIsInviteOpen(true)}
      onOpenDeviceLink={() => setIsDeviceLinkOpen(true)}
      onOpenLegalDoc={setLegalDoc}
      onToggleNotifications={() => void handleToggleNotifications()}
      onTestNotification={handleTestNotification}
      onOpenUpgradeModal={() => openUpgradeModal()}
      onToggleTheme={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
      onDefaultFilterChange={setDefaultFilter}
      onDefaultLanguageChange={setLanguage}
      onClearHistory={handleClearHistory}
      onNotify={notify}
    />
  );

  return (
    <div className="kd-app">
      {/* Silky KlikDo Brand Splash (exact match to mockup screen 1, with non-document lens logo) */}
      {showSplash && (
        <div className="kd-splash" aria-hidden="true">
          <div className="kd-splash-logo">
            <BrandLogo size={92} />
          </div>
          <h1 className="kd-splash-wordmark">
            Klik<strong>Do</strong>
          </h1>
          <p className="kd-splash-tagline">Scan. Save. Organize.</p>
          <span className="kd-splash-spinner" />
        </div>
      )}

      <input
        ref={galleryInputRef}
        type="file"
        accept="image/*"
        multiple
        className="sr-only"
        onChange={(e) => {
          if (e.target.files?.length) {
            const shouldAppend = pendingAppendModeRef.current;
            pendingAppendModeRef.current = false;
            void handleAddFiles(e.target.files, false, shouldAppend);
          }
          e.target.value = '';
        }}
      />

      {screen === 'main' && !welcomeDone && !proPromoOpen && (
        <WelcomeView
          authBusy={authBusy || (returnedFromGoogle && authLoading)}
          isInvited={isInvited}
          onSignInGoogle={() => void handleSignInGoogle()}
          onInviteCode={acceptInvite}
          onContinueAsGuest={() => {
            if (isProIntroDue()) setProPromoOpen(true);
            finishWelcome();
          }}
          onOpenLegal={setLegalDoc}
          onOpenProPromo={() => setProPromoOpen(true)}
        />
      )}

      {screen === 'main' && proPromoOpen && (
        <ProPromoView
          onFinish={() => setProPromoOpen(false)}
          onOpenPlans={() => {
            setProPromoOpen(false);
            openUpgradeModal();
          }}
        />
      )}

      {screen === 'main' && welcomeDone && proPopupOpen && !proPromoOpen && (
        <ProPopup
          onClose={() => setProPopupOpen(false)}
          onOpenPlans={() => {
            setProPopupOpen(false);
            openUpgradeModal();
          }}
          onOpenFeatures={() => setProPromoOpen(true)}
        />
      )}

      {desktop && isDesktop && screen === 'main' && welcomeDone && !proPromoOpen && (
        <desktop.DesktopMain
          tab={activeTab}
          onTabChange={setActiveTab}
          scanSource={scanSource}
          license={license}
          usage={usage}
          documents={documents}
          history={history}
          openDocumentId={pages.length > 0 ? documentId : null}
          folderById={folderById}
          onFileDocument={setFilingId}
          openDocTitle={pages.length > 0 ? docTitle : null}
          helpMenu={helpMenu}
          error={errorBanner}
          settings={settingsView}
          onDismissError={() => setErrorBanner(null)}
          onChooseScanSource={handleChooseScanSource}
          onOpenCamera={(batch) => openCamera(batch)}
          onOpenFiles={(files) => void handleOpenFiles(files, false)}
          onScanned={handleMachineScan}
          onScanningChange={setIsMachineScanning}
          onOpenDocument={(id) => {
            if (id === documentId && pages.length > 0) setScreen('studio');
            else void handleOpenDocument(id);
          }}
          onSendDocument={(id) =>
            void handleSendDocument(id === documentId && pages.length > 0 ? undefined : id)
          }
          onDeleteDocument={(id) => {
            if (id === documentId && pages.length > 0) handleClearDocument();
            else handleDeleteDocument(id);
          }}
          onSelectHistory={handleSelectHistory}
          onDeleteHistory={handleDeleteHistory}
          onOpenDeviceLink={() => setIsDeviceLinkOpen(true)}
          onOpenInvite={() => setIsInviteOpen(true)}
          onOpenUpgradeModal={() => openUpgradeModal()}
          onOpenAdmin={authUser?.isAdmin ? navigateToAdmin : undefined}
          transfersWaiting={transfersWaiting}
          onOpenPdfConverter={handleOpenPdfConverter}
          onOpenSmartTool={handleOpenSmartTool}
          onOpenIdCard={handleOpenIdCard}
          onOpenPassPhoto={() => void handleOpenPassPhoto()}
          onOpenQrScanner={() => void handleOpenQrTool('scan')}
          onOpenQrMaker={() => void handleOpenQrTool('make')}
          onNotify={notify}
        />
      )}

      {desktop && isDesktop && screen === 'studio' && activePage && (
        <desktop.DesktopEditor
          docTitle={docTitle}
          pages={pages}
          activePage={activePage}
          isPro={license.isPro}
          ocr={ocrPanel}
          pane={editorPane}
          onPaneChange={setEditorPane}
          helpMenu={helpMenu}
          onBackHome={() => {
            setActiveTab('home');
            setScreen('main');
          }}
          onNewScan={() => {
            setActiveTab('scan');
            setScreen('main');
          }}
          onDocTitleChange={setDocTitle}
          onSelectPage={setActivePageId}
          onMovePage={handleMovePage}
          onDeletePage={handleDeletePage}
          onFilterChange={handleFilterChange}
          onEraserModeChange={handleEraserModeChange}
          onBrushChange={handleBrushChange}
          onRequirePro={(reason) => openUpgradeModal(reason)}
          onRotatePage={handleRotatePage}
          onApplyCropQuad={handleApplyCropQuad}
          onToggleTidy={handleToggleTidy}
          onAnnotationsChange={handleAnnotationsChange}
          onOpenCamera={() => openCamera(true, true)}
          onOpenMachineScan={handleOpenMachineScan}
          onAddFiles={(files) => void handleOpenFiles(files, true)}
          onOpenFiles={(files) => void handleOpenFiles(files, false)}
          onOpenShare={() => openShareSheet(pages)}
        />
      )}

      {!isDesktop && screen === 'main' && welcomeDone && !proPromoOpen && (
        <div className="kd-shell">
          {/* Desktop Sidebar matching KlikDo Blue & White theme */}
          <aside className="kd-sidebar" aria-label="Navigasi utama">
            <div className="kd-sidebar-brand">
              <BrandLogo size={32} />
              <div>
                <div className="kd-wordmark-text lg">
                  Klik<strong>Do</strong>
                </div>
                <span className="kd-brand-tag">Scan. Save. Organize.</span>
              </div>
            </div>

            <button
              type="button"
              className="kd-btn kd-btn-primary kd-sidebar-scan-btn"
              onClick={() => openCamera(false)}
            >
              <Camera size={18} />
              <span>Mulai Scan</span>
            </button>

            <nav className="kd-side-nav">
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`kd-side-item ${activeTab === item.id ? 'active' : ''}`}
                    onClick={() => setActiveTab(item.id)}
                  >
                    <Icon size={19} />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>

            {authUser?.isAdmin && (
              <button
                type="button"
                className="kd-side-item kd-side-admin"
                onClick={navigateToAdmin}
              >
                <LayoutDashboard size={19} />
                <span>Portal Admin{transfersWaiting > 0 && ` (${transfersWaiting})`}</span>
              </button>
            )}

            <button
              type="button"
              className={`kd-sidebar-pro-card ${license.isPro ? 'is-pro' : ''}`}
              onClick={() => openUpgradeModal()}
            >
              {license.isPro ? <ShieldCheck size={18} /> : <Zap size={18} />}
              <div>
                <strong>
                  {license.isPro ? `KlikDo ${formatPlanLabel(license)}` : 'Upgrade KlikDo Pro'}
                </strong>
                <span>
                  {license.isPro
                    ? 'Aktif • Tanpa batas'
                    : `Gratis ${usage.count}/${usage.limit} dok • Rp 9.900/bln`}
                </span>
              </div>
            </button>
          </aside>

          {/* Main Tab Content */}
          <main className="kd-main">
            {errorBanner && (
              <div className="kd-error-banner" role="alert">
                <AlertTriangle size={16} />
                <span>{errorBanner}</span>
                <button type="button" onClick={() => setErrorBanner(null)}>
                  ×
                </button>
              </div>
            )}

            {(activeTab === 'home' || activeTab === 'scan') && (
              <HomeView
                docTitle={docTitle}
                pages={pages}
                historyCount={libraryCount}
                recentDocuments={
                  pages.length > 0 ? documents.filter((d) => d.id !== documentId) : documents
                }
                license={license}
                usage={usage}
                onOpenCamera={(batch) => openCamera(batch, false)}
                onAddFiles={(files) => void handleAddFiles(files, false, false)}
                onOpenOcrFromHome={(files) => {
                  if (files && files.length > 0) {
                    void handleAddFiles(files, true, false);
                  } else {
                    setScreen('studio');
                    setIsOcrOpen(true);
                  }
                }}
                onOpenPdfConverter={handleOpenPdfConverter}
                onOpenMachineScan={
                  deviceInfo.os === 'Windows' ? handleOpenMachineScan : undefined
                }
                onOpenQrScanner={() => void handleOpenQrTool('scan')}
                onOpenQrMaker={() => void handleOpenQrTool('make')}
                onOpenFilesTab={() => setActiveTab('files')}
                onOpenDocument={(id) => void handleOpenDocument(id)}
                onOpenUpgradeModal={() => openUpgradeModal()}
                onOpenSettingsTab={() => setActiveTab('settings')}
                onOpenInvite={() => setIsInviteOpen(true)}
                onOpenInfoBanner={(id) => {
                  if (id === 'windows') window.open(WINDOWS_APP_URL, '_blank', 'noopener');
                  else setIsInviteOpen(true);
                }}
                canInstallWindowsApp={deviceInfo.os === 'Windows' && !isWindowsApp()}
                onOpenDeviceLink={() => setIsDeviceLinkOpen(true)}
                onResumeDocument={() => setScreen('studio')}
              />
            )}

            {activeTab === 'files' && (
              <FilesView
                docTitle={docTitle}
                pages={pages}
                documents={documents}
                activeDocumentId={documentId}
                folderById={folderById}
                onFileDocument={setFilingId}
                history={history}
                onResumeDocument={() => setScreen('studio')}
                onClearDocument={handleClearDocument}
                onOpenDocument={(id) => void handleOpenDocument(id)}
                onDeleteDocument={handleDeleteDocument}
                onSendDocument={(id) => void handleSendDocument(id)}
                onSelectHistory={handleSelectHistory}
                onDeleteHistory={handleDeleteHistory}
                onOpenCamera={() => openCamera(false)}
              />
            )}

            {activeTab === 'tools' && (
              <ToolsView
                license={license}
                usage={usage}
                onOpenUpgradeModal={(reason) => openUpgradeModal(reason ?? null)}
                onOpenPdfConverter={handleOpenPdfConverter}
                onOpenQrScanner={() => void handleOpenQrTool('scan')}
                onOpenQrMaker={() => void handleOpenQrTool('make')}
                onOpenSmartTool={handleOpenSmartTool}
                onOpenIdCard={handleOpenIdCard}
                onOpenPassPhoto={() => void handleOpenPassPhoto()}
                onOpenBatchCamera={() => openCamera(true)}
              />
            )}

            {activeTab === 'settings' && settingsView}
          </main>

          {/* Mobile 4-Tab Bottom Navigation (Exact match to KlikDo mockup: Beranda | File | Pintar | Pengaturan) */}
          <nav className="kd-bottom-nav" aria-label="Menu bawah">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`kd-bnav-item ${activeTab === item.id ? 'active' : ''}`}
                  onClick={() => setActiveTab(item.id)}
                >
                  <Icon size={21} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>
      )}

      {!isDesktop && screen === 'studio' && activePage && (
        <DocumentStudio
          docTitle={docTitle}
          pages={pages}
          activePage={activePage}
          isScanning={isScanning}
          isPro={license.isPro}
          onBackHome={() => setScreen('main')}
          onDocTitleChange={setDocTitle}
          onSelectPage={setActivePageId}
          onMovePage={handleMovePage}
          onDeletePage={handleDeletePage}
          onFilterChange={handleFilterChange}
          onEraserModeChange={handleEraserModeChange}
          onBrushChange={handleBrushChange}
          onRequirePro={(reason) => openUpgradeModal(reason)}
          onRotatePage={handleRotatePage}
          onApplyCropQuad={handleApplyCropQuad}
          onToggleTidy={handleToggleTidy}
          onAnnotationsChange={handleAnnotationsChange}
          onOpenCamera={(batch) => openCamera(batch, true)}
          onAddFiles={(files) => void handleAddFiles(files, false, true)}
          onOpenOcr={() => setIsOcrOpen(true)}
          onOpenShare={() => openShareSheet(pages)}
        />
      )}

      {screen === 'admin' && (
        <AdminPortalView
          authUser={authUser}
          authLoading={authLoading}
          onSignInGoogle={() => void handleSignInGoogle()}
          onSignOut={() => void handleSignOutGoogle()}
          onBackToApp={navigateBackFromAdmin}
          onNotify={notify}
        />
      )}

      <CameraModal
        isOpen={isCameraOpen}
        initialBatchMode={cameraBatchMode}
        onClose={closeCamera}
        onShotAdded={handleShotAdded}
        onShotRemoved={handleShotRemoved}
        onCapturingChange={handleCapturingChange}
        onCaptureBatch={(files) => {
          cameraShotsRef.current.clear();
          const shouldAppend = pendingAppendModeRef.current;
          pendingAppendModeRef.current = false;
          void handleAddFiles(files, false, shouldAppend);
        }}
        onCameraReady={prewarmDocumentDetector}
        onPickGallery={() => galleryInputRef.current?.click()}
      />

      {scanJob && <ScanProgressOverlay job={scanJob} onHide={() => setScanJob(null)} />}

      <PdfConverterSheet
        isOpen={isPdfConverterOpen}
        defaultLanguage={language}
        onClose={() => setIsPdfConverterOpen(false)}
        onNotify={notify}
      />

      <SmartPdfToolsModal
        tool={activeSmartTool}
        onClose={() => setActiveSmartTool(null)}
        onNotify={notify}
      />

      <IdCardSheet
        isOpen={isIdCardOpen}
        onClose={() => setIsIdCardOpen(false)}
        onNotify={notify}
      />

      <Suspense fallback={null}>
        {isPassPhotoOpen && <PassPhotoSheet onClose={() => setIsPassPhotoOpen(false)} onNotify={notify} />}
        {qrTool === 'scan' && <QrScannerView onClose={() => setQrTool(null)} onNotify={notify} />}
        {qrTool === 'make' && <QrMakerSheet onClose={() => setQrTool(null)} onNotify={notify} />}
      </Suspense>

      <OcrSheet {...ocrPanel} isOpen={isOcrOpen} />

      {filingDocument && (
        <DocumentFilingSheet
          key={filingDocument.id}
          title={filingDocument.id === documentId && pages.length > 0 ? docTitle : filingDocument.title}
          folder={folderById.get(filingDocument.id) ?? ''}
          folders={[...new Set(folderById.values())]}
          onSave={(title, folder) => handleSaveFiling(filingDocument.id, title, folder)}
          onClose={() => setFilingId(null)}
        />
      )}

      <ShareSheet
        isOpen={isShareOpen}
        docTitle={docTitle}
        pages={pages}
        activePage={activePage}
        isPro={license.isPro}
        usage={usage}
        onDocTitleChange={setDocTitle}
        onClose={() => setIsShareOpen(false)}
        onOpenOcr={openOcr}
        onDocumentExported={handleDocumentExported}
        onRequirePro={(reason) => openUpgradeModal(reason)}
        onOpenDeviceLink={() => {
          setIsShareOpen(false);
          setIsDeviceLinkOpen(true);
        }}
        onNotify={notify}
      />

      <UpgradeProModal
        isOpen={upgradeModal.isOpen}
        reason={upgradeModal.reason}
        initialTier={upgradeModal.tier}
        authUser={authUser}
        authBusy={authBusy}
        license={license}
        usage={usage}
        onSignInGoogle={() => void handleSignInGoogle()}
        onLicenseActivated={(next) => {
          setLicense(next);
          saveCachedLicense(next);
        }}
        onClose={() => setUpgradeModal((prev) => ({ ...prev, isOpen: false }))}
        onNotify={notify}
      />

      <InviteSheet
        isOpen={isInviteOpen}
        authUser={authUser}
        authBusy={authBusy}
        deviceId={deviceId}
        onSignInGoogle={() => void handleSignInGoogle()}
        onLicenseChanged={(next) => {
          setLicense(next);
          saveCachedLicense(next);
        }}
        onClose={() => setIsInviteOpen(false)}
        onNotify={notify}
      />

      {isMachineScanOpen && (
        <MachineScanSheet
          openDocTitle={pages.length > 0 ? docTitle : null}
          addByDefault={screen === 'studio'}
          onScanned={handleMachineScan}
          onClose={() => setIsMachineScanOpen(false)}
          onNotify={notify}
        />
      )}

      {openingFile && (
        <div className="kw-opening" role="status">
          <Loader2 size={18} className="kd-spin" />
          <span>{openingFile}</span>
        </div>
      )}

      {scannerFolder.waitingCount > 0 && !isMachineScanning && (
        <div className="kd-scan-waiting" role="status">
          <span>{scannerFolder.waitingCount} halaman baru dari folder scanner</span>
          <div>
            {screen === 'studio' && (
              <button
                type="button"
                className="cs-btn cs-btn-secondary"
                onClick={() => scannerFolder.openWaiting(true)}
              >
                Tambahkan ke Sini
              </button>
            )}
            <button
              type="button"
              className="kd-btn kd-btn-primary"
              onClick={() => scannerFolder.openWaiting(false)}
            >
              Buka
            </button>
            <button
              type="button"
              className="cs-icon-btn"
              onClick={scannerFolder.dismissWaiting}
              aria-label="Abaikan"
            >
              ×
            </button>
          </div>
        </div>
      )}

      <DeviceLinkSheet
        isOpen={isDeviceLinkOpen}
        link={deviceLink}
        authUser={authUser}
        authBusy={authBusy}
        documents={documents}
        openDocumentId={pages.length > 0 ? documentId : null}
        onSignInGoogle={() => void handleSignInGoogle()}
        onClose={() => setIsDeviceLinkOpen(false)}
      />

      <LegalHelpModal kind={legalDoc} onClose={() => setLegalDoc(null)} />

      {toast && (
        <div className="kd-toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}
