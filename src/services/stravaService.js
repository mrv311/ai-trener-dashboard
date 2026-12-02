/**
 * Strava Jednosmjerni Sync Service (ErgVibe -> Strava)
 *
 * Koristi isključivo scope `activity:write` za slanje .FIT datoteka odrađenih u ErgVibe.
 * Ne čita povijest aktivnosti sa Strave i ne prosljeđuje Strava podatke u AI trenera.
 */

import { getCurrentLanguage, tr } from '../i18n/i18nCore.js';

export const STRAVA_OAUTH_SCOPE = 'activity:write';
const STRAVA_STATE_STORAGE_KEY = 'ergvibe_strava_oauth_state';

let cachedServerConfig = null;

function uint8ToBase64(uint8) {
  const bytes = uint8 instanceof Uint8Array ? uint8 : new Uint8Array(uint8);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode.apply(null, chunk);
  }
  return btoa(binary);
}

export async function getStravaServerConfig(force = false) {
  if (cachedServerConfig && !force) return cachedServerConfig;

  try {
    const res = await fetch('/api/strava', { method: 'GET' });
    if (res.ok) {
      const data = await res.json();
      cachedServerConfig = {
        configured: Boolean(data?.configured),
        clientId: data?.clientId || import.meta.env.VITE_STRAVA_CLIENT_ID || null
      };
      return cachedServerConfig;
    }
  } catch (err) {
    console.warn('[Strava] Neuspjela provjera /api/strava konfiguracije:', err);
  }

  return {
    configured: false,
    clientId: import.meta.env.VITE_STRAVA_CLIENT_ID || null
  };
}

export function getStravaRedirectUri() {
  if (typeof window === 'undefined') return 'https://ergvibe.vercel.app/';
  return `${window.location.origin}/`;
}

export function isStravaOAuthCallback(urlParams) {
  if (!urlParams) return false;
  const state = urlParams.get('state') || '';
  if (state.startsWith('strava_')) return true;
  try {
    const savedState = window.sessionStorage.getItem(STRAVA_STATE_STORAGE_KEY);
    if (savedState && state && savedState === state) return true;
  } catch {
    // sessionStorage unavailable
  }
  return false;
}

export async function startStravaOAuth() {
  const cfg = await getStravaServerConfig(true);
  if (!cfg.configured || !cfg.clientId) {
    throw new Error(
      tr(
        'Strava API još nije konfiguriran na poslužitelju. Dodajte STRAVA_CLIENT_ID i STRAVA_CLIENT_SECRET u .env / Vercel Environment Variables.',
        'Strava API is not configured on the server yet. Add STRAVA_CLIENT_ID and STRAVA_CLIENT_SECRET to .env / Vercel Environment Variables.'
      )
    );
  }

  const state = 'strava_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
  try {
    window.sessionStorage.setItem(STRAVA_STATE_STORAGE_KEY, state);
  } catch {
    // sessionStorage unavailable
  }

  const authUrl = new URL('https://www.strava.com/oauth/authorize');
  authUrl.searchParams.set('client_id', String(cfg.clientId));
  authUrl.searchParams.set('redirect_uri', getStravaRedirectUri());
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('approval_prompt', 'auto');
  authUrl.searchParams.set('scope', STRAVA_OAUTH_SCOPE);
  authUrl.searchParams.set('state', state);

  window.location.href = authUrl.toString();
}

export async function handleStravaOAuthCallback(code, state, grantedScope = '') {
  let savedState = null;
  try {
    savedState = window.sessionStorage.getItem(STRAVA_STATE_STORAGE_KEY);
    window.sessionStorage.removeItem(STRAVA_STATE_STORAGE_KEY);
  } catch {
    // sessionStorage unavailable
  }

  if (savedState && state && savedState !== state) {
    throw new Error(
      tr(
        'Sigurnosna provjera nije uspjela (neispravan Strava OAuth state). Pokušajte ponovno.',
        'Security check failed (invalid Strava OAuth state). Please try again.'
      )
    );
  }

  if (grantedScope && !grantedScope.split(',').map((s) => s.trim()).includes('activity:write')) {
    throw new Error(
      tr(
        'Niste odobrili dozvolu za slanje aktivnosti (activity:write). Pokušajte ponovno i označite tu opciju na Stravi.',
        'Activity upload permission (activity:write) was not granted. Please reconnect and allow uploading activities on Strava.'
      )
    );
  }

  const res = await fetch('/api/strava', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'exchange',
      code,
      lang: getCurrentLanguage()
    })
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.access_token) {
    throw new Error(
      data?.error ||
        tr(`Greška pri povezivanju sa Stravom (HTTP ${res.status})`, `Strava connection failed (HTTP ${res.status})`)
    );
  }

  const athleteName =
    [data.athlete?.firstname, data.athlete?.lastname].filter(Boolean).join(' ').trim() ||
    data.athlete?.username ||
    tr('Strava Sportaš', 'Strava Athlete');

  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token || '',
    expiresAt: data.expires_at || 0,
    athleteId: data.athlete?.id ? String(data.athlete.id) : '',
    athleteName,
    athleteAvatar: data.athlete?.profile_medium || '',
    scope: grantedScope || STRAVA_OAUTH_SCOPE,
    autoSync: true,
    connectedAt: new Date().toISOString()
  };
}

