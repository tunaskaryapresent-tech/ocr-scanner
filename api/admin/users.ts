import {
  PLAN_CATALOG,
  activateUserProPlan,
  isServerPlan,
  jsonResponse,
  optionsResponse,
  verifyAuthenticatedProfile,
  type ServerPlanType,
} from '../_lib/server.js';
import { deleteTransferProofs } from '../_lib/transfer.js';

export async function OPTIONS(): Promise<Response> {
  return optionsResponse();
}

export async function POST(req: Request): Promise<Response> {
  try {
    const auth = await verifyAuthenticatedProfile(req);
    if (auth instanceof Response) return auth;

    if (!auth.isAdmin) {
      return jsonResponse({ error: 'Akses ditolak. Khusus Admin KlikDo.' }, 403);
    }

    const body = (await req.json().catch(() => ({}))) as {
      action?: 'set_plan' | 'set_role' | 'delete_user';
      userId?: string;
      plan?: 'free' | ServerPlanType;
      days?: number;
      role?: 'user' | 'admin';
    };

    const userId = (body.userId || '').trim();
    if (!userId) {
      return jsonResponse({ error: 'userId wajib diisi.' }, 400);
    }

    if (body.action === 'set_plan') {
      if (body.plan === 'free') {
        const { error } = await auth.supabase
          .from('profiles')
          .update({
            plan: 'free',
            pro_expires_at: null,
            windows_expires_at: null,
            updated_at: new Date().toISOString(),
          })
          .eq('id', userId);
        if (error) throw new Error(error.message);
        return jsonResponse({ ok: true, message: 'Paket pengguna diubah ke Gratis.' });
      }
      const plan = isServerPlan(body.plan) ? body.plan : 'monthly';
      const updated = await activateUserProPlan(auth.supabase, userId, plan, body.days);
      return jsonResponse({
        ok: true,
        message: `${PLAN_CATALOG[plan].label} aktif untuk ${updated.email}.`,
      });
    }

    if (body.action === 'set_role') {
      if (userId === auth.profile.id && body.role !== 'admin') {
        return jsonResponse({ error: 'Tidak dapat mencabut akses admin dari akun sendiri.' }, 400);
      }
      const role = body.role === 'admin' ? 'admin' : 'user';
      const { error } = await auth.supabase
        .from('profiles')
        .update({ role, updated_at: new Date().toISOString() })
        .eq('id', userId);
      if (error) throw new Error(error.message);
      return jsonResponse({
        ok: true,
        message: role === 'admin' ? 'Pengguna dijadikan Admin.' : 'Role diubah ke User biasa.',
      });
    }

    if (body.action === 'delete_user') {
      if (userId === auth.profile.id) {
        return jsonResponse({ error: 'Tidak dapat menghapus akun admin Anda sendiri.' }, 400);
      }
      await deleteTransferProofs(auth.supabase, userId);
      const { error } = await auth.supabase.auth.admin.deleteUser(userId);
      if (error) throw new Error(error.message);
      return jsonResponse({ ok: true, message: 'Akun pengguna berhasil dihapus.' });
    }

    return jsonResponse({ error: 'Aksi admin tidak dikenali.' }, 400);
  } catch (err) {
    console.error('[api/admin/users] POST error:', err);
    return jsonResponse(
      { error: err instanceof Error ? err.message : 'Gagal menjalankan aksi admin.' },
      500,
    );
  }
}
