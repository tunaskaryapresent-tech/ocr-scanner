import {
  computeEffectivePlan,
  isMidtransProduction,
  jsonResponse,
  optionsResponse,
  verifyAuthenticatedProfile,
  type ProfileRow,
  type TransactionRow,
} from '../_lib/server.js';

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
          .limit(500),
        auth.supabase
          .from('transactions')
          .select(
            'id, order_id, user_id, user_email, plan, amount, status, payment_type, midtrans_transaction_id, paid_at, expires_at, created_at',
          )
          .order('created_at', { ascending: false })
          .limit(200),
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
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const todayMs = startOfToday.getTime();
    const sevenDaysAgoMs = todayMs - 6 * 86400000;

    const nowDate = new Date();
    const monthPrefix = `${nowDate.getFullYear()}-${String(nowDate.getMonth() + 1).padStart(2, '0')}`;

    let activeProUsers = 0;
    let monthlyProUsers = 0;
    let yearlyProUsers = 0;
    let newUsersToday = 0;
    let newUsers7d = 0;
    let totalExports = 0;

    for (const u of userList) {
      const eff = computeEffectivePlan(u);
      if (eff.isPro) {
        activeProUsers++;
        if (eff.plan === 'monthly') monthlyProUsers++;
        if (eff.plan === 'yearly') yearlyProUsers++;
      }
      const createdMs = Date.parse(u.created_at);
      if (createdMs >= todayMs) newUsersToday++;
      if (createdMs >= sevenDaysAgoMs) newUsers7d++;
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
        const paidKey = (t.paid_at || t.created_at || '').slice(0, 7);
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
      const d = new Date(todayMs - i * 86400000);
      const iso = d.toISOString().slice(0, 10);
      const label = d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short' });
      dailyStats.push({ date: iso, label, users: 0, revenue: 0 });
    }
    const dayMap = new Map(dailyStats.map((d) => [d.date, d]));

    for (const u of userList) {
      const key = (u.created_at || '').slice(0, 10);
      const bucket = dayMap.get(key);
      if (bucket) bucket.users++;
    }
    for (const t of txList) {
      if (t.status === 'paid') {
        const key = (t.paid_at || t.created_at || '').slice(0, 10);
        const bucket = dayMap.get(key);
        if (bucket) bucket.revenue += t.amount || 0;
      }
    }

    const origin = new URL(req.url).origin;

    return jsonResponse({
      stats: {
        totalUsers: userList.length,
        activeProUsers,
        freeUsers: Math.max(0, userList.length - activeProUsers),
        monthlyProUsers,
        yearlyProUsers,
        newUsersToday,
        newUsers7d,
        totalExports,
        totalRevenue,
        revenueThisMonth,
        paidTransactionsCount,
        pendingTransactionsCount,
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
        midtransMode: isMidtransProduction() ? 'production' : 'sandbox',
        midtransConfigured: Boolean((process.env.MIDTRANS_SERVER_KEY || '').trim()),
        webhookUrl: `${origin}/api/midtrans/webhook`,
        serverTime: now,
      },
    });
  } catch (err) {
    console.error('[api/admin/overview] GET error:', err);
    return jsonResponse({ error: 'Gagal memuat ringkasan Portal Admin.' }, 500);
  }
}
