/**
 * Google OAuth 2.0 Service za ErgVibe (putem Supabase Auth)
 *
 * Web-first implementacija: skriva Google prijavu unutar Electron Desktop aplikacije
 * dok se ne doda custom deep-link protokol (Google blokira ugrađene webview prozore).
 */

import { supabase } from './supabaseClient';
import { isErgVibeDesktop } from './bleAutoConnectService';
import { migrateGuestPrivateWorkoutsToSupabase } from './workoutLibraryStorage';
import { tr } from '../i18n/i18nCore.js';

const GOOGLE_OAUTH_PENDING_KEY = 'ergvibe_google_oauth_pending';
const GOOGLE_OAUTH_MIGRATE_GUEST_KEY = 'ergvibe_google_oauth_migrate_guest';
const PENDING_TTL_MS = 15 * 60 * 1000;

const ALLOWED_PROFILE_COLS = [
  'weight',
  'ftp',
  'maxHr',
  'thresholdHr',
  'birthYear',
  'height',
  'experience',
  'riderType',
  'hoursPerWeek',
  'primaryGoal',
  'goalDate',
  'weakness',
  'username'
];

const GENERIC_USERNAMES = [
  'Gost Vozač',
  'Guest Rider',
  'Gost',
  'Korisnik',
  'Odvažni Vozač',
  'Vozač',
  'Rider'
];

export function isGoogleOAuthSupported() {
  return typeof window !== 'undefined' && !isErgVibeDesktop();
}

export function getGoogleOAuthRedirectUrl() {
  return typeof window !== 'undefined' ? window.location.origin : 'https://ergvibe.vercel.app';
}

export function hasPendingGoogleOAuth() {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.sessionStorage.getItem(GOOGLE_OAUTH_PENDING_KEY);
    if (!raw) return false;
    const ts = Number(raw);
    if (!Number.isFinite(ts) || Date.now() - ts > PENDING_TTL_MS) {
      clearPendingGoogleOAuth();
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function clearPendingGoogleOAuth() {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(GOOGLE_OAUTH_PENDING_KEY);
    window.sessionStorage.removeItem(GOOGLE_OAUTH_MIGRATE_GUEST_KEY);
  } catch {
    // sessionStorage unavailable
  }
}

export function consumePendingGoogleOAuth() {
  const wasPending = hasPendingGoogleOAuth();
  let shouldMigrateGuest = false;
  if (typeof window !== 'undefined') {
    try {
      shouldMigrateGuest = window.sessionStorage.getItem(GOOGLE_OAUTH_MIGRATE_GUEST_KEY) === '1';
    } catch {
      shouldMigrateGuest = false;
    }
  }
  clearPendingGoogleOAuth();
  return { wasPending, shouldMigrateGuest };
}

export async function startGoogleOAuth({ migrateGuest = false } = {}) {
  if (!isGoogleOAuthSupported()) {
    throw new Error(
      tr(
        'Google prijava je trenutno dostupna u web pregledniku. U Desktop aplikaciji koristi Email ili Intervals.icu prijavu.',
        'Google sign-in is currently available in the web browser. In the Desktop app, please use Email or Intervals.icu.'
      )
    );
  }

  try {
    window.sessionStorage.setItem(GOOGLE_OAUTH_PENDING_KEY, String(Date.now()));
    const isGuestActive = window.localStorage.getItem('ergvibe_is_guest') === 'true';
    if (migrateGuest || isGuestActive) {
      window.sessionStorage.setItem(GOOGLE_OAUTH_MIGRATE_GUEST_KEY, '1');
    } else {
      window.sessionStorage.removeItem(GOOGLE_OAUTH_MIGRATE_GUEST_KEY);
    }
  } catch {
    // sessionStorage / localStorage unavailable
  }

  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: getGoogleOAuthRedirectUrl(),
      queryParams: {
        prompt: 'select_account'
      }
    }
  });

  if (error) {
    clearPendingGoogleOAuth();
    throw error;
  }

  return data;
}

export function extractGoogleDisplayName(user) {
  const raw =
    user?.user_metadata?.given_name ||
    user?.user_metadata?.full_name ||
    user?.user_metadata?.name ||
    '';
  const trimmed = String(raw).trim();
  if (!trimmed) return '';
  return trimmed.split(/\s+/)[0] || '';
}

export function isGenericUsername(name) {
  return !name || GENERIC_USERNAMES.includes(String(name).trim());
}

export async function migrateGuestDataToAccount(newUserId, { fallbackName = '' } = {}) {
  if (!newUserId || newUserId === 'guest') {
    return { migrated: false };
  }

  try {
    const { data: existingProfile } = await supabase
      .from('profiles')
      .select('user_id, username')
      .eq('user_id', newUserId)
      .maybeSingle();

    let guestProfile = null;
    try {
      guestProfile = JSON.parse(window.localStorage.getItem('ai_trener_profile_guest') || '{}');
    } catch {
      guestProfile = {};
    }

    if (!existingProfile) {
      const cleanProfile = { user_id: newUserId };
      if (guestProfile && typeof guestProfile === 'object') {
        for (const col of ALLOWED_PROFILE_COLS) {
          if (guestProfile[col] !== undefined) {
            cleanProfile[col] = guestProfile[col];
          }
        }
      }
      if (isGenericUsername(cleanProfile.username) && fallbackName) {
        cleanProfile.username = fallbackName;
      }
      if (Object.keys(cleanProfile).length > 1) {
        await supabase.from('profiles').upsert(cleanProfile);
      }
    } else if (isGenericUsername(existingProfile.username) && fallbackName) {
      await supabase
        .from('profiles')
        .update({ username: fallbackName })
        .eq('user_id', newUserId);
    }

    let guestActivities = [];
    try {
      guestActivities = JSON.parse(
        window.localStorage.getItem('ai_trener_local_completed_activities_guest') || '[]'
      );
    } catch {
      guestActivities = [];
    }

    if (Array.isArray(guestActivities) && guestActivities.length > 0) {
      const recordsToInsert = guestActivities.map((act) => {
        const rest = { ...(act || {}) };
        delete rest.id;
        return {
          ...rest,
          user_id: newUserId
        };
      });
      const { error: actErr } = await supabase.from('completed_activities').insert(recordsToInsert);
      if (!actErr) {
        try {
          window.localStorage.removeItem('ai_trener_local_completed_activities_guest');
        } catch {
          // ignore storage cleanup errors
        }
      }
    }

    await migrateGuestPrivateWorkoutsToSupabase(newUserId);
    return { migrated: true };
  } catch (err) {
    console.warn('[Google OAuth] Greška pri migraciji gost podataka:', err);
    return { migrated: false };
  }
}

export async function ensureGoogleProfileName(user) {
  const firstName = extractGoogleDisplayName(user);
  if (!user?.id || !firstName) return null;

  try {
    const { data: existing } = await supabase
      .from('profiles')
      .select('user_id, username')
      .eq('user_id', user.id)
      .maybeSingle();

    if (!existing) {
      const { error } = await supabase.from('profiles').upsert({
        user_id: user.id,
        username: firstName
      });
      if (!error) return firstName;
    } else if (isGenericUsername(existing.username)) {
      const { error } = await supabase
        .from('profiles')
        .update({ username: firstName })
        .eq('user_id', user.id);
      if (!error) return firstName;
    }
  } catch (err) {
    console.warn('[Google OAuth] Greška pri postavljanju imena profila:', err);
  }
  return null;
}
