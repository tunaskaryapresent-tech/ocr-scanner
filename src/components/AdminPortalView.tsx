import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BarChart3,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  Crown,
  FileCheck2,
  Gift,
  Landmark,
  Loader2,
  LogOut,
  Printer,
  RefreshCw,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  TrendingUp,
  UserCheck,
  Users,
  Wallet,
} from 'lucide-react';
import {
  fetchAdminOverview,
  runAdminUserAction,
  type AdminOverviewData,
  type AdminUserItem,
  type KlikDoAuthUser,
} from '../utils/authAndBilling';
import {
  PAYMENT_CONFIG,
  formatIndonesianDate,
  formatOrderLabel,
  formatPlanLabel,
  formatRupiah,
  type OrderPlanType,
} from '../utils/licenseManager';
import { isSupabaseConfigured } from '../utils/supabaseClient';
import { AdminAffiliatePanel } from './AdminAffiliatePanel';
import { AdminTransferPanel } from './AdminTransferPanel';
import { BrandLogo } from './BrandLogo';
import { GoogleLogoSvg } from './UpgradeProModal';

interface AdminPortalViewProps {
  authUser: KlikDoAuthUser | null;
  authLoading: boolean;
  onSignInGoogle: () => void;
  onSignOut: () => void;
  onBackToApp: () => void;
  onNotify: (msg: string) => void;
}

type AdminTab = 'overview' | 'transfer' | 'users' | 'transactions' | 'affiliate' | 'system';
type UserFilter = 'all' | 'pro' | 'free' | 'admin';
type TxFilter = 'all' | 'paid' | 'pending' | 'other';

