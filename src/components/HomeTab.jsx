import React, { useMemo, useState, useEffect } from 'react';
import {
  Activity,
  ArrowRight,
  BookOpen,
  Calendar as CalendarIcon,
  Check,
  CheckCircle2,
  Clock,
  Database,
  Download,
  Flame,
  Link as LinkIcon,
  Monitor,
  Play,
  Sparkles,
  TrendingUp,
  User,
  X,
  Zap,
} from 'lucide-react';
import { extractIntensityData } from '../utils/workoutParser';
import { canRunInTrainer } from '../utils/sportTypes';
import { useI18n } from '../i18n/I18nContext';

const ZONE_BAR_COLORS = {
  1: 'bg-zinc-500/80 border-zinc-400',
  2: 'bg-sky-500/80 border-sky-400',
  3: 'bg-emerald-500/80 border-emerald-400',
  4: 'bg-amber-500/85 border-amber-400',
  5: 'bg-rose-500/85 border-rose-400',
};

const getZone = (pct) => {
  if (pct < 56) return 1;
  if (pct < 76) return 2;
  if (pct < 91) return 3;
  if (pct < 106) return 4;
  return 5;
};

const formatDur = (mins) => {
  const m = Math.max(0, Math.round(Number(mins) || 0));
  if (m === 0) return '0m';
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return h > 0 ? `${h}h ${String(rem).padStart(2, '0')}m` : `${rem}m`;
};

const getLocalIsoDate = (dateObj = new Date()) => {
  return `${dateObj.getFullYear()}-${String(dateObj.getMonth() + 1).padStart(2, '0')}-${String(dateObj.getDate()).padStart(2, '0')}`;
};

const getStartOfCurrentWeekIso = () => {
  const now = new Date();
  const day = now.getDay();
  const diff = day === 0 ? -6 : 1 - day; // Ponedjeljak
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diff);
  return getLocalIsoDate(monday);
};

const getEndOfCurrentWeekIso = () => {
  const now = new Date();
  const day = now.getDay();
  const diff = day === 0 ? 0 : 7 - day; // Nedjelja
  const sunday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diff);
  return getLocalIsoDate(sunday);
};

const getFormSummary = (tsb, tr) => {
  if (tsb > 25) return { label: tr('Svjež · Tranzicija', 'Fresh · Transition'), cls: 'text-amber-400' };
  if (tsb >= 5) return { label: tr('Optimalno · Spreman', 'Optimal · Race Ready'), cls: 'text-volt-400' };
  if (tsb >= -10) return { label: tr('Produktivna zona', 'Productive Training'), cls: 'text-zinc-200' };
  return { label: tr('Visoki zamor · Odmor', 'High Fatigue · Recovery'), cls: 'text-rose-400' };
};

const MiniPowerGraph = React.memo(function MiniPowerGraph({ workoutDoc, heightClass = 'h-16' }) {
  const data = useMemo(() => extractIntensityData(workoutDoc), [workoutDoc]);
  if (!data || data.length === 0) return null;

  return (
    <div className={`relative flex items-end ${heightClass} w-full bg-zinc-950/75 rounded-lg overflow-hidden px-0.5 pt-1.5`}>
      {data.map((val, i) => {
        const z = getZone(val);
        const hPct = Math.min((val / 145) * 100, 100);
        return (
          <div
            key={i}
            className={`flex-1 border-t ${ZONE_BAR_COLORS[z]}`}
            style={{ height: `${hPct}%`, minWidth: '1px' }}
          />
        );
      })}
      <div className="absolute bottom-[68.9%] left-0 w-full border-b border-dashed border-zinc-500/35 pointer-events-none" />
    </div>
  );
});

