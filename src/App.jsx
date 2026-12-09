import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  Activity, Calendar as CalendarIcon,
  Loader2, Monitor, LogOut, Settings, Bluetooth, BluetoothConnected,
  MoreHorizontal, X, Database, PanelLeftClose, PanelLeftOpen,
  LogIn, Sparkles, RefreshCw, CheckCircle2, AlertCircle, RotateCcw, Play, Download, BookOpen, Home
} from 'lucide-react';

import HomeTab from './components/HomeTab';
import CalendarTab from './components/CalendarTab';
import TrainerTab from './components/TrainerTab';
import FitnessTab from './components/FitnessTab';
import SettingsTab from './components/SettingsTab';
import LibraryTab from './components/LibraryTab';
import AICoachTab from './components/AICoachTab';
import LandingPage from './components/LandingPage';
import AuthModal from './components/AuthModal';
import OnboardingModal from './components/OnboardingModal';
import WorkoutRecoveryModal from './components/trainer/WorkoutRecoveryModal';
import DesktopDownloadModal from './components/DesktopDownloadModal';
import BrandLogo from './components/BrandLogo';
import { isErgVibeDesktop } from './services/bleAutoConnectService';
import { supabase } from './services/supabaseClient';
import {
  loadActiveWorkoutCheckpoint,
  clearActiveWorkoutCheckpoint,
  buildRecoverySummary
} from './services/workoutRecoveryStorage';
import { migrateGuestPrivateWorkoutsToSupabase } from './services/workoutLibraryStorage';

import { useLocalStorage } from './hooks/useLocalStorage';
import { useProfileSync } from './hooks/useProfileSync';
import { useIntervalsData } from './hooks/useIntervalsData';
import { handleIntervalsOAuthCallback, isIntervalsOAuthCallback } from './services/intervalsOAuth';
import {
  clearPendingGoogleOAuth,
  consumePendingGoogleOAuth,
  ensureGoogleProfileName,
  extractGoogleDisplayName,
  hasPendingGoogleOAuth,
  isGenericUsername,
  migrateGuestDataToAccount
} from './services/googleAuth';
import { isStravaOAuthCallback, handleStravaOAuthCallback, disconnectStrava } from './services/stravaService';
import { extractIntervalsAthleteMetrics } from './services/intervalsApi';
import { parseIsoLocal } from './utils/plannerUtils';
import { VALID_UI_THEME_IDS } from './utils/themeConfig';
import { canRunInTrainer } from './utils/sportTypes';
import { useI18n, getCurrentLanguage } from './i18n/I18nContext';
import LanguageSwitcher from './i18n/LanguageSwitcher';

const DEFAULT_GUEST_PROFILE = {
  username: 'Gost Vozač', weight: 75.9, ftp: 200, thresholdHr: 160, maxHr: 180,
  birthYear: 1985, height: 180, experience: '3-5', riderType: 'all-rounder',
  hoursPerWeek: 8, primaryGoal: '', goalDate: '', weakness: '',
  isManualFtp: false, isManualWeight: false, isManualHr: false
};

// 1. Centralizirana konfiguracija tabova za lakše održavanje
const TAB_CONFIG = {
  home: { labelHr: 'Početna · Danas', labelEn: 'Home · Today', shortHr: 'Početna', shortEn: 'Home', code: 'HOM', icon: <Home />, component: HomeTab },
  calendar: { labelHr: 'Kalendar Treninga', labelEn: 'Training Calendar', shortHr: 'Kalendar', shortEn: 'Calendar', code: 'CAL', icon: <CalendarIcon />, component: CalendarTab },
  library: { labelHr: 'Knjižnica Treninga', labelEn: 'Workout Library', shortHr: 'Knjižnica', shortEn: 'Library', code: 'LIB', icon: <Database />, component: LibraryTab },
  trainer: { labelHr: 'Trenažer · Cockpit', labelEn: 'Smart Trainer · Cockpit', shortHr: 'Trenažer', shortEn: 'Trainer', code: 'ERG', icon: <Monitor />, component: TrainerTab },
  aiCoach: { labelHr: 'AI Fiziolog & Planer', labelEn: 'AI Physiologist & Planner', shortHr: 'AI Trener', shortEn: 'AI Coach', code: 'LAB', icon: <Sparkles />, component: AICoachTab },
  fitness: { labelHr: 'Kondicija & Forma (PMC)', labelEn: 'Fitness & Form (PMC)', shortHr: 'Kondicija', shortEn: 'Fitness', code: 'PMC', icon: <Activity />, component: FitnessTab },
  settings: { labelHr: 'Postavke & Uređaji', labelEn: 'Settings & Devices', shortHr: 'Postavke', shortEn: 'Settings', code: 'SET', icon: <Settings />, component: SettingsTab }
};