function formatShortDateTime(iso: string | null): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function AdminPortalView({
  authUser,
  authLoading,
  onSignInGoogle,
  onSignOut,
  onBackToApp,
  onNotify,
}: AdminPortalViewProps) {
  const [tab, setTab] = useState<AdminTab>('overview');
  const [data, setData] = useState<AdminOverviewData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyUserId, setBusyUserId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [userFilter, setUserFilter] = useState<UserFilter>('all');
  const [txFilter, setTxFilter] = useState<TxFilter>('all');
  const [copiedWebhook, setCopiedWebhook] = useState(false);

  const loadOverview = useCallback(async () => {
    if (!authUser?.isAdmin) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAdminOverview();
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat data Portal Admin.');
    } finally {
      setLoading(false);
    }
  }, [authUser?.isAdmin]);

  useEffect(() => {
    if (authUser?.isAdmin) {
      void loadOverview();
    }
  }, [authUser?.isAdmin, loadOverview]);

  const filteredUsers = useMemo(() => {
    if (!data) return [];
    const q = searchQuery.trim().toLowerCase();
    return data.users.filter((u) => {
      const matchesQ =
        !q ||
        u.email.toLowerCase().includes(q) ||
        (u.fullName || '').toLowerCase().includes(q) ||
        (u.deviceInfo || '').toLowerCase().includes(q);
      if (!matchesQ) return false;
      if (userFilter === 'pro') return u.isPro;
      if (userFilter === 'free') return !u.isPro;
      if (userFilter === 'admin') return u.role === 'admin';
      return true;
    });
  }, [data, searchQuery, userFilter]);

  const filteredTransactions = useMemo(() => {
    if (!data) return [];
    const q = searchQuery.trim().toLowerCase();
    return data.transactions.filter((t) => {
      const matchesQ =
        !q ||
        t.orderId.toLowerCase().includes(q) ||
        t.userEmail.toLowerCase().includes(q);
      if (!matchesQ) return false;
      if (txFilter === 'paid') return t.status === 'paid';
      if (txFilter === 'pending') return t.status === 'pending';
      if (txFilter === 'other') return t.status !== 'paid' && t.status !== 'pending';
      return true;
    });
  }, [data, searchQuery, txFilter]);

  const handleUserAction = async (
    user: AdminUserItem,
    payload: {
      action: 'set_plan' | 'set_role';
      plan?: 'free' | OrderPlanType;
      role?: 'user' | 'admin';
    },
  ) => {
    setBusyUserId(user.id);
    try {
      const res = await runAdminUserAction({ ...payload, userId: user.id });
      onNotify(res.message);
      await loadOverview();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memperbarui pengguna.');
    } finally {
      setBusyUserId(null);
    }
  };

  const handleCopyWebhook = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedWebhook(true);
      onNotify('URL Webhook Midtrans disalin');
      window.setTimeout(() => setCopiedWebhook(false), 1800);
    } catch {
      onNotify(url);
    }
  };

  // Guard 1: Supabase not configured yet
  if (!isSupabaseConfigured) {
    return (
      <div className="kd-admin-gate">
        <div className="kd-admin-gate-card">
          <BrandLogo size={56} />
          <h2>Portal Admin KlikDo</h2>
          <p>
            Hubungkan Supabase & Midtrans di Environment Variables Vercel agar Portal Admin, Login Google, dan Pembayaran QRIS Otomatis aktif sepenuhnya.
          </p>
          <div className="kd-admin-env-list">
            <code>VITE_SUPABASE_URL</code>
            <code>VITE_SUPABASE_ANON_KEY</code>
            <code>SUPABASE_SERVICE_ROLE_KEY</code>
            <code>MIDTRANS_SERVER_KEY</code>
            <code>ADMIN_EMAILS</code>
          </div>
          <button type="button" className="kd-save-primary-btn" onClick={onBackToApp}>
            <ArrowLeft size={16} />
            <span>Kembali ke Aplikasi</span>
          </button>
        </div>
      </div>
    );
  }

  // Guard 2: Auth still checking
  if (authLoading) {
    return (
      <div className="kd-admin-gate">
        <div className="kd-admin-gate-card">
          <Loader2 size={32} className="kd-spin" />
          <h3>Memverifikasi Sesi Admin...</h3>
        </div>
      </div>
    );
  }

  // Guard 3: Not signed in with Google
  if (!authUser) {
    return (
      <div className="kd-admin-gate">
        <div className="kd-admin-gate-card">
          <BrandLogo size={56} />
          <h2>Portal Admin KlikDo</h2>
          <p>
            Masuk menggunakan <strong>Akun Google Admin</strong> Anda untuk mengelola pengguna, memantau statistik, dan mengonfirmasi pembayaran.
          </p>
          <button type="button" className="kd-google-btn" onClick={onSignInGoogle}>
            <GoogleLogoSvg />
            <span>Masuk Admin dengan Google</span>
          </button>
          <button type="button" className="kd-admin-ghost-btn" onClick={onBackToApp}>
            <ArrowLeft size={15} />
            <span>Kembali ke Aplikasi KlikDo</span>
          </button>
        </div>
      </div>
    );
  }

  // Guard 4: Logged in, but not an Admin
  if (!authUser.isAdmin) {
    return (
      <div className="kd-admin-gate">
        <div className="kd-admin-gate-card">
          <div className="kd-admin-denied-icon">
            <ShieldAlert size={36} />
          </div>
          <h2>Akses Khusus Admin</h2>
          <p>
            Akun <strong>{authUser.email}</strong> tidak memiliki hak akses Portal Admin. Tambahkan email Anda ke variabel <code>ADMIN_EMAILS</code> di Vercel Settings lalu refresh.
          </p>
          <div className="kd-admin-gate-actions">
            <button type="button" className="kd-save-primary-btn" onClick={onBackToApp}>
              <ArrowLeft size={16} />
              <span>Kembali ke KlikDo</span>
            </button>
            <button type="button" className="kd-admin-ghost-btn" onClick={onSignOut}>
              <LogOut size={15} />
              <span>Ganti Akun Google</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  const maxDailyUsers = Math.max(1, ...(data?.dailyStats.map((d) => d.users) || [1]));
  const maxDailyRevenue = Math.max(1, ...(data?.dailyStats.map((d) => d.revenue) || [1]));
  const proRate =
    data && data.stats.totalUsers > 0
      ? Math.round((data.stats.activeProUsers / data.stats.totalUsers) * 100)
      : 0;

  return (
    <div className="kd-admin-shell">
      <header className="kd-admin-topbar">
        <div className="kd-admin-topbar-left">
          <button
            type="button"
            className="kd-plain-icon-btn"
            onClick={onBackToApp}
            title="Kembali ke Aplikasi"
          >
            <ArrowLeft size={20} />
          </button>
          <BrandLogo size={34} />
          <div>
            <h1>Portal Admin KlikDo</h1>
            <span>
              {authUser.email}
              {data && (
                <>
                  {' '}•{' '}
                  <em
                    className={`kd-admin-mode-pill ${
                      data.system.midtransMode === 'production' ? 'live' : 'sandbox'
                    }`}
                  >
                    Midtrans {data.system.midtransMode === 'production' ? 'LIVE' : 'Sandbox'}
                  </em>
                </>
              )}
            </span>
          </div>
        </div>

        <div className="kd-admin-topbar-right">
          <button
            type="button"
            className="kd-setting-pill"
            disabled={loading}
            onClick={() => void loadOverview()}
          >
            <RefreshCw size={14} className={loading ? 'kd-spin' : ''} />
            <span>Muat Ulang</span>
          </button>
          <button type="button" className="kd-setting-pill danger" onClick={onSignOut}>
            <LogOut size={14} />
            <span>Keluar</span>
          </button>
        </div>
      </header>

      <nav className="kd-admin-tabs" aria-label="Menu Portal Admin">
        {(
          [
            ['overview', 'Ringkasan', BarChart3],
            [
              'transfer',
              data?.stats.transfersToReview ? `Transfer (${data.stats.transfersToReview})` : 'Transfer',
              Landmark,
            ],
            ['users', `Pengguna (${data?.stats.totalUsers ?? 0})`, Users],
            ['transactions', `Transaksi (${data?.transactions.length ?? 0})`, CreditCard],
            ['affiliate', 'Affiliate', Gift],
            ['system', 'Midtrans & Sistem', Settings2],
          ] as [AdminTab, string, typeof BarChart3][]
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            className={`kd-admin-tab ${tab === id ? 'active' : ''}`}
            onClick={() => setTab(id)}
          >
            <Icon size={15} />
            <span>{label}</span>
          </button>
        ))}
      </nav>

      <main className="kd-admin-main">
        {error && (
          <div className="kd-error-banner" role="alert">
            <ShieldAlert size={16} />
            <span>{error}</span>
          </div>
        )}

        {loading && !data ? (
          <div className="kd-admin-loading">
            <Loader2 size={28} className="kd-spin" />
            <span>Memuat analitik & data pengguna...</span>
          </div>
        ) : data ? (
          <>
            {tab === 'overview' && (
              <div className="kd-admin-section">
                <div className="kd-admin-kpi-grid">
                  <div className="kd-admin-kpi-card accent-blue">
                    <div className="kd-admin-kpi-head">
                      <span>Total Pengguna</span>
                      <Users size={18} />
                    </div>
                    <strong>{data.stats.totalUsers.toLocaleString('id-ID')}</strong>
                    <small>
                      +{data.stats.newUsersToday} hari ini • +{data.stats.newUsers7d} (7 hari)
                    </small>
                  </div>

                  <div className="kd-admin-kpi-card accent-emerald">
                    <div className="kd-admin-kpi-head">
                      <span>Pengguna Pro Aktif</span>
                      <Crown size={18} />
                    </div>
                    <strong>{data.stats.activeProUsers.toLocaleString('id-ID')}</strong>
                    <small>
                      Bulanan: {data.stats.monthlyProUsers} • Tahunan: {data.stats.yearlyProUsers} • Windows:{' '}
                      {data.stats.windowsProUsers} ({proRate}%)
                    </small>
                  </div>

                  <div className="kd-admin-kpi-card accent-indigo">
                    <div className="kd-admin-kpi-head">
                      <span>Total Pendapatan</span>
                      <Wallet size={18} />
                    </div>
                    <strong>{formatRupiah(data.stats.totalRevenue)}</strong>
                    <small>{data.stats.paidTransactionsCount} transaksi lunas</small>
                  </div>

                  <div className="kd-admin-kpi-card accent-amber">
                    <div className="kd-admin-kpi-head">
                      <span>Pendapatan Bulan Ini</span>
                      <TrendingUp size={18} />
                    </div>
                    <strong>{formatRupiah(data.stats.revenueThisMonth)}</strong>
                    <small>{data.stats.pendingTransactionsCount} menunggu dibayar</small>
                  </div>

                  <div className="kd-admin-kpi-card">
                    <div className="kd-admin-kpi-head">
                      <span>Pengguna Gratis</span>
                      <UserCheck size={18} />
                    </div>
                    <strong>{data.stats.freeUsers.toLocaleString('id-ID')}</strong>
                    <small>Potensi upgrade ke Pro</small>
                  </div>

                  <div className="kd-admin-kpi-card">
                    <div className="kd-admin-kpi-head">
                      <span>Ekspor Dokumen</span>
                      <FileCheck2 size={18} />
                    </div>
                    <strong>{data.stats.totalExports.toLocaleString('id-ID')}</strong>
                    <small>Total ekspor tercatat bulan ini</small>
                  </div>
                </div>

                {data.stats.transfersToReview > 0 && (
                  <button type="button" className="kd-tf-alert" onClick={() => setTab('transfer')}>
                    <Landmark size={18} />
                    <span>
                      <strong>{data.stats.transfersToReview} bukti transfer</strong> menunggu konfirmasi Anda
                    </span>
                  </button>
                )}

                {/* 7-Day Visual Charts */}
                <div className="kd-admin-charts-grid">
                  <div className="kd-admin-panel">
                    <h3>Pendaftaran Pengguna (7 Hari Terakhir)</h3>
                    <div className="kd-admin-bars">
                      {data.dailyStats.map((day) => (
                        <div key={day.date} className="kd-admin-bar-col">
                          <span className="kd-admin-bar-val">{day.users}</span>
                          <div className="kd-admin-bar-track">
                            <div
                              className="kd-admin-bar-fill blue"
                              style={{
                                height: `${Math.max(8, Math.round((day.users / maxDailyUsers) * 100))}%`,
                              }}
                            />
                          </div>
                          <small>{day.label}</small>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="kd-admin-panel">
                    <h3>Pendapatan Harian (7 Hari Terakhir)</h3>
                    <div className="kd-admin-bars">
                      {data.dailyStats.map((day) => (
                        <div key={day.date} className="kd-admin-bar-col">
                          <span className="kd-admin-bar-val">
                            {day.revenue > 0 ? `${Math.round(day.revenue / 1000)}k` : '0'}
                          </span>
                          <div className="kd-admin-bar-track">
                            <div
                              className="kd-admin-bar-fill emerald"
                              style={{
                                height: `${Math.max(8, Math.round((day.revenue / maxDailyRevenue) * 100))}%`,
                              }}
                            />
                          </div>
                          <small>{day.label}</small>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Latest Transactions Preview */}
                <div className="kd-admin-panel">
                  <div className="kd-admin-panel-head">
                    <h3>Transaksi Terbaru</h3>
                    <button
                      type="button"
                      className="kd-admin-link-btn"
                      onClick={() => setTab('transactions')}
                    >
                      Lihat Semua →
                    </button>
                  </div>
                  {data.transactions.length === 0 ? (
                    <p className="kd-admin-empty">Belum ada transaksi.</p>
                  ) : (
                    <div className="kd-admin-tx-list">
                      {data.transactions.slice(0, 6).map((t) => (
                        <div key={t.id} className="kd-admin-tx-row">
                          <div>
                            <strong>{t.userEmail}</strong>
                            <span>
                              {t.orderId} • {formatOrderLabel(t.plan)} •{' '}
                              {formatShortDateTime(t.paidAt || t.createdAt)}
                            </span>
                          </div>
                          <div className="kd-admin-tx-right">
                            <strong>{formatRupiah(t.amount)}</strong>
                            <span className={`kd-status-pill ${t.status}`}>
                              {t.status === 'paid'
                                ? 'LUNAS'
                                : t.status === 'pending'
                                  ? 'PENDING'
                                  : t.status.toUpperCase()}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {tab === 'users' && (
              <div className="kd-admin-section">
                <div className="kd-admin-toolbar">
                  <div className="kd-search-bar">
                    <Search size={16} />
                    <input
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Cari nama, email Google, atau perangkat..."
                    />
                  </div>
                  <div className="kd-pill-tabs">
                    {(
                      [
                        ['all', 'Semua'],
                        ['pro', 'Pro Aktif'],
                        ['free', 'Gratis'],
                        ['admin', 'Admin'],
                      ] as [UserFilter, string][]
                    ).map(([val, label]) => (
                      <button
                        key={val}
                        type="button"
                        className={`kd-pill-tab ${userFilter === val ? 'active' : ''}`}
                        onClick={() => setUserFilter(val)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {filteredUsers.length === 0 ? (
                  <div className="kd-admin-panel">
                    <p className="kd-admin-empty">Tidak ada pengguna yang cocok dengan filter.</p>
                  </div>
                ) : (
                  <div className="kd-admin-user-list">
                    {filteredUsers.map((u) => (
                      <div key={u.id} className="kd-admin-user-card">
                        <div className="kd-admin-user-top">
                          <div className="kd-admin-user-id">
                            {u.avatarUrl ? (
                              <img
                                src={u.avatarUrl}
                                alt=""
                                className="kd-avatar-sm"
                                referrerPolicy="no-referrer"
                              />
                            ) : (
                              <span className="kd-avatar-fallback">
                                {(u.fullName || u.email).slice(0, 1).toUpperCase()}
                              </span>
                            )}
                            <div>
                              <strong>
                                {u.fullName || 'Pengguna'}
                                {u.role === 'admin' && (
                                  <span className="kd-role-pill admin">ADMIN</span>
                                )}
                              </strong>
                              <span>{u.email}</span>
                            </div>
                          </div>

                          <span className={`kd-plan-status-pill ${u.isPro ? 'pro' : 'free'}`}>
                            {u.isPro ? formatPlanLabel(u) : 'Gratis'}
                          </span>
                        </div>

                        <div className="kd-admin-user-meta">
                          <span>
                            <Clock size={12} /> Daftar: {formatShortDateTime(u.createdAt)}
                          </span>
                          <span>
                            <FileCheck2 size={12} /> Ekspor bln ini: {u.monthlyExports}
                          </span>
                          {u.isPro && u.proExpiresAt && (
                            <span>
                              <ShieldCheck size={12} /> Aktif s/d: {formatIndonesianDate(u.proExpiresAt)}
                            </span>
                          )}
                          {u.windowsExpiresAt && (
                            <span>
                              <Printer size={12} /> Scan mesin s/d: {formatIndonesianDate(u.windowsExpiresAt)}
                            </span>
                          )}
                          {u.deviceInfo && <span>Perangkat: {u.deviceInfo}</span>}
                        </div>

                        <div className="kd-admin-user-actions">
                          <button
                            type="button"
                            className="kd-admin-act-btn pro"
                            disabled={busyUserId === u.id}
                            onClick={() =>
                              void handleUserAction(u, { action: 'set_plan', plan: 'monthly' })
                            }
                          >
                            +30h Bulanan
                          </button>
                          <button
                            type="button"
                            className="kd-admin-act-btn pro"
                            disabled={busyUserId === u.id}
                            onClick={() =>
                              void handleUserAction(u, { action: 'set_plan', plan: 'yearly' })
                            }
                          >
                            +365h Tahunan
                          </button>
                          <button
                            type="button"
                            className="kd-admin-act-btn pro"
                            disabled={busyUserId === u.id}
                            onClick={() =>
                              void handleUserAction(u, { action: 'set_plan', plan: 'windows_monthly' })
                            }
                          >
                            +30h Windows
                          </button>
                          {u.isPro && (
                            <button
                              type="button"
                              className="kd-admin-act-btn warn"
                              disabled={busyUserId === u.id}
                              onClick={() =>
                                void handleUserAction(u, { action: 'set_plan', plan: 'free' })
                              }
                            >
                              Set Gratis
                            </button>
                          )}
                          {u.id !== authUser.id && (
                            <button
                              type="button"
                              className="kd-admin-act-btn"
                              disabled={busyUserId === u.id}
                              onClick={() =>
                                void handleUserAction(u, {
                                  action: 'set_role',
                                  role: u.role === 'admin' ? 'user' : 'admin',
                                })
                              }
                            >
                              {u.role === 'admin' ? 'Cabut Admin' : 'Jadikan Admin'}
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {tab === 'transactions' && (
              <div className="kd-admin-section">
                <div className="kd-admin-toolbar">
                  <div className="kd-search-bar">
                    <Search size={16} />
                    <input
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Cari Order ID atau email user..."
                    />
                  </div>
                  <div className="kd-pill-tabs">
                    {(
                      [
                        ['all', 'Semua'],
                        ['paid', 'Lunas'],
                        ['pending', 'Pending'],
                        ['other', 'Kedaluwarsa/Gagal'],
                      ] as [TxFilter, string][]
                    ).map(([val, label]) => (
                      <button
                        key={val}
                        type="button"
                        className={`kd-pill-tab ${txFilter === val ? 'active' : ''}`}
                        onClick={() => setTxFilter(val)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="kd-admin-panel">
                  {filteredTransactions.length === 0 ? (
                    <p className="kd-admin-empty">Belum ada transaksi yang cocok.</p>
                  ) : (
                    <div className="kd-admin-tx-list">
                      {filteredTransactions.map((t) => (
                        <div key={t.id} className="kd-admin-tx-row">
                          <div>
                            <strong>{t.userEmail}</strong>
                            <span>
                              {t.orderId} • {t.paymentType === 'transfer' ? 'Transfer' : 'QRIS'} •{' '}
                              {formatOrderLabel(t.plan)} •{' '}
                              {formatShortDateTime(t.paidAt || t.createdAt)}
                            </span>
                          </div>
                          <div className="kd-admin-tx-right">
                            <strong>{formatRupiah(t.amount)}</strong>
                            <span className={`kd-status-pill ${t.status}`}>
                              {t.status === 'paid'
                                ? 'LUNAS'
                                : t.status === 'pending'
                                  ? 'PENDING'
                                  : t.status.toUpperCase()}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {tab === 'transfer' && (
              <AdminTransferPanel onNotify={onNotify} onDecided={() => void loadOverview()} />
            )}

            {tab === 'affiliate' && <AdminAffiliatePanel onNotify={onNotify} />}

            {tab === 'system' && (
              <div className="kd-admin-section">
                <div className="kd-admin-panel">
                  <h3>Status Integrasi Server</h3>
                  <div className="kd-admin-sys-grid">
                    <div className="kd-admin-sys-item">
                      <CheckCircle2 size={18} className="ok" />
                      <div>
                        <strong>Supabase Auth & PostgreSQL</strong>
                        <span>Terhubung & aktif menyimpan pengguna & transaksi</span>
                      </div>
                    </div>
                    <div className="kd-admin-sys-item">
                      {data.system.midtransConfigured ? (
                        <CheckCircle2 size={18} className="ok" />
                      ) : (
                        <ShieldAlert size={18} className="warn" />
                      )}
                      <div>
                        <strong>
                          Midtrans QRIS ({data.system.midtransMode === 'production' ? 'Production Live' : 'Mode Sandbox'})
                        </strong>
                        <span>
                          {data.system.midtransConfigured
                            ? 'MIDTRANS_SERVER_KEY terpasang siap menerima QRIS'
                            : 'MIDTRANS_SERVER_KEY belum diisi di Vercel Environment Variables'}
                        </span>
                      </div>
                    </div>
                    <div className="kd-admin-sys-item">
                      <Wallet size={18} className="ok" />
                      <div>
                        <strong>Tarif KlikDo Pro Aktif</strong>
                        <span>
                          Bulanan {formatRupiah(PAYMENT_CONFIG.monthlyPrice)} (30 hari) • Tahunan{' '}
                          {formatRupiah(PAYMENT_CONFIG.yearlyPrice)} (365 hari) • Pro Windows{' '}
                          {formatRupiah(PAYMENT_CONFIG.windowsMonthlyPrice)} /{' '}
                          {formatRupiah(PAYMENT_CONFIG.windowsYearlyPrice)}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="kd-admin-panel">
                  <h3>URL Webhook Midtrans (Payment Notification URL)</h3>
                  <p className="kd-admin-sys-desc">
                    Tempel URL berikut di <strong>Midtrans Dashboard → Settings → Configuration → Payment Notification URL</strong> agar pembayaran QRIS langsung mengaktifkan Pro secara otomatis:
                  </p>
                  <div className="kd-admin-webhook-box">
                    <code>{data.system.webhookUrl}</code>
                    <button
                      type="button"
                      className="cs-btn cs-btn-secondary cs-btn-sm"
                      onClick={() => void handleCopyWebhook(data.system.webhookUrl)}
                    >
                      {copiedWebhook ? <Check size={14} /> : <Copy size={14} />}
                      <span>{copiedWebhook ? 'Disalin' : 'Salin'}</span>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </>
        ) : null}
      </main>
    </div>
  );
}
