import React, { useEffect, useMemo, useState } from 'react';
import { Square, Award, CheckCircle2, Download, Route, Gauge, Loader2, AlertCircle, Clock, RefreshCw, Image as ImageIcon, ExternalLink, UploadCloud, Plus, Trash2 } from 'lucide-react';
import WorkoutAIAnalysisPanel from '../ai/WorkoutAIAnalysisPanel';
import RideCardModal from '../RideCardModal';
import { useI18n } from '../../i18n/I18nContext';

const formatDurationClock = (totalSeconds) => {
  const secs = Math.max(0, Math.round(totalSeconds || 0));
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
};

export default function TrainerModals({
  showStopPrompt,
  showExtendPrompt = false,
  extendCountdown = 15,
  extendCountdownMax = 15,
  extendCountdownPaused = false,
  extendCooldownPct = 50,
  extendCooldownWatts = 100,
  elapsedTime = 0,
  liveMetrics = null,
  onExtendAfterFinish,
  onConfirmFinishFromExtend,
  onDiscardWorkout,
  onDiscardFinishedWorkout,
  isDiscardingFinished = false,
  onSetExtendCountdownPaused,
  isFinished,
  confirmStop,
  cancelStop,
  summaryStats,
  workoutFromCalendar,
  isPmConnected,
  saveStatus,
  isIntervalsConfigured,
  intervalsUploadStatus,
  intervalsUploadError,
  onRetryIntervalsUpload,
  isStravaConfigured,
  stravaUploadStatus,
  stravaUploadError,
  stravaActivityUrl,
  onUploadToStrava,
  handleReset,
  handleExportTcx,
  handleExportFit,
  athleteProfile,
  liveWorkouts = [],
  wellnessData = {},
  onAddWorkoutToCalendar,
  workoutHistory = [],
  workoutRecipe = [],
  controlMode = 'ERG',
  sessionStartTime = null
}) {
  const { tr, tCat } = useI18n();
  const [showRideCard, setShowRideCard] = useState(false);
  const [confirmDiscardStop, setConfirmDiscardStop] = useState(false);
  const [confirmDiscardExtend, setConfirmDiscardExtend] = useState(false);
  const [confirmDiscardFinished, setConfirmDiscardFinished] = useState(false);

  useEffect(() => {
    if (!showStopPrompt) setConfirmDiscardStop(false);
  }, [showStopPrompt]);

  useEffect(() => {
    if (!isFinished) setConfirmDiscardFinished(false);
  }, [isFinished]);

  useEffect(() => {
    if (!showExtendPrompt) {
      setConfirmDiscardExtend(false);
      if (onSetExtendCountdownPaused) onSetExtendCountdownPaused(false);
    }
  }, [showExtendPrompt, onSetExtendCountdownPaused]);

  const rideCardPayload = useMemo(() => {
    if (!summaryStats) return null;
    const validHrs = Array.isArray(workoutHistory)
      ? workoutHistory.map((p) => Number(p?.hr || 0)).filter((v) => v > 35)
      : [];
    const maxHr = validHrs.length > 0 ? Math.max(...validHrs) : 0;
    const modeLabel =
      controlMode === 'ERG'
        ? isPmConnected
          ? 'ERG MODE · POWER MATCH'
          : 'ERG MODE · SMART FTMS'
        : isPmConnected
          ? '24G VIRTUAL SHIFT · PM'
          : '24G VIRTUAL SHIFT · FTMS';

    return {
      title: workoutFromCalendar ? workoutFromCalendar.title : tr('Slobodna Vožnja', 'Free Ride'),
      category: workoutFromCalendar?.category ? tCat(workoutFromCalendar.category) : '',
      date: sessionStartTime || new Date().toISOString(),
      modeBadge: modeLabel,
      durationSeconds: summaryStats.totalDur || 0,
      avgPower: summaryStats.avgPower || 0,
      np: summaryStats.np || 0,
      ifFactor: summaryStats.ifFactor || 0,
      tss: summaryStats.tss || 0,
      workKj: summaryStats.workKj || 0,
      avgHr: summaryStats.avgHr || 0,
      maxHr,
      avgCadence: summaryStats.avgCadence || 0,
      distanceKm: summaryStats.distanceKm || 0,
      avgSpeedKmh: summaryStats.avgSpeedKmh || 0,
      ef: summaryStats.ef || null,
      decoupling: summaryStats.decoupling ?? null,
      ftp: athleteProfile?.ftp || 200,
      weight: athleteProfile?.weight || null,
      steps: workoutFromCalendar ? workoutRecipe : [],
      stream: workoutHistory
    };
  }, [
    summaryStats,
    workoutHistory,
    workoutRecipe,
    workoutFromCalendar,
    controlMode,
    isPmConnected,
    sessionStartTime,
    athleteProfile,
    tr,
    tCat
  ]);

  return (
    <>
      {/* MODAL: Upozorenje prije prekida */}
      {showStopPrompt && !isFinished && (
        <div className="fixed inset-0 z-[100] bg-black/85 backdrop-blur-sm flex items-center justify-center p-3 md:p-6 animate-in zoom-in-95 duration-200">
          <div className="carbon-panel rounded-2xl p-6 md:p-8 short:p-5 max-w-sm w-full shadow-2xl flex flex-col items-center text-center">
            <div className="bg-rose-500/10 border border-rose-500/25 p-3.5 short:p-2.5 rounded-xl mb-4 short:mb-3">
              <Square className="w-8 h-8 text-rose-500 fill-current" />
            </div>
            <h2 className="text-xl md:text-2xl font-display font-bold text-zinc-100 uppercase tracking-wide mb-2">
              {tr('Prekinuti trening?', 'End workout?')}
            </h2>
            <p className="text-zinc-400 mb-6 short:mb-4 text-xs md:text-sm">
              {tr('Želiš li spremiti dosadašnju telemetriju, odbaciti vožnju ili nastaviti?', 'Do you want to save your telemetry so far, discard the ride, or keep riding?')}
            </p>

            {confirmDiscardStop ? (
              <div className="w-full rounded-xl bg-rose-500/10 border border-rose-500/35 p-3.5 flex flex-col gap-2.5">
                <p className="text-xs text-rose-200 font-semibold">
                  {tr(
                    'Sigurno odbaciti trening? Podaci neće biti spremljeni u ErgVibe ni na Intervals.icu.',
                    'Discard this ride? Nothing will be saved to ErgVibe or Intervals.icu.'
                  )}
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmDiscardStop(false)}
                    className="py-2.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-300 font-bold text-xs border border-zinc-700 transition-colors"
                  >
                    {tr('Odustani', 'Cancel')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmDiscardStop(false);
                      if (onDiscardWorkout) onDiscardWorkout();
                    }}
                    className="py-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {tr('Odbaci', 'Discard')}
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-2.5 w-full">
                <button
                  type="button"
                  onClick={confirmStop}
                  className="w-full py-3 short:py-2.5 bg-volt-400 hover:bg-volt-300 text-zinc-950 rounded-xl font-bold transition-colors flex items-center justify-center gap-2"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {tr('Završi i spremi', 'Finish & save')}
                </button>
                <button
                  type="button"
                  onClick={cancelStop}
                  className="w-full py-3 short:py-2.5 bg-zinc-900 text-zinc-200 rounded-xl font-bold hover:bg-zinc-800 transition-colors border border-zinc-800"
                >
                  {tr('Nastavi vožnju', 'Keep riding')}
                </button>
                {onDiscardWorkout && (
                  <button
                    type="button"
                    onClick={() => setConfirmDiscardStop(true)}
                    className="w-full py-2.5 short:py-2 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 hover:text-rose-300 rounded-xl font-bold text-xs border border-rose-500/25 transition-colors flex items-center justify-center gap-1.5 mt-1"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {tr('Odbaci trening (bez spremanja)', 'Discard workout (don\'t save)')}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODAL: Kraj treninga — produžiti hlađenje ili završiti (TrainerRoad stil) */}
      {showExtendPrompt && !isFinished && !showStopPrompt && (
        <div className="fixed inset-0 z-[105] bg-black/85 backdrop-blur-sm flex items-center justify-center p-3 md:p-6 animate-in zoom-in-95 duration-200">
          <div className="carbon-panel rounded-2xl p-6 md:p-7 short:p-5 max-w-md w-full shadow-2xl flex flex-col items-center text-center border border-volt-400/25">
            <div className="bg-volt-400/10 border border-volt-400/30 p-3.5 short:p-2.5 rounded-xl mb-3">
              <Award className="w-8 h-8 md:w-9 md:h-9 text-volt-400" />
            </div>
            <span className="text-[10px] font-mono font-bold uppercase tracking-[0.22em] text-volt-400">
              {tr('TRENING ZAVRŠEN', 'WORKOUT COMPLETE')}
            </span>
            <h2 className="text-xl md:text-2xl font-display font-bold text-zinc-100 uppercase tracking-wide mt-1 mb-1.5">
              {workoutFromCalendar ? workoutFromCalendar.title : tr('Slobodna Vožnja', 'Free Ride')}
            </h2>
            <p className="text-zinc-400 text-xs md:text-sm mb-4">
              {tr(
                'Želiš li dodati lagano hlađenje u isti trening ili odmah završiti i spremiti?',
                'Want to extend with an easy cooldown in the same ride, or finish and save now?'
              )}
            </p>

            {/* Mini pregled dosadašnje sesije */}
            <div className="grid grid-cols-3 gap-2 w-full mb-5 bg-zinc-950/80 border border-zinc-800/90 rounded-xl p-2.5 font-mono telemetry-num">
              <div className="flex flex-col items-center">
                <span className="text-[9px] uppercase tracking-widest text-zinc-500">{tr('VRIJEME', 'TIME')}</span>
                <span className="text-sm md:text-base font-bold text-zinc-100">{formatDurationClock(elapsedTime)}</span>
              </div>
              <div className="flex flex-col items-center border-x border-zinc-800/80">
                <span className="text-[9px] uppercase tracking-widest text-zinc-500">NP</span>
                <span className="text-sm md:text-base font-bold text-volt-400">{liveMetrics?.np || 0} W</span>
              </div>
              <div className="flex flex-col items-center">
                <span className="text-[9px] uppercase tracking-widest text-zinc-500">TSS</span>
                <span className="text-sm md:text-base font-bold text-zinc-100">{liveMetrics?.tss || 0}</span>
              </div>
            </div>

            {confirmDiscardExtend ? (
              <div className="w-full rounded-xl bg-rose-500/10 border border-rose-500/35 p-3.5 flex flex-col gap-2.5">
                <p className="text-xs text-rose-200 font-semibold">
                  {tr(
                    'Sigurno odbaciti trening? Odbrojavanje je pauzirano — ništa neće biti spremljeno u ErgVibe ni na Intervals.icu.',
                    'Discard this ride? Auto-save is paused — nothing will be saved to ErgVibe or Intervals.icu.'
                  )}
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmDiscardExtend(false);
                      if (onSetExtendCountdownPaused) onSetExtendCountdownPaused(false);
                    }}
                    className="py-2.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-300 font-bold text-xs border border-zinc-700 transition-colors"
                  >
                    {tr('Odustani', 'Cancel')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmDiscardExtend(false);
                      if (onSetExtendCountdownPaused) onSetExtendCountdownPaused(false);
                      if (onDiscardWorkout) onDiscardWorkout();
                    }}
                    className="py-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {tr('Odbaci trening', 'Discard ride')}
                  </button>
                </div>
              </div>
            ) : (
              <>
                {/* Opcije produžetka (+5 min / +10 min) */}
                <div className="grid grid-cols-2 gap-2.5 w-full mb-3">
                  <button
                    type="button"
                    onClick={() => onExtendAfterFinish && onExtendAfterFinish(5)}
                    className="flex flex-col items-center justify-center py-3 px-3 rounded-xl bg-volt-400/12 hover:bg-volt-400/20 border border-volt-400/40 text-volt-300 transition-all active:scale-[0.98]"
                  >
                    <span className="flex items-center gap-1 text-base md:text-lg font-display font-bold uppercase tracking-wide text-volt-300">
                      <Plus className="w-4 h-4" /> 5 min
                    </span>
                    <span className="text-[10px] font-mono text-zinc-400 mt-0.5">
                      {tr('Hlađenje', 'Cooldown')} · {extendCooldownPct}% ({extendCooldownWatts}W)
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => onExtendAfterFinish && onExtendAfterFinish(10)}
                    className="flex flex-col items-center justify-center py-3 px-3 rounded-xl bg-emerald-500/12 hover:bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 transition-all active:scale-[0.98]"
                  >
                    <span className="flex items-center gap-1 text-base md:text-lg font-display font-bold uppercase tracking-wide text-emerald-300">
                      <Plus className="w-4 h-4" /> 10 min
                    </span>
                    <span className="text-[10px] font-mono text-zinc-400 mt-0.5">
                      {tr('Hlađenje', 'Cooldown')} · {extendCooldownPct}% ({extendCooldownWatts}W)
                    </span>
                  </button>
                </div>

                {/* Završi i spremi s vizualnim odbrojavanjem */}
                <button
                  type="button"
                  onClick={onConfirmFinishFromExtend}
                  className="relative overflow-hidden w-full py-3.5 px-4 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-zinc-100 font-bold border border-zinc-700/90 transition-colors flex items-center justify-center gap-2"
                >
                  <CheckCircle2 className="w-4 h-4 text-volt-400 shrink-0" />
                  <span>{tr('Završi i spremi', 'Finish & save')}</span>
                  <span className="text-xs font-mono telemetry-num text-zinc-400 bg-zinc-950/90 border border-zinc-800 px-1.5 py-0.5 rounded">
                    {extendCountdown}s
                  </span>
                  <div
                    className="absolute bottom-0 left-0 h-1 bg-volt-400/80 transition-all duration-1000 ease-linear"
                    style={{ width: `${Math.max(0, Math.min(100, (extendCountdown / Math.max(1, extendCountdownMax)) * 100))}%` }}
                  />
                </button>

                {onDiscardWorkout && (
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmDiscardExtend(true);
                      if (onSetExtendCountdownPaused) onSetExtendCountdownPaused(true);
                    }}
                    className="mt-3 text-xs font-mono font-bold text-zinc-500 hover:text-rose-400 transition-colors inline-flex items-center gap-1.5 py-1 px-2 rounded-lg hover:bg-rose-500/10"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {tr('Odbaci trening (bez spremanja)', 'Discard workout (don\'t save)')}
                  </button>
                )}

                <p className="text-[11px] font-mono text-zinc-500 mt-1.5">
                  {extendCountdownPaused
                    ? tr('Automatsko spremanje pauzirano.', 'Auto-save paused.')
                    : tr(
                        'Automatsko spremanje za {sec} s ako ne odabereš produžetak.',
                        'Auto-saving in {sec}s if you do not extend.',
                        { sec: extendCountdown }
                      )}
                </p>
              </>
            )}
          </div>
        </div>
      )}

      {/* MODAL: Završetak treninga */}
      {isFinished && summaryStats && (
        <div className="fixed inset-0 z-[100] bg-black/85 backdrop-blur-sm flex items-center justify-center p-3 md:p-6 animate-in zoom-in-95 duration-300">
          <div className="carbon-panel rounded-2xl p-5 md:p-7 short:p-4 max-w-2xl w-full shadow-2xl flex flex-col items-center text-center max-h-[94dvh] overflow-y-auto custom-scrollbar">
            <div className="bg-volt-400/10 border border-volt-400/30 p-3 md:p-3.5 rounded-xl mb-3 shrink-0">
              <Award className="w-9 h-9 md:w-12 md:h-12 text-volt-400" />
            </div>
            <span className="text-[10px] font-mono font-bold uppercase tracking-[0.22em] text-volt-400 shrink-0">
              {tr('SESIJA ZAVRŠENA', 'SESSION COMPLETE')}
            </span>
            <h2 className="text-2xl md:text-3xl font-display font-bold text-zinc-100 uppercase tracking-wide mt-0.5 shrink-0">
              {workoutFromCalendar ? workoutFromCalendar.title : tr('Slobodna Vožnja', 'Free Ride')}
            </h2>
            <div className="h-3 shrink-0" />

            {/* Glavne metrike: Vrijeme, Snaga, Puls, Kadenca */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 w-full mb-2.5 shrink-0">
              <div className="bg-zinc-950 p-3 rounded-xl border border-zinc-800 flex flex-col items-center justify-center">
                <p className="text-[9px] font-mono font-bold uppercase text-volt-400 tracking-widest mb-1 flex items-center gap-1">
                  <Clock className="w-3 h-3" /> {tr('Vrijeme', 'Time')}
                </p>
                <p className="text-lg md:text-xl font-display font-bold text-zinc-100 telemetry-num">
                  {formatDurationClock(summaryStats.totalDur)}
                </p>
              </div>
              <div className="bg-zinc-950 p-3 rounded-xl border border-zinc-800 flex flex-col items-center justify-center">
                <p className="text-[9px] font-mono font-bold uppercase text-zinc-400 tracking-widest mb-1">
                  {tr('Avg Snaga', 'Avg Power')}
                </p>
                <p className="text-lg md:text-xl font-display font-bold text-zinc-100 telemetry-num">
                  {summaryStats.avgPower} <span className="text-xs font-mono text-zinc-500">W</span>
                </p>
                {isPmConnected && <p className="text-[8px] font-mono text-violet-400 font-bold mt-0.5">POWERMETER</p>}
              </div>
              <div className="bg-zinc-950 p-3 rounded-xl border border-zinc-800 flex flex-col items-center justify-center">
                <p className="text-[9px] font-mono font-bold uppercase text-rose-400 tracking-widest mb-1">
                  {tr('Avg Puls', 'Avg HR')}
                </p>
                <p className="text-lg md:text-xl font-display font-bold text-zinc-100 telemetry-num">
                  {summaryStats.avgHr || '-'} <span className="text-xs font-mono text-zinc-500">bpm</span>
                </p>
              </div>
              <div className="bg-zinc-950 p-3 rounded-xl border border-zinc-800 flex flex-col items-center justify-center">
                <p className="text-[9px] font-mono font-bold uppercase text-sky-400 tracking-widest mb-1">
                  {tr('Kadenca', 'Cadence')}
                </p>
                <p className="text-lg md:text-xl font-display font-bold text-zinc-100 telemetry-num">
                  {summaryStats.avgCadence || '-'} <span className="text-xs font-mono text-zinc-500">rpm</span>
                </p>
              </div>
            </div>

            {/* Udaljenost i brzina */}
            <div className="grid grid-cols-2 gap-2 w-full mb-2.5 shrink-0">
              <div className="bg-zinc-950 p-3 rounded-xl border border-zinc-800 flex items-center justify-between px-4">
                <div className="flex items-center gap-2 text-left">
                  <Route className="w-4 h-4 text-volt-400 shrink-0" />
                  <span className="text-[10px] font-mono font-bold uppercase text-zinc-400 tracking-wider">
                    {tr('Udaljenost', 'Distance')}
                  </span>
                </div>
                <p className="text-lg font-display font-bold text-zinc-100 telemetry-num">{summaryStats.distanceKm || '0.0'} <span className="text-[11px] font-mono text-zinc-500">km</span></p>
              </div>
              <div className="bg-zinc-950 p-3 rounded-xl border border-zinc-800 flex items-center justify-between px-4">
                <div className="flex items-center gap-2 text-left">
                  <Gauge className="w-4 h-4 text-sky-400 shrink-0" />
                  <span className="text-[10px] font-mono font-bold uppercase text-zinc-400 tracking-wider">
                    {tr('Avg Brzina', 'Avg Speed')}
                  </span>
                </div>
                <p className="text-lg font-display font-bold text-zinc-100 telemetry-num">{summaryStats.avgSpeedKmh || '0.0'} <span className="text-[11px] font-mono text-zinc-500">km/h</span></p>
              </div>
            </div>

            {/* Coggan metrike: NP, IF, TSS, Rad, EF, Decoupling */}
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 w-full mb-4 shrink-0 font-mono telemetry-num">
              <div className="bg-zinc-950 p-2.5 rounded-lg border border-zinc-800 flex flex-col items-center justify-center">
                <p className="text-[9px] font-bold uppercase text-zinc-500 tracking-widest mb-0.5">NP</p>
                <p className="text-sm md:text-base font-bold text-zinc-100">{summaryStats.np || 0} <span className="text-[10px] text-zinc-500">W</span></p>
              </div>
              <div className="bg-zinc-950 p-2.5 rounded-lg border border-zinc-800 flex flex-col items-center justify-center">
                <p className="text-[9px] font-bold uppercase text-zinc-500 tracking-widest mb-0.5">IF</p>
                <p className="text-sm md:text-base font-bold text-zinc-100">{summaryStats.ifFactor || '0.00'}</p>
              </div>
              <div className="bg-zinc-950 p-2.5 rounded-lg border border-zinc-800 flex flex-col items-center justify-center">
                <p className="text-[9px] font-bold uppercase text-zinc-500 tracking-widest mb-0.5">TSS</p>
                <p className="text-sm md:text-base font-bold text-volt-400">{summaryStats.tss || 0}</p>
              </div>
              <div className="bg-zinc-950 p-2.5 rounded-lg border border-zinc-800 flex flex-col items-center justify-center">
                <p className="text-[9px] font-bold uppercase text-zinc-500 tracking-widest mb-0.5">{tr('Rad', 'Work')}</p>
                <p className="text-sm md:text-base font-bold text-zinc-100">{summaryStats.workKj || 0} <span className="text-[10px] text-zinc-500">kJ</span></p>
              </div>
              <div className="bg-zinc-950 p-2.5 rounded-lg border border-zinc-800 flex flex-col items-center justify-center">
                <p className="text-[9px] font-bold uppercase text-zinc-500 tracking-widest mb-0.5">EF</p>
                <p className="text-sm md:text-base font-bold text-sky-400">{summaryStats.ef || '-'}</p>
              </div>
              <div className="bg-zinc-950 p-2.5 rounded-lg border border-zinc-800 flex flex-col items-center justify-center">
                <p className="text-[9px] font-bold uppercase text-zinc-500 tracking-widest mb-0.5">Pw:HR</p>
                <p className={`text-sm md:text-base font-bold ${
                  summaryStats.decoupling != null
                    ? summaryStats.decoupling <= 5 ? 'text-volt-400' : 'text-amber-400'
                    : 'text-zinc-400'
                }`}>
                  {summaryStats.decoupling != null ? `${summaryStats.decoupling}%` : '-'}
                </p>
              </div>
            </div>

            {/* AI Analiza završenog treninga */}
            <div className="w-full mb-4 shrink-0">
              <WorkoutAIAnalysisPanel
                compact
                activity={{
                  id: `trainer_done_${new Date().toISOString().slice(0, 10)}_${workoutFromCalendar?.title || 'free'}`,
                  title: workoutFromCalendar ? workoutFromCalendar.title : tr('Slobodna Vožnja', 'Free Ride'),
                  date: new Date().toISOString().slice(0, 10),
                  category: workoutFromCalendar?.category || 'Trenažer'
                }}
                metrics={{
                  np: summaryStats.np,
                  avgPower: summaryStats.avgPower,
                  maxPower: summaryStats.maxPower || 0,
                  avgHr: summaryStats.avgHr,
                  avgCadence: summaryStats.avgCadence,
                  durationMin: Math.round((summaryStats.totalDur || 0) / 60),
                  plannedDurationMin: workoutFromCalendar?.duration || 0,
                  tss: summaryStats.tss,
                  plannedTss: workoutFromCalendar?.tss || 0,
                  ef: summaryStats.ef,
                  vi: summaryStats.vi,
                  decoupling: summaryStats.decoupling,
                  efFirst: summaryStats.efFirst,
                  efSecond: summaryStats.efSecond,
                  workKj: summaryStats.workKj,
                  ftp: athleteProfile?.ftp || 270
                }}
                athleteProfile={athleteProfile}
                liveWorkouts={liveWorkouts}
                wellnessData={wellnessData}
                onAddWorkoutToCalendar={onAddWorkoutToCalendar}
              />
            </div>

            {/* Status spremanja i opcionalne sinkronizacije */}
            <div className="flex flex-col gap-2 w-full mb-5 shrink-0">
              {saveStatus && (
                <div className={`flex items-center gap-2 w-full px-4 py-2.5 rounded-xl border text-xs font-bold ${
                  saveStatus === 'saving' ? 'bg-zinc-800/50 border-zinc-700 text-zinc-400' :
                  (saveStatus === 'saved' || saveStatus === 'saved_local') ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400' :
                  'bg-red-500/10 border-red-500/20 text-red-400'
                }`}>
                  {saveStatus === 'saving' && <><Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" /> {tr('Spremanje treninga u ErgVibe...', 'Saving workout to ErgVibe...')}</>}
                  {saveStatus === 'saved' && <><CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> {tr('Spremljeno u ErgVibe kalendar', 'Saved to ErgVibe calendar')}</>}
                  {saveStatus === 'saved_local' && <><CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> {tr('Spremljeno lokalno u ErgVibe', 'Saved locally in ErgVibe')}</>}
                  {saveStatus === 'error' && <><AlertCircle className="w-3.5 h-3.5 shrink-0" /> {tr('Greška pri spremanju — preuzmi .FIT datoteku ispod', 'Save failed — download the .FIT file below')}</>}
                </div>
              )}

              {isIntervalsConfigured && intervalsUploadStatus && (
                <div className={`flex items-center justify-between gap-2 w-full px-4 py-2.5 rounded-xl border text-xs font-bold ${
                  intervalsUploadStatus === 'uploading' ? 'bg-volt-400/10 border-volt-400/25 text-volt-400' :
                  intervalsUploadStatus === 'uploaded' ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400' :
                  'bg-red-500/10 border-red-500/20 text-red-400'
                }`}>
                  <div className="flex items-center gap-2 text-left min-w-0">
                    {intervalsUploadStatus === 'uploading' && <><Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" /> <span>{tr('Slanje .FIT datoteke na Intervals.icu...', 'Uploading .FIT file to Intervals.icu...')}</span></>}
                    {intervalsUploadStatus === 'uploaded' && <><CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> <span>{tr('Poslano na Intervals.icu', 'Uploaded to Intervals.icu')}</span></>}
                    {intervalsUploadStatus === 'error' && (
                      <>
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate" title={intervalsUploadError || ''}>
                          {tr('Intervals.icu prijenos nije uspio', 'Intervals.icu upload failed')}
                        </span>
                      </>
                    )}
                  </div>
                  {intervalsUploadStatus === 'error' && onRetryIntervalsUpload && (
                    <button
                      onClick={onRetryIntervalsUpload}
                      className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-red-500/20 hover:bg-red-500/30 text-red-300 text-[11px] font-black shrink-0 transition-colors"
                    >
                      <RefreshCw className="w-3 h-3" /> {tr('Ponovi', 'Retry')}
                    </button>
                  )}
                </div>
              )}

              {isStravaConfigured && (
                stravaUploadStatus ? (
                  <div className={`flex items-center justify-between gap-2 w-full px-4 py-2.5 rounded-xl border text-xs font-bold ${
                    stravaUploadStatus === 'uploading' ? 'bg-[#FC4C02]/10 border-[#FC4C02]/30 text-[#FC4C02]' :
                    (stravaUploadStatus === 'uploaded' || stravaUploadStatus === 'duplicate') ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400' :
                    'bg-red-500/10 border-red-500/20 text-red-400'
                  }`}>
                    <div className="flex items-center gap-2 text-left min-w-0">
                      {stravaUploadStatus === 'uploading' && (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                          <span>{tr('Slanje .FIT datoteke na Stravu...', 'Uploading .FIT file to Strava...')}</span>
                        </>
                      )}
                      {stravaUploadStatus === 'uploaded' && (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          <span>{tr('Poslano na Stravu', 'Uploaded to Strava')}</span>
                        </>
                      )}
                      {stravaUploadStatus === 'duplicate' && (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          <span>{tr('Trening već postoji na Stravi', 'Workout already exists on Strava')}</span>
                        </>
                      )}
                      {stravaUploadStatus === 'error' && (
                        <>
                          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate" title={stravaUploadError || ''}>
                            {tr('Strava prijenos nije uspio', 'Strava upload failed')}
                            {stravaUploadError ? `: ${stravaUploadError}` : ''}
                          </span>
                        </>
                      )}
                    </div>
                    {(stravaUploadStatus === 'uploaded' || stravaUploadStatus === 'duplicate') && stravaActivityUrl && (
                      <a
                        href={stravaActivityUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#FC4C02]/15 hover:bg-[#FC4C02]/25 text-[#FC4C02] text-[11px] font-black shrink-0 transition-colors"
                      >
                        {tr('Otvori na Stravi', 'Open on Strava')} <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                    {stravaUploadStatus === 'error' && onUploadToStrava && (
                      <button
                        onClick={onUploadToStrava}
                        className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-red-500/20 hover:bg-red-500/30 text-red-300 text-[11px] font-black shrink-0 transition-colors"
                      >
                        <RefreshCw className="w-3 h-3" /> {tr('Ponovi', 'Retry')}
                      </button>
                    )}
                  </div>
                ) : onUploadToStrava ? (
                  <button
                    type="button"
                    onClick={onUploadToStrava}
                    className="flex items-center justify-center gap-2 w-full px-4 py-2.5 rounded-xl border border-[#FC4C02]/40 bg-[#FC4C02]/15 hover:bg-[#FC4C02]/25 text-[#FC4C02] text-xs font-bold uppercase tracking-wider transition-colors"
                  >
                    <UploadCloud className="w-4 h-4" /> {tr('Pošalji ovaj trening na Stravu', 'Send this ride to Strava')}
                  </button>
                ) : null
              )}
            </div>

            {/* Izvoz datoteka (.FIT primarni, Strava Ride Card, .TCX) */}
            <div className="flex flex-col sm:flex-row gap-2.5 w-full shrink-0">
              <button
                onClick={handleExportFit}
                className="flex-[2] flex flex-col items-center justify-center py-3 px-4 rounded-xl font-bold transition-all bg-volt-400 hover:bg-volt-300 text-zinc-950 shadow-volt-glow"
              >
                <span className="flex items-center gap-2 text-sm md:text-base font-display uppercase tracking-wide font-bold">
                  <Download className="w-4 h-4 md:w-5 md:h-5" />
                  {tr('Preuzmi .FIT datoteku', 'Download .FIT File')}
                </span>
                <span className="text-[10px] font-mono font-bold text-zinc-900/80 mt-0.5">
                  GARMIN CONNECT · STRAVA · WAHOO
                </span>
              </button>

              <button
                type="button"
                onClick={() => setShowRideCard(true)}
                className="flex-1 flex flex-col items-center justify-center py-3 px-3.5 rounded-xl font-bold transition-all bg-zinc-950 text-volt-400 hover:bg-zinc-900 border border-volt-400/35 hover:border-volt-400"
              >
                <span className="flex items-center gap-1.5 text-xs md:text-sm font-display uppercase tracking-wide font-bold">
                  <ImageIcon className="w-4 h-4 shrink-0" />
                  {tr('Strava Kartica', 'Ride Card')}
                </span>
                <span className="text-[9px] font-mono text-zinc-400 mt-0.5">
                  1200×900 PNG
                </span>
              </button>

              <button
                onClick={handleExportTcx}
                className="sm:w-auto flex items-center justify-center gap-1.5 py-3 px-3.5 rounded-xl font-bold transition-all text-xs bg-zinc-950 text-zinc-300 hover:bg-zinc-900 border border-zinc-800"
                title={tr('Preuzmi .TCX datoteku', 'Download .TCX file')}
              >
                <Download className="w-3.5 h-3.5 text-zinc-400" />
                .TCX
              </button>
            </div>

            {confirmDiscardFinished ? (
              <div className="mt-5 w-full rounded-xl bg-rose-500/10 border border-rose-500/35 p-3.5 flex flex-col gap-2.5 shrink-0">
                <p className="text-xs text-rose-200 font-semibold">
                  {tr(
                    'Obrisati ovu sesiju iz ErgVibe kalendara? (Ako je već poslana na Intervals.icu/Stravu, tamo ostaje dok je ručno ne ukloniš.)',
                    'Delete this session from your ErgVibe calendar? (If already uploaded to Intervals.icu/Strava, remove it there separately.)'
                  )}
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={isDiscardingFinished}
                    onClick={() => setConfirmDiscardFinished(false)}
                    className="py-2.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-300 font-bold text-xs border border-zinc-700 transition-colors disabled:opacity-50"
                  >
                    {tr('Odustani', 'Cancel')}
                  </button>
                  <button
                    type="button"
                    disabled={isDiscardingFinished}
                    onClick={() => onDiscardFinishedWorkout && onDiscardFinishedWorkout()}
                    className="py-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
                  >
                    {isDiscardingFinished ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Trash2 className="w-3.5 h-3.5" />
                    )}
                    {isDiscardingFinished ? tr('Brisanje...', 'Deleting...') : tr('Odbaci i obriši', 'Discard & delete')}
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-5 flex flex-wrap items-center justify-center gap-4 shrink-0">
                <button
                  type="button"
                  onClick={handleReset}
                  className="text-zinc-300 font-mono font-bold uppercase tracking-wider hover:text-volt-400 text-xs transition-colors px-3 py-1.5 rounded-lg hover:bg-zinc-900"
                >
                  {tr('Zatvori i vrati se', 'Close & Return')}
                </button>
                {onDiscardFinishedWorkout && (
                  <button
                    type="button"
                    onClick={() => setConfirmDiscardFinished(true)}
                    className="text-zinc-500 hover:text-rose-400 font-mono font-bold uppercase tracking-wider text-xs transition-colors inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg hover:bg-rose-500/10"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {tr('Odbaci i obriši sesiju', 'Discard & delete')}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      <RideCardModal
        isOpen={showRideCard}
        onClose={() => setShowRideCard(false)}
        payload={rideCardPayload}
      />
    </>
  );
}