export default function App() {
  const { tr, isEn } = useI18n();
  const TABS = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(TAB_CONFIG).map(([k, v]) => [
          k,
          {
            ...v,
            label: isEn ? v.labelEn : v.labelHr,
            shortLabel: isEn ? v.shortEn : v.shortHr
          }
        ])
      ),
    [isEn]
  );
  const [activeTab, setActiveTab] = useState('home');
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useLocalStorage(
    'sidebarCollapsed',
    typeof window !== 'undefined' ? window.innerWidth <= 1380 : false
  );
  const [uiTheme, setUiTheme] = useLocalStorage('ergvibe_ui_theme', 'titanium');
  const [uiQuietGlow, setUiQuietGlow] = useLocalStorage('ergvibe_ui_quiet_glow', false);
  const [settingsSection, setSettingsSection] = useState('devices');
  const [powerSmoothingSec, setPowerSmoothingSec] = useLocalStorage('ergvibe_power_smoothing_sec', 3);
  const [intervalBeepsEnabled, setIntervalBeepsEnabled] = useLocalStorage('ergvibe_interval_beeps', true);
  const trainerBleControllerRef = useRef(null);
  const [bleStatus, setBleStatus] = useState(null);

  // Jednokratna migracija zadanog akcenta s bivšeg kiselog 'volt' na mirni 'titanium'
  // (korisnici i dalje mogu ručno vratiti 'volt' ili bilo koju drugu temu u Profilu)
  useEffect(() => {
    try {
      if (!window.localStorage.getItem('ergvibe_theme_default_v2')) {
        window.localStorage.setItem('ergvibe_theme_default_v2', '1');
        if (uiTheme === 'volt') {
          setUiTheme('titanium');
        }
      }
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [isTrainerPlaying, setIsTrainerPlaying] = useState(false);
  const [isTrainerFullscreen, setIsTrainerFullscreen] = useState(false);
  const [hasMountedAiCoach, setHasMountedAiCoach] = useState(false);
  const [isAiCoachBusy, setIsAiCoachBusy] = useState(false);
  const [showDesktopModal, setShowDesktopModal] = useState(false);
  const isDesktopApp = useMemo(() => isErgVibeDesktop(), []);

  useEffect(() => {
    if (activeTab === 'aiCoach') {
      setHasMountedAiCoach(true);
    }
  }, [activeTab]);

  const [session, setSession] = useState(null);
  const [isSessionLoading, setIsSessionLoading] = useState(true);
  const [isGuest, setIsGuest] = useLocalStorage('ergvibe_is_guest', false);
  const currentUserId = session?.user?.id || (isGuest ? 'guest' : null);
  const isAdmin = session?.user?.app_metadata?.role === 'admin';

  const [intervalsId, setIntervalsId] = useLocalStorage(currentUserId ? `intervalsId_${currentUserId}` : 'intervalsId', '');
  const [intervalsKey, setIntervalsKey] = useLocalStorage(currentUserId ? `intervalsKey_${currentUserId}` : 'intervalsKey', '');
  const [stravaConnection, setStravaConnection] = useLocalStorage(currentUserId ? `stravaConnection_${currentUserId}` : 'stravaConnection', null);

  const [athleteProfile, setAthleteProfile, { isProfileLoaded }] = useProfileSync(DEFAULT_GUEST_PROFILE, currentUserId);
  const googleFirstName = useMemo(() => extractGoogleDisplayName(session?.user), [session?.user]);
  const hydratedGoogleNameForUserRef = useRef(null);

  const { workouts, wellnessData, intervalsConnected, athleteInfo, isLoading, error, fetchWorkouts, handlePair, handleUnpair, handleDeleteLocalActivity, handleDeleteCompletedActivity, handleRescheduleWorkout, handleUpdateWorkout, handleCreateWorkout, planRegistry, handleCreatePlanBatch, handleDeletePlanBlock, handleDeletePlanBlocks } = useIntervalsData(intervalsId, intervalsKey, currentUserId, { ftp: athleteProfile?.ftp });

  const [selectedWorkout, setSelectedWorkout] = useState(null);
  const [authNotice, setAuthNotice] = useState(null);
  const [showLandingOverlay, setShowLandingOverlay] = useState(false);
  const mainContentRef = useRef(null);
  const [oauthProvider, setOauthProvider] = useState(() => {
    if (typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search);
    if (!params.get('code')) return null;
    if (isStravaOAuthCallback(params)) return 'strava';
    if (isIntervalsOAuthCallback(params)) return 'intervals';
    return null;
  });
  const [isOAuthProcessing, setIsOAuthProcessing] = useState(() => {
    if (typeof window === 'undefined') return false;
    const params = new URLSearchParams(window.location.search);
    if (!params.get('code')) return false;
    return isStravaOAuthCallback(params) || isIntervalsOAuthCallback(params);
  });
  const [isGoogleOAuthReturn] = useState(() => {
    if (typeof window === 'undefined') return false;
    return window.location.hash.includes('access_token=') || hasPendingGoogleOAuth();
  });
  const handledGoogleAuthRef = useRef(null);

  // Detekcija i obrada povratka iz Supabase email potvrde ili Google OAuth greške (URL hash/params)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const hash = window.location.hash || '';
    const search = window.location.search || '';
    const urlParams = new URLSearchParams(search);

    if (isStravaOAuthCallback(urlParams) || isIntervalsOAuthCallback(urlParams)) {
      return;
    }

    const hashParams = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
    const rawError = urlParams.get('error') || hashParams.get('error') || '';
    const rawDesc = urlParams.get('error_description') || hashParams.get('error_description') || '';

    // 1. Ako je došlo do greške pri potvrdi emaila ili Google OAuth prijave
    if (rawError || rawDesc) {
      const { wasPending } = consumePendingGoogleOAuth();
      const decoded = rawDesc || rawError;
      const lower = decoded.toLowerCase();
      setAuthNotice({
        type: 'error',
        text:
          rawError === 'access_denied' ||
          (wasPending && (lower.includes('cancel') || lower.includes('denied')))
            ? tr('Prijava putem Google računa je otkazana.', 'Google sign-in was cancelled.')
            : lower.includes('expired') || lower.includes('invalid')
            ? tr(
                'Poveznica za potvrdu emaila je istekla ili je već iskorištena. Prijavite se sa svojom lozinkom.',
                'The email verification link has expired or was already used. Please sign in with your password.'
              )
            : tr(`Autentifikacija: ${decoded}`, `Authentication: ${decoded}`)
      });
      window.history.replaceState(null, '', window.location.pathname);
      return;
    }

    // 2. Ako je potvrda emaila uspješna (type=signup ili email_change) — URL čistimo nakon getSession()
    if (hash.includes('type=signup') || hash.includes('type=email_change')) {
      setAuthNotice({
        type: 'success',
        text: tr(
          'Email adresa je uspješno potvrđena! Račun je aktivan i prijavljeni ste.',
          'Email address confirmed! Your account is active and you are signed in.'
        )
      });
      setTimeout(() => setAuthNotice(null), 8000);
    }
  }, []);

  // Obrada povratka iz Strava i Intervals.icu OAuth autorizacije
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const urlParams = new URLSearchParams(window.location.search);
    const code = urlParams.get('code');
    const state = urlParams.get('state');
    const oauthError = urlParams.get('error');
    const grantedScope = urlParams.get('scope') || '';
    const isStravaCallback = isStravaOAuthCallback(urlParams);
    const isIntervalsCallback = isIntervalsOAuthCallback(urlParams);

    if (oauthError && isStravaCallback) {
      const cleanUrl = window.location.origin + window.location.pathname;
      window.history.replaceState(null, '', cleanUrl);
      setSettingsSection('connections');
      setActiveTab('settings');
      setAuthNotice({
        type: 'error',
        text:
          oauthError === 'access_denied'
            ? tr('Povezivanje sa Stravom je otkazano.', 'Strava connection was cancelled.')
            : tr(`Strava autorizacija nije uspjela: ${oauthError}`, `Strava authorization failed: ${oauthError}`)
      });
      setIsOAuthProcessing(false);
      setOauthProvider(null);
      return;
    }

    if (oauthError && isIntervalsCallback) {
      const cleanUrl = window.location.origin + window.location.pathname;
      window.history.replaceState(null, '', cleanUrl);
      setAuthNotice({
        type: 'error',
        text:
          oauthError === 'access_denied'
            ? tr('Prijava putem Intervals.icu je otkazana.', 'Intervals.icu sign-in was cancelled.')
            : tr(`Intervals.icu autorizacija nije uspjela: ${oauthError}`, `Intervals.icu authorization failed: ${oauthError}`)
      });
      setIsOAuthProcessing(false);
      setOauthProvider(null);
      return;
    }

    if (code && isStravaCallback) {
      const cleanUrl = window.location.origin + window.location.pathname;
      window.history.replaceState(null, '', cleanUrl);

      setAuthNotice({
        type: 'info',
        text: tr('Povezivanje sa Stravom u tijeku...', 'Connecting with Strava...')
      });

      handleStravaOAuthCallback(code, state, grantedScope)
        .then(async (stravaConn) => {
          // Strava OAuth tokene čuvamo isključivo lokalno u pregledniku (nikada u Supabase user_metadata)
          setStravaConnection(stravaConn);
          setSettingsSection('connections');
      setActiveTab('settings');

          const { data: sessionData } = await supabase.auth.getSession();
          const activeSession = sessionData?.session;

          try {
            const storageKey = activeSession?.user?.id
              ? `stravaConnection_${activeSession.user.id}`
              : (window.localStorage.getItem('ergvibe_is_guest') === 'true' ? 'stravaConnection_guest' : 'stravaConnection');
            window.localStorage.setItem(storageKey, JSON.stringify(stravaConn));
          } catch {}

          setAuthNotice({
            type: 'success',
            text: tr(
              `Strava uspješno povezana (${stravaConn.athleteName})! Odrađeni treninzi će se jednosmjerno slati na Stravu.`,
              `Strava connected (${stravaConn.athleteName})! Completed rides will sync one-way to Strava.`
            )
          });
          setTimeout(() => setAuthNotice(null), 6000);
        })
        .catch((err) => {
          console.error('[Strava OAuth] Greška pri obradi autorizacije:', err);
          setSettingsSection('connections');
      setActiveTab('settings');
          setAuthNotice({
            type: 'error',
            text: tr(`Greška pri povezivanju sa Stravom: ${err.message}`, `Strava connection error: ${err.message}`)
          });
        })
        .finally(() => {
          setIsOAuthProcessing(false);
          setOauthProvider(null);
        });
      return;
    }

    if (code && isIntervalsCallback) {
      // Očisti URL odmah da token ne stoji u traci preglednika
      const cleanUrl = window.location.origin + window.location.pathname;
      window.history.replaceState(null, '', cleanUrl);

      setAuthNotice({
        type: 'info',
        text: tr('Povezivanje s Intervals.icu u tijeku...', 'Connecting with Intervals.icu...')
      });

      handleIntervalsOAuthCallback(code, state)
        .then(async (result) => {
          const athleteId = result.athleteId || '0';
          const authKey = result.authKey;
          const athleteName = result.athleteName || '';

          setIntervalsId(athleteId);
          setIntervalsKey(authKey);

          // Provjeri postoji li već aktivna Supabase sesija
          const { data: sessionData } = await supabase.auth.getSession();
          const activeSession = sessionData?.session;

          if (activeSession?.user) {
            // Korisnik je već prijavljen u svoj račun (npr. spojio se iz Connections taba)
            // Tajni Intervals token (authKey) čuvamo isključivo lokalno u pregledniku, NIKADA u Supabase user_metadata!
            try {
              await supabase.auth.updateUser({
                data: {
                  intervals_id: athleteId,
                  intervals_key: null,
                  intervals_athlete_name: athleteName
                }
              });
            } catch (metaErr) {
              console.warn('[Intervals OAuth] Greška pri ažuriranju user_metadata:', metaErr);
            }
          } else {
            // Korisnik se prijavljuje s početnog ekrana (AuthPage ili Gost):
            // Server (/api/intervals-auth) verificira live OAuth token izravno na Intervals.icu API-ju
            // i izdaje Supabase sesiju koristeći tajni server-side HMAC (bez lozinke u klijentskom kodu).
            const serverAuthRes = await fetch('/api/intervals-auth', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                access_token: result.accessToken || authKey,
                lang: getCurrentLanguage()
              })
            });
            const serverAuthData = await serverAuthRes.json().catch(() => ({}));

            if (!serverAuthRes.ok || !serverAuthData?.session?.access_token || !serverAuthData?.session?.refresh_token) {
              throw new Error(
                serverAuthData?.error ||
                  tr(
                    `Sigurna prijava putem Intervals.icu nije uspjela (HTTP ${serverAuthRes.status}).`,
                    `Secure Intervals.icu sign-in failed (HTTP ${serverAuthRes.status}).`
                  )
              );
            }

            const { data: setSessionData, error: setSessionErr } = await supabase.auth.setSession({
              access_token: serverAuthData.session.access_token,
              refresh_token: serverAuthData.session.refresh_token
            });
            if (setSessionErr) throw setSessionErr;

            const newSession = setSessionData?.session;
            if (newSession?.user) {
              setSession(newSession);
              setIsGuest(false);

              // Pohrani Intervals ključeve isključivo lokalno u per-user localStorage preglednika
              try {
                localStorage.setItem(`intervalsId_${newSession.user.id}`, athleteId);
                localStorage.setItem(`intervalsKey_${newSession.user.id}`, authKey);
              } catch (e) {}

              // Migriraj podatke gosta ako su postojali na ovom uređaju (samo dopušteni stupci profila + aktivnosti + privatni treninzi)
              try {
                const ALLOWED_PROFILE_COLS = [
                  'weight', 'ftp', 'maxHr', 'thresholdHr', 'birthYear',
                  'height', 'experience', 'riderType', 'hoursPerWeek',
                  'primaryGoal', 'goalDate', 'weakness', 'username'
                ];
                const guestProfile = JSON.parse(localStorage.getItem('ai_trener_profile_guest') || '{}');
                if (guestProfile && Object.keys(guestProfile).length > 0) {
                  const cleanProfile = { user_id: newSession.user.id };
                  for (const col of ALLOWED_PROFILE_COLS) {
                    if (guestProfile[col] !== undefined) cleanProfile[col] = guestProfile[col];
                  }
                  cleanProfile.username = athleteName || cleanProfile.username || tr('Vozač', 'Rider');
                  await supabase.from('profiles').upsert(cleanProfile);
                }
                const guestActivities = JSON.parse(localStorage.getItem('ai_trener_local_completed_activities_guest') || '[]');
                if (guestActivities.length > 0) {
                  const recordsToInsert = guestActivities.map(act => {
                    const { id, ...rest } = act;
                    return { ...rest, user_id: newSession.user.id };
                  });
                  await supabase.from('completed_activities').insert(recordsToInsert);
                }
                await migrateGuestPrivateWorkoutsToSupabase(newSession.user.id);
              } catch (migErr) {
                console.warn('[Intervals OAuth] Migracija gost podataka:', migErr);
              }
            }
          }

          setAuthNotice({
            type: 'success',
            text: tr(
              `Uspješno prijavljeni putem Intervals.icu! ${athleteName ? `Dobrodošao, ${athleteName}.` : ''}`,
              `Signed in via Intervals.icu! ${athleteName ? `Welcome, ${athleteName}.` : ''}`
            )
          });
          setTimeout(() => setAuthNotice(null), 6000);
        })
        .catch((err) => {
          console.error('[Intervals OAuth] Greška pri obradi autorizacije:', err);
          setAuthNotice({
            type: 'error',
            text: tr(`Greška pri prijavi s Intervals.icu: ${err.message}`, `Intervals.icu sign-in error: ${err.message}`)
          });
        })
        .finally(() => {
          setIsOAuthProcessing(false);
          setOauthProvider(null);
        });
    }
  }, [setIntervalsId, setIntervalsKey, setStravaConnection]);

  // Modali za autentifikaciju i onboarding vodič
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [showOnboardingModal, setShowOnboardingModal] = useState(false);

  const onboardingKey = currentUserId ? `ergvibe_onboarding_v2_done_${currentUserId}` : 'ergvibe_onboarding_v2_done_guest';
  const [hasCompletedOnboarding, setHasCompletedOnboarding] = useLocalStorage(onboardingKey, false);

  // Primijeni odabranu temu akcenta i razinu sjaja na <html>
  useEffect(() => {
    const active = VALID_UI_THEME_IDS.includes(uiTheme) ? uiTheme : 'titanium';
    document.documentElement.setAttribute('data-theme', active);
    document.documentElement.setAttribute('data-glow', uiQuietGlow ? 'quiet' : 'vivid');
  }, [uiTheme, uiQuietGlow]);

  useEffect(() => {
    let isMounted = true;
    let finalizationPromise = null;

    const cleanSupabaseOAuthUrl = () => {
      if (typeof window === 'undefined') return;
      const hash = window.location.hash || '';
      const urlParams = new URLSearchParams(window.location.search);
      const shouldCleanHash =
        hash.includes('access_token=') ||
        hash.includes('type=signup') ||
        hash.includes('type=email_change');
      const shouldCleanCode =
        Boolean(urlParams.get('code')) &&
        !isStravaOAuthCallback(urlParams) &&
        !isIntervalsOAuthCallback(urlParams);
      if (shouldCleanHash || shouldCleanCode) {
        window.history.replaceState(null, '', window.location.pathname);
      }
    };

    const finalizeSupabaseAuthReturn = (activeSession) => {
      if (finalizationPromise) return finalizationPromise;
      finalizationPromise = (async () => {
        cleanSupabaseOAuthUrl();

        if (!activeSession?.user) {
          if (hasPendingGoogleOAuth()) {
            const search = window.location.search || '';
            const hash = window.location.hash || '';
            if (!search.includes('error') && !hash.includes('error')) {
              clearPendingGoogleOAuth();
            }
          }
          return;
        }

        if (isMounted) {
          setIsGuest(false);
        }

        if (hasPendingGoogleOAuth() && handledGoogleAuthRef.current !== activeSession.user.id) {
          handledGoogleAuthRef.current = activeSession.user.id;
          const { wasPending, shouldMigrateGuest } = consumePendingGoogleOAuth();
          if (wasPending) {
            const googleFirstName = extractGoogleDisplayName(activeSession.user);
            if (shouldMigrateGuest) {
              await migrateGuestDataToAccount(activeSession.user.id, { fallbackName: googleFirstName });
            } else {
              await ensureGoogleProfileName(activeSession.user);
            }
            if (isMounted) {
              setAuthNotice({
                type: 'success',
                text: tr(
                  `Uspješno prijavljeni putem Google računa!${googleFirstName ? ` Dobrodošao, ${googleFirstName}.` : ''}`,
                  `Signed in with Google!${googleFirstName ? ` Welcome, ${googleFirstName}.` : ''}`
                )
              });
              setTimeout(() => setAuthNotice(null), 6000);
            }
          }
        }
      })().finally(() => {
        finalizationPromise = null;
      });
      return finalizationPromise;
    };

    supabase.auth.getSession().then(async ({ data: { session }, error }) => {
      if (!isMounted) return;
      if (error) {
        supabase.auth.signOut().catch(() => {});
        await finalizeSupabaseAuthReturn(null);
        if (isMounted) setSession(null);
      } else {
        await finalizeSupabaseAuthReturn(session);
        if (isMounted) setSession(session);
      }
      if (isMounted) setIsSessionLoading(false);
    }).catch(() => {
      if (isMounted) setIsSessionLoading(false);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, newSession) => {
      if (!isMounted) return;
      if (event === 'SIGNED_OUT') {
        handledGoogleAuthRef.current = null;
        setSession(null);
      } else if (newSession) {
        if (finalizationPromise || (hasPendingGoogleOAuth() && handledGoogleAuthRef.current !== newSession.user.id)) {
          setTimeout(async () => {
            await finalizeSupabaseAuthReturn(newSession);
            if (isMounted) setSession(newSession);
          }, 0);
        } else {
          cleanSupabaseOAuthUrl();
          setIsGuest(false);
          setSession(newSession);
        }
      }
    });

    return () => {
      isMounted = false;
      subscription.unsubscribe();
    };
  }, []);

  const [currentDate, setCurrentDate] = useState(new Date());
  const [plannerLaunchRequest, setPlannerLaunchRequest] = useState(null);
  const [coachLaunchRequest, setCoachLaunchRequest] = useState(null);

  const openAIPlanner = (options = {}) => {
    setPlannerLaunchRequest({
      nonce: Date.now(),
      openWizard: Boolean(options?.openWizard),
      prefill: options?.prefill || null,
      focusBlockKey: options?.focusBlockKey || null,
      openFeedback: Boolean(options?.openFeedback)
    });
    handleTabChange('aiCoach');
  };

  const openAICoachAnalysis = (prompt) => {
    if (!prompt || !String(prompt).trim()) return;
    setCoachLaunchRequest({
      nonce: Date.now(),
      prompt: String(prompt).trim()
    });
    handleTabChange('aiCoach');
  };

  const openCalendarAtDate = (dateIso) => {
    if (dateIso) {
      setCurrentDate(parseIsoLocal(dateIso));
    }
    handleTabChange('calendar');
  };

  // Sinkronizacija imena i parametara s Intervals.icu profila kad je povezan
  useEffect(() => {
    if (athleteInfo && intervalsConnected) {
      const metrics = extractIntervalsAthleteMetrics(athleteInfo);
      const athleteFirstName = metrics?.firstName || athleteInfo.firstname || (athleteInfo.name ? athleteInfo.name.trim().split(' ')[0] : '');

      const icuFtp = metrics?.ftp || Number(athleteInfo.icu_ftp || athleteInfo.ftp) || null;
      const icuWeight = metrics?.weight || Number(athleteInfo.weight || athleteInfo.icu_weight) || null;
      const icuMaxHr = metrics?.maxHr || Number(athleteInfo.icu_max_hr || athleteInfo.max_hr) || null;
      const icuLthr = metrics?.thresholdHr || Number(athleteInfo.icu_threshold_hr || athleteInfo.lthr) || null;

      setAthleteProfile(prev => {
        const isGenericName = !prev?.username || ['Gost Vozač', 'Guest Rider', 'Gost', 'Korisnik', 'Odvažni Vozač', 'Vozač', 'Rider'].includes(prev.username);
        const hasFullLastName = prev?.username && athleteInfo.name && prev.username.trim() === athleteInfo.name.trim();
        const nextUsername = (isGenericName || hasFullLastName) && athleteFirstName ? athleteFirstName : (prev?.username || athleteFirstName || tr('Vozač', 'Rider'));

        // Ako korisnik NIJE ručno zaključao FTP (isManualFtp: false) ili ako je FTP na zadanih 200W, preuzmi stvarni FTP s Intervals.icu
        const shouldUpdateFtp = !prev?.isManualFtp || prev?.ftp === 200;
        const nextFtp = (shouldUpdateFtp && icuFtp) ? icuFtp : (prev?.ftp || icuFtp || 200);

        const shouldUpdateWeight = !prev?.isManualWeight || prev?.weight === 75 || prev?.weight === 75.9;
        const nextWeight = (shouldUpdateWeight && icuWeight) ? icuWeight : (prev?.weight || icuWeight || 75.9);

        const shouldUpdateHr = !prev?.isManualHr || prev?.maxHr === 180;
        const nextMaxHr = (shouldUpdateHr && icuMaxHr) ? icuMaxHr : (prev?.maxHr || icuMaxHr || 180);
        const nextThresholdHr = (shouldUpdateHr && icuLthr) ? icuLthr : (prev?.thresholdHr || icuLthr || 160);

        if (
          prev?.username === nextUsername &&
          prev?.ftp === nextFtp &&
          prev?.weight === nextWeight &&
          prev?.maxHr === nextMaxHr &&
          prev?.thresholdHr === nextThresholdHr
        ) {
          return prev;
        }

        return {
          ...prev,
          username: nextUsername,
          ftp: nextFtp,
          weight: nextWeight,
          maxHr: nextMaxHr,
          thresholdHr: nextThresholdHr
        };
      });
    }
  }, [athleteInfo, intervalsConnected, setAthleteProfile]);

  // Jednokratno povlačenje imena iz Google računa kad je profil učitan i ima generičko ime
  useEffect(() => {
    if (!isProfileLoaded || !session?.user || intervalsConnected || !googleFirstName) return;
    if (hydratedGoogleNameForUserRef.current === session.user.id) return;
    hydratedGoogleNameForUserRef.current = session.user.id;
    if (isGenericUsername(athleteProfile?.username)) {
      setAthleteProfile((prev) =>
        isGenericUsername(prev?.username) ? { ...prev, username: googleFirstName } : prev
      );
    }
  }, [isProfileLoaded, session?.user, intervalsConnected, googleFirstName, athleteProfile?.username, setAthleteProfile]);

  // Jednokratno preuzimanje i brisanje eventualnog starog (legacy) intervals_key iz Supabase user_metadata
  useEffect(() => {
    if (session?.user?.user_metadata && currentUserId && currentUserId !== 'guest') {
      const meta = session.user.user_metadata;
      if (meta.intervals_id && !intervalsId) {
        setIntervalsId(meta.intervals_id);
      }
      if (meta.intervals_key) {
        if (!intervalsKey) {
          setIntervalsKey(meta.intervals_key);
        }
        // Sigurnosno čišćenje: brišemo tajni token iz Supabase user_metadata (ostaje samo lokalno u pregledniku)
        supabase.auth.updateUser({ data: { intervals_key: null } }).catch(() => {});
      }
    }
  }, [session, currentUserId, intervalsKey, intervalsId, setIntervalsKey, setIntervalsId]);

  // Crash Recovery: nezavršena sesija trenažera (< 48h)
  const [pendingRecoverySession, setPendingRecoverySession] = useState(null);
  const [showRecoveryModal, setShowRecoveryModal] = useState(false);
  const [recoveryRequest, setRecoveryRequest] = useState(null);
  const checkedRecoveryForUserRef = useRef(null);

  useEffect(() => {
    if (isSessionLoading || isOAuthProcessing || !currentUserId) return;
    if (checkedRecoveryForUserRef.current === currentUserId) return;
    checkedRecoveryForUserRef.current = currentUserId;

    let cancelled = false;
    loadActiveWorkoutCheckpoint(currentUserId)
      .then((snapshot) => {
        if (!cancelled && snapshot) {
          setPendingRecoverySession(snapshot);
          setShowRecoveryModal(true);
        }
      })
      .catch((err) => {
        console.warn('[App] Greška pri provjeri oporavka treninga:', err);
      });

    return () => {
      cancelled = true;
    };
  }, [isSessionLoading, isOAuthProcessing, currentUserId]);

  const pendingRecoverySummary = useMemo(
    () => (pendingRecoverySession ? buildRecoverySummary(pendingRecoverySession) : null),
    [pendingRecoverySession, isEn]
  );

  const handleResumeRecoveredWorkout = useCallback(() => {
    if (!pendingRecoverySession) return;
    const nonce = Date.now();
    const snap = pendingRecoverySession;
    setSelectedWorkout(snap.workoutFromCalendar ? { ...snap.workoutFromCalendar, __recoveredNonce: nonce } : null);
    setRecoveryRequest({ nonce, mode: 'resume', snapshot: snap });
    setPendingRecoverySession(null);
    setShowRecoveryModal(false);
    setActiveTab('trainer');
    setIsMobileMenuOpen(false);
  }, [pendingRecoverySession]);

  const handleSaveRecoveredWorkout = useCallback(() => {
    if (!pendingRecoverySession) return;
    const nonce = Date.now();
    const snap = pendingRecoverySession;
    setSelectedWorkout(snap.workoutFromCalendar ? { ...snap.workoutFromCalendar, __recoveredNonce: nonce } : null);
    setRecoveryRequest({ nonce, mode: 'finish', snapshot: snap });
    setPendingRecoverySession(null);
    setShowRecoveryModal(false);
    setActiveTab('trainer');
    setIsMobileMenuOpen(false);
  }, [pendingRecoverySession]);

  const handleDiscardRecoveredWorkout = useCallback(async () => {
    await clearActiveWorkoutCheckpoint(currentUserId);
    setPendingRecoverySession(null);
    setShowRecoveryModal(false);
  }, [currentUserId]);

  const handleClearRecoveryRequest = useCallback(() => {
    setRecoveryRequest(null);
  }, []);

  const handleActiveSessionPersisted = useCallback(() => {
    setPendingRecoverySession(null);
    setShowRecoveryModal(false);
  }, []);

  const isProfileUnconfigured = useMemo(() => {
    if (intervalsConnected) return false;
    const ftpVal = Number(athleteProfile?.ftp);
    const weightVal = Number(athleteProfile?.weight);
    const hasCustomFtp =
      Boolean(athleteProfile?.isManualFtp) ||
      (Number.isFinite(ftpVal) && ftpVal > 0 && ftpVal !== 200);
    const hasCustomWeight =
      Boolean(athleteProfile?.isManualWeight) ||
      (Number.isFinite(weightVal) && weightVal > 0 && weightVal !== 75.9 && weightVal !== 75);
    return !hasCustomFtp && !hasCustomWeight;
  }, [athleteProfile, intervalsConnected]);

  // Automatsko pokretanje onboarding vodiča za nove ili nekonfigurirane korisnike
  useEffect(() => {
    if (isSessionLoading || isOAuthProcessing || !currentUserId || !isProfileLoaded) return;
    if (!hasCompletedOnboarding) {
      if (isProfileUnconfigured) {
        setShowOnboardingModal(true);
      } else {
        setHasCompletedOnboarding(true);
      }
    }
  }, [isSessionLoading, isOAuthProcessing, currentUserId, isProfileLoaded, hasCompletedOnboarding, isProfileUnconfigured, setHasCompletedOnboarding]);

  // Listener za osvježavanje workouts nakon spremanja Supabase aktivnosti
  useEffect(() => {
    const handleSupabaseActivitySaved = () => {
      console.log('[App] Supabase aktivnost spremljena, osvježavam workouts...');
      fetchWorkouts();
    };

    window.addEventListener('supabase-activity-saved', handleSupabaseActivitySaved);
    return () => window.removeEventListener('supabase-activity-saved', handleSupabaseActivitySaved);
  }, [fetchWorkouts]);

  // 2. Optimizacija statusa veze s opcionalnim Intervals.icu API-jem
  const connectionStatus = useMemo(() => {
    if (!intervalsId || !intervalsKey) return 'idle';
    if (isLoading) return 'connecting';
    if (error) return 'error';
    return intervalsConnected ? 'connected' : 'idle';
  }, [isLoading, error, intervalsId, intervalsKey, intervalsConnected]);

  const handleTabChange = (tab) => {
    if (tab === 'profile' || tab === 'connections' || tab === 'devices' || tab === 'display' || tab === 'help') {
      setSettingsSection(tab);
      setActiveTab('settings');
    } else {
      setActiveTab(tab);
    }
    setIsMobileMenuOpen(false);
    if (mainContentRef.current) {
      mainContentRef.current.scrollTop = 0;
    }
    if (tab !== 'trainer') {
      setIsTrainerFullscreen(false);
      if (typeof document !== 'undefined' && document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      }
    }
  };

  const handleLogout = async () => {
    try {
      if (session) {
        await supabase.auth.signOut().catch(() => {});
      }
    } catch (e) {
      console.warn('Signout warning:', e);
    }

    setSession(null);
    setIsGuest(false);
    setShowOnboardingModal(false);
    setShowAuthModal(false);
    checkedRecoveryForUserRef.current = null;
    hydratedGoogleNameForUserRef.current = null;
    setPendingRecoverySession(null);
    setShowRecoveryModal(false);
    setRecoveryRequest(null);
    setHasMountedAiCoach(false);
    setIsAiCoachBusy(false);

    setIntervalsId('');
    setIntervalsKey('');
    setStravaConnection(null);
    try {
      localStorage.removeItem('ai_trener_profile_guest');
      localStorage.removeItem('ai_trener_profile');
      localStorage.removeItem('intervalsId_guest');
      localStorage.removeItem('intervalsKey_guest');
      localStorage.removeItem('intervalsId');
      localStorage.removeItem('intervalsKey');
      localStorage.removeItem('stravaConnection_guest');
      localStorage.removeItem('stravaConnection');
      localStorage.removeItem('ergvibe_onboarding_done_guest');
      localStorage.removeItem('ergvibe_onboarding_v2_done_guest');
      localStorage.removeItem('ergvibe_is_guest');
    } catch (e) {}

    setAthleteProfile(DEFAULT_GUEST_PROFILE);
  };

  const handleIntervalsDisconnect = async () => {
    setIntervalsId('');
    setIntervalsKey('');
    try {
      localStorage.removeItem('intervalsId_guest');
      localStorage.removeItem('intervalsKey_guest');
      localStorage.removeItem('intervalsId');
      localStorage.removeItem('intervalsKey');
      if (currentUserId) {
        localStorage.removeItem(`intervalsId_${currentUserId}`);
        localStorage.removeItem(`intervalsKey_${currentUserId}`);
      }
      localStorage.removeItem('ai_trener_profile_guest');
    } catch (e) {}

    if (currentUserId && currentUserId !== 'guest') {
      try {
        await supabase.auth.updateUser({
          data: {
            intervals_id: '',
            intervals_key: '',
            intervals_athlete_name: ''
          }
        });
      } catch (e) {
        console.warn('[Intervals] Greška pri čišćenju user_metadata:', e);
      }
    }

    if (currentUserId === 'guest') {
      setAthleteProfile(DEFAULT_GUEST_PROFILE);
    }
  };

  const handleSetIntervalsId = (newId) => {
    setIntervalsId(newId);
    if (currentUserId && currentUserId !== 'guest') {
      supabase.auth.updateUser({ data: { intervals_id: newId } }).catch(() => {});
    }
  };

  const handleSetIntervalsKey = (newKey) => {
    // Tajni Intervals API ključ / OAuth token čuva se isključivo lokalno u pregledniku (nikada u Supabase user_metadata)
    setIntervalsKey(newKey);
  };

  const handleUpdateStravaConnection = (nextConn) => {
    // Strava OAuth tokene čuvamo isključivo lokalno u pregledniku (nikada u Supabase user_metadata)
    setStravaConnection(nextConn);
  };

  const handleStravaDisconnect = async () => {
    const prevConn = stravaConnection;
    setStravaConnection(null);
    try {
      localStorage.removeItem('stravaConnection_guest');
      localStorage.removeItem('stravaConnection');
      if (currentUserId) {
        localStorage.removeItem(`stravaConnection_${currentUserId}`);
      }
    } catch {}

    if (prevConn?.accessToken) {
      disconnectStrava(prevConn).catch(() => {});
    }
  };

  const handleOnboardingComplete = () => {
    setHasCompletedOnboarding(true);
    setShowOnboardingModal(false);
  };

  const handleLaunchWorkoutInTrainer = (workout) => {
    if (!canRunInTrainer(workout)) return;
    setSelectedWorkout(workout);
    handleTabChange('trainer');
  };

  const isSignedIn = Boolean(session?.user);
  const customFirstName = !isGenericUsername(athleteProfile?.username)
    ? athleteProfile.username.trim().split(/\s+/)[0]
    : '';
  const resolvedFirstName = customFirstName || googleFirstName || '';
  const isDefaultGuestName = !resolvedFirstName;
  const displayName =
    resolvedFirstName || (isSignedIn ? tr('Vozač', 'Rider') : tr('Gost Vozač', 'Guest Rider'));
  const athleteWkg = ((Number(athleteProfile?.ftp) || 200) / (Number(athleteProfile?.weight) || 75)).toFixed(2);

  if (isSessionLoading || isOAuthProcessing) {
    return (
      <div className="h-screen bg-zinc-950 flex flex-col items-center justify-center gap-3">
        <BrandLogo size={52} spinning />
        <span className="font-mono text-xs uppercase tracking-widest text-zinc-500">
          {isOAuthProcessing
            ? (oauthProvider === 'strava'
                ? tr('Povezivanje sa Stravom...', 'Connecting with Strava...')
                : tr('Povezivanje i prijava putem Intervals.icu...', 'Connecting & signing in via Intervals.icu...'))
            : isGoogleOAuthReturn
            ? tr('Prijava putem Google računa...', 'Signing in with Google...')
            : tr('Inicijalizacija sustava...', 'Initializing telemetry suite...')}
        </span>
      </div>
    );
  }

  if (!session && !isGuest) {
    return (
      <>
        <LandingPage
          onGuestLogin={() => setIsGuest(true)}
          authNotice={authNotice}
          onClearNotice={() => setAuthNotice(null)}
          onOpenDesktopModal={!isDesktopApp ? () => setShowDesktopModal(true) : undefined}
        />
        <DesktopDownloadModal
          isOpen={showDesktopModal}
          onClose={() => setShowDesktopModal(false)}
        />
      </>
    );
  }

  return (
    <div className="flex h-screen supports-[height:100dvh]:h-dvh overflow-hidden bg-zinc-950 text-zinc-200 font-sans selection:bg-volt-400 selection:text-zinc-950">

      {/* SIDEBAR (Desktop Rail) */}
      <aside className={`${activeTab === 'trainer' && isTrainerFullscreen ? 'hidden' : 'hidden md:flex'} bg-zinc-900/95 border-r border-zinc-800/80 flex-col z-20 shrink-0 transition-all duration-200 ease-out relative ${isSidebarCollapsed ? 'w-[60px]' : 'w-48 lg:w-52 xl:w-56'}`}>
        {/* Brand Header */}
        <div className={`h-[52px] short:h-11 flex items-center border-b border-zinc-800/80 shrink-0 ${isSidebarCollapsed ? 'justify-center px-2' : 'justify-between px-3'}`}>
          {!isSidebarCollapsed ? (
            <>
              <button
                type="button"
                onClick={() => setShowLandingOverlay(true)}
                title={tr('Početna stranica & vodič', 'Home page & guide')}
                className="flex items-center gap-2.5 min-w-0 text-left group hover:opacity-90 transition-opacity"
              >
                <BrandLogo size={30} spinning={isTrainerPlaying} />
                <div className="font-display font-bold text-lg tracking-wide uppercase text-zinc-100 whitespace-nowrap leading-none">
                  ERG<span className="text-volt-400">VIBE</span>
                </div>
              </button>
              <button
                onClick={() => setIsSidebarCollapsed(true)}
                className="p-1.5 rounded-md text-zinc-500 hover:text-zinc-200 hover:bg-zinc-800/80 transition-colors shrink-0"
                title={tr('Sažmi izbornik', 'Collapse sidebar')}
              >
                <PanelLeftClose className="w-4 h-4" />
              </button>
            </>
          ) : (
            <button
              onClick={() => setIsSidebarCollapsed(false)}
              className="group flex flex-col items-center justify-center w-full h-full gap-0.5 text-zinc-400 hover:text-zinc-100 transition-colors"
              title={tr('Proširi izbornik', 'Expand sidebar')}
            >
              <BrandLogo size={28} spinning={isTrainerPlaying} className="group-hover:scale-105 transition-transform" />
            </button>
          )}
        </div>

        {/* Navigation */}
        <nav className="mt-2.5 short:mt-1.5 flex-1 px-2 space-y-0.5 overflow-y-auto hide-scrollbar">
          {['home', 'calendar', 'library', 'trainer', 'aiCoach', 'fitness'].map(tabId => (
            <NavItem
              key={tabId}
              icon={TABS[tabId].icon}
              label={TABS[tabId].shortLabel}
              active={activeTab === tabId}
              liveBadge={(tabId === 'trainer' && isTrainerPlaying) || (tabId === 'aiCoach' && isAiCoachBusy)}
              onClick={() => handleTabChange(tabId)}
              collapsed={isSidebarCollapsed}
            />
          ))}

          {isSidebarCollapsed && (
            <button
              onClick={() => setIsSidebarCollapsed(false)}
              className="w-full flex items-center justify-center py-2 short:py-1.5 mt-1.5 rounded-lg text-zinc-500 hover:text-zinc-200 hover:bg-zinc-800/60 transition-colors"
              title={tr('Proširi bočnu traku', 'Expand sidebar')}
            >
              <PanelLeftOpen className="w-4 h-4" />
            </button>
          )}
        </nav>

        {/* Athlete Telemetry Pod & System Controls */}
        <div className="p-2 border-t border-zinc-800/80 mt-auto flex flex-col gap-1 shrink-0">
          {!isSidebarCollapsed ? (
            <div
              onClick={() => handleTabChange('profile')}
              className="flex items-center gap-2.5 px-2.5 py-2 short:py-1.5 mb-0.5 bg-zinc-950/60 hover:bg-zinc-850 rounded-lg border border-zinc-800/70 hover:border-zinc-700 cursor-pointer transition-colors"
            >
              <div className="bg-volt-400/15 text-volt-300 border border-volt-400/30 rounded-md w-7 h-7 flex items-center justify-center font-sans font-bold text-xs shrink-0">
                {displayName.charAt(0).toUpperCase()}
              </div>
              <div className="flex flex-col min-w-0 flex-1">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-xs font-semibold text-zinc-100 truncate" title={displayName}>
                    {displayName}
                  </span>
                  {intervalsConnected ? (
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" title="Intervals.icu" />
                  ) : currentUserId === 'guest' && !isDefaultGuestName ? (
                    <span className="text-[10px] font-medium text-zinc-500 shrink-0">
                      {tr('Gost', 'Guest')}
                    </span>
                  ) : null}
                </div>
                <div className="font-mono text-[10px] text-zinc-400 telemetry-num truncate">
                  <span className="text-zinc-200 font-semibold">{athleteProfile.ftp}W</span> · {athleteWkg} W/kg
                </div>
              </div>
            </div>
          ) : (
            <div className="flex justify-center mb-0.5">
              <button
                onClick={() => handleTabChange('profile')}
                title={`${displayName} · ${athleteProfile.ftp}W`}
                className="bg-volt-400/15 text-volt-300 border border-volt-400/30 rounded-md w-8 h-8 flex items-center justify-center font-sans font-bold text-xs shrink-0 hover:bg-volt-400/25 transition-colors"
              >
                {displayName.charAt(0).toUpperCase()}
              </button>
            </div>
          )}

          {currentUserId === 'guest' && (
            <button
              onClick={() => setShowAuthModal(true)}
              title={tr('Prijava ili Registracija mailom', 'Sign in or Register')}
              className="w-full flex items-center justify-center md:justify-start px-0 md:px-2.5 py-2 short:py-1.5 rounded-lg transition-all text-volt-300 bg-volt-400/10 hover:bg-volt-400/15 border border-volt-400/25"
            >
              <LogIn className="w-4 h-4 shrink-0" />
              {!isSidebarCollapsed && <span className="ml-2.5 text-xs font-semibold">{tr('Prijava / Oblak', 'Sign In')}</span>}
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowLandingOverlay(true)}
            title={tr('Početna stranica & vodič za korištenje', 'Home page & user guide')}
            className="w-full flex items-center justify-center md:justify-start px-0 md:px-2.5 py-2 short:py-1.5 rounded-lg transition-all text-zinc-400 hover:bg-zinc-800/50 hover:text-zinc-200"
          >
            <BookOpen className="w-4 h-4 shrink-0 text-zinc-500" />
            {!isSidebarCollapsed && (
              <span className="ml-2.5 text-xs font-medium">{tr('Početna & Vodič', 'Home & Guide')}</span>
            )}
          </button>

          <button
            onClick={() => handleTabChange('settings')}
            title={tr('Postavke, BLE uređaji, Profil i Integracije', 'Settings, BLE Devices, Profile & Integrations')}
            className={`w-full flex items-center justify-center md:justify-start px-0 md:px-2.5 py-2 short:py-1.5 rounded-lg transition-all ${
              activeTab === 'settings'
                ? 'bg-zinc-800/80 text-zinc-100 font-semibold'
                : 'text-zinc-400 hover:bg-zinc-800/50 hover:text-zinc-200'
            }`}
          >
            <Settings className={`w-4 h-4 shrink-0 ${activeTab === 'settings' ? 'text-volt-400' : 'text-zinc-500'}`} />
            {!isSidebarCollapsed && (
              <span className="ml-2.5 text-xs font-medium flex-1 text-left flex items-center justify-between">
                <span>{tr('Postavke', 'Settings')}</span>
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    bleStatus?.autoBleStatus?.active
                      ? 'bg-sky-400 animate-pulse'
                      : (bleStatus?.connectedCount || 0) > 0 || intervalsConnected
                      ? 'bg-emerald-400'
                      : 'bg-zinc-600'
                  }`}
                />
              </span>
            )}
          </button>

          <button
            onClick={handleLogout}
            title={currentUserId === 'guest' ? tr('Izađi', 'Exit') : tr('Odjava', 'Sign Out')}
            className="w-full flex items-center justify-center md:justify-start px-0 md:px-2.5 py-1.5 short:py-1 rounded-lg transition-all text-zinc-500 hover:bg-rose-500/10 hover:text-rose-400"
          >
            <LogOut className="w-4 h-4 shrink-0" />
            {!isSidebarCollapsed && <span className="ml-2.5 text-xs font-medium">{currentUserId === 'guest' ? tr('Izađi', 'Exit') : tr('Odjava', 'Sign Out')}</span>}
          </button>
        </div>
      </aside>

      {/* MAIN CONTENT */}
      <div className="flex-1 flex flex-col h-full min-w-0 overflow-hidden relative">
        <header className={`h-12 md:h-[52px] short:h-11 bg-zinc-950/90 border-b border-zinc-800/80 flex items-center justify-between px-3.5 md:px-5 shrink-0 z-20 ${activeTab === 'trainer' ? (isTrainerFullscreen ? 'hidden' : 'md:short:hidden') : ''}`}>
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="md:hidden">
              <BrandLogo size={26} spinning={isTrainerPlaying} />
            </div>
            <h1 className="font-sans font-semibold text-base md:text-lg tracking-tight text-zinc-100 truncate">
              {TABS[activeTab]?.label || 'Dashboard'}
            </h1>
            {isLoading && <Loader2 className="w-3.5 h-3.5 text-volt-400 animate-spin shrink-0" />}
            {intervalsId && intervalsKey && error && (
              <span className="font-mono text-[10px] md:text-xs font-medium bg-rose-500/10 text-rose-400 px-2 py-0.5 rounded border border-rose-500/20 truncate max-w-[140px] md:max-w-xs" title={error}>
                ICU: {error}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {!isDesktopApp && (
              <button
                type="button"
                onClick={() => setShowDesktopModal(true)}
                title={tr('Preuzmi ErgVibe Desktop aplikaciju za Windows', 'Download ErgVibe Desktop App for Windows')}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors bg-zinc-900 hover:bg-zinc-850 text-zinc-300 hover:text-zinc-100 border border-zinc-800 hover:border-zinc-700"
              >
                <Download className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                <span className="hidden sm:inline">{tr('Desktop App', 'Desktop App')}</span>
              </button>
            )}

            {/* Brzi live status BLE senzora (vodi ravno u Postavke -> Uređaji) */}
            <button
              type="button"
              onClick={() => handleTabChange('devices')}
              title={
                bleStatus?.autoBleStatus?.active
                  ? tr('Auto-BLE skenira senzore — klikni za Postavke → Uređaji', 'Auto-BLE is scanning — click for Settings → Devices')
                  : (bleStatus?.connectedCount || 0) > 0
                  ? tr('Spojeno BLE uređaja: {count} — klikni za upravljanje', 'Connected BLE devices: {count} — click to manage', { count: bleStatus.connectedCount })
                  : tr('Spoji Bluetooth trenažer i senzore (Postavke → Uređaji)', 'Pair Bluetooth trainer & sensors (Settings → Devices)')
              }
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                bleStatus?.autoBleStatus?.active
                  ? 'bg-sky-500/15 text-sky-300 border-sky-400/45'
                  : (bleStatus?.connectedCount || 0) > 0
                  ? 'bg-emerald-500/12 text-emerald-300 border-emerald-500/35 hover:bg-emerald-500/18'
                  : activeTab === 'settings' && settingsSection === 'devices'
                  ? 'bg-volt-400/15 text-volt-300 border-volt-400/40'
                  : 'bg-zinc-900 hover:bg-zinc-850 text-zinc-300 hover:text-zinc-100 border-zinc-800 hover:border-zinc-700'
              }`}
            >
              {bleStatus?.autoBleStatus?.active ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 text-sky-400 animate-spin shrink-0" />
                  <span className="hidden sm:inline font-mono text-[11px] font-semibold">Auto-BLE</span>
                </>
              ) : (bleStatus?.connectedCount || 0) > 0 ? (
                <>
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                  <BluetoothConnected className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span className="font-mono text-[11px] font-semibold">BLE {bleStatus.connectedCount}</span>
                </>
              ) : (
                <>
                  <span className="w-1.5 h-1.5 rounded-full bg-zinc-600 shrink-0" />
                  <Bluetooth className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                  <span className="hidden sm:inline">{tr('Senzori', 'Sensors')}</span>
                </>
              )}
            </button>

            {/* Brzi telemetrijski čip na većim ekranima */}
            <div
              onClick={() => handleTabChange('profile')}
              title={tr('Fiziološki parametri vozača (klikni za uređenje)', 'Rider physiological metrics (click to edit)')}
              className="hidden lg:flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-zinc-900/90 border border-zinc-800/90 hover:border-zinc-700 cursor-pointer transition-colors font-mono text-xs telemetry-num"
            >
              <span className="text-zinc-500">FTP</span>
              <span className="font-semibold text-zinc-100">{athleteProfile.ftp}W</span>
              <span className="text-zinc-700">·</span>
              <span className="text-zinc-400">{athleteWkg} W/kg</span>
              {intervalsConnected && (
                <>
                  <span className="text-zinc-700">·</span>
                  <span className="inline-flex items-center gap-1 text-emerald-400 text-[11px]">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" /> ICU
                  </span>
                </>
              )}
            </div>

            {(activeTab === 'home' || activeTab === 'calendar' || activeTab === 'fitness') && (
              <button
                onClick={fetchWorkouts}
                className="flex items-center gap-1.5 bg-zinc-900 hover:bg-zinc-850 text-zinc-200 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors border border-zinc-800 hover:border-zinc-700"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-volt-400 ${isLoading ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">{tr('Sinkroniziraj', 'Sync')}</span>
              </button>
            )}

            <LanguageSwitcher className="hidden sm:inline-flex" />
            <LanguageSwitcher compact className="sm:hidden" />
          </div>
        </header>

        {authNotice && (
          <div className={`px-4 py-2.5 text-xs font-semibold flex items-center justify-between border-b animate-in fade-in z-30 ${
            authNotice.type === 'error'
              ? 'bg-rose-500/15 border-rose-500/30 text-rose-300'
              : 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
          }`}>
            <div className="flex items-center gap-2">
              {authNotice.type === 'error' ? (
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              )}
              <span>{authNotice.text}</span>
            </div>
            <button
              onClick={() => setAuthNotice(null)}
              className="p-1 hover:opacity-80 transition-opacity ml-3 text-zinc-400 hover:text-zinc-100"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {pendingRecoverySession && !showRecoveryModal && pendingRecoverySummary && (
          <div className="px-3.5 md:px-5 py-2 text-xs font-semibold flex flex-wrap items-center justify-between gap-2 border-b bg-amber-500/15 border-amber-500/35 text-amber-200 animate-in fade-in z-30 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <RotateCcw className="w-4 h-4 text-amber-400 shrink-0" />
              <span className="truncate">
                {tr('Nezavršen trening:', 'Unfinished workout:')} <strong className="text-zinc-100">{pendingRecoverySummary.title}</strong>{' '}
                <span className="font-mono text-amber-300 telemetry-num">
                  ({Math.floor(pendingRecoverySummary.elapsedTime / 60)}:{String(pendingRecoverySummary.elapsedTime % 60).padStart(2, '0')} / {Math.floor(pendingRecoverySummary.totalDuration / 60)}:{String(pendingRecoverySummary.totalDuration % 60).padStart(2, '0')})
                </span>{' '}
                <span className="hidden sm:inline text-amber-300/80">· {pendingRecoverySummary.ageText}</span>
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0 ml-auto">
              {!pendingRecoverySummary.isAtEnd && (
                <button
                  type="button"
                  onClick={handleResumeRecoveredWorkout}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-volt-400 hover:bg-volt-300 text-zinc-950 font-mono text-[11px] font-bold uppercase tracking-wider transition-colors"
                >
                  <Play className="w-3 h-3 fill-current" /> {tr('Nastavi', 'Resume')}
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowRecoveryModal(true)}
                className="px-2.5 py-1 rounded-lg bg-zinc-900/90 hover:bg-zinc-800 text-zinc-200 border border-zinc-700 font-mono text-[11px] font-bold uppercase tracking-wider transition-colors"
              >
                {tr('Opcije', 'Options')}
              </button>
            </div>
          </div>
        )}

        <main ref={mainContentRef} className={`flex-1 min-h-0 ${['trainer', 'calendar', 'aiCoach'].includes(activeTab) ? `overflow-hidden p-1 md:p-2 short:p-1.5 ${activeTab === 'trainer' && isTrainerFullscreen ? 'pb-1.5' : 'pb-16 md:pb-2 short:md:pb-1.5'}` : 'overflow-auto p-3 md:p-6 short:p-3 pb-20 md:pb-6 short:md:pb-3'} bg-zinc-950 bg-telemetry-grid relative flex flex-col`}>
          <div className={`relative z-10 w-full ${['trainer', 'calendar', 'aiCoach'].includes(activeTab) ? 'flex-1 flex flex-col min-h-0 h-full' : ''}`}>
            {activeTab === 'home' && (
              <HomeTab
                workouts={workouts}
                wellnessData={wellnessData}
                profile={athleteProfile}
                userId={currentUserId}
                displayName={isDefaultGuestName ? '' : displayName}
                intervalsConnected={intervalsConnected}
                stravaConnected={Boolean(stravaConnection?.accessToken)}
                bleConnectedCount={bleStatus?.connectedCount || 0}
                isTrainerConnected={Boolean(bleStatus?.isPowerConnected)}
                isDesktopApp={isDesktopApp}
                showProfileSetupNudge={isProfileLoaded && isProfileUnconfigured}
                onOpenOnboarding={() => setShowOnboardingModal(true)}
                onSelectWorkout={handleLaunchWorkoutInTrainer}
                onStartFreeRide={() => {
                  setSelectedWorkout(null);
                  handleTabChange('trainer');
                }}
                onNavigate={handleTabChange}
                onOpenLandingGuide={() => setShowLandingOverlay(true)}
                onOpenDesktopModal={!isDesktopApp ? () => setShowDesktopModal(true) : undefined}
                onOpenAuthModal={() => setShowAuthModal(true)}
              />
            )}

            {activeTab === 'calendar' && (
              <CalendarTab
                currentDate={currentDate} setCurrentDate={setCurrentDate}
                workouts={workouts} wellnessData={wellnessData}
                handleUnpair={handleUnpair} handlePair={handlePair}
                handleDeleteLocalActivity={handleDeleteLocalActivity}
                handleDeleteCompletedActivity={handleDeleteCompletedActivity}
                handleRescheduleWorkout={handleRescheduleWorkout}
                handleUpdateWorkout={handleUpdateWorkout}
                handleCreateWorkout={handleCreateWorkout}
                onSelectWorkout={handleLaunchWorkoutInTrainer}
                profile={athleteProfile}
                intervalsId={intervalsId}
                intervalsKey={intervalsKey}
                userId={currentUserId}
                intervalsConnected={intervalsConnected}
                stravaConnection={stravaConnection}
                onUpdateStravaConnection={handleUpdateStravaConnection}
                planRegistry={planRegistry}
                onDeletePlanBlock={handleDeletePlanBlock}
                onDeletePlanBlocks={handleDeletePlanBlocks}
                onOpenAIPlanner={openAIPlanner}
                onAnalyzePlanInCoach={openAICoachAnalysis}
              />
            )}

            {/* Persistence-critical tab */}
            <div className={activeTab === 'trainer' ? 'flex-1 flex flex-col min-h-0 h-full w-full overflow-y-auto hide-scrollbar' : 'hidden'}>
              <TrainerTab
                profile={athleteProfile}
                userId={currentUserId}
                workoutFromCalendar={selectedWorkout}
                intervalsId={intervalsId}
                intervalsKey={intervalsKey}
                stravaConnection={stravaConnection}
                onUpdateStravaConnection={handleUpdateStravaConnection}
                workouts={workouts}
                wellnessData={wellnessData}
                onAddWorkoutToCalendar={handleCreateWorkout}
                onPlayingChange={setIsTrainerPlaying}
                onFullscreenChange={setIsTrainerFullscreen}
                recoveryRequest={recoveryRequest}
                onRecoveryConsumed={handleClearRecoveryRequest}
                onActiveSessionPersisted={handleActiveSessionPersisted}
                bleControllerRef={trainerBleControllerRef}
                onBleStatusChange={setBleStatus}
                isSettingsDevicesActive={activeTab === 'settings' && settingsSection === 'devices'}
                powerSmoothingSec={powerSmoothingSec}
                intervalBeepsEnabled={intervalBeepsEnabled}
                onClose={() => { setSelectedWorkout(null); handleTabChange('calendar'); }}
              />
            </div>

            {hasMountedAiCoach && (
              <div className={activeTab === 'aiCoach' ? 'flex-1 flex flex-col min-h-0 h-full w-full' : 'hidden'}>
                <AICoachTab
                  profile={athleteProfile}
                  setProfile={setAthleteProfile}
                  workouts={workouts}
                  wellnessData={wellnessData}
                  userId={currentUserId}
                  intervalsConnected={intervalsConnected}
                  onAddWorkoutToCalendar={handleCreateWorkout}
                  onCreatePlanBatch={handleCreatePlanBatch}
                  onDeletePlanBlock={handleDeletePlanBlock}
                  onDeletePlanBlocks={handleDeletePlanBlocks}
                  planRegistry={planRegistry}
                  onStartWorkoutInTrainer={handleLaunchWorkoutInTrainer}
                  onNavigateToCalendar={openCalendarAtDate}
                  plannerLaunchRequest={plannerLaunchRequest}
                  onConsumePlannerLaunchRequest={() => setPlannerLaunchRequest(null)}
                  coachLaunchRequest={coachLaunchRequest}
                  onConsumeCoachLaunchRequest={() => setCoachLaunchRequest(null)}
                  onAnalyzePlanInCoach={openAICoachAnalysis}
                  onBusyChange={setIsAiCoachBusy}
                />
              </div>
            )}

            {activeTab === 'fitness' && <FitnessTab wellnessData={wellnessData} />}

            {activeTab === 'library' && (
              <LibraryTab
                ftp={athleteProfile.ftp}
                onSelectWorkout={handleLaunchWorkoutInTrainer}
                onScheduleWorkout={handleCreateWorkout}
                userId={currentUserId}
                isAdmin={isAdmin}
              />
            )}
            {activeTab === 'settings' && (
              <SettingsTab
                activeSection={settingsSection}
                onSectionChange={setSettingsSection}
                bleStatus={bleStatus}
                bleControllerRef={trainerBleControllerRef}
                powerSmoothingSec={powerSmoothingSec}
                setPowerSmoothingSec={setPowerSmoothingSec}
                intervalBeepsEnabled={intervalBeepsEnabled}
                setIntervalBeepsEnabled={setIntervalBeepsEnabled}
                uiTheme={uiTheme}
                setUiTheme={setUiTheme}
                uiQuietGlow={uiQuietGlow}
                setUiQuietGlow={setUiQuietGlow}
                isDesktopApp={isDesktopApp}
                onOpenDesktopModal={!isDesktopApp ? () => setShowDesktopModal(true) : undefined}
                onOpenLandingGuide={() => setShowLandingOverlay(true)}
                onOpenTrainer={() => handleTabChange('trainer')}
                profile={athleteProfile}
                setProfile={setAthleteProfile}
                workouts={workouts}
                userId={currentUserId}
                userEmail={session?.user?.email}
                intervalsId={intervalsId}
                intervalsKey={intervalsKey}
                intervalsConnected={intervalsConnected}
                athleteInfo={athleteInfo}
                onOpenAuthModal={() => setShowAuthModal(true)}
                onOpenOnboarding={() => setShowOnboardingModal(true)}
                onNavigateToCalendar={() => handleTabChange('calendar')}
                connectionStatus={connectionStatus}
                connectionError={error}
                setId={handleSetIntervalsId}
                setKey={handleSetIntervalsKey}
                onSaveIntervals={fetchWorkouts}
                onDisconnectIntervals={handleIntervalsDisconnect}
                stravaConnection={stravaConnection}
                onUpdateStravaConnection={handleUpdateStravaConnection}
                onDisconnectStrava={handleStravaDisconnect}
              />
            )}
          </div>
        </main>

        {/* MOBILE NAVIGATION */}
        <div className={`${activeTab === 'trainer' && isTrainerFullscreen ? 'hidden' : 'md:hidden'} fixed bottom-0 left-0 right-0 bg-zinc-950/95 border-t border-zinc-800 z-40 px-2 pb-safe-bottom`}>
          <div className="flex justify-around items-center h-14">
            <MobileTab icon={<Home />} label={TABS.home.shortLabel} active={activeTab === 'home'} onClick={() => handleTabChange('home')} />
            <MobileTab icon={<CalendarIcon />} label={TABS.calendar.shortLabel} active={activeTab === 'calendar'} onClick={() => handleTabChange('calendar')} />
            <MobileTab icon={<Monitor />} label={TABS.trainer.shortLabel} live={isTrainerPlaying} active={activeTab === 'trainer'} onClick={() => handleTabChange('trainer')} />
            <MobileTab icon={<Sparkles />} label={TABS.aiCoach.shortLabel} live={isAiCoachBusy} active={activeTab === 'aiCoach'} onClick={() => handleTabChange('aiCoach')} />
            <MobileTab icon={<MoreHorizontal />} label={tr('Više', 'More')} active={['fitness', 'library', 'settings'].includes(activeTab) || isMobileMenuOpen} onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)} />
          </div>
        </div>

        {/* MOBILE MENU OVERLAY */}
        {isMobileMenuOpen && (
          <div className="md:hidden fixed inset-0 z-50 bg-black/75 animate-in fade-in" onClick={() => setIsMobileMenuOpen(false)}>
            <div className="absolute bottom-0 left-0 right-0 bg-zinc-900 border-t border-zinc-800 rounded-t-2xl p-5 shadow-2xl animate-in slide-in-from-bottom" onClick={e => e.stopPropagation()}>
              <div className="flex justify-between items-center mb-5 pb-4 border-b border-zinc-800">
                <div className="flex items-center gap-3">
                  <div className="bg-volt-400 text-zinc-950 rounded-md w-10 h-10 flex items-center justify-center font-display font-bold text-lg">
                    {displayName.charAt(0).toUpperCase()}
                  </div>
                  <div>
                    <h3 className="font-sans font-semibold text-base text-zinc-100">{displayName}</h3>
                    <div className="font-mono text-xs text-zinc-400 telemetry-num">
                      <span className="text-volt-400 font-bold">{athleteProfile.ftp}W</span> · {athleteWkg} W/kg
                      {intervalsConnected && <span className="text-emerald-400 ml-2">● ICU</span>}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <LanguageSwitcher />
                  <button onClick={() => setIsMobileMenuOpen(false)} className="p-2 bg-zinc-800 rounded-lg text-zinc-400 hover:text-zinc-100">
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              {currentUserId === 'guest' && (
                <div className="mb-4">
                  <button
                    onClick={() => { setIsMobileMenuOpen(false); setShowAuthModal(true); }}
                    className="w-full flex items-center justify-center gap-2 py-3 px-4 rounded-lg bg-volt-400 hover:bg-volt-300 text-zinc-950 font-semibold text-sm transition-colors"
                  >
                    <LogIn className="w-4 h-4" /> {tr('Prijavi se / Sinkroniziraj Oblak', 'Sign In / Cloud Sync')}
                  </button>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2.5 mb-3">
                {['fitness', 'library'].map(tabId => (
                  <MobileMenuGridBtn key={tabId} icon={TABS[tabId].icon} label={TABS[tabId].shortLabel} active={activeTab === tabId} onClick={() => handleTabChange(tabId)} />
                ))}
                <MobileMenuGridBtn
                  icon={<Bluetooth />}
                  label={tr('Uređaji (BLE)', 'Devices (BLE)')}
                  active={activeTab === 'settings' && settingsSection === 'devices'}
                  onClick={() => handleTabChange('devices')}
                />
                <MobileMenuGridBtn
                  icon={TABS.settings.icon}
                  label={TABS.settings.shortLabel}
                  active={activeTab === 'settings' && settingsSection !== 'devices'}
                  onClick={() => handleTabChange('settings')}
                />
              </div>

              <button
                type="button"
                onClick={() => { setIsMobileMenuOpen(false); setShowLandingOverlay(true); }}
                className="w-full flex items-center justify-center gap-2 py-2.5 rounded-lg bg-zinc-950 border border-zinc-800 text-zinc-300 hover:text-zinc-100 text-xs font-semibold mb-2"
              >
                <BookOpen className="w-4 h-4 text-volt-400" /> {tr('Početna stranica & Vodič', 'Home Page & Guide')}
              </button>

              <button
                onClick={() => { setIsMobileMenuOpen(false); handleLogout(); }}
                className="w-full flex items-center justify-center gap-2 py-2.5 rounded-lg bg-zinc-950 border border-zinc-800 text-zinc-400 hover:text-rose-400 text-xs font-semibold mt-1"
              >
                <LogOut className="w-4 h-4" /> {currentUserId === 'guest' ? tr('Izađi iz sesije', 'Exit Session') : tr('Odjavi se', 'Sign Out')}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* AUTH MODAL ZA PRIJAVU/REGISTRACIJU MAILOM */}
      <AuthModal
        isOpen={showAuthModal}
        onClose={() => setShowAuthModal(false)}
        currentUserId={currentUserId}
        onAuthSuccess={(newSession) => {
          if (newSession) setSession(newSession);
          setIsGuest(false);
          setShowAuthModal(false);
        }}
      />

      {/* ONBOARDING MODAL VODIČ ZA POČETNIKE */}
      <OnboardingModal
        isOpen={showOnboardingModal}
        onClose={() => setShowOnboardingModal(false)}
        initialProfile={athleteProfile}
        suggestedName={googleFirstName}
        isSignedIn={isSignedIn}
        onOpenConnections={() => {
          setHasCompletedOnboarding(true);
          setShowOnboardingModal(false);
          handleTabChange('connections');
        }}
        onSaveProfile={(updatedProfile) => {
          setAthleteProfile(updatedProfile);
        }}
        onComplete={handleOnboardingComplete}
      />

      {/* CRASH RECOVERY MODAL ZA NEZAVRŠENE TRENINGE (< 48H) */}
      <WorkoutRecoveryModal
        snapshot={pendingRecoverySession}
        isOpen={showRecoveryModal}
        onResume={handleResumeRecoveredWorkout}
        onSaveAsFinished={handleSaveRecoveredWorkout}
        onDiscard={handleDiscardRecoveredWorkout}
        onDismissForNow={() => setShowRecoveryModal(false)}
      />

      {/* POČETNA STRANICA & VODIČ OVERLAY (bez odjave i bez prekida aktivnog treninga) */}
      {showLandingOverlay && (
        <div className="fixed inset-0 z-[80] overflow-y-auto bg-zinc-950 animate-in fade-in duration-150">
          <LandingPage
            isReturningUser={true}
            onReturnToApp={() => setShowLandingOverlay(false)}
            onOpenDesktopModal={!isDesktopApp ? () => setShowDesktopModal(true) : undefined}
          />
        </div>
      )}

      {/* DESKTOP APP DOWNLOAD MODAL */}
      <DesktopDownloadModal
        isOpen={showDesktopModal}
        onClose={() => setShowDesktopModal(false)}
      />
    </div>
  );
}

function NavItem({ icon, label, active, liveBadge, onClick, collapsed }) {
  return (
    <button
      onClick={onClick}
      title={collapsed ? label : undefined}
      className={`w-full flex items-center justify-center md:justify-start px-0 md:px-2.5 py-2 short:py-1.5 rounded-lg transition-colors relative group ${
        active
          ? 'bg-zinc-800/85 text-zinc-50 font-semibold'
          : 'text-zinc-400 hover:bg-zinc-800/45 hover:text-zinc-100'
      }`}
    >
      {active && <div className="absolute left-0 top-2 bottom-2 w-[3px] bg-volt-400 rounded-r" />}
      <div className="relative shrink-0">
        {React.cloneElement(icon, { className: `w-[17px] h-[17px] ${active ? 'text-volt-400' : 'text-zinc-500 group-hover:text-zinc-300'}` })}
        {liveBadge && (
          <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-volt-400 animate-ping" />
        )}
      </div>
      {!collapsed && (
        <div className="ml-2.5 flex items-center justify-between flex-1 min-w-0">
          <span className="text-[13px] truncate">{label}</span>
          {liveBadge && (
            <span className="font-mono text-[9px] font-bold tracking-wider uppercase text-volt-400">
              LIVE
            </span>
          )}
        </div>
      )}
    </button>
  );
}

function MobileTab({ icon, label, active, live, onClick }) {
  return (
    <button
      onClick={onClick}
      className={`relative flex flex-col items-center justify-center w-16 h-full gap-1 transition-all ${
        active ? 'text-volt-400' : 'text-zinc-500'
      }`}
    >
      {active && <span className="absolute top-0 left-3 right-3 h-[2px] bg-volt-400 rounded-b" />}
      <div className="relative">
        {React.cloneElement(icon, { className: 'w-5 h-5' })}
        {live && <span className="absolute -top-0.5 -right-1 w-2 h-2 rounded-full bg-volt-400 animate-pulse" />}
      </div>
      <span className="text-[10px] font-semibold tracking-tight">{label}</span>
    </button>
  );
}

function MobileMenuGridBtn({ icon, label, active, onClick }) {
  return (
    <button
      onClick={onClick}
      className={`flex flex-col items-center gap-2 p-3.5 rounded-lg border transition-all ${
        active
          ? 'bg-volt-400/10 border-volt-400/35 text-volt-400'
          : 'bg-zinc-950 border-zinc-800 text-zinc-300 hover:border-zinc-700'
      }`}
    >
      {React.cloneElement(icon, { className: 'w-5 h-5' })}
      <span className="font-display text-xs font-bold uppercase tracking-wider">{label}</span>
    </button>
  );
}