export async function disconnectStrava(connection) {
  if (!connection?.accessToken) return;
  try {
    await fetch('/api/strava', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'deauthorize',
        access_token: connection.accessToken,
        lang: getCurrentLanguage()
      })
    });
  } catch (err) {
    console.warn('[Strava] Deauthorize upozorenje:', err);
  }
}

export function buildStravaDescription(metrics = {}) {
  const parts = [];
  if (metrics.avgPower > 0) parts.push(`Avg ${Math.round(metrics.avgPower)}W`);
  if (metrics.np > 0) parts.push(`NP ${Math.round(metrics.np)}W`);
  if (metrics.tss > 0) parts.push(`TSS ${Math.round(metrics.tss)}`);
  if (metrics.avgHr > 0) parts.push(`Avg HR ${Math.round(metrics.avgHr)} bpm`);
  const summary = parts.length > 0 ? ` · ${parts.join(' · ')}` : '';
  return `${tr('Odrađeno u ErgVibe trenažeru', 'Recorded with ErgVibe Smart Trainer')}${summary}`;
}

export async function uploadFitToStrava(connection, fitUint8Array, options = {}, onTokenRefresh = null) {
  if (!connection?.accessToken && !connection?.refreshToken) {
    throw new Error(tr('Strava račun nije povezan.', 'Strava account is not connected.'));
  }
  if (!fitUint8Array || fitUint8Array.length === 0) {
    throw new Error(tr('Nema .FIT podataka za prijenos na Stravu.', 'No .FIT data available for Strava upload.'));
  }

  const title = (options.name || tr('ErgVibe Trening', 'ErgVibe Workout')).trim();
  const safeSlug = title.replace(/[^a-z0-9]/gi, '_').toLowerCase().slice(0, 40) || 'workout';
  const startKey = options.startedAt
    ? new Date(options.startedAt).toISOString().replace(/[^0-9]/g, '').slice(0, 14)
    : Date.now().toString();

  const fitBase64 = uint8ToBase64(fitUint8Array);
  const res = await fetch('/api/strava', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'upload',
      access_token: connection.accessToken || '',
      refresh_token: connection.refreshToken || '',
      expires_at: connection.expiresAt || 0,
      fitBase64,
      fileName: `ergvibe_${safeSlug}_${startKey}.fit`,
      name: title,
      description: options.description || buildStravaDescription(options.metrics),
      externalId: options.externalId || `ergvibe_${startKey}_${safeSlug}`,
      trainer: options.trainer !== false,
      lang: getCurrentLanguage()
    })
  });

  const data = await res.json().catch(() => ({}));

  if (data?.refreshedToken?.access_token && typeof onTokenRefresh === 'function') {
    onTokenRefresh({
      ...connection,
      accessToken: data.refreshedToken.access_token,
      refreshToken: data.refreshedToken.refresh_token || connection.refreshToken,
      expiresAt: data.refreshedToken.expires_at || connection.expiresAt
    });
  }

  if (!res.ok) {
    throw new Error(
      data?.error ||
        tr(`Strava prijenos nije uspio (HTTP ${res.status})`, `Strava upload failed (HTTP ${res.status})`)
    );
  }

  if (data?.error) {
    const errLower = String(data.error).toLowerCase();
    if (errLower.includes('duplicate')) {
      const matchId = String(data.error).match(/activity\s+(\d+)/i);
      const dupActivityId = matchId ? matchId[1] : null;
      return {
        uploadId: data.uploadId || null,
        activityId: dupActivityId,
        activityUrl: dupActivityId ? `https://www.strava.com/activities/${dupActivityId}` : null,
        status: tr('Trening već postoji na Stravi.', 'Workout already exists on Strava.'),
        isDuplicate: true
      };
    }
    throw new Error(data.error);
  }

  let activityId = data?.activityId || null;
  let statusText = data?.status || tr('Poslano na Stravu', 'Uploaded to Strava');

  const activeAccessToken = data?.refreshedToken?.access_token || connection.accessToken;
  if (!activityId && data?.uploadId && activeAccessToken) {
    for (let i = 0; i < 2; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      try {
        const pollRes = await fetch('/api/strava', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'upload_status',
            access_token: activeAccessToken,
            upload_id: data.uploadId,
            lang: getCurrentLanguage()
          })
        });
        if (!pollRes.ok) break;
        const pollData = await pollRes.json().catch(() => ({}));
        if (pollData?.error) {
          if (String(pollData.error).toLowerCase().includes('duplicate')) {
            const matchId = String(pollData.error).match(/activity\s+(\d+)/i);
            const dupActivityId = matchId ? matchId[1] : null;
            return {
              uploadId: data.uploadId,
              activityId: dupActivityId,
              activityUrl: dupActivityId ? `https://www.strava.com/activities/${dupActivityId}` : null,
              status: tr('Trening već postoji na Stravi.', 'Workout already exists on Strava.'),
              isDuplicate: true
            };
          }
          throw new Error(pollData.error);
        }
        if (pollData?.activity_id) {
          activityId = String(pollData.activity_id);
          statusText = pollData.status || tr('Aktivnost je spremna na Stravi.', 'Activity is ready on Strava.');
          break;
        }
      } catch (pollErr) {
        if (pollErr.message && !pollErr.message.includes('fetch')) {
          throw pollErr;
        }
        break;
      }
    }
  }

  return {
    uploadId: data?.uploadId || null,
    activityId,
    activityUrl: activityId ? `https://www.strava.com/activities/${activityId}` : null,
    status: statusText,
    isDuplicate: false
  };
}
