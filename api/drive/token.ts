import {
  getGoogleOAuthClient,
  jsonResponse,
  optionsResponse,
  verifyAuthenticatedProfile,
} from '../_lib/server.js';

export async function OPTIONS(): Promise<Response> {
  return optionsResponse();
}

/**
 * Trades the refresh token kept on the user's device for a one-hour Google Drive token.
 * Only the client secret lives here: tokens are neither stored nor logged, and documents never pass through.
 */
export async function POST(req: Request): Promise<Response> {
  try {
    const client = getGoogleOAuthClient();
    if (!client) return jsonResponse({ error: 'Backup Google Drive belum diaktifkan.' }, 503);

    const auth = await verifyAuthenticatedProfile(req);
    if (auth instanceof Response) return auth;

    const body = (await req.json().catch(() => ({}))) as { refreshToken?: unknown };
    if (typeof body.refreshToken !== 'string' || !body.refreshToken) {
      return jsonResponse({ error: 'Google Drive belum terhubung.', reconnect: true }, 400);
    }

    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: client.id,
        client_secret: client.secret,
        refresh_token: body.refreshToken,
        grant_type: 'refresh_token',
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      access_token?: string;
      expires_in?: number;
      scope?: string;
      error?: string;
    };

    if (!res.ok || !data.access_token) {
      console.error('[api/drive/token] Google refused the refresh:', res.status, data.error);
      if (data.error === 'invalid_grant') {
        return jsonResponse(
          { error: 'Izin Google Drive sudah berakhir. Hubungkan lagi.', reconnect: true },
          400,
        );
      }
      return jsonResponse({ error: 'Google Drive sedang tidak bisa dihubungi.' }, 502);
    }

    return jsonResponse({
      accessToken: data.access_token,
      expiresIn: data.expires_in ?? 3600,
      scope: data.scope ?? '',
    });
  } catch (err) {
    console.error('[api/drive/token] POST error:', err);
    return jsonResponse({ error: 'Gagal menghubungi Google Drive.' }, 500);
  }
}