const STARTER_WORKOUTS = [
  {
    id: 'starter-z2-45',
    titleHr: 'Endurance Z2 — Baza',
    titleEn: 'Endurance Z2 — Base',
    category: 'Endurance',
    duration: 45,
    plannedTss: 34,
    descHr: 'Lagana aerobna vožnja u Zoni 2 — idealno za zagrijavanje i test trenažera.',
    descEn: 'Steady aerobic Zone 2 ride — ideal for base building and testing your trainer.',
    steps: '- 6m 55%\n- 33m 68%\n- 6m 50%',
  },
  {
    id: 'starter-ss-45',
    titleHr: 'Sweet Spot 2×12 min',
    titleEn: 'Sweet Spot 2×12 min',
    category: 'Sweet Spot',
    duration: 45,
    plannedTss: 53,
    descHr: 'Klasična gradnja FTP-a: dva 12-minutna bloka na 88–90% FTP-a.',
    descEn: 'Classic FTP builder: two 12-minute blocks at 88–90% FTP.',
    steps: '- 8m 55%\n- 12m 88%\n- 5m 55%\n- 12m 90%\n- 8m 50%',
  },
  {
    id: 'starter-vo2-35',
    titleHr: 'VO2max 30/15s Intervali',
    titleEn: 'VO2max 30/15s Intervals',
    category: 'VO2max',
    duration: 35,
    plannedTss: 48,
    descHr: 'Dva seta po 8×(30s jako / 15s lagano) za dizanje maksimalnog primitka kisika.',
    descEn: 'Two sets of 8×(30s hard / 15s easy) to boost aerobic ceiling.',
    steps: '- 8m 55%\n\n8x\n- 30s 118%\n- 15s 50%\n\n- 5m 50%\n\n8x\n- 30s 118%\n- 15s 50%\n\n- 6m 50%',
  },
];

