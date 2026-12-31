import {
  computeEffectivePlan,
  jakartaDay,
  jsonResponse,
  optionsResponse,
  verifyAuthenticatedProfile,
  type ProfileRow,
  type TransactionRow,
} from '../_lib/server.js';
import { isTransferOpen, loadTransferSettings } from '../_lib/transfer.js';

export async function OPTIONS(): Promise<Response> {
  return optionsResponse();
}

export async function GET(req: Request): Promise<Response> {
  try {
    const auth = await verifyAuthenticatedProfile(req);
    if (auth instanceof Response) return auth;

    if (!auth.isAdmin) {
      return jsonResponse(
        { error: 'Akses ditolak. Halaman ini khusus Admin KlikDo.' },
        403,
      );
    }

    const [{ data: profiles, error: profErr }, { data: transactions, error: txErr }] =
      await Promise.all([
        auth.supabase
          .from('profiles')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(1000),
        auth.supabase
          .from('transactions')
          .select(
            'id, order_id, user_id, user_email, plan, amount, status, payment_type, paid_at, expires_at, created_at',
          )
          .order('created_at', { ascending: false })
          .limit(1000),
      ]);

    if (profErr) {
      console.error('[api/admin/overview] profiles query error:', profErr);
      return jsonResponse({ error: 'Gagal memuat data pengguna.' }, 500);
    }
    if (txErr) {
      console.error('[api/admin/overview] transactions query error:', txErr);
      return jsonResponse({ error: 'Gagal memuat data transaksi.' }, 500);
    }

    const userList = (profiles || []) as ProfileRow[];
    const txList = (transactions || []) as TransactionRow[];

    const now = Date.now();
    const today = jakartaDay(now);
    const sevenDaysAgo = jakartaDay(now - 6 * 86400000);
    const monthPrefix = today.slice(0, 7);

    let activeProUsers = 0;
    let monthlyProUsers = 0;
    let yearlyProUsers = 0;
    let windowsProUsers = 0;
    let newUsersToday = 0;
    let newUsers7d = 0;
    let totalExports = 0;

    for (const u of userList) {
      const eff = computeEffectivePlan(u);
      if (eff.isPro) {
        activeProUsers++;
        if (eff.plan === 'monthly') monthlyProUsers++;
        if (eff.plan === 'yearly') yearlyProUsers++;
        if (eff.windowsExpiresAtMs) windowsProUsers++;
      }
      const createdDay = jakartaDay(u.created_at);
      if (createdDay === today) newUsersToday++;
      if (createdDay >= sevenDaysAgo) newUsers7d++;
      totalExports += u.monthly_exports || 0;
    }

    let totalRevenue = 0;
    let revenueThisMonth = 0;
    let paidTransactionsCount = 0;
    let pendingTransactionsCount = 0;

    for (const t of txList) {
      if (t.status === 'paid') {
        paidTransactionsCount++;
        totalRevenue += t.amount || 0;
        const paidKey = jakartaDay(t.paid_at || t.created_at).slice(0, 7);
        if (paidKey === monthPrefix) {
          revenueThisMonth += t.amount || 0;
        }
      } else if (t.status === 'pending') {
        pendingTransactionsCount++;
      }
    }

    // Build 7-day trend series for visual admin chart
    const dailyStats: { date: string; label: string; users: number; revenue: number }[] = [];
    for (let i = 6; i >= 0; i--) {
      const day = now - i * 86400000;
      const iso = jakartaDay(day);
      const label = new Date(day).toLocaleDateString('id-ID', {
        day: '2-digit',
        month: 'short',
        timeZone: 'Asia/Jakarta',
      });
      dailyStats.push({ date: iso, label, users: 0, revenue: 0 });
    }
    const dayMap = new Map(dailyStats.map((d) => [d.date, d]));

    for (const u of userList) {
      const key = jakartaDay(u.created_at);
      const bucket = dayMap.get(key);
      if (bucket) bucket.users++;
    }
    for (const t of txList) {
      if (t.status === 'paid') {
        const key = jakartaDay(t.paid_at || t.created_at);
        const bucket = dayMap.get(key);
        if (bucket) bucket.revenue += t.amount || 0;
      }
    }

    // Counted apart, so the portal still opens when the transfer columns are not in the database yet
    const { count: transfersToReview, error: reviewErr } = await auth.supabase
      .from('transactions')
      .select('id', { count: 'exact', head: true })
      .eq('payment_type', 'transfer')
      .eq('status', 'pending')
      .not('proof_path', 'is', null);
    if (reviewErr) console.error('[api/admin/overview] transfer count error:', reviewErr);

    const transferOpen = await loadTransferSettings(auth.supabase)
      .then(isTransferOpen)
      .catch((err) => {
        console.error('[api/admin/overview] transfer settings error:', err);
        return false;
      });

    return jsonResponse({
      stats: {
        totalUsers: userList.length,
        activeProUsers,
        freeUsers: Math.max(0, userList.length - activeProUsers),
        monthlyProUsers,
        yearlyProUsers,
        windowsProUsers,
        newUsersToday,
        newUsers7d,
        totalExports,
        totalRevenue,
        revenueThisMonth,
        paidTransactionsCount,
        pendingTransactionsCount,
        transfersToReview: transfersToReview || 0,
      },
      dailyStats,
      users: userList.map((u) => {
        const eff = computeEffectivePlan(u);
        return {
          id: u.id,
          email: u.email,
          fullName: u.full_name,
          avatarUrl: u.avatar_url,
          role: u.role,
          plan: eff.plan,
          isPro: eff.isPro,
          proExpiresAt: eff.expiresAtMs,
          windowsExpiresAt: eff.windowsExpiresAtMs,
          monthlyExports: u.monthly_exports || 0,
          deviceInfo: u.device_info,
          lastSeenAt: u.last_seen_at,
          createdAt: u.created_at,
        };
      }),
      transactions: txList.map((t) => ({
        id: t.id,
        orderId: t.order_id,
        userEmail: t.user_email,
        plan: t.plan,
        amount: t.amount,
        status: t.status,
        paymentType: t.payment_type,
        paidAt: t.paid_at,
        createdAt: t.created_at,
      })),
      system: {
        transferOpen,
        serverTime: now,
      },
    });
  } catch (err) {
    console.error('[api/admin/overview] GET error:', err);
    return jsonResponse({ error: 'Gagal memuat ringkasan Portal Admin.' }, 500);
  }
}
