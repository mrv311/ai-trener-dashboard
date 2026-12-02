/**
 * Vercel Serverless Function: Sigurni Proxy za jednosmjernu Strava integraciju (ErgVibe -> Strava)
 *
 * Podržane akcije:
 * - GET  /api/strava                             -> Provjera konfiguracije (vraća samo clientId, nikad secret)
 * - POST /api/strava { action: 'exchange' }      -> Razmjena OAuth code za access_token + refresh_token
 * - POST /api/strava { action: 'refresh' }       -> Osvježavanje isteklog access_tokena
 * - POST /api/strava { action: 'deauthorize' }   -> Opoziv tokena pri odspajanju
 * - POST /api/strava { action: 'upload' }        -> Upload binarne .FIT datoteke na Stravu (multipart/form-data)
 * - POST /api/strava { action: 'upload_status' } -> Provjera statusa obrade poslane .FIT datoteke
 *
 * SIGURNOST I STRAVA UVJETI:
 * - Stroga CORS/Origin provjera + rate-limiting putem ./_security.js
 * - Isključivo jednosmjerni upload (scope: activity:write). Ne čita povijest sa Strave i ne šalje podatke u AI.
 */

import { apiTr, applyStrictCors, checkRateLimit, getClientIp } from './_security.js';

export const config = {
  maxDuration: 30
};

const STRAVA_TOKEN_URL = 'https://www.strava.com/oauth/token';
const STRAVA_DEAUTH_URL = 'https://www.strava.com/oauth/deauthorize';
const STRAVA_UPLOADS_URL = 'https://www.strava.com/api/v3/uploads';

function getStravaCredentials(envSource = process.env) {
  const clientId = String(envSource.STRAVA_CLIENT_ID || envSource.VITE_STRAVA_CLIENT_ID || '').trim();
  const clientSecret = String(envSource.STRAVA_CLIENT_SECRET || '').trim();
  return { clientId, clientSecret };
}

async function refreshStravaAccessToken(refreshToken, clientId, clientSecret, req) {
  const params = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    grant_type: 'refresh_token',
    refresh_token: String(refreshToken)
  });

  const resp = await fetch(STRAVA_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString()
  });

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data?.access_token) {
    const errMsg =
      data?.message ||
      data?.error ||
      apiTr(req, `Strava refresh greška (HTTP ${resp.status})`, `Strava token refresh failed (HTTP ${resp.status})`);
    const err = new Error(errMsg);
    err.status = resp.status;
    err.details = data;
    throw err;
  }

  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token || refreshToken,
    expires_at: data.expires_at
  };
}

