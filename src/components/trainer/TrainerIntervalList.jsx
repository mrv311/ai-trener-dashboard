import React, { useEffect, useMemo, useRef } from 'react';
import { Check, ListChecks, X } from 'lucide-react';
import { getZoneColorForTrainer } from '../../utils/performanceMetrics';
import { useI18n } from '../../i18n/I18nContext';

const formatStepDuration = (seconds) => {
  const secs = Math.max(0, Math.round(Number(seconds) || 0));
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  if (m === 0) {
    return `${s}s`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
};

const formatRemainingClock = (seconds) => {
  const secs = Math.max(0, Math.round(Number(seconds) || 0));
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
};

const TrainerIntervalList = React.memo(function TrainerIntervalList({
  workoutRecipe = [],
  currentStepIndex = 0,
  stepElapsed = 0,
  stepRemaining = 0,
  ftpValue = 200,
  ergIntensity = 100,
  stepCompletionMap = {},
  isPlaying = false,
  isFinished = false,
  displayStepName,
  onClose,
}) {
  const { tr } = useI18n();
  const activeRowRef = useRef(null);

  useEffect(() => {
    if (activeRowRef.current) {
      activeRowRef.current.scrollIntoView({
        behavior: 'smooth',
        block: 'nearest',
      });
    }
  }, [currentStepIndex]);

  const completedCount = useMemo(() => {
    return Object.values(stepCompletionMap).filter((entry) => entry?.status === 'completed').length;
  }, [stepCompletionMap]);

  const scale = (Number(ergIntensity) || 100) / 100;
  const overallStepPct = workoutRecipe.length > 0
    ? Math.min(100, Math.round((completedCount / workoutRecipe.length) * 100))
    : 0;

  return (
    <aside className="carbon-panel rounded-xl flex flex-col min-h-0 h-full overflow-hidden">
      {/* Header */}
      <div className="px-3 py-2 short:py-1.5 border-b border-zinc-800/80 flex items-center justify-between gap-2 shrink-0 bg-zinc-950/60">
        <div className="flex items-center gap-1.5 min-w-0">
          <ListChecks className="w-3.5 h-3.5 text-volt-400 shrink-0" />
          <span className="text-[11px] font-medium uppercase tracking-wider text-zinc-300 truncate">
            {tr('Intervali', 'Intervals')}
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <span
            className="inline-flex items-center gap-1 font-mono telemetry-num text-[10px] font-semibold px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-300"
            title={tr('Odrađeni intervali', 'Completed intervals')}
          >
            <Check className="w-2.5 h-2.5 text-emerald-400" />
            {completedCount}/{workoutRecipe.length}
          </span>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              title={tr('Sakrij popis intervala', 'Hide intervals list')}
              className="p-0.5 rounded text-zinc-500 hover:text-zinc-200 hover:bg-zinc-800 transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Suptilna traka ukupnog napretka odrađenih intervala */}
      <div className="h-[2px] w-full bg-zinc-900 shrink-0 overflow-hidden">
        <div
          className="h-full bg-emerald-400/80 transition-all duration-500"
          style={{ width: `${overallStepPct}%` }}
        />
      </div>

      {/* Popis intervala */}
      <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-1.5 space-y-1">
        {workoutRecipe.map((step, idx) => {
          const isActive = idx === currentStepIndex && !isFinished;
          const completion = stepCompletionMap[idx];
          const isCompleted = completion?.status === 'completed';
          const isPast = idx < currentStepIndex || isFinished;
          const isMissed = isPast && !isCompleted;

          const stepPct = Number(step.power) || 50;
          const isRamp = Boolean(step.ramp && step.powerStart != null && step.powerEnd != null && step.powerStart !== step.powerEnd);
          const isRange = Boolean(step.isRange && !step.ramp && step.powerMin && step.powerMax && step.powerMin !== step.powerMax);

          let powerLabel = `${Math.round((stepPct / 100) * ftpValue * scale)} W`;
          let zonePct = stepPct;

          if (isRamp) {
            const startW = Math.round((Number(step.powerStart) / 100) * ftpValue * scale);
            const endW = Math.round((Number(step.powerEnd) / 100) * ftpValue * scale);
            powerLabel = `${startW}→${endW} W`;
            zonePct = (Number(step.powerStart) + Number(step.powerEnd)) / 2;
          } else if (isRange) {
            const minW = Math.round((Number(step.powerMin) / 100) * ftpValue * scale);
            const maxW = Math.round((Number(step.powerMax) / 100) * ftpValue * scale);
            powerLabel = `${minW}–${maxW} W`;
            zonePct = (Number(step.powerMin) + Number(step.powerMax)) / 2;
          }

          const activeProgressPct = isActive && step.duration > 0
            ? Math.max(0, Math.min(100, (stepElapsed / step.duration) * 100))
            : 0;

          const zoneBarColor = getZoneColorForTrainer(zonePct);
          const stepTitle = displayStepName ? displayStepName(step.name) : (step.name || 'Interval');

          const tooltipText = isCompleted && completion?.avgPower > 0
            ? tr(
                'Odrađeno · Prosjek {avg} W ({pct}%)',
                'Completed · Avg {avg} W ({pct}%)',
                { avg: completion.avgPower, pct: completion.compliancePct || 100 }
              )
            : isMissed
            ? tr('Nije odrađeno (preskočeno ili ispod cilja)', 'Not completed (skipped or below target)')
            : `${stepTitle} · ${formatStepDuration(step.duration)} @ ${powerLabel}`;

          return (
            <div
              key={`${idx}-${step.duration}-${stepPct}`}
              ref={isActive ? activeRowRef : null}
              title={tooltipText}
              className={`relative overflow-hidden rounded-lg border px-2 py-1.5 short:py-1 flex items-center gap-2 transition-colors ${
                isActive
                  ? 'bg-zinc-850/95 border-volt-400/45 shadow-sm'
                  : isCompleted
                  ? 'bg-zinc-950/65 border-zinc-800/75'
                  : isMissed
                  ? 'bg-zinc-950/35 border-zinc-800/40 opacity-50'
                  : 'bg-zinc-950/80 border-zinc-800/70'
              }`}
            >
              {/* Aktivna pozadinska progress traka (Zwift stil) */}
              {isActive && (
                <div
                  className="absolute inset-y-0 left-0 bg-volt-400/10 pointer-events-none transition-[width] duration-700 ease-linear"
                  style={{ width: `${activeProgressPct}%` }}
                />
              )}

              {/* Obojena zonska traka uz lijevi rub */}
              <span
                className={`relative z-10 w-[3px] self-stretch rounded-full shrink-0 ${zoneBarColor} ${
                  isMissed ? 'opacity-40' : isCompleted ? 'opacity-75' : 'opacity-95'
                }`}
              />

              {/* Naziv, trajanje i snaga */}
              <div className="relative z-10 min-w-0 flex-1">
                <div className="flex items-center justify-between gap-1.5">
                  <span
                    className={`text-[11px] leading-tight truncate ${
                      isActive
                        ? 'font-semibold text-zinc-100'
                        : isCompleted
                        ? 'font-medium text-zinc-300'
                        : isMissed
                        ? 'font-medium text-zinc-500'
                        : 'font-medium text-zinc-200'
                    }`}
                  >
                    {stepTitle}
                  </span>
                  <span
                    className={`font-mono telemetry-num text-[11px] shrink-0 ${
                      isActive
                        ? 'font-bold text-volt-400'
                        : isCompleted
                        ? 'font-medium text-zinc-400'
                        : 'font-medium text-zinc-400'
                    }`}
                  >
                    {isActive ? formatRemainingClock(stepRemaining) : formatStepDuration(step.duration)}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-1.5 mt-0.5 font-mono telemetry-num">
                  <span
                    className={`text-[10px] font-semibold ${
                      isActive
                        ? 'text-zinc-200'
                        : isMissed
                        ? 'text-zinc-500'
                        : 'text-zinc-400'
                    }`}
                  >
                    {powerLabel}
                  </span>
                  <span className="text-[9px] text-zinc-500">
                    {isActive
                      ? `${Math.round(zonePct * scale)}% FTP`
                      : isCompleted && completion?.avgPower > 0
                      ? `${completion.avgPower} W`
                      : `${Math.round(zonePct * scale)}%`}
                  </span>
                </div>
              </div>

              {/* Statusna oznaka desno: Kvačica SAMO ako je interval odrađen! */}
              <div className="relative z-10 w-5 flex items-center justify-center shrink-0">
                {isCompleted ? (
                  <span className="w-4 h-4 rounded-full bg-emerald-500/15 border border-emerald-400/45 text-emerald-400 flex items-center justify-center">
                    <Check className="w-2.5 h-2.5 stroke-[3]" />
                  </span>
                ) : isActive ? (
                  <span
                    className={`w-2 h-2 rounded-full ${
                      isPlaying ? 'bg-volt-400 animate-pulse' : 'bg-zinc-500'
                    }`}
                  />
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
    </aside>
  );
});

export default TrainerIntervalList;