export default function HomeTab({
  workouts = [],
  wellnessData = {},
  profile = {},
  userId,
  displayName = '',
  intervalsConnected = false,
  stravaConnected = false,
  bleConnectedCount = 0,
  isTrainerConnected = false,
  isDesktopApp = false,
  showProfileSetupNudge = false,
  onOpenOnboarding,
  onSelectWorkout,
  onStartFreeRide,
  onNavigate,
  onOpenLandingGuide,
  onOpenDesktopModal,
  onOpenAuthModal,
}) {
  const { tr, isEn } = useI18n();
  const nudgeDismissKey = `ergvibe_profile_nudge_dismissed_${userId || 'guest'}`;
  const [isProfileNudgeDismissed, setIsProfileNudgeDismissed] = useState(() => {
    try {
      return window.localStorage.getItem(nudgeDismissKey) === '1';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      setIsProfileNudgeDismissed(window.localStorage.getItem(nudgeDismissKey) === '1');
    } catch {
      setIsProfileNudgeDismissed(false);
    }
  }, [nudgeDismissKey]);

  const handleDismissProfileNudge = () => {
    setIsProfileNudgeDismissed(true);
    try {
      window.localStorage.setItem(nudgeDismissKey, '1');
    } catch {
      // ignore storage errors
    }
  };

  const todayStr = useMemo(() => getLocalIsoDate(new Date()), []);
  const weekStartStr = useMemo(() => getStartOfCurrentWeekIso(), []);
  const weekEndStr = useMemo(() => getEndOfCurrentWeekIso(), []);

  const {
    todayPlanned,
    todayCompleted,
    nextUpcoming,
    recentCompleted,
    weeklyStats,
    totalCompletedCount,
  } = useMemo(() => {
    const list = Array.isArray(workouts) ? workouts : [];

    const todayItems = list.filter((w) => w?.date === todayStr);
    const plannedToday = todayItems.find((w) => !w.isCompleted && canRunInTrainer(w)) || todayItems.find((w) => !w.isCompleted) || null;
    const completedToday = todayItems.find((w) => w.isCompleted) || null;

    const upcoming = list
      .filter((w) => !w.isCompleted && w?.date > todayStr && canRunInTrainer(w))
      .sort((a, b) => String(a.date).localeCompare(String(b.date)))[0] || null;

    const completedAll = list
      .filter((w) => w.isCompleted && w?.date)
      .sort((a, b) => String(b.date).localeCompare(String(a.date)));

    let weekActualTss = 0;
    let weekPlannedTss = 0;
    let weekActualMins = 0;
    let weekCompletedRides = 0;

    list.forEach((w) => {
      if (!w?.date || w.date < weekStartStr || w.date > weekEndStr) return;
      if (w.isCompleted) {
        weekActualTss += Math.max(0, Math.round(Number(w.tss) || 0));
        weekActualMins += Math.max(0, Math.round(Number(w.duration) || 0));
        weekCompletedRides += 1;
        if (Number(w.plannedTss) > 0) {
          weekPlannedTss += Math.round(Number(w.plannedTss));
        }
      } else if (Number(w.plannedTss ?? w.tss) > 0) {
        weekPlannedTss += Math.round(Number(w.plannedTss ?? w.tss));
      }
    });

    return {
      todayPlanned: plannedToday,
      todayCompleted: completedToday,
      nextUpcoming: upcoming,
      recentCompleted: completedAll.slice(0, 4),
      totalCompletedCount: completedAll.length,
      weeklyStats: {
        actualTss: weekActualTss,
        plannedTss: weekPlannedTss,
        actualMins: weekActualMins,
        completedRides: weekCompletedRides,
      },
    };
  }, [workouts, todayStr, weekStartStr, weekEndStr]);

  const latestFitness = useMemo(() => {
    if (!wellnessData || typeof wellnessData !== 'object') return null;
    const entries = Object.entries(wellnessData)
      .filter(([date, vals]) => date <= todayStr && vals && (vals.ctl != null || vals.actualCtl != null))
      .sort(([a], [b]) => a.localeCompare(b));
    if (!entries.length) return null;
    const [, pt] = entries[entries.length - 1];
    const ctl = Math.round(Number(pt.actualCtl ?? pt.ctl) || 0);
    const atl = Math.round(Number(pt.actualAtl ?? pt.atl) || 0);
    return { ctl, atl, tsb: ctl - atl };
  }, [wellnessData, todayStr]);

  const todayDisplayDate = useMemo(() => {
    try {
      return new Date().toLocaleDateString(isEn ? 'en-US' : 'hr-HR', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
      });
    } catch {
      return todayStr;
    }
  }, [isEn, todayStr]);

  const ftp = Number(profile?.ftp) || 200;
  const weight = Number(profile?.weight) || 75;
  const wkg = (ftp / Math.max(30, weight)).toFixed(2);
  const isNewUser = totalCompletedCount < 3;

  const weekProgressPct = weeklyStats.plannedTss > 0
    ? Math.min(100, Math.round((weeklyStats.actualTss / weeklyStats.plannedTss) * 100))
    : (weeklyStats.actualTss > 0 ? 100 : 0);

  const handleLaunchStarter = (starter) => {
    if (!onSelectWorkout) return;
    onSelectWorkout({
      id: starter.id,
      title: isEn ? starter.titleEn : starter.titleHr,
      category: starter.category,
      duration: starter.duration,
      plannedTss: starter.plannedTss,
      steps: starter.steps,
      date: todayStr,
      isLocal: true,
    });
  };

  const quickChecklist = [
    {
      done: Boolean(profile?.ftp && profile.ftp !== 200) || intervalsConnected,
      label: tr('Postavi FTP & težinu', 'Set FTP & weight'),
      sub: `${ftp} W · ${wkg} W/kg`,
      onClick: () => onNavigate('profile'),
    },
    {
      done: intervalsConnected || stravaConnected,
      label: tr('Poveži Intervals.icu / Stravu', 'Connect Intervals.icu / Strava'),
      sub: intervalsConnected ? 'Intervals.icu ✓' : tr('Opcionalno · 1 klik', 'Optional · 1 click'),
      onClick: () => onNavigate('connections'),
    },
    {
      done: totalCompletedCount > 0 || Boolean(todayPlanned) || Boolean(nextUpcoming),
      label: tr('Odaberi ili izradi trening', 'Pick or build a workout'),
      sub: tr('250+ treninga ili AI Planer', '250+ workouts or AI Planner'),
      onClick: () => onNavigate('library'),
    },
    {
      done: isTrainerConnected || bleConnectedCount > 0 || totalCompletedCount > 0,
      label: tr('Spoji Bluetooth trenažer', 'Pair Bluetooth trainer'),
      sub: isTrainerConnected
        ? tr('Trenažer spojen · spreman', 'Trainer connected · ready')
        : tr('FTMS ERG · Zwift Click · PM', 'FTMS ERG · Zwift Click · PM'),
      onClick: () => onNavigate('devices'),
    },
  ];

  const formSummary = latestFitness ? getFormSummary(latestFitness.tsb, tr) : null;

  return (
    <div className="max-w-[1440px] mx-auto flex flex-col gap-4 md:gap-5 animate-in fade-in pb-16 md:pb-6">
      {/* POZDRAV & BRZI STATUS */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 px-0.5">
        <div>
          <p className="text-xs font-medium text-zinc-500 capitalize">{todayDisplayDate}</p>
          <h2 className="text-xl md:text-2xl font-sans font-semibold tracking-tight text-zinc-100 mt-0.5">
            {displayName
              ? tr('Bok, {name} — spreman za vožnju?', 'Hey {name} — ready to ride?', { name: displayName })
              : tr('Dobrodošao u ErgVibe', 'Welcome to ErgVibe')}
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {userId === 'guest' && onOpenAuthModal && (
            <button
              type="button"
              onClick={onOpenAuthModal}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-volt-400/15 hover:bg-volt-400/20 text-volt-300 border border-volt-400/30 text-xs font-semibold transition-colors"
            >
              <LinkIcon className="w-3.5 h-3.5" />
              <span>{tr('Prijava / Oblak', 'Sign In / Cloud')}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onOpenLandingGuide}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-850 text-zinc-300 hover:text-zinc-100 border border-zinc-800 text-xs font-medium transition-colors"
          >
            <BookOpen className="w-3.5 h-3.5 text-volt-400" />
            <span>{tr('Vodič & Mogućnosti', 'Guide & Features')}</span>
          </button>
        </div>
      </div>

      {/* KOMPAKTNA OBAVIJEST ZA DOVRŠETAK PROFILA (novi/nekonfigurirani računi) */}
      {showProfileSetupNudge && onOpenOnboarding && !isProfileNudgeDismissed && (
        <div className="carbon-panel rounded-xl px-4 py-3 border-l-2 border-l-volt-400 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div className="p-2 rounded-lg bg-volt-400/15 border border-volt-400/25 text-volt-400 shrink-0">
              <User className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-zinc-100">
                {tr('Dovrši svoj vozački profil', 'Complete your rider profile')}
              </div>
              <p className="text-[11px] text-zinc-400 mt-0.5 leading-snug">
                {tr(
                  'Unesi ime, FTP i težinu kako bi ERG otpor, zone snage i AI analize bili točno podešeni za tebe.',
                  'Add your name, FTP, and weight so ERG targets, power zones, and AI analytics match your fitness.'
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
            <button
              type="button"
              onClick={onOpenOnboarding}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-volt-400 hover:bg-volt-300 text-zinc-950 font-semibold text-xs transition-colors"
            >
              <span>{tr('Postavi profil', 'Set Up Profile')}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleDismissProfileNudge}
              aria-label={tr('Sakrij obavijest', 'Dismiss notice')}
              title={tr('Sakrij obavijest', 'Dismiss notice')}
              className="p-1.5 rounded-lg text-zinc-500 hover:text-zinc-200 hover:bg-zinc-800/80 transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* GLAVNI RED: DANAŠNJI TRENING (LIJEVO) + FORMA & TJEDAN (DESNO) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* LIJEVO: DANAŠNJI FOKUS */}
        <div className="lg:col-span-8 carbon-panel rounded-2xl p-5 md:p-6 flex flex-col justify-between gap-4 relative overflow-hidden">
          <div className="absolute top-0 left-0 right-0 h-[2px] bg-gradient-to-r from-volt-400/80 via-volt-400/25 to-transparent" />

          {todayPlanned ? (
            <>
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div className="min-w-0">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-volt-400">
                    <Flame className="w-3.5 h-3.5" />
                    {tr('Današnji planirani trening', "Today's Planned Workout")}
                  </span>
                  <h3 className="text-xl md:text-2xl font-sans font-semibold tracking-tight text-zinc-100 mt-1 truncate">
                    {todayPlanned.title}
                  </h3>
                  {todayPlanned.intervalDescription && (
                    <p className="text-xs font-mono text-zinc-400 mt-1 line-clamp-2">
                      {todayPlanned.intervalDescription}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-3 shrink-0 font-mono telemetry-num bg-zinc-950/80 border border-zinc-800/90 rounded-xl px-3.5 py-2">
                  <div className="text-center">
                    <div className="text-[9px] uppercase tracking-wider text-zinc-500">{tr('Trajanje', 'Duration')}</div>
                    <div className="text-sm font-bold text-zinc-100">{formatDur(todayPlanned.duration || todayPlanned.plannedDuration)}</div>
                  </div>
                  <div className="w-px h-6 bg-zinc-800" />
                  <div className="text-center">
                    <div className="text-[9px] uppercase tracking-wider text-zinc-500">TSS</div>
                    <div className="text-sm font-bold text-volt-400">{todayPlanned.plannedTss || todayPlanned.tss || '-'}</div>
                  </div>
                </div>
              </div>

              <MiniPowerGraph workoutDoc={todayPlanned.workout_doc || todayPlanned.steps} heightClass="h-20 md:h-24" />

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                {canRunInTrainer(todayPlanned) && (
                  <button
                    type="button"
                    onClick={() => onSelectWorkout?.(todayPlanned)}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-volt-400 hover:bg-volt-300 text-zinc-950 font-semibold text-sm transition-colors"
                  >
                    <Play className="w-4 h-4 fill-current" />
                    <span>{tr('Pokreni u trenažeru', 'Start in Trainer')}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onNavigate('calendar')}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-zinc-950 hover:bg-zinc-850 text-zinc-200 border border-zinc-800 hover:border-zinc-700 text-xs font-semibold transition-colors"
                >
                  <CalendarIcon className="w-3.5 h-3.5 text-zinc-400" />
                  <span>{tr('Otvori kalendar', 'Open Calendar')}</span>
                </button>
                <button
                  type="button"
                  onClick={onStartFreeRide}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-zinc-950 hover:bg-zinc-850 text-zinc-300 border border-zinc-800 hover:border-zinc-700 text-xs font-medium transition-colors"
                >
                  <Monitor className="w-3.5 h-3.5 text-zinc-400" />
                  <span>{tr('Slobodna vožnja', 'Free Ride')}</span>
                </button>
              </div>
            </>
          ) : todayCompleted ? (
            <>
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div className="min-w-0">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-emerald-400">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {tr('Današnji trening odrađen', "Today's Workout Complete")}
                  </span>
                  <h3 className="text-xl md:text-2xl font-sans font-semibold tracking-tight text-zinc-100 mt-1 truncate">
                    {todayCompleted.title}
                  </h3>
                  <p className="text-xs text-zinc-400 mt-1">
                    {tr(
                      'Odličan posao! Vožnja je zabilježena u tvoju povijest i statistiku forme.',
                      'Great job! Your ride is logged in your history and fitness analytics.'
                    )}
                  </p>
                </div>

                <div className="flex items-center gap-3 shrink-0 font-mono telemetry-num bg-zinc-950/80 border border-zinc-800/90 rounded-xl px-3.5 py-2">
                  <div className="text-center">
                    <div className="text-[9px] uppercase tracking-wider text-zinc-500">{tr('Vrijeme', 'Time')}</div>
                    <div className="text-sm font-bold text-zinc-100">{formatDur(todayCompleted.duration)}</div>
                  </div>
                  <div className="w-px h-6 bg-zinc-800" />
                  <div className="text-center">
                    <div className="text-[9px] uppercase tracking-wider text-zinc-500">TSS</div>
                    <div className="text-sm font-bold text-emerald-400">{todayCompleted.tss || '-'}</div>
                  </div>
                </div>
              </div>

              <MiniPowerGraph workoutDoc={todayCompleted.workout_doc || todayCompleted.steps} heightClass="h-16 md:h-20" />

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => onNavigate('calendar')}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-volt-400 hover:bg-volt-300 text-zinc-950 font-semibold text-sm transition-colors"
                >
                  <CalendarIcon className="w-4 h-4" />
                  <span>{tr('Pogledaj u kalendaru', 'View in Calendar')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('aiCoach')}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-zinc-950 hover:bg-zinc-850 text-zinc-200 border border-zinc-800 hover:border-zinc-700 text-xs font-semibold transition-colors"
                >
                  <Sparkles className="w-3.5 h-3.5 text-volt-400" />
                  <span>{tr('Pitaj AI Trenera', 'Ask AI Coach')}</span>
                </button>
                <button
                  type="button"
                  onClick={onStartFreeRide}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-zinc-950 hover:bg-zinc-850 text-zinc-300 border border-zinc-800 hover:border-zinc-700 text-xs font-medium transition-colors"
                >
                  <Monitor className="w-3.5 h-3.5 text-zinc-400" />
                  <span>{tr('Još jedna vožnja', 'Ride Again')}</span>
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div>
                  <span className="text-[11px] font-medium uppercase tracking-wider text-volt-400">
                    {tr('Danas na rasporedu', 'On Schedule Today')}
                  </span>
                  <h3 className="text-xl md:text-2xl font-sans font-semibold tracking-tight text-zinc-100 mt-1">
                    {tr('Nemaš zakazan trening za danas', 'No workout scheduled for today')}
                  </h3>
                  <p className="text-xs sm:text-sm text-zinc-400 mt-1 max-w-xl leading-relaxed">
                    {tr(
                      'Pokreni jedan od brzih strukturiranih treninga ispod, uskoči u slobodnu vožnju (24 virtualne brzine) ili neka ti AI Trener složi današnju sesiju.',
                      'Jump straight into a quick starter workout below, launch a 24-gear Free Ride, or let the AI Coach build a session for today.'
                    )}
                  </p>
                </div>
              </div>

              {nextUpcoming && (
                <div className="rounded-xl bg-zinc-950/75 border border-zinc-800/90 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-500">
                      {tr('Sljedeći planirani', 'Next Planned')} · {nextUpcoming.date}
                    </span>
                    <div className="text-sm font-semibold text-zinc-100 truncate">
                      {nextUpcoming.title}{' '}
                      <span className="text-xs font-mono text-zinc-400 font-normal">
                        ({formatDur(nextUpcoming.duration || nextUpcoming.plannedDuration)} · {nextUpcoming.plannedTss || nextUpcoming.tss || '-'} TSS)
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onSelectWorkout?.(nextUpcoming)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-volt-400/15 hover:bg-volt-400/20 text-volt-300 border border-volt-400/30 text-xs font-semibold transition-colors shrink-0"
                  >
                    <Play className="w-3 h-3 fill-current" />
                    <span>{tr('Odvezi danas', 'Ride Today')}</span>
                  </button>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={onStartFreeRide}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-volt-400 hover:bg-volt-300 text-zinc-950 font-semibold text-sm transition-colors"
                >
                  <Play className="w-4 h-4 fill-current" />
                  <span>{tr('Slobodna vožnja', 'Start Free Ride')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('library')}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-zinc-950 hover:bg-zinc-850 text-zinc-200 border border-zinc-800 hover:border-zinc-700 text-xs font-semibold transition-colors"
                >
                  <Database className="w-3.5 h-3.5 text-volt-400" />
                  <span>{tr('Knjižnica treninga', 'Workout Library')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('aiCoach')}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-zinc-950 hover:bg-zinc-850 text-zinc-200 border border-zinc-800 hover:border-zinc-700 text-xs font-semibold transition-colors"
                >
                  <Sparkles className="w-3.5 h-3.5 text-volt-400" />
                  <span>{tr('AI Trener & Planer', 'AI Coach & Planner')}</span>
                </button>
              </div>
            </>
          )}
        </div>

        {/* DESNO: FORMA (CTL/ATL/TSB) + TJEDNI NAPREDAK */}
        <div className="lg:col-span-4 flex flex-col gap-4">
          {/* Tjedni sažetak */}
          <div
            onClick={() => onNavigate('calendar')}
            className="carbon-panel rounded-2xl p-4 md:p-5 flex flex-col justify-between gap-3 cursor-pointer hover:border-zinc-700 transition-colors"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-zinc-400 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-volt-400" />
                {tr('Ovaj tjedan', 'This Week')}
              </span>
              <span className="font-mono text-[11px] text-zinc-400">
                {weeklyStats.completedRides} {tr('vožnji', weeklyStats.completedRides === 1 ? 'ride' : 'rides')}
              </span>
            </div>

            <div className="flex items-baseline justify-between gap-3 font-mono telemetry-num">
              <div>
                <span className="text-2xl md:text-3xl font-display font-bold text-zinc-100">
                  {weeklyStats.actualTss}
                </span>
                {weeklyStats.plannedTss > 0 && (
                  <span className="text-xs text-zinc-500 ml-1">/ {weeklyStats.plannedTss} TSS</span>
                )}
                {weeklyStats.plannedTss === 0 && (
                  <span className="text-xs text-zinc-500 ml-1">TSS</span>
                )}
              </div>
              <span className="text-xs font-semibold text-zinc-300">
                {formatDur(weeklyStats.actualMins)}
              </span>
            </div>

            <div className="h-1.5 w-full rounded-full bg-zinc-950 overflow-hidden">
              <div
                className="h-full bg-volt-400 transition-all duration-500"
                style={{ width: `${weekProgressPct}%` }}
              />
            </div>
          </div>

          {/* Trenutna forma (CTL / ATL / TSB) */}
          <div
            onClick={() => onNavigate('fitness')}
            className="carbon-panel rounded-2xl p-4 md:p-5 flex-1 flex flex-col justify-between gap-3 cursor-pointer hover:border-zinc-700 transition-colors"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-zinc-400 flex items-center gap-1.5">
                <TrendingUp className="w-3.5 h-3.5 text-sky-400" />
                {tr('Kondicija & Forma', 'Fitness & Form')}
              </span>
              {formSummary && (
                <span className={`text-[11px] font-medium ${formSummary.cls}`}>
                  {formSummary.label}
                </span>
              )}
            </div>

            {latestFitness ? (
              <div className="grid grid-cols-3 divide-x divide-zinc-800/80 text-center font-mono telemetry-num">
                <div className="px-1">
                  <div className="text-[10px] uppercase tracking-wider text-zinc-500">CTL</div>
                  <div className="text-xl font-display font-bold text-sky-400 mt-0.5">{latestFitness.ctl}</div>
                </div>
                <div className="px-1">
                  <div className="text-[10px] uppercase tracking-wider text-zinc-500">ATL</div>
                  <div className="text-xl font-display font-bold text-purple-400 mt-0.5">{latestFitness.atl}</div>
                </div>
                <div className="px-1">
                  <div className="text-[10px] uppercase tracking-wider text-zinc-500">TSB</div>
                  <div className={`text-xl font-display font-bold mt-0.5 ${formSummary?.cls || 'text-zinc-100'}`}>
                    {latestFitness.tsb > 0 ? `+${latestFitness.tsb}` : latestFitness.tsb}
                  </div>
                </div>
              </div>
            ) : (
              <div className="text-xs text-zinc-500 leading-relaxed">
                {tr(
                  'Odvezi prvu vožnju ili spoji Intervals.icu za prikaz svoje CTL / ATL / TSB krivulje forme.',
                  'Complete your first ride or link Intervals.icu to track your CTL / ATL / TSB form curve.'
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* BRZI START CHECKLISTA ZA NOVE KORISNIKE */}
      {isNewUser && (
        <div className="carbon-panel rounded-2xl p-4 md:p-5">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div>
              <h3 className="text-sm font-semibold text-zinc-100">
                {tr('Brzi start — 4 koraka za početak', 'Quick Start — 4 Steps to Get Rolling')}
              </h3>
              <p className="text-xs text-zinc-400 mt-0.5">
                {tr('Klikni bilo koji korak za izravno postavljanje.', 'Click any step to jump right in.')}
              </p>
            </div>
            <span className="font-mono text-[11px] text-zinc-400">
              {quickChecklist.filter((c) => c.done).length}/{quickChecklist.length}
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            {quickChecklist.map((step, idx) => (
              <button
                key={idx}
                type="button"
                onClick={step.onClick}
                className="text-left p-3 rounded-xl bg-zinc-950/75 hover:bg-zinc-850 border border-zinc-800/90 hover:border-zinc-700 transition-colors flex items-start gap-2.5"
              >
                <span
                  className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 mt-0.5 border ${
                    step.done
                      ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-400'
                      : 'bg-zinc-900 border-zinc-700 text-zinc-500 font-mono text-[10px]'
                  }`}
                >
                  {step.done ? <Check className="w-3 h-3 stroke-[3]" /> : idx + 1}
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-zinc-100 truncate">{step.label}</div>
                  <div className="text-[11px] text-zinc-500 truncate mt-0.5">{step.sub}</div>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* DONJI RED: PREPORUČENI BRZI TRENINZI ILI NEDAVNE VOŽNJE + BRZI PREČACI */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-8 carbon-panel rounded-2xl p-4 md:p-5 flex flex-col gap-3.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
              {recentCompleted.length > 0 ? (
                <>
                  <Activity className="w-4 h-4 text-volt-400" />
                  <span>{tr('Nedavne odrađene vožnje', 'Recent Completed Rides')}</span>
                </>
              ) : (
                <>
                  <Zap className="w-4 h-4 text-volt-400" />
                  <span>{tr('Brzi starter treninzi (1 klik u trenažer)', 'Quick Starter Workouts (1-Click Launch)')}</span>
                </>
              )}
            </h3>
            <button
              type="button"
              onClick={() => onNavigate(recentCompleted.length > 0 ? 'calendar' : 'library')}
              className="text-xs font-medium text-zinc-400 hover:text-volt-300 inline-flex items-center gap-1 transition-colors"
            >
              <span>{recentCompleted.length > 0 ? tr('Cijeli kalendar', 'Full Calendar') : tr('Svi treninzi', 'All Workouts')}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {recentCompleted.length > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {recentCompleted.map((ride) => (
                <button
                  key={ride.id}
                  type="button"
                  onClick={() => onNavigate('calendar')}
                  className="text-left p-3.5 rounded-xl bg-zinc-950/75 hover:bg-zinc-850 border border-zinc-800/90 hover:border-zinc-700 transition-colors flex flex-col gap-1.5"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-zinc-500">
                    <span>{ride.date}</span>
                    <span className="text-emerald-400">{formatDur(ride.duration)}</span>
                  </div>
                  <div className="text-sm font-semibold text-zinc-100 truncate">{ride.title}</div>
                  <div className="flex items-center gap-3 text-[11px] font-mono text-zinc-400 pt-0.5">
                    <span>TSS <strong className="text-volt-400">{ride.tss || '-'}</strong></span>
                    {ride.avgPower > 0 && <span>Avg <strong className="text-zinc-200">{Math.round(ride.avgPower)}W</strong></span>}
                    {ride.np > 0 && <span>NP <strong className="text-zinc-200">{Math.round(ride.np)}W</strong></span>}
                  </div>
                </button>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {STARTER_WORKOUTS.map((starter) => (
                <div
                  key={starter.id}
                  className="p-3.5 rounded-xl bg-zinc-950/75 border border-zinc-800/90 hover:border-zinc-700 transition-colors flex flex-col justify-between gap-2.5"
                >
                  <div>
                    <div className="flex items-center justify-between text-[10px] font-mono text-zinc-400 mb-1">
                      <span className="uppercase">{starter.category}</span>
                      <span>{starter.duration}m · {starter.plannedTss} TSS</span>
                    </div>
                    <div className="text-sm font-semibold text-zinc-100 leading-snug">
                      {isEn ? starter.titleEn : starter.titleHr}
                    </div>
                    <p className="text-[11px] text-zinc-400 mt-1 leading-relaxed">
                      {isEn ? starter.descEn : starter.descHr}
                    </p>
                  </div>
                  <MiniPowerGraph workoutDoc={starter.steps} heightClass="h-10" />
                  <button
                    type="button"
                    onClick={() => handleLaunchStarter(starter)}
                    className="w-full py-2 rounded-lg bg-zinc-900 hover:bg-volt-400 text-zinc-200 hover:text-zinc-950 border border-zinc-800 hover:border-volt-400 text-xs font-semibold transition-colors inline-flex items-center justify-center gap-1.5"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    <span>{tr('Pokreni', 'Start')}</span>
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* BRZI PREČACI */}
        <div className="lg:col-span-4 carbon-panel rounded-2xl p-4 md:p-5 flex flex-col gap-2.5">
          <h3 className="text-sm font-semibold text-zinc-100 mb-0.5">
            {tr('Brzi prečaci', 'Quick Shortcuts')}
          </h3>

          <button
            type="button"
            onClick={() => onNavigate('aiCoach')}
            className="w-full text-left p-3 rounded-xl bg-zinc-950/75 hover:bg-zinc-850 border border-zinc-800/90 hover:border-zinc-700 transition-colors flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <Sparkles className="w-4 h-4 text-volt-400 shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-zinc-100 truncate">{tr('AI Trener & Planer', 'AI Coach & Planner')}</div>
                <div className="text-[11px] text-zinc-500 truncate">{tr('Složi plan ili analiziraj vožnju', 'Build a plan or analyze rides')}</div>
              </div>
            </div>
            <ArrowRight className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
          </button>

          <button
            type="button"
            onClick={() => onNavigate('library')}
            className="w-full text-left p-3 rounded-xl bg-zinc-950/75 hover:bg-zinc-850 border border-zinc-800/90 hover:border-zinc-700 transition-colors flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <Database className="w-4 h-4 text-volt-400 shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-zinc-100 truncate">{tr('Knjižnica & ZWO/ERG', 'Library & ZWO/ERG')}</div>
                <div className="text-[11px] text-zinc-500 truncate">{tr('250+ treninga i uvoz datoteka', '250+ workouts & file import')}</div>
              </div>
            </div>
            <ArrowRight className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
          </button>

          <button
            type="button"
            onClick={() => onNavigate('profile')}
            className="w-full text-left p-3 rounded-xl bg-zinc-950/75 hover:bg-zinc-850 border border-zinc-800/90 hover:border-zinc-700 transition-colors flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <User className="w-4 h-4 text-volt-400 shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-zinc-100 truncate">{tr('Profil, FTP & Boje', 'Profile, FTP & Themes')}</div>
                <div className="text-[11px] text-zinc-500 truncate font-mono">{ftp} W · {wkg} W/kg</div>
              </div>
            </div>
            <ArrowRight className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
          </button>

          {!isDesktopApp && onOpenDesktopModal && (
            <button
              type="button"
              onClick={onOpenDesktopModal}
              className="w-full text-left p-3 rounded-xl bg-zinc-950/75 hover:bg-zinc-850 border border-zinc-800/90 hover:border-zinc-700 transition-colors flex items-center justify-between gap-3"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <Download className="w-4 h-4 text-volt-400 shrink-0" />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-zinc-100 truncate">{tr('Windows Desktop App', 'Windows Desktop App')}</div>
                  <div className="text-[11px] text-zinc-500 truncate">{tr('Mini-HUD iznad YouTubea + Auto-BLE', 'Mini-HUD over YouTube + Auto-BLE')}</div>
                </div>
              </div>
              <ArrowRight className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