async function performStravaFitUpload({ accessToken, fitBase64, fileName, name, description, externalId, trainer, req }) {
  const fitBuffer = Buffer.from(String(fitBase64), 'base64');
  if (!fitBuffer || fitBuffer.length === 0) {
    const err = new Error(apiTr(req, 'Prazna .FIT datoteka za prijenos na Stravu.', 'Empty .FIT file for Strava upload.'));
    err.status = 400;
    throw err;
  }

  const form = new FormData();
  const safeFileName = (fileName || 'ergvibe_workout.fit').replace(/[^a-zA-Z0-9._-]/g, '_');
  const fitBlob = new Blob([fitBuffer], { type: 'application/octet-stream' });
  form.append('file', fitBlob, safeFileName.endsWith('.fit') ? safeFileName : `${safeFileName}.fit`);
  form.append('data_type', 'fit');
  form.append('trainer', trainer === false ? '0' : '1');
  if (name) form.append('name', String(name).slice(0, 180));
  if (description) form.append('description', String(description).slice(0, 1000));
  if (externalId) form.append('external_id', String(externalId).slice(0, 120));

  const uploadRes = await fetch(STRAVA_UPLOADS_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`
    },
    body: form
  });

  const uploadData = await uploadRes.json().catch(() => ({}));
  return { status: uploadRes.status, ok: uploadRes.ok, data: uploadData };
}

async function checkUploadStatusOnce(accessToken, uploadId) {
  const statusRes = await fetch(`${STRAVA_UPLOADS_URL}/${encodeURIComponent(uploadId)}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`
    }
  });
  const data = await statusRes.json().catch(() => ({}));
  return { status: statusRes.status, ok: statusRes.ok, data };
}

export async function processStravaRequest({ method, body, req = null, envSource = process.env }) {
  const { clientId, clientSecret } = getStravaCredentials(envSource);

  if (method === 'GET') {
    return {
      status: 200,
      payload: {
        ok: true,
        configured: Boolean(clientId && clientSecret),
        clientId: clientId || null
      }
    };
  }

  if (method !== 'POST') {
    return {
      status: 405,
      payload: { error: apiTr(req, 'Dozvoljene su samo GET i POST metode.', 'Method not allowed. Use GET or POST.') }
    };
  }

  const reqBody = body || {};
  const action = String(reqBody.action || '').trim();

  if (!action) {
    return {
      status: 400,
      payload: { error: apiTr(req, 'Nedostaje parametar action.', 'Missing action parameter.') }
    };
  }

  if (action === 'deauthorize') {
    const { access_token } = reqBody;
    if (!access_token) {
      return { status: 200, payload: { ok: true } };
    }
    try {
      await fetch(STRAVA_DEAUTH_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${access_token}`
        }
      });
    } catch {
      // Best-effort revoke
    }
    return { status: 200, payload: { ok: true } };
  }

  if (action === 'upload_status') {
    const { access_token, upload_id } = reqBody;
    if (!access_token || !upload_id) {
      return {
        status: 400,
        payload: { error: apiTr(req, 'Nedostaju access_token ili upload_id.', 'Missing access_token or upload_id.') }
      };
    }
    const checked = await checkUploadStatusOnce(access_token, upload_id);
    if (!checked.ok) {
      return {
        status: checked.status,
        payload: {
          error:
            checked.data?.message ||
            checked.data?.error ||
            apiTr(req, `Strava status greška (HTTP ${checked.status})`, `Strava upload status error (HTTP ${checked.status})`),
          details: checked.data
        }
      };
    }
    return { status: 200, payload: checked.data };
  }

  if (!clientId || !clientSecret) {
    return {
      status: 500,
      payload: {
        error: apiTr(
          req,
          'Strava API nije konfiguriran na poslužitelju (nedostaju STRAVA_CLIENT_ID i/ili STRAVA_CLIENT_SECRET).',
          'Strava API is not configured on the server (missing STRAVA_CLIENT_ID and/or STRAVA_CLIENT_SECRET).'
        )
      }
    };
  }

  if (action === 'exchange') {
    const { code } = reqBody;
    if (!code) {
      return {
        status: 400,
        payload: { error: apiTr(req, 'Nedostaje OAuth autorizacijski kod (code).', 'Missing OAuth authorization code.') }
      };
    }

    const params = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      code: String(code),
      grant_type: 'authorization_code'
    });

    const resp = await fetch(STRAVA_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString()
    });

    const data = await resp.json().catch(() => ({}));
    if (!resp.ok || !data?.access_token) {
      return {
        status: resp.status || 400,
        payload: {
          error:
            data?.message ||
            data?.error ||
            apiTr(req, `Strava OAuth greška (HTTP ${resp.status})`, `Strava OAuth error (HTTP ${resp.status})`),
          details: data
        }
      };
    }

    const athlete = data.athlete
      ? {
          id: data.athlete.id,
          firstname: data.athlete.firstname || '',
          lastname: data.athlete.lastname || '',
          username: data.athlete.username || '',
          profile_medium: data.athlete.profile_medium || ''
        }
      : null;

    return {
      status: 200,
      payload: {
        access_token: data.access_token,
        refresh_token: data.refresh_token,
        expires_at: data.expires_at,
        athlete
      }
    };
  }

  if (action === 'refresh') {
    const { refresh_token } = reqBody;
    if (!refresh_token) {
      return {
        status: 400,
        payload: { error: apiTr(req, 'Nedostaje refresh_token.', 'Missing refresh_token.') }
      };
    }
    const refreshed = await refreshStravaAccessToken(refresh_token, clientId, clientSecret, req);
    return { status: 200, payload: refreshed };
  }

  if (action === 'upload') {
    const {
      access_token,
      refresh_token,
      expires_at,
      fitBase64,
      fileName,
      name,
      description,
      externalId,
      trainer
    } = reqBody;

    if (!fitBase64) {
      return {
        status: 400,
        payload: { error: apiTr(req, 'Nedostaje .FIT datoteka za prijenos.', 'Missing .FIT file payload.') }
      };
    }
    if (!access_token && !refresh_token) {
      return {
        status: 401,
        payload: { error: apiTr(req, 'Strava račun nije povezan (nedostaje token).', 'Strava account is not connected (missing token).') }
      };
    }

    let activeToken = access_token;
    let refreshedToken = null;
    const nowSec = Math.floor(Date.now() / 1000);
    const shouldPreRefresh = !activeToken || (expires_at && Number(expires_at) <= nowSec + 300);

    if (shouldPreRefresh && refresh_token) {
      refreshedToken = await refreshStravaAccessToken(refresh_token, clientId, clientSecret, req);
      activeToken = refreshedToken.access_token;
    }

    let uploadResult = await performStravaFitUpload({
      accessToken: activeToken,
      fitBase64,
      fileName,
      name,
      description,
      externalId,
      trainer,
      req
    });

    if (uploadResult.status === 401 && refresh_token && !refreshedToken) {
      refreshedToken = await refreshStravaAccessToken(refresh_token, clientId, clientSecret, req);
      activeToken = refreshedToken.access_token;
      uploadResult = await performStravaFitUpload({
        accessToken: activeToken,
        fitBase64,
        fileName,
        name,
        description,
        externalId,
        trainer,
        req
      });
    }

    if (!uploadResult.ok) {
      const errMsg =
        uploadResult.data?.error ||
        uploadResult.data?.message ||
        apiTr(req, `Strava upload greška (HTTP ${uploadResult.status})`, `Strava upload error (HTTP ${uploadResult.status})`);
      return {
        status: uploadResult.status,
        payload: {
          error: errMsg,
          details: uploadResult.data,
          refreshedToken
        }
      };
    }

    let finalUpload = uploadResult.data;

    // Kratka provjera (do 2 puta po 1.5s) za direktni activity_id link
    if (finalUpload?.id && !finalUpload.activity_id && !finalUpload.error) {
      for (let attempt = 0; attempt < 2; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        const polled = await checkUploadStatusOnce(activeToken, finalUpload.id);
        if (polled.ok && polled.data) {
          finalUpload = polled.data;
          if (finalUpload.activity_id || finalUpload.error) break;
        } else {
          break;
        }
      }
    }

    return {
      status: 200,
      payload: {
        uploadId: finalUpload?.id_str || (finalUpload?.id ? String(finalUpload.id) : null),
        activityId: finalUpload?.activity_id ? String(finalUpload.activity_id) : null,
        status: finalUpload?.status || 'Your activity is still being processed.',
        error: finalUpload?.error || null,
        refreshedToken
      }
    };
  }

  return {
    status: 400,
    payload: { error: apiTr(req, `Nepoznata Strava akcija: ${action}`, `Unknown Strava action: ${action}`) }
  };
}

export default async function handler(req, res) {
  const originOk = applyStrictCors(req, res, 'GET, POST, OPTIONS');

  if (req.method === 'OPTIONS') {
    return res.status(originOk ? 200 : 403).end();
  }

  if (!originOk) {
    return res.status(403).json({
      error: apiTr(req, 'Zabranjen pristup s neovlaštene domene.', 'Access forbidden from unauthorized origin.')
    });
  }

  if (req.method === 'POST') {
    const ip = getClientIp(req);
    const rl = checkRateLimit(`strava:${ip}`, 30, 60 * 1000);
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSec));
      return res.status(429).json({
        error: apiTr(
          req,
          `Previše Strava zahtjeva. Pokušajte ponovno za ${rl.retryAfterSec} s.`,
          `Too many Strava requests. Please retry in ${rl.retryAfterSec}s.`
        )
      });
    }
  }

  try {
    const result = await processStravaRequest({
      method: req.method,
      body: req.body,
      req,
      envSource: process.env
    });
    return res.status(result.status).json(result.payload);
  } catch (err) {
    console.error('[strava proxy] Greška:', err);
    return res.status(err.status || 500).json({
      error: err.message || apiTr(req, 'Interna greška Strava proxy poslužitelja.', 'Internal Strava proxy server error.'),
      details: err.details || undefined
    });
  }
}
