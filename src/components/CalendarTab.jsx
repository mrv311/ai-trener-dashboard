import React, { useState, useCallback, useMemo, useRef, useEffect } from 'react';
import { ChevronLeft, ChevronRight, Clock, Activity, CheckCircle2, XCircle, Target, Unlink, Link2, Heart, Moon, Play, Trash2, GripVertical, Bike, Dumbbell, Footprints, Waves, Upload, PenLine, Trophy, Sparkles, ArrowLeft, Flag, Layers, MessageSquare, Loader2 } from 'lucide-react';
import { parseIsoLocal, diffDaysIso, formatShortHrDate, getLocalIsoToday, EVENT_TYPE_OPTIONS, loadSavedPlan, clearSavedPlan, buildCalendarPlanMarkers, buildPlanAnalysisPrompt } from '../utils/plannerUtils';
import { getWorkoutSportKind, canRunInTrainer, getSportLabel } from '../utils/sportTypes';
import { DndContext, pointerWithin, DragOverlay, useSensor, useSensors, PointerSensor } from '@dnd-kit/core';
import { useDraggable, useDroppable } from '@dnd-kit/core';
import { snapCenterToCursor } from '@dnd-kit/modifiers';
import WorkoutEditorModal from './WorkoutEditorModal';
import { updateEventDetails } from '../services/intervalsApi';
import ActivityDetailModal from './ActivityDetailModal';
import { extractIntensityData, parseWorkoutFile } from '../utils/workoutParser';
import { useI18n } from '../i18n/I18nContext';

const formatDur = (mins) => {
  if (!mins || isNaN(mins) || mins <= 0) return '00m';
  let cleanMins = Math.round(mins);
  if (cleanMins >= 360 && cleanMins % 60 === 0) {
    cleanMins = Math.round(cleanMins / 60);
  } else if (cleanMins > 1440) {
    cleanMins = Math.round(cleanMins / 60);
  }
  const h = Math.floor(cleanMins / 60);
  return `${h > 0 ? h + 'h ' : ''}${String(cleanMins % 60).padStart(2, '0')}m`;
};

const getCardBg = (sc) => {
  if (sc === 'race') return "bg-amber-950/30 border-amber-400/45 hover:border-amber-400/80 border";
  if (sc === 'green') return "bg-emerald-950/25 border-emerald-500/25 hover:border-emerald-500/45 border";
  if (sc === 'yellow') return "bg-amber-950/25 border-amber-500/25 hover:border-amber-500/45 border";
  if (sc === 'red') return "bg-rose-950/25 border-rose-500/25 hover:border-rose-500/45 border";
  if (sc === 'red-missed') return "bg-rose-950/10 border-rose-500/20 border-dashed border opacity-80";
  if (sc === 'blue') return "bg-sky-950/25 border-sky-500/25 hover:border-sky-500/45 border";
  if (sc === 'grey') return "bg-zinc-900/90 border-zinc-800 hover:border-zinc-700 border";
  return "bg-zinc-900/90 border-zinc-800 hover:border-zinc-700 border";
};

const getTopCol = (sc) => {
  if (sc === 'race') return "bg-amber-400";
  if (sc === 'green') return "bg-emerald-400";
  if (sc === 'yellow') return "bg-amber-400";
  if (sc === 'red') return "bg-rose-500";
  if (sc === 'red-missed') return "bg-rose-500/50";
  if (sc === 'blue') return "bg-sky-400";
  if (sc === 'grey') return "bg-volt-400/70";
  return "bg-zinc-600";
};

const isDraggable = (w) => !w.isCompleted && (w.isLocal || w.id.startsWith('ev-'));

const ZONE_COLORS = {
  1: 'bg-zinc-500',
  2: 'bg-sky-500',
  3: 'bg-emerald-500',
  4: 'bg-amber-500',
  5: 'bg-rose-500'
};

const BORDER_COLORS = {
  1: 'border-zinc-400',
  2: 'border-sky-400',
  3: 'border-emerald-400',
  4: 'border-amber-400',
  5: 'border-rose-400'
};

// Mapiranje % FTP u zone za graf
const getZoneFromFtpPercent = (percent) => {
  if (!percent) return 1;
  if (percent < 55) return 1;
  if (percent <= 75) return 2;
  if (percent <= 90) return 3;
  if (percent <= 105) return 4;
  return 5;
};

const MONTH_SHORT_UPPER_HR = ['SIJ', 'VELJ', 'OŽU', 'TRA', 'SVI', 'LIP', 'SRP', 'KOL', 'RUJ', 'LIS', 'STU', 'PRO'];
const MONTH_SHORT_UPPER_EN = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const MONTH_SHORT_HR = ['Sij', 'Velj', 'Ožu', 'Tra', 'Svi', 'Lip', 'Srp', 'Kol', 'Ruj', 'Lis', 'Stu', 'Pro'];
const MONTH_SHORT_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_GENITIVE_HR = ['siječnja', 'veljače', 'ožujka', 'travnja', 'svibnja', 'lipnja', 'srpnja', 'kolovoza', 'rujna', 'listopada', 'studenog', 'prosinca'];
const MONTH_FULL_HR = ['Siječanj', 'Veljača', 'Ožujak', 'Travanj', 'Svibanj', 'Lipanj', 'Srpanj', 'Kolovoz', 'Rujan', 'Listopad', 'Studeni', 'Prosinac'];
const MONTH_FULL_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAY_SHORT_UPPER_HR = ['PON', 'UTO', 'SRI', 'ČET', 'PET', 'SUB', 'NED'];
const DAY_SHORT_UPPER_EN = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
const DAY_TWO_LETTER_HR = ['Po', 'Ut', 'Sr', 'Če', 'Pe', 'Su', 'Ne'];
const DAY_TWO_LETTER_EN = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];

const EVENT_TYPE_EN_MAP = {
  'Gran Fondo / Cestovni maraton': 'Gran Fondo / Road Marathon',
  'Cestovna utrka / Kriterij': 'Road Race / Criterium',
  'Gravel / MTB maraton': 'Gravel / MTB Marathon',
  'Brdski uspon / Sportive': 'Hill Climb / Sportive',
  'Kronometar (TT)': 'Time Trial (TT)'
};

const EVENT_TYPE_SHORT_EN_MAP = {
  'Gran Fondo / Cestovni maraton': 'Gran Fondo / Marathon',
  'Cestovna utrka / Kriterij': 'Road Race',
  'Gravel / MTB maraton': 'Gravel / MTB Marathon',
  'Brdski uspon / Sportive': 'Hill Climb / Alpine',
  'Kronometar (TT)': 'Time Trial (TT)'
};

const getEventTypeOptionLabel = (opt, isEn) => {
  if (!opt) return '';
  if (isEn) return opt.labelEn || EVENT_TYPE_SHORT_EN_MAP[opt.id] || opt.label;
  return opt.label;
};

const localizeRaceText = (text, isEn) => {
  if (!text || !isEn) return text || '';
  if (EVENT_TYPE_EN_MAP[text]) return EVENT_TYPE_EN_MAP[text];
  for (const [hrKey, enVal] of Object.entries(EVENT_TYPE_EN_MAP)) {
    if (text.startsWith(`${hrKey} • `)) {
      return `${enVal} • ${text.slice(hrKey.length + 3)}`;
    }
  }
  return text;
};

const formatShortLocalizedDate = (dateIso, isEn) => {
  if (!dateIso) return '';
  if (!isEn) return formatShortHrDate(dateIso);
  const dt = parseIsoLocal(dateIso);
  return `${MONTH_SHORT_EN[dt.getMonth()]} ${dt.getDate()}`;
};

const getSourceBadgeMeta = (src, tr) => {
  if (!src) return null;
  if (src === 'calendar') return { label: tr('KALENDAR', 'CALENDAR'), dot: 'bg-volt-400', cls: 'text-zinc-300 border-zinc-700 bg-zinc-950' };
  if (src === 'library') return { label: tr('KNJIŽNICA', 'LIBRARY'), dot: 'bg-volt-400', cls: 'text-zinc-300 border-zinc-700 bg-zinc-950' };
  if (src === 'free_ride') return { label: tr('SLOBODNO', 'FREE RIDE'), dot: 'bg-sky-400', cls: 'text-sky-300 border-sky-500/25 bg-sky-500/10' };
  if (src === 'garmin') return { label: 'GARMIN', dot: 'bg-emerald-400', cls: 'text-emerald-300 border-emerald-500/25 bg-emerald-500/10' };
  if (src === 'strava') return { label: 'STRAVA', dot: 'bg-orange-400', cls: 'text-orange-300 border-orange-500/25 bg-orange-500/10' };
  if (src === 'wahoo') return { label: 'WAHOO', dot: 'bg-sky-400', cls: 'text-sky-300 border-sky-500/25 bg-sky-500/10' };
  if (src.startsWith('external_upload')) return { label: tr('FIT UVOZ', 'FIT IMPORT'), dot: 'bg-violet-400', cls: 'text-violet-300 border-violet-500/25 bg-violet-500/10' };
  if (src === 'external') return { label: tr('VANJSKI', 'EXTERNAL'), dot: 'bg-zinc-400', cls: 'text-zinc-300 border-zinc-700 bg-zinc-950' };
  return { label: String(src).toUpperCase(), dot: 'bg-zinc-400', cls: 'text-zinc-300 border-zinc-700 bg-zinc-950' };
};



// ============================================================
// WorkoutGraph (Performance Guardrail)
// ============================================================
// ============================================================
// WorkoutGraph (Performance & Scaling Fix)
// ============================================================
// ============================================================
// WorkoutGraph (Final Solid Visuals Fix)
// ============================================================
// ============================================================
// WorkoutGraph (Final Polish with Seams)
// ============================================================
// ============================================================
// WorkoutGraph (Final Solid Visuals Fix)
// ============================================================
const WorkoutGraph = React.memo(function WorkoutGraph({ workoutDoc, isCompleted, expanded = false, dense = false }) {
  const intensityArray = useMemo(() => {
    return extractIntensityData(workoutDoc);
  }, [workoutDoc]);

  if (intensityArray.length === 0) return null;

  const displayData = intensityArray;

  return (
    <div className={`relative flex items-end ${expanded ? 'h-14 mt-2.5' : (dense ? 'h-6 mt-1' : 'h-9 mt-2')} w-full bg-zinc-950/90 rounded border border-zinc-800/80 overflow-hidden px-[1px] pt-1`}>
      {displayData.map((val, i) => {
        const zone = getZoneFromFtpPercent(val);
        const heightPercent = Math.min((val / 150) * 100, 100);

        return (
          <div
            key={i}
            className={`flex-1 transition-all duration-300 border-t ${BORDER_COLORS[zone]} ${ZONE_COLORS[zone]} ${isCompleted ? 'opacity-85' : 'opacity-50'}`}
            style={{
              height: `${heightPercent}%`,
              minWidth: '1px'
            }}
          />
        );
      })}

      {/* 100% FTP Baseline Indikator (Suptilna linija praga) */}
      <div className="absolute bottom-[66.6%] left-0 w-full border-b border-dashed border-volt-400/25 pointer-events-none" />
    </div>
  );
});

const renderSportIcon = (sportKind, className) => {
  switch (sportKind) {
    case 'strength': return <Dumbbell className={className} />;
    case 'run': return <Footprints className={className} />;
    case 'swim': return <Waves className={className} />;
    case 'other': return <Activity className={className} />;
    default: return <Bike className={className} />;
  }
};

const getSportBadgeStyle = (sportKind) => {
  switch (sportKind) {
    case 'strength': return 'bg-violet-500/15 text-violet-300 border-violet-500/30';
    case 'run': return 'bg-sky-500/15 text-sky-300 border-sky-500/30';
    case 'swim': return 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30';
    default: return 'bg-zinc-950 text-zinc-400 border-zinc-800';
  }
};

// ============================================================
// WorkoutCard
// ============================================================
const WorkoutCard = React.memo(function WorkoutCard({ w, isDragging, isDesktop, onSelectWorkout, handleUnpair, handlePair, handleDeleteLocalActivity, handleDeleteCompletedActivity, onEditWorkout, onViewActivity, isCurrentMonth, compact, expanded = false, dense = false }) {
  const { lang, isEn, tr, tCat, tDesc } = useI18n();
  const canDrag = isDesktop && isDraggable(w);
  const isExpandedCard = expanded && isDesktop && !compact;
  const isDenseCard = dense && isDesktop && !compact && !isExpandedCard;

  const { attributes, listeners, setNodeRef } = useDraggable({
    id: w.id,
    disabled: !canDrag,
    data: { workout: w }
  });

  const style = {
    touchAction: canDrag ? 'none' : 'auto'
  };

  const sourceMeta = w.isSupabase && w.workout_source ? getSourceBadgeMeta(w.workout_source, tr) : null;
  const sportKind = getWorkoutSportKind(w);
  const isRace = sportKind === 'race';
  const isNonCycling = sportKind !== 'ride' && !isRace;
  const showTrainerPlay = !w.isCompleted && canRunInTrainer(w) && Boolean(onSelectWorkout);

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...(canDrag ? { ...attributes, ...listeners } : {})}
      onClick={() => {
        if (!isDragging) {
          if (w.isCompleted || w.status === 'completed' || w.id.startsWith('act-') || w.id.startsWith('supabase-')) {
            if (onViewActivity) onViewActivity(w);
          } else if (onEditWorkout && (w.isLocal || w.id.startsWith('ev-'))) {
            onEditWorkout(w);
          }
        }
      }}
      className={`workout-card-element group/wcard rounded-lg flex flex-col overflow-hidden ${compact ? 'min-h-[40px]' : (isExpandedCard ? 'min-h-[152px]' : (isDenseCard ? 'min-h-0' : 'min-h-[96px]'))} transition-all duration-150 ${getCardBg(w.statusColor)} ${isDragging ? 'opacity-20 border-dashed border-2 border-volt-400' : 'cursor-pointer'} ${canDrag && !isDragging ? 'hover:border-volt-400/40' : ''}`}
    >
      <div className={`h-[2px] w-full shrink-0 ${getTopCol(w.statusColor)}`} />
      <div className={`${isDesktop ? (compact ? 'p-1.5' : (isExpandedCard ? 'p-3.5' : (isDenseCard ? 'p-1.5' : 'p-2.5'))) : 'p-3.5'} flex flex-col justify-between flex-1`}>
        {compact ? (
          // Compact: just title + duration + status icon
          <div className="flex items-center gap-1.5 w-full">
            {isRace ? (
              <Trophy className="w-3 h-3 text-amber-400 shrink-0" />
            ) : isNonCycling ? (
              renderSportIcon(sportKind, `w-3 h-3 shrink-0 ${sportKind === 'strength' ? 'text-violet-400' : 'text-sky-400'}`)
            ) : null}
            <span className={`text-[9px] font-bold truncate flex-1 ${isRace ? 'text-amber-200' : 'text-zinc-300'}`}>{w.title}</span>
            {!isRace && (
              <span className="text-[9px] font-mono telemetry-num text-zinc-400 shrink-0">{w.duration > 0 ? formatDur(w.duration) : '-'}</span>
            )}
            {w.statusColor === 'green' && <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" />}
            {w.statusColor === 'red-missed' && <XCircle className="w-3 h-3 text-rose-500 shrink-0" />}
          </div>
        ) : (() => {
          const racePriorityLabel = w.eventCategory === 'RACE_A' ? tr('CILJ A', 'GOAL A') : w.eventCategory === 'RACE_B' ? 'EVENT B' : 'EVENT C';
          const sportIconColor = sportKind === 'strength'
            ? 'text-violet-400'
            : (isNonCycling ? 'text-sky-400' : (isDesktop ? 'text-zinc-500' : 'text-zinc-400'));
          const localizedDescription = isRace
            ? localizeRaceText(w.descriptionText || w.category, isEn)
            : tDesc(w.title, w.descriptionText);
          return (
          <div className={`flex flex-col ${isDenseCard ? 'gap-0.5' : 'gap-1'} w-full`}>
            {/* Header: Sport icon, duration, actions */}
            <div className="flex justify-between items-center w-full gap-1">
              {isRace ? (
                <div className="flex items-center gap-1.5 text-amber-300 text-[10px] font-mono font-bold uppercase tracking-wider">
                  <Trophy className="w-3.5 h-3.5 text-amber-400" />
                  <span>{racePriorityLabel}</span>
                </div>
              ) : (
                <div className="flex items-center gap-1.5 text-zinc-400 text-[10px] font-mono font-bold telemetry-num uppercase tracking-wider">
                  {renderSportIcon(sportKind, `${isDesktop ? 'w-3 h-3' : 'w-4 h-4'} ${sportIconColor}`)}
                  <span title={w.plannedDuration ? `${tr('Plan', 'Planned')}: ${formatDur(w.plannedDuration)}` : ''}>
                    {w.duration > 0 ? formatDur(w.duration) : (isNonCycling ? '-' : formatDur(w.duration))}
                    {((!isDesktop && w.plannedDuration) || (isExpandedCard && w.plannedDuration && w.isCompleted)) && (
                      <span className={`text-zinc-600 ${isExpandedCard ? 'text-[10px]' : 'text-[9px]'} ml-1`}>/ {formatDur(w.plannedDuration)}</span>
                    )}
                  </span>
                </div>
              )}
              <div className="flex items-center gap-1 shrink-0 ml-1" onPointerDown={(e) => { }}>
                {w.actId && w.eventId && (
                  <button
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => { e.stopPropagation(); handleUnpair(w.actId, w.eventId); }}
                    className="text-zinc-500 hover:text-volt-400 transition-opacity md:opacity-0 md:group-hover/wcard:opacity-100 p-0.5"
                    title={tr('Razdvoji planirano i odrađeno', 'Unpair planned and completed')}
                  >
                    <Unlink className="w-3 h-3" />
                  </button>
                )}
                {w.actId && w.separatedEventIds && w.separatedEventIds.map(sepId => (
                  <button
                    key={sepId}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => { e.stopPropagation(); handlePair(w.actId, sepId); }}
                    className="text-zinc-500 hover:text-emerald-400 transition-opacity md:opacity-0 md:group-hover/wcard:opacity-100 p-0.5"
                    title={tr('Spoji s planiranim treningom', 'Pair with planned workout')}
                  >
                    <Link2 className="w-3 h-3" />
                  </button>
                ))}
                {!w.isCompleted && handleDeleteLocalActivity && (
                  <button
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => { e.stopPropagation(); handleDeleteLocalActivity(w.id); }}
                    className="text-zinc-500 hover:text-rose-400 rounded p-0.5 transition-opacity md:opacity-0 md:group-hover/wcard:opacity-100"
                    title={isRace ? tr('Obriši event', 'Delete event') : tr('Obriši planirani trening', 'Delete planned workout')}
                  >
                    <Trash2 className={`${isDesktop ? 'w-3 h-3' : 'w-4 h-4'}`} />
                  </button>
                )}
                {w.isCompleted && handleDeleteCompletedActivity && (
                  <button
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={async (e) => {
                      e.stopPropagation();
                      if (window.confirm(tr('Sigurno želiš obrisati ovaj odrađeni trening?', 'Are you sure you want to delete this completed workout?'))) {
                        const result = await handleDeleteCompletedActivity(w.id);
                        if (!result.success) alert(tr('Greška pri brisanju: ', 'Error deleting: ') + (result.error || tr('Nepoznata greška', 'Unknown error')));
                      }
                    }}
                    className="text-zinc-500 hover:text-rose-400 rounded p-0.5 transition-opacity md:opacity-0 md:group-hover/wcard:opacity-100"
                    title={tr('Obriši odrađeni trening', 'Delete completed workout')}
                  >
                    <Trash2 className={`${isDesktop ? 'w-3 h-3' : 'w-4 h-4'}`} />
                  </button>
                )}
                {showTrainerPlay && (
                  <button
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => { e.stopPropagation(); onSelectWorkout(w); }}
                    className={`text-volt-400 hover:text-zinc-950 bg-volt-400/12 hover:bg-volt-400 ${isDesktop ? 'rounded p-1' : 'rounded-lg p-1.5'} transition-all border border-volt-400/30`}
                    title={tr('Pokreni u trenažeru', 'Start in Trainer')}
                  >
                    <Play className={`${isDesktop ? 'w-3 h-3' : 'w-4 h-4'} fill-current`} />
                  </button>
                )}
                {w.statusColor === 'green' && <CheckCircle2 className={`${isDesktop ? 'w-3.5 h-3.5' : 'w-4 h-4'} text-emerald-400`} />}
                {w.statusColor === 'red-missed' && <XCircle className={`${isDesktop ? 'w-3.5 h-3.5' : 'w-4 h-4'} text-rose-500`} />}
              </div>
            </div>
            {/* Title */}
            <div className={`font-bold ${isExpandedCard ? 'text-[13px] leading-snug line-clamp-3' : (isDenseCard ? 'text-[11px] leading-tight line-clamp-1' : `${isDesktop ? 'text-xs' : 'text-sm'} leading-snug line-clamp-2`)} ${isRace ? 'text-amber-100' : 'text-zinc-100'}`}>
              {canDrag && <GripVertical className="inline-block w-3 h-3 mr-0.5 -ml-1 text-zinc-600 group-hover/wcard:text-zinc-400 align-middle pointer-events-none transition-colors" />}
              {w.title}
            </div>
            {sourceMeta && !isDenseCard && (
              <div className="flex items-center">
                <span className={`inline-flex items-center gap-1 text-[8px] font-mono font-bold uppercase tracking-wider px-1.5 py-0.5 rounded border ${sourceMeta.cls}`}>
                  <span className={`w-1.5 h-1.5 rounded-full ${sourceMeta.dot}`} />
                  {sourceMeta.label}
                </span>
              </div>
            )}
            {/* Metrics */}
            {isRace ? (
              <div className={`flex flex-col gap-1 ${isDenseCard ? 'mt-0.5' : 'mt-1'}`}>
                {localizedDescription && (
                  <span className={`text-[10px] text-amber-200/80 leading-tight ${isDenseCard ? 'line-clamp-1' : 'line-clamp-2'}`}>
                    {localizedDescription}
                  </span>
                )}
              </div>
            ) : isDenseCard ? (
              <>
                <div className="flex flex-col gap-0.5 mt-0.5">
                  <div className="flex items-center justify-between gap-1 font-mono telemetry-num">
                    <div className="flex items-center gap-1 min-w-0">
                      {w.isCompleted ? (
                        <>
                          <span className="text-[8px] text-zinc-500 font-bold uppercase">TSS</span>
                          <span className="text-[11px] font-bold text-zinc-100">{w.tss > 0 ? w.tss : '-'}</span>
                          {w.plannedTss > 0 && (
                            <>
                              <span className="text-[8px] text-zinc-600">/</span>
                              <span className="text-[11px] text-zinc-500">{w.plannedTss}</span>
                            </>
                          )}
                          {w.plannedTss > 0 && w.tss > 0 && (
                            <span className={`text-[8px] font-bold px-1 rounded ${w.statusColor === 'green' ? 'text-emerald-400 bg-emerald-500/10' :
                              w.statusColor === 'yellow' ? 'text-amber-400 bg-amber-500/10' :
                                w.statusColor === 'red' ? 'text-rose-400 bg-rose-500/10' :
                                  'text-zinc-400 bg-zinc-800'
                              }`}>
                              {Math.round((w.tss / w.plannedTss) * 100)}%
                            </span>
                          )}
                        </>
                      ) : (
                        <>
                          <span className="text-[8px] text-zinc-500 font-bold uppercase">PLAN</span>
                          <span className="text-[11px] font-bold text-zinc-300">{w.plannedTss > 0 ? `${w.plannedTss} TSS` : '-'}</span>
                        </>
                      )}
                    </div>
                    {w.category && w.difficulty_score && !isNonCycling ? (
                      <div className="flex items-center gap-1 shrink-0">
                        <span className="bg-zinc-950 text-zinc-300 text-[8px] font-bold px-1 py-0.5 rounded border border-zinc-800">{tCat(w.category)}</span>
                        <span className="text-volt-400 text-[9px] font-bold">{w.difficulty_score.toFixed(1)}</span>
                      </div>
                    ) : isNonCycling ? (
                      <span className={`text-[8px] font-bold px-1 py-0.5 rounded border uppercase shrink-0 ${getSportBadgeStyle(sportKind)}`}>
                        {sportKind === 'strength' ? tr('SNAGA', 'STRENGTH') : getSportLabel(sportKind, lang)}
                      </span>
                    ) : null}
                  </div>
                  {w.intervalDescription ? (
                    <span className="text-[9px] font-mono text-zinc-400/85 leading-tight line-clamp-1">{w.intervalDescription}</span>
                  ) : isNonCycling && localizedDescription ? (
                    <span className="text-[9px] text-zinc-400/85 leading-tight line-clamp-1">{localizedDescription}</span>
                  ) : null}
                </div>
                {!isNonCycling && (
                  <WorkoutGraph
                    workoutDoc={w.workout_doc || w.steps}
                    isCompleted={w.isCompleted || w.status === 'completed'}
                    dense={true}
                  />
                )}
              </>
            ) : (
              <>
                <div className="flex flex-col gap-1.5 mt-1.5">
                  <div className="flex items-center gap-1.5 flex-wrap font-mono telemetry-num">
                    {w.isCompleted ? (
                      // Odrađeni trening: TSS ostvareni / planirani + postotak u boji kartice
                      <>
                        <span className="text-[9px] text-zinc-500 font-bold uppercase tracking-wider">TSS</span>
                        <span className={`${isExpandedCard ? 'text-sm' : 'text-xs'} font-bold text-zinc-100`}>{w.tss > 0 ? w.tss : '-'}</span>
                        {w.plannedTss > 0 && (
                          <>
                            <span className="text-[9px] text-zinc-600">/</span>
                            <span className={`${isExpandedCard ? 'text-sm' : 'text-xs'} text-zinc-500`}>{w.plannedTss}</span>
                          </>
                        )}
                        {w.plannedTss > 0 && w.tss > 0 && (
                          <span className={`text-[9px] font-bold ml-auto px-1 rounded ${w.statusColor === 'green' ? 'text-emerald-400 bg-emerald-500/10' :
                            w.statusColor === 'yellow' ? 'text-amber-400 bg-amber-500/10' :
                              w.statusColor === 'red' ? 'text-rose-400 bg-rose-500/10' :
                                'text-zinc-400 bg-zinc-800'
                            }`}>
                            {Math.round((w.tss / w.plannedTss) * 100)}%
                          </span>
                        )}
                      </>
                    ) : (
                      // Planirani trening: samo planirani TSS
                      <>
                        <span className="text-[9px] text-zinc-500 font-bold uppercase tracking-wider">PLAN TSS</span>
                        <span className={`${isExpandedCard ? 'text-sm' : 'text-xs'} font-bold text-zinc-300`}>{w.plannedTss > 0 ? w.plannedTss : '-'}</span>
                      </>
                    )}
                  </div>
                  {isExpandedCard ? (
                    w.intervalDescription ? (
                      <span className="text-[11px] font-mono text-zinc-300 bg-zinc-950/80 border border-zinc-800/80 rounded px-2 py-1.5 leading-relaxed line-clamp-3">
                        {w.intervalDescription}
                      </span>
                    ) : localizedDescription ? (
                      <span className="text-[11px] text-zinc-300/90 bg-zinc-950/60 border border-zinc-800/80 rounded px-2 py-1.5 leading-snug line-clamp-4 whitespace-pre-line">
                        {localizedDescription}
                      </span>
                    ) : null
                  ) : (
                    w.intervalDescription ? (
                      <span className="text-[10px] font-mono text-zinc-400/85 leading-tight line-clamp-1">{w.intervalDescription}</span>
                    ) : isNonCycling && localizedDescription ? (
                      <span className="text-[10px] text-zinc-400/90 leading-snug line-clamp-2 whitespace-pre-line">{localizedDescription}</span>
                    ) : null
                  )}
                  {w.category && w.difficulty_score && !isNonCycling ? (
                    <div className="flex items-center gap-1.5 mt-0.5">
                      <span className="bg-zinc-950 text-zinc-300 text-[9px] font-mono font-bold px-1.5 py-0.5 rounded border border-zinc-800">{tCat(w.category)}</span>
                      <span className="text-volt-400 font-mono telemetry-num text-[10px] font-bold">LVL {w.difficulty_score.toFixed(1)}</span>
                    </div>
                  ) : isNonCycling ? (
                    <div className="flex items-center gap-1.5 mt-0.5">
                      <span className={`text-[9px] font-mono font-bold px-1.5 py-0.5 rounded border uppercase ${getSportBadgeStyle(sportKind)}`}>
                        {getSportLabel(sportKind, lang)}
                      </span>
                    </div>
                  ) : null}
                </div>
                {/* Graph */}
                {!isNonCycling && (
                  <WorkoutGraph
                    workoutDoc={w.workout_doc || w.steps}
                    isCompleted={w.isCompleted || w.status === 'completed'}
                    expanded={isExpandedCard}
                  />
                )}
              </>
            )}
          </div>
          );
        })()}
      </div>
    </div>
  );
});
// ============================================================
// CalendarDay
// ============================================================
function formatLocalDateIso(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function getMondayDateObj(dateInput) {
  let d;
  if (typeof dateInput === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateInput)) {
    const [y, m, day] = dateInput.split('-').map(Number);
    d = new Date(y, m - 1, day);
  } else {
    d = new Date(dateInput);
  }
  d.setHours(0, 0, 0, 0);
  const dow = d.getDay();
  const diff = dow === 0 ? -6 : 1 - dow;
  d.setDate(d.getDate() + diff);
  d.setHours(0, 0, 0, 0);
  return d;
}

const CalendarDay = React.memo(function CalendarDay({ dObj, dWorks, dPlans = [], onPlanMarkerClick, isTdy, dWell, isDesktop, todayStr, activeId, onSelectWorkout, handleUnpair, handlePair, handleDeleteLocalActivity, handleDeleteCompletedActivity, onEditWorkout, onViewActivity, compact, showMonthSplitBg = false, expanded = false, dense = false, onAddWorkoutClick }) {
  const { isEn, tr } = useI18n();
  const { isOver, setNodeRef } = useDroppable({ id: dObj.dateStr });
  const monthShortUpper = isEn ? MONTH_SHORT_UPPER_EN : MONTH_SHORT_UPPER_HR;

  if (!isDesktop) {
    const dayNames = isEn ? DAY_SHORT_UPPER_EN : DAY_SHORT_UPPER_HR;
    const dayOfWeek = dayNames[(new Date(dObj.dateStr).getDay() + 6) % 7];
    return (
      <div
        data-mobile-date={dObj.dateStr}
        className={`p-4 flex flex-col cursor-pointer bg-zinc-900/80 ${isTdy ? 'border-l-2 border-l-volt-400 bg-volt-400/[0.03]' : ''}`}
        onClick={(e) => {
          if (e.target.closest('.workout-card-element, .plan-marker-element')) return;
          if (onAddWorkoutClick) {
            onAddWorkoutClick(dObj.dateStr);
          }
        }}
      >
        <div className="flex justify-between items-center mb-3">
          <div className="flex items-center gap-2">
            {dObj.day === 1 && typeof dObj.month === 'number' ? (
              <span className="bg-volt-400/15 text-volt-300 border border-volt-400/35 px-1.5 py-0.5 rounded font-mono text-[10px] font-bold uppercase tracking-wider">
                {isEn ? `${monthShortUpper[dObj.month]} 1` : `1. ${monthShortUpper[dObj.month]}`}{dObj.month === 0 ? ` '${String(dObj.year).slice(-2)}` : ''}
              </span>
            ) : (
              <span className={`text-sm font-mono telemetry-num font-bold ${isTdy ? 'text-volt-400' : 'text-zinc-200'}`}>{dObj.day}{isEn ? '' : '.'}</span>
            )}
            <span className="text-xs font-mono font-bold text-zinc-500 uppercase tracking-wider">{dayOfWeek}</span>
            {isTdy && <span className="text-[9px] font-mono font-bold uppercase tracking-widest px-1.5 py-0.5 rounded bg-volt-400/15 text-volt-400 border border-volt-400/30">{tr('DANAS', 'TODAY')}</span>}
          </div>
          {dWell && (
            <div className="flex gap-2.5 text-[11px] font-mono telemetry-num font-bold text-zinc-400 bg-zinc-950 px-2.5 py-1 rounded-lg border border-zinc-800">
              {dWell.restingHR && <span className="flex items-center text-rose-400"><Heart className="w-3 h-3 mr-1" fill="currentColor" />{dWell.restingHR}</span>}
              {dWell.hrv && <span className="flex items-center text-sky-400" title="HRV"><Activity className="w-3 h-3 mr-1" />{Math.round(dWell.hrv)}ms</span>}
              {dWell.sleep && <span className="flex items-center text-indigo-400"><Moon className="w-3 h-3 mr-1" fill="currentColor" />{dWell.sleep}</span>}
            </div>
          )}
        </div>
        <div className="flex flex-col gap-2">
          {dPlans.map(plan => (
            <button
              key={plan.id}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onPlanMarkerClick?.(plan);
              }}
              className="plan-marker-element w-full text-left rounded-lg px-3 py-2 bg-volt-400/12 hover:bg-volt-400/20 border border-volt-400/45 transition-all flex items-center justify-between gap-2"
            >
              <div className="min-w-0 flex items-center gap-2">
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-volt-400 text-zinc-950 text-[9px] font-mono font-black uppercase tracking-wider shrink-0">
                  <Layers className="w-2.5 h-2.5" />
                  PLAN
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-volt-200 truncate">{plan.title}</div>
                  <div className="text-[10px] text-zinc-400 truncate">
                    {plan.methodology || tr('Početak AI plana', 'AI Plan Start')} • {plan.totalWorkouts} {tr('treninga', plan.totalWorkouts === 1 ? 'workout' : 'workouts')}
                  </div>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-volt-400 shrink-0" />
            </button>
          ))}
          {dWorks.length > 0 ? dWorks.map(w => (
            <WorkoutCard key={w.id} w={w} isDesktop={false} isDragging={false} onSelectWorkout={onSelectWorkout} handleUnpair={handleUnpair} handlePair={handlePair} handleDeleteLocalActivity={handleDeleteLocalActivity} handleDeleteCompletedActivity={handleDeleteCompletedActivity} onEditWorkout={onEditWorkout} onViewActivity={onViewActivity} />
          )) : (
            <div className="text-[11px] font-mono text-zinc-500 px-2.5 py-1.5 bg-zinc-950/60 rounded border border-zinc-800/80 border-dashed mr-auto uppercase tracking-wider">{tr('Dan odmora · + Dodaj', 'Rest day · + Add')}</div>
          )}
        </div>
      </div>
    );
  }

  const isExpandedDay = expanded && !compact;
  const isDenseDay = dense && !compact && !isExpandedDay;

  return (
    <div
      ref={setNodeRef}
      className={`flex flex-col group relative min-h-0 overflow-hidden transition-all duration-150 cursor-pointer hover:bg-zinc-900/90
        ${compact || isDenseDay ? 'p-1.5' : (isExpandedDay ? 'p-3.5' : 'p-2.5')}
        ${showMonthSplitBg ? (dObj.month % 2 === 0 ? 'bg-zinc-950/75' : 'bg-zinc-950/95') : (dObj.isCurrentMonth ? 'bg-zinc-950/75' : 'bg-zinc-950')}
        ${isTdy ? 'border-t-2 border-t-volt-400 bg-volt-400/[0.025]' : ''}
        ${isOver ? 'bg-volt-400/10 ring-1 ring-volt-400/60 ring-inset' : ''}
      `}
      onClick={(e) => {
        if (e.target.closest('.workout-card-element, .plan-marker-element')) return;
        if (onAddWorkoutClick) {
          onAddWorkoutClick(dObj.dateStr);
        }
      }}
    >
      <div className={`flex justify-between items-center gap-1 flex-wrap shrink-0 ${compact || isDenseDay ? 'mb-1' : (isExpandedDay ? 'mb-3.5 pb-2 border-b border-zinc-800/60' : 'mb-2.5')}`}>
        <div className="flex items-center gap-1.5">
          {dObj.day === 1 && typeof dObj.month === 'number' ? (
            <span className={`bg-volt-400/15 text-volt-300 border border-volt-400/35 px-1.5 py-0.5 rounded font-mono ${isExpandedDay ? 'text-[11px]' : 'text-[10px]'} font-bold uppercase tracking-wider`}>
              {isEn ? `${monthShortUpper[dObj.month]} 1` : `1. ${monthShortUpper[dObj.month]}`}{dObj.month === 0 ? ` '${String(dObj.year).slice(-2)}` : ''}
            </span>
          ) : (
            <>
              <span className={`font-mono telemetry-num font-bold ${isExpandedDay ? 'text-sm sm:text-base' : 'text-xs'} ${isTdy ? 'text-volt-400' : (showMonthSplitBg || dObj.isCurrentMonth ? 'text-zinc-200' : 'text-zinc-600')}`}>
                {dObj.day}{isExpandedDay && !isEn ? '.' : ''}
              </span>
              {isExpandedDay && typeof dObj.month === 'number' && (
                <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-zinc-500">
                  {monthShortUpper[dObj.month]}
                </span>
              )}
            </>
          )}
          {isTdy && !compact && (
            <span className="text-[8px] font-mono font-bold uppercase tracking-widest px-1.5 py-0.5 rounded bg-volt-400/15 text-volt-400 border border-volt-400/30">
              {tr('DANAS', 'TODAY')}
            </span>
          )}
        </div>
        {!compact && isExpandedDay && dWell && (
          <div className="flex flex-wrap gap-1.5 text-[11px] font-mono telemetry-num font-bold text-zinc-400">
            {dWell.restingHR && <span className="flex items-center text-rose-400/90 bg-zinc-900/90 border border-zinc-800/80 px-1.5 py-0.5 rounded"><Heart className="w-3 h-3 mr-1" fill="currentColor" />{dWell.restingHR}</span>}
            {dWell.hrv && <span className="flex items-center text-sky-400/90 bg-zinc-900/90 border border-zinc-800/80 px-1.5 py-0.5 rounded" title="HRV"><Activity className="w-3 h-3 mr-1" />{Math.round(dWell.hrv)}</span>}
            {dWell.sleep && <span className="flex items-center text-indigo-400/90 bg-zinc-900/90 border border-zinc-800/80 px-1.5 py-0.5 rounded"><Moon className="w-3 h-3 mr-1" fill="currentColor" />{dWell.sleep}</span>}
          </div>
        )}
        {!compact && !isExpandedDay && dWell && (
          <div className="flex gap-1.5 text-[10px] font-mono telemetry-num font-bold text-zinc-500">
            {dWell.restingHR && <span className="flex items-center text-rose-400/85"><Heart className="w-2.5 h-2.5 mr-0.5" fill="currentColor" />{dWell.restingHR}</span>}
            {dWell.hrv && <span className="flex items-center text-sky-400/85" title="HRV"><Activity className="w-2.5 h-2.5 mr-0.5" />{Math.round(dWell.hrv)}</span>}
            {dWell.sleep && <span className="flex items-center text-indigo-400/85"><Moon className="w-2.5 h-2.5 mr-0.5" fill="currentColor" />{dWell.sleep}</span>}
          </div>
        )}
        {compact && dWell && (
          <div className="flex gap-1 text-[9px] font-mono telemetry-num font-bold text-zinc-600">
            {dWell.restingHR && <span className="flex items-center text-rose-500/60"><Heart className="w-2.5 h-2.5" fill="currentColor" />{dWell.restingHR}</span>}
            {dWell.hrv && <span className="flex items-center text-sky-400/60" title="HRV"><Activity className="w-2.5 h-2.5" />{Math.round(dWell.hrv)}</span>}
          </div>
        )}
      </div>
      <div className={`flex-1 min-h-0 overflow-y-auto pr-0.5 custom-scrollbar ${compact || isDenseDay ? 'space-y-1' : (isExpandedDay ? 'space-y-2.5' : 'space-y-2')}`}>
        {dPlans.map(plan => (
          <button
            key={plan.id}
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onPlanMarkerClick?.(plan);
            }}
            title={tr(
              'AI Plan: {title} — klikni za opcije (Analiziraj, Izmijeni, Obriši)',
              'AI Plan: {title} — click for options (Analyze, Edit, Delete)',
              { title: plan.title }
            )}
            className={`plan-marker-element w-full text-left rounded-lg overflow-hidden border border-volt-400/50 bg-volt-400/12 hover:bg-volt-400/20 hover:border-volt-400 transition-all cursor-pointer ${
              compact ? 'px-1.5 py-1' : (isExpandedDay ? 'p-2.5' : (isDenseDay ? 'px-2 py-1' : 'p-2'))
            }`}
          >
            <div className="flex items-center justify-between gap-1">
              <span className="inline-flex items-center gap-1 text-[9px] font-mono font-black uppercase tracking-wider text-zinc-950 bg-volt-400 px-1.5 py-0.5 rounded">
                <Layers className="w-2.5 h-2.5" />
                AI PLAN
              </span>
              {!compact && plan.totalWorkouts > 0 && (
                <span className="text-[9px] font-mono font-bold text-volt-300">
                  {plan.completedCount}/{plan.totalWorkouts}
                </span>
              )}
            </div>
            <div className={`${isExpandedDay ? 'text-xs' : 'text-[11px]'} font-bold text-zinc-100 truncate mt-1 leading-tight`}>
              {plan.title}
            </div>
            {!compact && !isDenseDay && (
              <div className="text-[9px] font-mono text-zinc-400 truncate mt-0.5">
                {plan.methodology ? plan.methodology : tr('Početak plana', 'Plan start')} • {tr('opcije', 'options')}
              </div>
            )}
          </button>
        ))}
        {dWorks.map(w => (
          <WorkoutCard
            key={w.id}
            w={w}
            isDesktop={true}
            isDragging={activeId === w.id}
            isCurrentMonth={dObj.isCurrentMonth}
            onSelectWorkout={compact ? null : onSelectWorkout}
            handleUnpair={compact ? null : handleUnpair}
            handlePair={compact ? null : handlePair}
            handleDeleteLocalActivity={compact ? null : handleDeleteLocalActivity}
            handleDeleteCompletedActivity={compact ? null : handleDeleteCompletedActivity}
            onEditWorkout={compact ? null : onEditWorkout}
            onViewActivity={onViewActivity}
            compact={compact}
            expanded={isExpandedDay}
            dense={isDenseDay}
          />
        ))}
        {isExpandedDay && dWorks.length === 0 && dPlans.length === 0 && (
          <div className="h-full min-h-[140px] flex items-center justify-center rounded-lg border border-dashed border-zinc-800/70 group-hover:border-zinc-700 text-zinc-600 group-hover:text-zinc-400 transition-colors px-3 py-6 text-center">
            <span className="text-[11px] font-mono uppercase tracking-wider">{tr('Dan odmora · + Dodaj trening', 'Rest day · + Add workout')}</span>
          </div>
        )}
      </div>
    </div>
  );
});

// ============================================================
// DragOverlay Preview
// ============================================================
function DragOverlayCard({ workout, activeWidth }) {
  if (!workout) return null;
  const sportKind = getWorkoutSportKind(workout);
  const isNonCycling = sportKind !== 'ride' && sportKind !== 'race';

  return (
    <div
      style={{ width: activeWidth ? `${activeWidth}px` : '200px' }}
      className="rounded-lg overflow-hidden border border-volt-400 bg-zinc-900/95 shadow-volt-glow pointer-events-none cursor-grabbing scale-105 opacity-95 transition-transform flex flex-col"
    >
      <div className={`h-[2px] w-full ${getTopCol(workout.statusColor)}`} />
      <div className="p-2.5 flex flex-col gap-1">
        <div className="flex items-center gap-1.5 text-zinc-400 text-[10px] font-mono telemetry-num font-bold uppercase tracking-wide">
          {renderSportIcon(sportKind, `w-3 h-3 ${sportKind === 'strength' ? 'text-violet-400' : ''}`)}
          <span>{workout.duration > 0 ? formatDur(workout.duration) : (isNonCycling ? '-' : formatDur(workout.duration))}</span>
        </div>
        <span className="font-bold text-xs text-zinc-100 line-clamp-1 leading-tight">{workout.title}</span>
        <div className="flex items-baseline gap-1 bg-zinc-950 rounded px-1.5 py-0.5 border border-zinc-800 w-fit mt-1 font-mono telemetry-num">
          <span className="text-[9px] text-zinc-500 font-bold uppercase tracking-wider">TSS</span>
          <span className="text-xs font-bold text-volt-400">{workout.tss > 0 ? workout.tss : (workout.plannedTss > 0 ? workout.plannedTss : '-')}</span>
        </div>
        {!isNonCycling && (
          <WorkoutGraph
            workoutDoc={workout.workout_doc || workout.steps}
            isCompleted={workout.isCompleted || workout.status === 'completed'}
          />
        )}
      </div>
    </div>
  );
}

// ============================================================
// CalendarWeekRow (Memoized 7-day + Summary week row)
// ============================================================
const CalendarWeekRow = React.memo(function CalendarWeekRow({
  days,
  isActive,
  isContinuous,
  isSingleWeek = false,
  todayStr,
  workoutsByDate,
  planMarkersByDate,
  wellnessData,
  activeId,
  onPlanMarkerClick,
  onSelectWorkout,
  handleUnpair,
  handlePair,
  handleDeleteLocalActivity,
  handleDeleteCompletedActivity,
  onViewActivity,
  onEditWorkout,
  onAddWorkoutClick,
}) {
  const { isEn, tr } = useI18n();
  let aT_cycle = 0; let pT_cycle = 0; let aD = 0; let pD = 0;
  let aT_other = 0; let pT_other = 0; let aD_other = 0; let pD_other = 0;

  const dayWorkouts = days.map((dObj) => {
    const dWorks = workoutsByDate[dObj.dateStr] || [];
    dWorks.forEach(w => {
      const actTssVal = Math.max(0, Math.round(Number(w.tss) || 0));
      const planTssVal = Math.max(0, Math.round(Number(w.plannedTss ?? w.tss) || 0));
      const actDurVal = Math.max(0, Math.round(Number(w.duration) || 0));
      const planDurVal = Math.max(0, Math.round(Number(w.plannedDuration ?? w.duration) || 0));

      if (w.isCompleted) {
        if (w.category !== 'OTHER') {
          aT_cycle += actTssVal;
          aD += actDurVal;
          if (w.plannedTss != null && Number(w.plannedTss) > 0) {
            pT_cycle += Math.round(Number(w.plannedTss));
          }
          if (w.plannedDuration != null && Number(w.plannedDuration) > 0) {
            pD += Math.round(Number(w.plannedDuration));
          }
        } else {
          aT_other += actTssVal;
          aD_other += actDurVal;
          if (w.plannedTss != null && Number(w.plannedTss) > 0) {
            pT_other += Math.round(Number(w.plannedTss));
          }
          if (w.plannedDuration != null && Number(w.plannedDuration) > 0) {
            pD_other += Math.round(Number(w.plannedDuration));
          }
        }
      } else {
        if (w.category !== 'OTHER') {
          pT_cycle += planTssVal;
          pD += planDurVal;
        } else {
          pT_other += planTssVal;
          pD_other += planDurVal;
        }
      }
    });
    return dWorks;
  });

  // Week label: date range
  const wStart = days[0];
  const wEnd = days[6];
  const mn = isEn ? MONTH_SHORT_EN : MONTH_SHORT_HR;
  const weekRangeLabel = wStart.month === wEnd.month
    ? (isEn ? `${mn[wStart.month]} ${wStart.day}–${wEnd.day}` : `${wStart.day}–${wEnd.day} ${mn[wStart.month]}`)
    : (isEn ? `${mn[wStart.month]} ${wStart.day} – ${mn[wEnd.month]} ${wEnd.day}` : `${wStart.day} ${mn[wStart.month]} – ${wEnd.day} ${mn[wEnd.month]}`);

  const weekStartStr = wStart.dateStr;
  const weekEndStr = wEnd.dateStr;
  const hasFirstOfMonth = days.some((d) => d.day === 1);
  const isPastWeek = weekEndStr < todayStr;
  const isFutureWeek = weekStartStr > todayStr;
  const isCurrentCalendarWeek = !isPastWeek && !isFutureWeek;

  // CTL/ATL/TSB — Projekcija na kraju tjedna (nedjelja)
  let endCtl = null, endAtl = null, endTsb = null;
  for (let di = 6; di >= 0; di--) {
    const wd = wellnessData?.[days[di].dateStr];
    if (wd && wd.ctl != null) {
      endCtl = Math.round(Number(wd.ctl));
      endAtl = Math.round(Number(wd.atl));
      endTsb = endCtl - endAtl;
      break;
    }
  }

  // CTL/ATL/TSB — Trenutno stanje (do današnjeg dana)
  let currentCtl = null, currentAtl = null, currentTsb = null;
  if (!isFutureWeek) {
    for (let di = 6; di >= 0; di--) {
      if (days[di].dateStr <= todayStr) {
        const wd = wellnessData?.[days[di].dateStr];
        if (wd && (wd.actualCtl != null || wd.ctl != null)) {
          const cRaw = isPastWeek ? wd.ctl : (wd.actualCtl ?? wd.ctl);
          const aRaw = isPastWeek ? wd.atl : (wd.actualAtl ?? wd.atl);
          currentCtl = Math.round(Number(cRaw));
          currentAtl = Math.round(Number(aRaw));
          currentTsb = currentCtl - currentAtl;
          break;
        }
      }
    }
  }

  const todayWell = wellnessData?.[todayStr];
  const showWeekProjection = isCurrentCalendarWeek && (weekEndStr > todayStr || Boolean(todayWell?.hasUncompletedToday));

  // Prikaz: za tekući tjedan u tijeku uvijek prikaži "trenutno (projekcija u ned)", za budući "(projekcija)", za prošli "konačno"
  const renderMetric = (curr, plan) => {
    if (curr != null && plan != null && (showWeekProjection || curr !== plan)) {
      return `${curr} (${plan})`;
    }
    if (curr != null) return `${curr}`;
    if (plan != null) return `(${plan})`;
    return null;
  };

  const displayCtl = renderMetric(currentCtl, endCtl);
  const displayAtl = renderMetric(currentAtl, endAtl);

  const formatSigned = (v) => (v > 0 ? `+${v}` : `${v}`);
  const displayTsb = () => {
    if (currentTsb != null && endTsb != null && (showWeekProjection || currentTsb !== endTsb)) {
      return `${formatSigned(currentTsb)} (${formatSigned(endTsb)})`;
    }
    if (currentTsb != null) return formatSigned(currentTsb);
    if (endTsb != null) return `(${formatSigned(endTsb)})`;
    return null;
  };
  const renderedTsb = displayTsb();
  const colorTsbVal = currentTsb != null ? currentTsb : endTsb;

  // Ramp Rate — CTL na kraju prošlog tjedna (nedjelja prije ovog ponedjeljka) u odnosu na trenutni / projicirani nedjeljni CTL
  let prevWeekCtl = null;
  const mondayDate = new Date(days[0].year, days[0].month, days[0].day);
  for (let di = 6; di >= 0; di--) {
    const prevDate = new Date(mondayDate);
    prevDate.setDate(prevDate.getDate() - 7 + di);
    const prevDateStr = formatLocalDateIso(prevDate);
    const pwd = wellnessData?.[prevDateStr];
    if (pwd && pwd.ctl != null) {
      prevWeekCtl = Math.round(Number(pwd.ctl));
      break;
    }
  }

  const currentRamp = currentCtl != null && prevWeekCtl != null ? currentCtl - prevWeekCtl : null;
  const endRamp = endCtl != null && prevWeekCtl != null ? endCtl - prevWeekCtl : null;

  const displayRamp = () => {
    if (currentRamp != null && endRamp != null && (showWeekProjection || currentRamp !== endRamp)) {
      return `${formatSigned(currentRamp)} (${formatSigned(endRamp)})`;
    }
    if (currentRamp != null) return formatSigned(currentRamp);
    if (endRamp != null) return `(${formatSigned(endRamp)})`;
    return null;
  };
  const renderedRamp = displayRamp();
  const colorRampVal = endRamp != null && isFutureWeek ? endRamp : (currentRamp != null ? currentRamp : endRamp);

  const getTsbColor = (tsb) => {
    if (tsb == null) return 'text-zinc-600';
    if (tsb > 25) return 'text-amber-400';
    if (tsb >= 5) return 'text-emerald-400';
    if (tsb >= -10) return 'text-zinc-400';
    return 'text-rose-400';
  };
  const getRampColor = (rr) => {
    if (rr == null) return 'text-zinc-600';
    if (rr > 8) return 'text-orange-400';
    if (rr >= 3) return 'text-emerald-400';
    if (rr >= 0) return 'text-zinc-400';
    if (rr >= -5) return 'text-sky-400';
    return 'text-rose-400';
  };

  const hasCycle = aT_cycle > 0 || pT_cycle > 0 || aD > 0 || pD > 0;
  const mainActualDur = hasCycle ? aD : aD_other;
  const mainPlannedDur = hasCycle ? pD : pD_other;
  const mainActualTss = hasCycle ? aT_cycle : aT_other;
  const mainPlannedTss = hasCycle ? pT_cycle : pT_other;

  const durPctRaw = mainPlannedDur > 0 ? Math.round((mainActualDur / mainPlannedDur) * 100) : (mainActualDur > 0 ? 100 : 0);
  const durBarPct = Math.min(100, durPctRaw);
  const tssPctRaw = mainPlannedTss > 0 ? Math.round((mainActualTss / mainPlannedTss) * 100) : (mainActualTss > 0 ? 100 : 0);
  const tssBarPct = Math.min(100, tssPctRaw);

  const pmcHeaderLabel = showWeekProjection
    ? tr('PMC · DANAS (NED)', 'PMC · TODAY (SUN)')
    : isFutureWeek
    ? tr('PMC · PROJEKCIJA', 'PMC · PROJECTED')
    : tr('PMC FORMA', 'PMC FORM');

  const isThreeWeekMode = !isContinuous && !isSingleWeek;
  const emphasizeSummary = isContinuous ? isCurrentCalendarWeek : isActive;
  const readableSummary = isContinuous || isActive;

  return (
    <div
      data-week-monday={weekStartStr}
      data-has-month-start={hasFirstOfMonth ? 'true' : undefined}
      className={`grid grid-cols-8 gap-[1px] transition-all
        ${hasFirstOfMonth && isContinuous ? 'border-t-2 border-t-zinc-700/90' : ''}
        ${isContinuous
          ? `shrink-0 min-h-[146px] opacity-100 ${isCurrentCalendarWeek ? 'ring-1 ring-inset ring-volt-400/45 bg-volt-400/[0.015]' : ''}`
          : (isSingleWeek
              ? 'flex-1 min-h-[420px] ring-1 ring-inset ring-volt-400/35'
              : (isActive
                  ? 'flex-[1.15] min-h-0 overflow-hidden ring-1 ring-inset ring-volt-400/35'
                  : 'flex-1 min-h-0 overflow-hidden opacity-75 hover:opacity-95'))
        }`}
    >
      {days.map((dObj, di) => (
        <CalendarDay
          key={dObj.dateStr}
          dObj={dObj}
          dWorks={dayWorkouts[di]}
          dPlans={planMarkersByDate[dObj.dateStr]}
          onPlanMarkerClick={onPlanMarkerClick}
          isTdy={dObj.dateStr === todayStr}
          dWell={wellnessData?.[dObj.dateStr]}
          isDesktop={true}
          todayStr={todayStr}
          activeId={activeId}
          onSelectWorkout={onSelectWorkout}
          handleUnpair={handleUnpair}
          handlePair={handlePair}
          handleDeleteLocalActivity={handleDeleteLocalActivity}
          handleDeleteCompletedActivity={handleDeleteCompletedActivity}
          onEditWorkout={onEditWorkout}
          onViewActivity={onViewActivity}
          onAddWorkoutClick={onAddWorkoutClick}
          compact={false}
          showMonthSplitBg={isContinuous}
          expanded={isSingleWeek}
          dense={isThreeWeekMode}
        />
      ))}

      {/* Week summary column */}
      <div className={`${isSingleWeek ? 'p-4' : (isThreeWeekMode ? 'p-2' : 'p-3')} min-h-0 overflow-y-auto custom-scrollbar flex flex-col justify-start border-l border-zinc-800 text-right font-mono telemetry-num
        ${emphasizeSummary ? 'bg-zinc-900/90' : (isContinuous ? 'bg-zinc-900/60' : 'bg-zinc-950/90')}`}
      >
        <div className={isThreeWeekMode ? 'mb-1' : 'mb-2.5'}>
          {(isContinuous || isSingleWeek) && isCurrentCalendarWeek && (
            <div className="mb-1 flex justify-end">
              <span className="text-[8px] font-mono font-bold uppercase tracking-widest px-1.5 py-0.5 rounded bg-volt-400/15 text-volt-400 border border-volt-400/30">
                {tr('OVAJ TJEDAN', 'THIS WEEK')}
              </span>
            </div>
          )}
          <p className={`${isSingleWeek ? 'text-xs' : (isThreeWeekMode ? 'text-[9px]' : 'text-[10px]')} font-bold uppercase tracking-wider ${emphasizeSummary ? 'text-volt-400' : (readableSummary ? 'text-zinc-300' : 'text-zinc-500')}`}>
            {weekRangeLabel}
          </p>
        </div>
        <div className={`${isSingleWeek ? 'space-y-3.5' : (isThreeWeekMode ? 'space-y-1.5' : 'space-y-2.5')} w-full`}>
          <div>
            <div className={`flex items-center justify-between text-[9px] font-bold uppercase tracking-wider ${isThreeWeekMode ? '' : 'mb-0.5'}`}>
              <span className={readableSummary ? 'text-zinc-400' : 'text-zinc-600'}>{tr('VRIJEME', 'TIME')}</span>
              {mainPlannedDur > 0 && <span className={durPctRaw >= 90 ? 'text-volt-400' : 'text-zinc-500'}>{durPctRaw}%</span>}
            </div>
            <div className={`flex items-center justify-end gap-1 ${isThreeWeekMode ? 'text-[10px]' : 'text-[11px]'}`} title={tr('Odrađeno / Planirano vrijeme', 'Completed / Planned time')}>
              <Clock className={`w-3 h-3 mr-auto ${emphasizeSummary ? 'text-volt-400' : (readableSummary ? 'text-zinc-400' : 'text-zinc-600')}`} />
              <span className={`font-bold ${readableSummary ? 'text-zinc-100' : 'text-zinc-400'}`}>{formatDur(mainActualDur)}</span>
              <span className="text-zinc-700">/</span>
              <span className="text-zinc-500">{formatDur(mainPlannedDur)}</span>
            </div>
            <div className={`${isSingleWeek ? 'h-1.5' : 'h-1'} w-full bg-zinc-950 border border-zinc-800/80 rounded-full overflow-hidden ${isThreeWeekMode ? 'mt-0.5' : 'mt-1'}`}>
              <div
                className={`h-full transition-all duration-500 ${emphasizeSummary ? 'bg-volt-400' : (isContinuous ? 'bg-volt-400/60' : 'bg-zinc-500')}`}
                style={{ width: `${durBarPct}%` }}
              />
            </div>
          </div>

          <div className={`${isThreeWeekMode ? 'pt-1' : 'pt-2'} border-t ${readableSummary ? 'border-zinc-800' : 'border-zinc-800/60'}`}>
            <div className={`flex items-center justify-between text-[9px] font-bold uppercase tracking-wider ${isThreeWeekMode ? '' : 'mb-0.5'}`}>
              <span className={readableSummary ? 'text-zinc-400' : 'text-zinc-600'}>TSS LOAD</span>
              {mainPlannedTss > 0 && <span className={tssPctRaw >= 90 ? 'text-volt-400' : 'text-zinc-500'}>{tssPctRaw}%</span>}
            </div>
            <div className={`flex items-center justify-end gap-1 ${isThreeWeekMode ? 'text-[10px]' : 'text-[11px]'}`} title={tr('Odrađeni TSS / Planirani TSS', 'Completed TSS / Planned TSS')}>
              {hasCycle ? (
                <Bike className={`w-3 h-3 mr-auto ${readableSummary ? 'text-zinc-400' : 'text-zinc-600'}`} />
              ) : (
                <Activity className={`w-3 h-3 mr-auto ${readableSummary ? 'text-zinc-400' : 'text-zinc-600'}`} />
              )}
              <span className={`font-bold ${readableSummary ? 'text-zinc-100' : 'text-zinc-400'}`}>{mainActualTss}</span>
              <span className="text-zinc-700">/</span>
              <span className="text-zinc-500">{mainPlannedTss}</span>
            </div>
            <div className={`${isSingleWeek ? 'h-1.5' : 'h-1'} w-full bg-zinc-950 border border-zinc-800/80 rounded-full overflow-hidden ${isThreeWeekMode ? 'mt-0.5' : 'mt-1'}`}>
              <div
                className={`h-full transition-all duration-500 ${emphasizeSummary ? 'bg-volt-400' : (isContinuous ? 'bg-volt-400/60' : 'bg-zinc-500')}`}
                style={{ width: `${tssBarPct}%` }}
              />
            </div>
            {hasCycle && (aT_other > 0 || pT_other > 0) && (
              <div className={`flex items-center justify-end gap-1 ${isThreeWeekMode ? 'text-[9px] mt-0.5' : 'text-[10px] mt-1'}`} title={tr('Ostali sportovi TSS (ulazi u PMC projekciju)', 'Other sports TSS (included in PMC projection)')}>
                <Activity className="w-2.5 h-2.5 mr-auto text-zinc-500" />
                <span className="font-bold text-zinc-300">{aT_other}</span>
                <span className="text-zinc-700">/</span>
                <span className="text-zinc-500">{pT_other}</span>
              </div>
            )}
          </div>

          {/* CTL / ATL / TSB blok s projekcijom u zagradama */}
          {(displayCtl != null || displayAtl != null) && (
            <div
              className={`${isThreeWeekMode ? 'pt-1' : 'pt-2'} border-t ${readableSummary ? 'border-zinc-800' : 'border-zinc-800/60'}`}
              title={showWeekProjection
                ? tr(
                    'Prvi broj = trenutno stanje danas · (u zagradi) = projekcija na kraju tjedna u nedjelju prema planu',
                    'First number = current status today · (in parentheses) = projected end-of-week Sunday based on plan'
                  )
                : tr('Projekcija / stanje kondicije na kraju tjedna', 'Projected / actual fitness status at end of week')}
            >
              <p className={`text-[9px] font-bold uppercase tracking-widest ${isThreeWeekMode ? 'mb-0.5' : 'mb-1'} ${emphasizeSummary ? 'text-sky-400' : (isContinuous ? 'text-sky-400/75' : 'text-zinc-600')}`}>
                {pmcHeaderLabel}
              </p>
              <div className={isThreeWeekMode ? 'grid grid-cols-2 gap-x-1.5 gap-y-0.5 text-[10px]' : 'flex flex-col gap-0.5 items-end text-[11px]'}>
                {displayCtl != null && (
                  <div className="flex items-center justify-between w-full gap-1">
                    <span className={`text-zinc-500 ${isThreeWeekMode ? 'text-[9px]' : 'text-[10px]'} font-bold`}>CTL</span>
                    <span className={`font-bold whitespace-nowrap ${readableSummary ? 'text-sky-400' : 'text-zinc-400'}`}>{displayCtl}</span>
                  </div>
                )}
                {displayAtl != null && (
                  <div className="flex items-center justify-between w-full gap-1">
                    <span className={`text-zinc-500 ${isThreeWeekMode ? 'text-[9px]' : 'text-[10px]'} font-bold`}>ATL</span>
                    <span className={`font-bold whitespace-nowrap ${readableSummary ? 'text-purple-400' : 'text-zinc-400'}`}>{displayAtl}</span>
                  </div>
                )}
                {renderedTsb != null && (
                  <div className={`flex items-center justify-between w-full gap-1 ${isThreeWeekMode ? 'px-1 py-0.5' : 'mt-0.5 px-1.5 py-0.5'} rounded bg-zinc-950 border border-zinc-800/80`}>
                    <span className={`text-zinc-500 ${isThreeWeekMode ? 'text-[9px]' : 'text-[10px]'} font-bold`}>TSB</span>
                    <span className={`font-bold whitespace-nowrap ${getTsbColor(colorTsbVal)}`}>
                      {renderedTsb}
                    </span>
                  </div>
                )}
                {renderedRamp != null && (
                  <div className={`flex items-center justify-between w-full gap-1 ${isThreeWeekMode ? 'px-1 py-0.5' : 'mt-0.5 px-1.5 py-0.5'} rounded bg-zinc-950 border border-zinc-800/80`} title={tr('Ramp Rate: tjedna promjena CTL-a (optimalno +3 do +8)', 'Ramp Rate: weekly CTL change (optimal +3 to +8)')}>
                    <span className={`text-zinc-500 ${isThreeWeekMode ? 'text-[9px]' : 'text-[10px]'} font-bold`}>RR</span>
                    <span className={`font-bold whitespace-nowrap ${getRampColor(colorRampVal)}`}>
                      {renderedRamp}
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
});

// ============================================================
// CalendarTab
// ============================================================
export default function CalendarTab({ currentDate, setCurrentDate, workouts, wellnessData, handleUnpair, handlePair, handleDeleteLocalActivity, handleDeleteCompletedActivity, handleRescheduleWorkout, handleUpdateWorkout, handleCreateWorkout, onSelectWorkout, profile, intervalsId, intervalsKey, userId, intervalsConnected = false, stravaConnection = null, onUpdateStravaConnection = null, planRegistry = [], onDeletePlanBlock, onDeletePlanBlocks, onOpenAIPlanner, onAnalyzePlanInCoach }) {
  const { isEn, tr } = useI18n();
  const cy = currentDate.getFullYear();
  const cm = currentDate.getMonth();
  const [activeId, setActiveId] = useState(null);
  const [activeWorkout, setActiveWorkout] = useState(null);
  const [activeWidth, setActiveWidth] = useState(0);
  const [editingWorkout, setEditingWorkout] = useState(null);
  const [viewingActivity, setViewingActivity] = useState(null);
  const [viewingRace, setViewingRace] = useState(null);
  const [viewingPlanMarker, setViewingPlanMarker] = useState(null);
  const [planActionConfirmMode, setPlanActionConfirmMode] = useState(null); // null | 'block' | 'plan'
  const [planActionProgress, setPlanActionProgress] = useState(null);
  const [planActionError, setPlanActionError] = useState(null);
  const [selectedDateForNew, setSelectedDateForNew] = useState(null);
  const [newModalMode, setNewModalMode] = useState('menu'); // 'menu' | 'race'
  const [raceTitle, setRaceTitle] = useState('');
  const [raceCategory, setRaceCategory] = useState('RACE_A');
  const [raceType, setRaceType] = useState(EVENT_TYPE_OPTIONS[0].id);
  const [raceNotes, setRaceNotes] = useState('');
  const [isSavingRace, setIsSavingRace] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const [showMonthPicker, setShowMonthPicker] = useState(false);
  const [pickerMonth, setPickerMonth] = useState(cm);
  const [pickerYear, setPickerYear] = useState(cy);
  const [viewMode, setViewMode] = useState(() => {
    try {
      const saved = localStorage.getItem('ergvibe_calendar_view_mode');
      return saved === 'threeWeeks' || saved === 'oneWeek' ? saved : 'continuous';
    } catch {
      return 'continuous';
    }
  });
  const monthPickerRef = useRef(null);
  const fileInputRef = useRef(null);
  const activityFileInputRef = useRef(null);
  const desktopScrollRef = useRef(null);
  const mobileScrollRef = useRef(null);
  const isProgrammaticScrollRef = useRef(false);
  const scrollReleaseTimerRef = useRef(null);
  const scrollRafRef = useRef(null);
  const hasInitialContinuousScrollRef = useRef(false);
  const [windowAnchorDate, setWindowAnchorDate] = useState(() => getMondayDateObj(currentDate));
  const [visibleMondayIso, setVisibleMondayIso] = useState(() => formatLocalDateIso(getMondayDateObj(currentDate)));

  useEffect(() => {
    try {
      localStorage.setItem('ergvibe_calendar_view_mode', viewMode);
    } catch {
      // ignore storage errors
    }
  }, [viewMode]);

  useEffect(() => {
    return () => {
      if (scrollReleaseTimerRef.current) clearTimeout(scrollReleaseTimerRef.current);
      if (scrollRafRef.current) cancelAnimationFrame(scrollRafRef.current);
    };
  }, []);

  useEffect(() => {
    if (!selectedDateForNew) {
      setNewModalMode('menu');
      setRaceTitle('');
      setRaceNotes('');
      setRaceCategory('RACE_A');
      setRaceType(EVENT_TYPE_OPTIONS[0].id);
    }
  }, [selectedDateForNew]);

  const handleOpenWorkoutOrRace = useCallback((w) => {
    if (['RACE_A', 'RACE_B', 'RACE_C'].includes(w?.eventCategory)) {
      setViewingRace(w);
    } else {
      setEditingWorkout(w);
    }
  }, []);

  const upcomingGoal = useMemo(() => {
    const todayIso = getLocalIsoToday();
    const upcomingRaces = (workouts || [])
      .filter(w => ['RACE_A', 'RACE_B'].includes(w.eventCategory) && w.date >= todayIso)
      .sort((a, b) => a.date.localeCompare(b.date));

    if (upcomingRaces.length > 0) {
      const next = upcomingRaces[0];
      return {
        title: next.title,
        date: next.date,
        daysLeft: diffDaysIso(todayIso, next.date),
        priority: next.eventCategory
      };
    }

    if (profile?.goalDate && profile.goalDate >= todayIso) {
      return {
        title: profile.primaryGoal || tr('Ciljni Event', 'Target Event'),
        date: profile.goalDate,
        daysLeft: diffDaysIso(todayIso, profile.goalDate),
        priority: 'RACE_A'
      };
    }

    return null;
  }, [workouts, profile?.goalDate, profile?.primaryGoal, isEn]);

  const planMarkersByDate = useMemo(() => {
    const savedPlan = loadSavedPlan(userId);
    const list = buildCalendarPlanMarkers({
      planRegistry,
      savedPlan,
      workouts
    });
    const map = {};
    list.forEach(marker => {
      if (!map[marker.markerDate]) map[marker.markerDate] = [];
      map[marker.markerDate].push(marker);
    });
    return map;
  }, [planRegistry, userId, workouts]);

  const handleOpenPlanMarker = useCallback((marker) => {
    setPlanActionConfirmMode(null);
    setPlanActionError(null);
    setPlanActionProgress(null);
    setViewingPlanMarker(marker);
  }, []);

  const handleExecutePlanDeletion = async (mode) => {
    if (!viewingPlanMarker || planActionProgress) return;
    setPlanActionError(null);

    const target = viewingPlanMarker;
    const keysToDelete = mode === 'block' ? [target.primaryBlockKey] : target.blockKeys;
    const totalCount = Math.max(
      1,
      mode === 'block'
        ? (target.blocks[0]?.localIds?.length || 0) + (target.blocks[0]?.intervalsIds?.length || 0)
        : target.localCount + target.intervalsCount
    );

    setPlanActionProgress({
      done: 0,
      total: totalCount,
      message: mode === 'block'
        ? tr('Uklanjanje bloka iz Kalendara i Intervals.icu...', 'Removing block from Calendar and Intervals.icu...')
        : tr('Brisanje plana i treninga iz Kalendara...', 'Deleting plan and workouts from Calendar...')
    });

    try {
      const onProgress = ({ done, total, currentName }) => {
        setPlanActionProgress({
          done: Number(done) || 0,
          total: Math.max(1, Number(total) || totalCount),
          message: currentName
            ? tr('Brisanje ({done}/{total}): {currentName}', 'Deleting ({done}/{total}): {currentName}', { done, total, currentName })
            : tr('Brisanje stavki ({done}/{total})...', 'Deleting items ({done}/{total})...', { done, total })
        });
      };

      if (mode === 'block' && onDeletePlanBlock) {
        await onDeletePlanBlock(target.primaryBlockKey, { onProgress });
      } else if (onDeletePlanBlocks) {
        await onDeletePlanBlocks(keysToDelete, { onProgress });
      } else if (onDeletePlanBlock) {
        for (const k of keysToDelete) {
          await onDeletePlanBlock(k, { onProgress });
        }
      }

      if (mode === 'plan' && target.planId) {
        clearSavedPlan(userId, target.planId);
      }

      setPlanActionProgress(null);
      setPlanActionConfirmMode(null);
      setViewingPlanMarker(null);
    } catch (err) {
      setPlanActionProgress(null);
      setPlanActionError(err?.message || tr('Greška pri brisanju plana.', 'Error deleting plan.'));
    }
  };

  const handleCreateRaceEvent = async (launchPlanner = false) => {
    if (!selectedDateForNew || !handleCreateWorkout) return;
    const cleanTitle = raceTitle.trim();
    if (!cleanTitle) return;

    setIsSavingRace(true);
    const savedDate = selectedDateForNew;
    const payload = {
      title: cleanTitle,
      date: savedDate,
      category: raceType,
      eventCategory: raceCategory,
      duration: 0,
      tss: 0,
      steps: [],
      descriptionText: [raceType, raceNotes.trim()].filter(Boolean).join(' • '),
      isLocal: true
    };

    try {
      const res = await handleCreateWorkout(payload);
      if (res && res.success === false) {
        alert(tr('Greška pri spremanju eventa: ', 'Error saving event: ') + (res.error || tr('Nepoznata greška', 'Unknown error')));
        return;
      }
      setSelectedDateForNew(null);
      if (launchPlanner && onOpenAIPlanner) {
        onOpenAIPlanner({
          openWizard: true,
          prefill: {
            goalMode: 'event',
            goalTitle: cleanTitle,
            eventDate: savedDate,
            eventPriority: raceCategory,
            notes: raceNotes.trim(),
            skipAddEvent: true
          }
        });
      }
    } finally {
      setIsSavingRace(false);
    }
  };

  // Sync picker with currentDate when it changes externally
  useEffect(() => {
    setPickerMonth(cm);
    setPickerYear(cy);
  }, [cm, cy]);

  // Close picker on outside click
  useEffect(() => {
    if (!showMonthPicker) return;
    const handler = (e) => {
      if (monthPickerRef.current && !monthPickerRef.current.contains(e.target)) {
        setShowMonthPicker(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [showMonthPicker]);

  const currentMondayDate = useMemo(() => getMondayDateObj(currentDate), [currentDate]);
  const currentMondayIso = useMemo(() => formatLocalDateIso(currentMondayDate), [currentMondayDate]);

  useEffect(() => {
    const anchorMs = getMondayDateObj(windowAnchorDate).getTime();
    const targetMs = currentMondayDate.getTime();
    const diffWeeks = Math.round((targetMs - anchorMs) / (7 * 24 * 60 * 60 * 1000));
    if (diffWeeks < -12 || diffWeeks > 18) {
      setWindowAnchorDate(currentMondayDate);
    }
  }, [currentMondayDate, windowAnchorDate]);

  const buildWeekFromMonday = useCallback((mondayRef, offsetWeeks, activeMonth) => {
    const monday = new Date(mondayRef);
    monday.setDate(mondayRef.getDate() + offsetWeeks * 7);
    monday.setHours(0, 0, 0, 0);
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(monday);
      d.setDate(monday.getDate() + i);
      const dateStr = formatLocalDateIso(d);
      return { day: d.getDate(), dateStr, month: d.getMonth(), year: d.getFullYear(), isCurrentMonth: d.getMonth() === activeMonth };
    });
  }, []);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 8,
      },
    })
  );

  // Build a 7-day week (Mon–Sun) offset by N weeks from currentDate
  const buildWeek = useCallback((offsetWeeks) => {
    return buildWeekFromMonday(currentMondayDate, offsetWeeks, cm);
  }, [buildWeekFromMonday, currentMondayDate, cm]);

  const prevWeek = useMemo(() => buildWeek(-1), [buildWeek]);
  const currentWeek = useMemo(() => buildWeek(0), [buildWeek]);
  const nextWeek = useMemo(() => buildWeek(1), [buildWeek]);

  const threeWeeks = useMemo(() => [
    { days: prevWeek, isActive: false },
    { days: currentWeek, isActive: true },
    { days: nextWeek, isActive: false },
  ], [prevWeek, currentWeek, nextWeek]);

  const oneWeekList = useMemo(() => [
    { days: currentWeek, isActive: true },
  ], [currentWeek]);

  const continuousWeeks = useMemo(() => {
    const anchor = getMondayDateObj(windowAnchorDate);
    const anchorMonth = anchor.getMonth();
    const weeks = [];
    for (let offset = -16; offset <= 24; offset++) {
      weeks.push({ days: buildWeekFromMonday(anchor, offset, anchorMonth), isActive: false });
    }
    return weeks;
  }, [windowAnchorDate, buildWeekFromMonday]);

  const scrollToWeekMonday = useCallback((targetMondayIso, behavior = 'smooth', targetDateIso = null) => {
    const releaseMs = behavior === 'smooth' ? 550 : 60;
    isProgrammaticScrollRef.current = true;
    if (scrollReleaseTimerRef.current) {
      clearTimeout(scrollReleaseTimerRef.current);
    }
    scrollReleaseTimerRef.current = setTimeout(() => {
      isProgrammaticScrollRef.current = false;
    }, releaseMs);

    setVisibleMondayIso(targetMondayIso);

    requestAnimationFrame(() => {
      const container = desktopScrollRef.current;
      if (container) {
        const row = container.querySelector(`[data-week-monday="${targetMondayIso}"]`);
        if (row) {
          const containerRect = container.getBoundingClientRect();
          const rowRect = row.getBoundingClientRect();
          const targetTop = Math.max(0, container.scrollTop + (rowRect.top - containerRect.top) - 36);
          container.scrollTo({ top: targetTop, behavior });
        }
      }

      const mobileContainer = mobileScrollRef.current;
      if (mobileContainer) {
        const mTarget = targetDateIso || targetMondayIso;
        const mEl = mobileContainer.querySelector(`[data-mobile-date="${mTarget}"]`);
        if (mEl) {
          const mRect = mobileContainer.getBoundingClientRect();
          const elRect = mEl.getBoundingClientRect();
          const mTop = Math.max(0, mobileContainer.scrollTop + (elRect.top - mRect.top) - 12);
          mobileContainer.scrollTo({ top: mTop, behavior });
        }
      }
    });
  }, []);

  useEffect(() => {
    if (viewMode !== 'continuous') {
      hasInitialContinuousScrollRef.current = false;
      return;
    }
    const behavior = hasInitialContinuousScrollRef.current ? 'smooth' : 'auto';
    hasInitialContinuousScrollRef.current = true;
    scrollToWeekMonday(currentMondayIso, behavior, formatLocalDateIso(currentDate));
  }, [viewMode, currentMondayIso, currentDate, continuousWeeks, scrollToWeekMonday]);

  const handleDesktopScroll = useCallback(() => {
    if (viewMode !== 'continuous' || isProgrammaticScrollRef.current) return;
    if (scrollRafRef.current) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      const container = desktopScrollRef.current;
      if (!container || isProgrammaticScrollRef.current) return;

      const containerTop = container.getBoundingClientRect().top;
      const rows = container.querySelectorAll('[data-week-monday]');
      let chosenMonday = null;
      for (const row of rows) {
        const rect = row.getBoundingClientRect();
        if (rect.bottom > containerTop + 44) {
          chosenMonday = row.getAttribute('data-week-monday');
          break;
        }
      }
      if (chosenMonday) {
        setVisibleMondayIso((prev) => (prev === chosenMonday ? prev : chosenMonday));
      }
    });
  }, [viewMode]);

  const handleViewModeChange = useCallback((nextMode) => {
    if (nextMode === viewMode) return;
    if ((nextMode === 'threeWeeks' || nextMode === 'oneWeek') && viewMode === 'continuous') {
      setCurrentDate(getMondayDateObj(visibleMondayIso));
    }
    setViewMode(nextMode);
  }, [viewMode, visibleMondayIso, setCurrentDate]);

  const goWeekBack = () => {
    const d = viewMode === 'continuous'
      ? getMondayDateObj(visibleMondayIso)
      : new Date(currentDate);
    d.setDate(d.getDate() - 7);
    setCurrentDate(d);
  };

  const goWeekForward = () => {
    const d = viewMode === 'continuous'
      ? getMondayDateObj(visibleMondayIso)
      : new Date(currentDate);
    d.setDate(d.getDate() + 7);
    setCurrentDate(d);
  };

  const goToday = () => {
    const now = new Date();
    setCurrentDate(now);
    if (viewMode === 'continuous') {
      scrollToWeekMonday(formatLocalDateIso(getMondayDateObj(now)), 'smooth', formatLocalDateIso(now));
    }
  };

  const activeHeaderWeek = useMemo(() => {
    if (viewMode === 'continuous') {
      const found = continuousWeeks.find((w) => w.days[0]?.dateStr === visibleMondayIso);
      if (found) return found.days;
    }
    return currentWeek;
  }, [viewMode, continuousWeeks, visibleMondayIso, currentWeek]);

  // Month picker sync — use the month of Monday of visible / active week
  const weekStartMonth = activeHeaderWeek[0].month;
  const weekStartYear = activeHeaderWeek[0].year;

  // Header label: month(s) and year of the visible / active week
  const headerLabel = useMemo(() => {
    const start = activeHeaderWeek[0];
    const end = activeHeaderWeek[6];

    if (isEn) {
      if (start.month === end.month) {
        return `${MONTH_FULL_EN[start.month]} ${start.day} – ${end.day}, ${start.year}`;
      }
      if (start.year !== end.year) {
        return `${MONTH_SHORT_EN[start.month]} ${start.day}, ${start.year} – ${MONTH_SHORT_EN[end.month]} ${end.day}, ${end.year}`;
      }
      return `${MONTH_SHORT_EN[start.month]} ${start.day} – ${MONTH_SHORT_EN[end.month]} ${end.day}, ${end.year}`;
    }

    if (start.month === end.month) {
      // Isti mjesec: "21. – 27. travnja 2026"
      return `${start.day}. – ${end.day}. ${MONTH_GENITIVE_HR[start.month]} ${start.year}`;
    }
    if (start.year !== end.year) {
      // Različite godine: "29. pro 2025 – 4. sij 2026"
      return `${start.day}. ${MONTH_SHORT_HR[start.month]} ${start.year} – ${end.day}. ${MONTH_SHORT_HR[end.month]} ${end.year}`;
    }
    // Ista godina, različiti mjeseci: "28. tra – 4. svi 2026"
    return `${start.day}. ${MONTH_SHORT_HR[start.month]} – ${end.day}. ${MONTH_SHORT_HR[end.month]} ${end.year}`;
  }, [activeHeaderWeek, isEn]);

  // Keep picker in sync with week start
  useEffect(() => {
    setPickerMonth(weekStartMonth);
    setPickerYear(weekStartYear);
  }, [weekStartMonth, weekStartYear]);

  // calDays for mobile (shows current month days)
  const calDays = useMemo(() => {
    const cy2 = weekStartYear;
    const cm2 = weekStartMonth;
    const firstOfMonth = new Date(cy2, cm2, 1);
    const firstDow = firstOfMonth.getDay();
    const mondayOffset = firstDow === 0 ? -6 : 1 - firstDow;
    const startDate = new Date(cy2, cm2, 1 + mondayOffset);
    const lastOfMonth = new Date(cy2, cm2 + 1, 0);
    const lastDow = lastOfMonth.getDay();
    const sundayOffset = lastDow === 0 ? 0 : 7 - lastDow;
    const endDate = new Date(cy2, cm2 + 1, sundayOffset);
    const days = [];
    const cur = new Date(startDate);
    while (cur <= endDate) {
      const d = new Date(cur);
      const dateStr = formatLocalDateIso(d);
      days.push({ day: d.getDate(), dateStr, month: d.getMonth(), year: d.getFullYear(), isCurrentMonth: d.getMonth() === cm2 });
      cur.setDate(cur.getDate() + 1);
    }
    return days;
  }, [weekStartYear, weekStartMonth]);

  const mobileDays = useMemo(() => {
    if (viewMode === 'continuous') {
      return continuousWeeks.flatMap((w) => w.days);
    }
    if (viewMode === 'oneWeek') {
      return currentWeek;
    }
    return calDays.filter((d) => d.isCurrentMonth);
  }, [viewMode, continuousWeeks, currentWeek, calDays]);

  const workoutsByDate = useMemo(() => {
    const map = {};
    workouts.forEach(w => {
      if (!map[w.date]) map[w.date] = [];
      map[w.date].push(w);
    });
    return map;
  }, [workouts]);

  const monthNames = isEn ? MONTH_FULL_EN : MONTH_FULL_HR;
  const dayNames = isEn ? DAY_SHORT_UPPER_EN : DAY_SHORT_UPPER_HR;
  const nowLocal = new Date();
  const todayStr = `${nowLocal.getFullYear()}-${String(nowLocal.getMonth() + 1).padStart(2, '0')}-${String(nowLocal.getDate()).padStart(2, '0')}`;

  const handleDragStart = useCallback((event) => {
    setActiveId(event.active.id);
    setActiveWorkout(event.active.data?.current?.workout || null);
    if (event.active.rect.current?.initial) {
      setActiveWidth(event.active.rect.current.initial.width);
    }
  }, []);

  const handleDragEnd = useCallback((event) => {
    const { active, over } = event;
    setActiveId(null);
    setActiveWorkout(null);

    if (!over || !active) return;
    const workoutId = active.id;
    const newDate = over.id;

    const draggedWorkout = workouts.find(w => w.id === workoutId);
    if (!draggedWorkout) return;

    if (draggedWorkout.date === newDate) return;

    if (handleRescheduleWorkout) {
      handleRescheduleWorkout(workoutId, newDate);
    }
  }, [workouts, handleRescheduleWorkout]);

  const handleDragCancel = useCallback(() => {
    setActiveId(null);
    setActiveWorkout(null);
  }, []);

  const handleSaveWorkout = async (updatedWorkout) => {
    setIsUpdating(true);
    try {
      const existsInCalendar = workouts.some(w => w.id === updatedWorkout.id);
      if (!existsInCalendar && updatedWorkout.id.startsWith('local-')) {
        await handleCreateWorkout(updatedWorkout);
      } else {
        await handleUpdateWorkout(
          updatedWorkout.id,
          updatedWorkout.title,
          updatedWorkout.description,
          updatedWorkout.tss,
          updatedWorkout.duration,
          {
            allSteps: updatedWorkout.allSteps,
            category: updatedWorkout.category,
            difficulty_score: updatedWorkout.difficulty_score,
            type: updatedWorkout.type,
            descriptionText: updatedWorkout.descriptionText
          }
        );
      }
      setEditingWorkout(null);
    } catch (error) {
      console.error("Greška pri spremanju:", error);
      alert(error.message);
    } finally {
      setIsUpdating(false);
    }
  };

  const handleManualCreate = () => {
    const newWorkout = {
      id: `local-${Date.now()}`,
      date: selectedDateForNew,
      title: tr('Novi Trening', 'New Workout'),
      duration: 0,
      plannedDuration: 0,
      tss: 0,
      plannedTss: 0,
      statusColor: 'grey',
      isCompleted: false,
      isLocal: true,
      isNewDraft: true,
      category: 'WORKOUT',
      type: 'ride',
      steps: []
    };
    setSelectedDateForNew(null);
    setEditingWorkout(newWorkout);
  };

  const handleManualStrengthCreate = () => {
    const newWorkout = {
      id: `local-${Date.now()}`,
      date: selectedDateForNew,
      title: tr('Trening snage', 'Strength Training'),
      duration: 45,
      plannedDuration: 45,
      tss: 35,
      plannedTss: 35,
      statusColor: 'grey',
      isCompleted: false,
      isLocal: true,
      isNewDraft: true,
      category: 'OTHER',
      type: 'strength',
      descriptionText: '',
      steps: []
    };
    setSelectedDateForNew(null);
    setEditingWorkout(newWorkout);
  };

  const handleFileUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const text = await file.text();
      const parsed = await parseWorkoutFile(text, file.name);

      const newWorkout = {
        id: `local-${Date.now()}`,
        date: selectedDateForNew,
        title: parsed.title || tr('Učitani Trening', 'Imported Workout'),
        duration: Math.round(parsed.duration_seconds / 60) || 60,
        plannedDuration: Math.round(parsed.duration_seconds / 60) || 60,
        tss: 0, // WorkoutEditorModal will recalculate this
        plannedTss: 0,
        statusColor: 'grey',
        isCompleted: false,
        isLocal: true,
        category: parsed.category || 'WORKOUT',
        type: 'ride',
        workout_doc: parsed.steps
      };

      setSelectedDateForNew(null);
      setEditingWorkout(newWorkout);
    } catch (err) {
      alert(tr('Greška pri učitavanju datoteke: ', 'Error loading file: ') + err.message);
    } finally {
      // Reset input so the same file can be selected again
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleActivityFileUpload = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;

    try {
      setIsUpdating(true);
      let parsedActivity;
      const extension = file.name.split('.').pop().toLowerCase();
      
      if (extension === 'fit') {
        const buffer = await file.arrayBuffer();
        const { parseFIT } = await import('../utils/activityParser');
        parsedActivity = await parseFIT(buffer);
      } else if (extension === 'tcx') {
        const text = await file.text();
        const { parseTCX } = await import('../utils/activityParser');
        parsedActivity = parseTCX(text);
      } else {
        throw new Error(tr('Nepodržan format datoteke.', 'Unsupported file format.'));
      }

      // If user selected a specific date in the calendar, overwrite it
      if (selectedDateForNew) {
        if (parsedActivity.startedAt instanceof Date && !isNaN(parsedActivity.startedAt)) {
          const hh = String(parsedActivity.startedAt.getHours()).padStart(2, '0');
          const mm = String(parsedActivity.startedAt.getMinutes()).padStart(2, '0');
          const ss = String(parsedActivity.startedAt.getSeconds()).padStart(2, '0');
          parsedActivity.startedAt = new Date(`${selectedDateForNew}T${hh}:${mm}:${ss}`);
        } else {
          parsedActivity.startedAt = new Date(`${selectedDateForNew}T12:00:00`);
        }
      }

      const ftp = Number(profile?.ftp) || Number(localStorage.getItem('ai_trener_user_ftp')) || 250;
      const mass = Number(profile?.weight) || Number(localStorage.getItem('ai_trener_user_weight')) || 75;

      const { processActivityStream } = await import('../utils/activityParser');
      const activityPayload = processActivityStream(parsedActivity, ftp, mass);

      // 1. Spremi u localStorage (primarno za Gosta + lokalni backup)
      const localKey = `ai_trener_local_completed_activities_${userId || 'guest'}`;
      const localActivities = JSON.parse(localStorage.getItem(localKey) || '[]');
      const localRecord = {
        id: 'local_act_' + Date.now(),
        ...activityPayload
      };
      localStorage.setItem(localKey, JSON.stringify([localRecord, ...localActivities].slice(0, 50)));

      // 2. Ako je prijavljeni korisnik, spremi i u Supabase
      if (userId && userId !== 'guest') {
        const { supabase } = await import('../services/supabaseClient');
        const { error } = await supabase
          .from('completed_activities')
          .insert({ ...activityPayload, user_id: userId });
        if (error) {
          console.warn('Upozorenje: aktivnost je spremljena lokalno, ali Supabase upis nije uspio:', error);
        }
      }
      
      setSelectedDateForNew(null);
      
      // Osvježi listu aktivnosti u kalendaru
      window.dispatchEvent(new CustomEvent('activity-title-updated', { detail: { activityId: 'refresh', newTitle: '' }}));
      
      alert(tr('Aktivnost uspješno učitana!', 'Activity imported successfully!'));
    } catch (err) {
      alert(tr('Greška pri učitavanju aktivnosti: ', 'Error importing activity: ') + err.message);
    } finally {
      setIsUpdating(false);
      if (activityFileInputRef.current) activityFileInputRef.current.value = '';
    }
  };

  return (
    <div className="w-full carbon-panel rounded-xl flex flex-col h-full min-h-0 animate-in fade-in overflow-hidden">
      {/* Modali */}
      <WorkoutEditorModal
        workout={editingWorkout}
        isOpen={!!editingWorkout}
        onClose={() => setEditingWorkout(null)}
        onSave={handleSaveWorkout}
        isLoading={isUpdating}
        userFtp={profile?.ftp}
        userId={userId}
      />
      <ActivityDetailModal
        activity={viewingActivity}
        isOpen={!!viewingActivity}
        onClose={() => setViewingActivity(null)}
        intervalsId={intervalsId}
        intervalsKey={intervalsKey}
        stravaConnection={stravaConnection}
        onUpdateStravaConnection={onUpdateStravaConnection}
        userId={userId}
        userProfile={profile}
        workouts={workouts}
        wellnessData={wellnessData}
        onAddWorkoutToCalendar={handleCreateWorkout}
        onStartWorkoutInTrainer={onSelectWorkout}
      />
      {/* Modal za detalje Race / Ciljnog Eventa */}
      {viewingRace && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-in fade-in" onClick={() => setViewingRace(null)}>
          <div className="carbon-panel rounded-2xl shadow-2xl w-full max-w-md p-6 flex flex-col gap-4 relative border border-amber-400/35" onClick={e => e.stopPropagation()}>
            <button onClick={() => setViewingRace(null)} title={tr('Zatvori', 'Close')} className="absolute top-4 right-4 text-zinc-500 hover:text-zinc-200 transition-colors">
              <XCircle className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-mono font-bold uppercase tracking-wider px-2.5 py-1 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30">
                <Trophy className="w-3.5 h-3.5" />
                {viewingRace.eventCategory === 'RACE_A'
                  ? tr('Glavni Cilj (A)', 'Main Goal (A-Race)')
                  : viewingRace.eventCategory === 'RACE_B'
                  ? tr('Sekundarni Event (B)', 'Secondary Event (B-Race)')
                  : tr('Event (C)', 'Event (C-Race)')}
              </span>
              <span className="text-xs font-mono text-zinc-400">{formatShortLocalizedDate(viewingRace.date, isEn)} ({viewingRace.date})</span>
            </div>

            <div>
              <h2 className="text-xl font-bold text-white leading-snug">{viewingRace.title}</h2>
              {(viewingRace.descriptionText || viewingRace.category) && (
                <p className="text-xs text-zinc-300 mt-1.5 leading-relaxed">
                  {localizeRaceText(viewingRace.descriptionText || viewingRace.category, isEn)}
                </p>
              )}
              {(() => {
                const daysLeft = diffDaysIso(getLocalIsoToday(), viewingRace.date);
                return daysLeft >= 0 ? (
                  <p className="text-xs text-amber-300 font-semibold mt-2">
                    {daysLeft === 0
                      ? tr('Event je danas!', 'Event is today!')
                      : tr(
                          'Preostalo još {days} dana do starta',
                          daysLeft === 1 ? '1 day left until race day' : '{days} days left until race day',
                          { days: daysLeft }
                        )}
                  </p>
                ) : null;
              })()}
            </div>

            <div className="flex flex-col gap-2 pt-2">
              {onOpenAIPlanner && viewingRace.date >= getLocalIsoToday() && (
                <button
                  type="button"
                  onClick={() => {
                    const target = viewingRace;
                    setViewingRace(null);
                    onOpenAIPlanner({
                      openWizard: true,
                      prefill: {
                        goalMode: 'event',
                        goalTitle: target.title,
                        eventDate: target.date,
                        eventPriority: target.eventCategory || 'RACE_A',
                        notes: target.descriptionText || '',
                        skipAddEvent: true
                      }
                    });
                  }}
                  className="w-full py-2.5 px-4 rounded-xl bg-volt-400 hover:bg-volt-300 text-zinc-950 font-bold text-xs flex items-center justify-center gap-2 transition-colors"
                >
                  <Sparkles className="w-4 h-4" />
                  {tr('Izradi AI plan priprema do ovog eventa', 'Build AI training plan for this event')}
                </button>
              )}

              {handleDeleteLocalActivity && (
                <button
                  type="button"
                  onClick={async () => {
                    const idToDelete = viewingRace.id;
                    setViewingRace(null);
                    await handleDeleteLocalActivity(idToDelete);
                  }}
                  className="w-full py-2 px-4 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/25 font-semibold text-xs flex items-center justify-center gap-2 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  {tr('Obriši event iz kalendara', 'Delete event from calendar')}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal za oznaku AI plana na danu početka */}
      {viewingPlanMarker && (
        <div
          className="fixed inset-0 z-[110] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-in fade-in"
          onClick={() => !planActionProgress && setViewingPlanMarker(null)}
        >
          <div
            className="carbon-panel rounded-2xl shadow-2xl w-full max-w-lg p-6 flex flex-col gap-4 relative border border-volt-400/40"
            onClick={(e) => e.stopPropagation()}
          >
            {!planActionProgress && (
              <button
                type="button"
                onClick={() => setViewingPlanMarker(null)}
                className="absolute top-4 right-4 text-zinc-500 hover:text-zinc-200 transition-colors"
                title={tr('Zatvori', 'Close')}
              >
                <XCircle className="w-5 h-5" />
              </button>
            )}

            <div className="flex flex-wrap items-center gap-2 pr-6">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-mono font-bold uppercase tracking-wider px-2.5 py-1 rounded-full bg-volt-400/15 text-volt-400 border border-volt-400/35">
                <Layers className="w-3.5 h-3.5" />
                {tr('AI Plan Treninga', 'AI Training Plan')}
              </span>
              {viewingPlanMarker.methodology && (
                <span className="text-[11px] font-medium px-2.5 py-1 rounded-full bg-zinc-800 text-zinc-200 border border-zinc-700">
                  {viewingPlanMarker.methodology}
                </span>
              )}
              {viewingPlanMarker.intervalsCount > 0 && (
                <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                  Intervals.icu ({viewingPlanMarker.intervalsCount})
                </span>
              )}
            </div>

            <div className="space-y-1.5">
              <h2 className="text-xl font-bold text-white leading-snug">{viewingPlanMarker.title}</h2>
              <div className="text-xs font-mono text-zinc-400 flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>
                  {tr('Početak:', 'Start:')} <strong className="text-zinc-200">{formatShortLocalizedDate(viewingPlanMarker.startDate, isEn)}</strong>
                  {viewingPlanMarker.endDate && viewingPlanMarker.endDate !== viewingPlanMarker.startDate
                    ? ` – ${formatShortLocalizedDate(viewingPlanMarker.endDate, isEn)}`
                    : ''}
                </span>
                {viewingPlanMarker.totalWeeks && (
                  <span>• {viewingPlanMarker.totalWeeks} {tr('tjedana', viewingPlanMarker.totalWeeks === 1 ? 'week' : 'weeks')}</span>
                )}
              </div>
              {viewingPlanMarker.summary && (
                <p className="text-xs text-zinc-300 leading-relaxed line-clamp-3 pt-1">
                  {viewingPlanMarker.summary}
                </p>
              )}
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div className="p-2.5 rounded-xl bg-zinc-950/90 border border-zinc-800">
                <div className="text-[10px] uppercase tracking-wider text-zinc-500 font-semibold">{tr('Treninzi', 'Workouts')}</div>
                <div className="text-sm font-mono font-bold text-white mt-0.5">
                  {viewingPlanMarker.completedCount}/{viewingPlanMarker.totalWorkouts}
                  <span className="text-[10px] font-normal text-zinc-400 ml-1">{tr('odrađeno', 'completed')}</span>
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-zinc-950/90 border border-zinc-800">
                <div className="text-[10px] uppercase tracking-wider text-zinc-500 font-semibold">{tr('Planirano TSS', 'Planned TSS')}</div>
                <div className="text-sm font-mono font-bold text-volt-400 mt-0.5">
                  ~{viewingPlanMarker.totalPlannedTss}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-zinc-950/90 border border-zinc-800">
                <div className="text-[10px] uppercase tracking-wider text-zinc-500 font-semibold">{tr('Blokovi', 'Blocks')}</div>
                <div className="text-sm font-mono font-bold text-zinc-200 mt-0.5">
                  {viewingPlanMarker.blocks.length} {tr('u kalendaru', 'in calendar')}
                </div>
              </div>
            </div>

            {planActionError && (
              <div className="p-3 rounded-xl bg-rose-950/40 border border-rose-500/35 text-xs text-rose-200">
                {planActionError}
              </div>
            )}

            {planActionProgress && (
              <div className="p-3 rounded-xl bg-zinc-950 border border-zinc-800 space-y-2">
                <div className="flex items-center justify-between text-xs text-zinc-200">
                  <span className="flex items-center gap-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-rose-400" />
                    {planActionProgress.message}
                  </span>
                  <span className="font-mono text-zinc-400">
                    {planActionProgress.done}/{planActionProgress.total}
                  </span>
                </div>
                <div className="h-1.5 bg-zinc-900 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-rose-500 transition-all duration-200"
                    style={{ width: `${Math.round((planActionProgress.done / Math.max(1, planActionProgress.total)) * 100)}%` }}
                  />
                </div>
              </div>
            )}

            {planActionConfirmMode ? (
              <div className="p-4 rounded-xl bg-rose-950/30 border border-rose-500/35 space-y-3">
                <div className="text-xs font-bold text-rose-200">
                  {planActionConfirmMode === 'block'
                    ? tr(
                        'Potvrdi uklanjanje Bloka ({title}) iz kalendara?',
                        'Confirm removing Block ({title}) from calendar?',
                        { title: viewingPlanMarker.blocks[0]?.title || viewingPlanMarker.title }
                      )
                    : tr('Potvrdi trajno brisanje cijelog plana?', 'Confirm permanently deleting the entire plan?')}
                </div>
                <p className="text-[11px] text-zinc-300 leading-relaxed">
                  {planActionConfirmMode === 'block'
                    ? tr(
                        'Svi nesinkronizirani i Intervals.icu treninzi iz prvog sinkroniziranog bloka bit će uklonjeni iz kalendara, dok makrociklus ostaje spremljen u AI Planeru.',
                        'All local and Intervals.icu workouts from the first synced block will be removed from the calendar, while the macrocycle remains saved in the AI Planner.'
                      )
                    : viewingPlanMarker.hasSavedBlueprint
                    ? tr(
                        'Brišu se svi sinkronizirani treninzi iz kalendara{intervalsPart} i cijeli spremljeni plan iz AI Planera.',
                        'All synced workouts will be deleted from the calendar{intervalsPart} along with the entire saved plan from the AI Planner.',
                        {
                          intervalsPart: viewingPlanMarker.intervalsCount > 0
                            ? tr(' (uključujući Intervals.icu)', ' (including Intervals.icu)')
                            : ''
                        }
                      )
                    : tr(
                        'Brišu se svi sinkronizirani treninzi ovog plana iz lokalnog kalendara{intervalsPart}.',
                        'All synced workouts of this plan will be deleted from the local calendar{intervalsPart}.',
                        {
                          intervalsPart: viewingPlanMarker.intervalsCount > 0
                            ? tr(' i s Intervals.icu', ' and from Intervals.icu')
                            : ''
                        }
                      )}
                </p>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    disabled={Boolean(planActionProgress)}
                    onClick={() => setPlanActionConfirmMode(null)}
                    className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-zinc-800 hover:bg-zinc-700 text-zinc-200 border border-zinc-700 transition-colors disabled:opacity-50"
                  >
                    {tr('Odustani', 'Cancel')}
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(planActionProgress)}
                    onClick={() => handleExecutePlanDeletion(planActionConfirmMode)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-500 text-white transition-colors disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {planActionConfirmMode === 'block' ? tr('Ukloni blok', 'Remove block') : tr('Trajno obriši plan', 'Delete plan permanently')}
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-2 pt-1">
                {onAnalyzePlanInCoach && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = viewingPlanMarker;
                      setViewingPlanMarker(null);
                      const prompt = buildPlanAnalysisPrompt({
                        planTitle: target.title,
                        methodology: target.methodology,
                        totalWeeks: target.totalWeeks,
                        startDate: target.startDate,
                        endDate: target.endDate,
                        goalTitle: target.goalTitle,
                        eventDate: target.eventDate,
                        summary: target.summary,
                        workoutsInCalendar: target.workouts
                      });
                      onAnalyzePlanInCoach(prompt);
                    }}
                    className="w-full py-2.5 px-4 rounded-xl bg-volt-400 hover:bg-volt-300 text-zinc-950 font-bold text-xs flex items-center justify-center gap-2 transition-colors"
                  >
                    <Sparkles className="w-4 h-4" />
                    {tr('Analiziraj plan s AI Trenerom', 'Analyze plan with AI Coach')}
                  </button>
                )}

                {onOpenAIPlanner && viewingPlanMarker.hasSavedBlueprint && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const target = viewingPlanMarker;
                        setViewingPlanMarker(null);
                        onOpenAIPlanner({
                          openWizard: false,
                          focusBlockKey: target.primaryBlockKey
                        });
                      }}
                      className="py-2.5 px-3 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-100 border border-zinc-700 font-semibold text-xs flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <PenLine className="w-3.5 h-3.5 text-volt-400" />
                      {tr('Izmijeni u AI Planeru', 'Edit in AI Planner')}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        const target = viewingPlanMarker;
                        setViewingPlanMarker(null);
                        onOpenAIPlanner({
                          openWizard: false,
                          focusBlockKey: target.primaryBlockKey,
                          openFeedback: true
                        });
                      }}
                      className="py-2.5 px-3 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-100 border border-zinc-700 font-semibold text-xs flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <MessageSquare className="w-3.5 h-3.5 text-sky-400" />
                      {tr('Komentiraj AI treneru', 'Give feedback to AI Coach')}
                    </button>
                  </div>
                )}

                {onOpenAIPlanner && !viewingPlanMarker.hasSavedBlueprint && (
                  <button
                    type="button"
                    onClick={() => {
                      setViewingPlanMarker(null);
                      onOpenAIPlanner({ openWizard: true });
                    }}
                    className="w-full py-2.5 px-4 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-100 border border-zinc-700 font-semibold text-xs flex items-center justify-center gap-2 transition-colors"
                  >
                    <PenLine className="w-3.5 h-3.5 text-volt-400" />
                    {tr('Izradi novi plan u AI Planeru', 'Create new plan in AI Planner')}
                  </button>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                  {viewingPlanMarker.hasSavedBlueprint && (onDeletePlanBlock || onDeletePlanBlocks) && (
                    <button
                      type="button"
                      onClick={() => setPlanActionConfirmMode('block')}
                      className="py-2 px-3 rounded-xl bg-zinc-900 hover:bg-rose-500/15 text-rose-300 border border-rose-500/25 font-semibold text-xs flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      {viewingPlanMarker.blocks.length > 1
                        ? tr('Ukloni 1. blok iz kalendara', 'Remove 1st block from calendar')
                        : tr('Ukloni samo iz kalendara', 'Remove from calendar only')}
                    </button>
                  )}

                  {(onDeletePlanBlock || onDeletePlanBlocks) && (
                    <button
                      type="button"
                      onClick={() => setPlanActionConfirmMode('plan')}
                      className={`py-2 px-3 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 border border-rose-500/35 font-bold text-xs flex items-center justify-center gap-1.5 transition-colors ${
                        !viewingPlanMarker.hasSavedBlueprint ? 'sm:col-span-2' : ''
                      }`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      {tr('Obriši cijeli plan', 'Delete entire plan')}
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {selectedDateForNew && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-in fade-in" onClick={() => setSelectedDateForNew(null)}>
          <div className="carbon-panel rounded-2xl shadow-2xl w-full max-w-sm p-6 flex flex-col gap-3.5 relative" onClick={e => e.stopPropagation()}>
            <button onClick={() => setSelectedDateForNew(null)} title={tr('Zatvori', 'Close')} className="absolute top-4 right-4 text-zinc-500 hover:text-zinc-200 transition-colors">
              <XCircle className="w-5 h-5" />
            </button>
            <div>
              <span className="text-[10px] font-mono font-bold uppercase tracking-[0.2em] text-volt-400">{selectedDateForNew}</span>
              <h2 className="text-xl font-display font-bold uppercase tracking-wide text-zinc-100">
                {newModalMode === 'race' ? tr('Ciljni Event / Utrka', 'Target Event / Race') : tr('Dodaj u Kalendar', 'Add to Calendar')}
              </h2>
            </div>

            {newModalMode === 'race' ? (
              <div className="space-y-3">
                <div>
                  <label className="block text-[10px] font-mono font-bold uppercase tracking-wider text-zinc-400 mb-1">
                    {tr('Naziv utrke ili cilja *', 'Race or goal name *')}
                  </label>
                  <input
                    type="text"
                    value={raceTitle}
                    onChange={(e) => setRaceTitle(e.target.value)}
                    placeholder={tr('Npr. Gran Fondo Zagreb, Učka...', 'e.g. Gran Fondo, Alpine Climb...')}
                    autoFocus
                    className="w-full bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2 text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:border-amber-400"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] font-mono font-bold uppercase tracking-wider text-zinc-400 mb-1">
                      {tr('Prioritet', 'Priority')}
                    </label>
                    <select
                      value={raceCategory}
                      onChange={(e) => setRaceCategory(e.target.value)}
                      className="w-full bg-zinc-950 border border-zinc-800 rounded-xl px-2.5 py-2 text-xs text-white focus:outline-none focus:border-amber-400"
                    >
                      <option value="RACE_A">{tr('Cilj A (Glavna)', 'Goal A (Main Race)')}</option>
                      <option value="RACE_B">{tr('Event B (Sekundarni)', 'Event B (Secondary)')}</option>
                      <option value="RACE_C">{tr('Trening C', 'C-Race / Training')}</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] font-mono font-bold uppercase tracking-wider text-zinc-400 mb-1">
                      {tr('Disciplina', 'Discipline')}
                    </label>
                    <select
                      value={raceType}
                      onChange={(e) => setRaceType(e.target.value)}
                      className="w-full bg-zinc-950 border border-zinc-800 rounded-xl px-2.5 py-2 text-xs text-white focus:outline-none focus:border-amber-400"
                    >
                      {EVENT_TYPE_OPTIONS.map(opt => (
                        <option key={opt.id} value={opt.id}>{getEventTypeOptionLabel(opt, isEn)}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-[10px] font-mono font-bold uppercase tracking-wider text-zinc-400 mb-1">
                    {tr('Distanca / napomena (opcionalno)', 'Distance / notes (optional)')}
                  </label>
                  <input
                    type="text"
                    value={raceNotes}
                    onChange={(e) => setRaceNotes(e.target.value)}
                    placeholder={tr('Npr. 125 km, 2100 m uspona', 'e.g. 125 km, 2100 m elevation')}
                    className="w-full bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2 text-xs text-white placeholder:text-zinc-600 focus:outline-none focus:border-amber-400"
                  />
                </div>

                {intervalsConnected && (
                  <p className="text-[10px] text-sky-400">
                    {tr('Event će se automatski sinkronizirati i s tvojim Intervals.icu kalendarom.', 'The event will automatically sync with your Intervals.icu calendar.')}
                  </p>
                )}

                <div className="space-y-2 pt-1">
                  {onOpenAIPlanner && (
                    <button
                      type="button"
                      disabled={!raceTitle.trim() || isSavingRace}
                      onClick={() => handleCreateRaceEvent(true)}
                      className="w-full py-2.5 px-3 rounded-xl bg-volt-400 hover:bg-volt-300 disabled:opacity-50 text-zinc-950 font-bold text-xs flex items-center justify-center gap-2 transition-colors"
                    >
                      <Sparkles className="w-4 h-4" />
                      {isSavingRace ? tr('Spremanje...', 'Saving...') : tr('Spremi & Izradi AI Plan do eventa', 'Save & Build AI Plan for Event')}
                    </button>
                  )}

                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setNewModalMode('menu')}
                      disabled={isSavingRace}
                      className="px-3 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs text-zinc-300 flex items-center gap-1"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      {tr('Natrag', 'Back')}
                    </button>
                    <button
                      type="button"
                      disabled={!raceTitle.trim() || isSavingRace}
                      onClick={() => handleCreateRaceEvent(false)}
                      className="flex-1 py-2 px-3 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 disabled:opacity-50 border border-amber-500/35 text-amber-200 font-bold text-xs flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <Flag className="w-3.5 h-3.5" />
                      {tr('Spremi samo Event', 'Save Event Only')}
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <>
                <button
                  onClick={() => setNewModalMode('race')}
                  className="flex items-center gap-3.5 w-full p-3.5 rounded-xl bg-zinc-950 hover:bg-zinc-900 border border-zinc-800 hover:border-amber-400/50 transition-all group"
                >
                  <div className="bg-amber-500/10 border border-amber-500/25 p-2.5 rounded-lg text-amber-400 group-hover:bg-amber-400 group-hover:text-zinc-950 transition-colors">
                    <Trophy className="w-5 h-5" />
                  </div>
                  <div className="flex flex-col text-left">
                    <span className="font-bold text-sm text-zinc-100">{tr('Ciljni Event / Utrka', 'Target Event / Race')}</span>
                    <span className="text-xs text-zinc-500">{tr('Upiši utrku i planiraj pripreme do cilja', 'Add a race and plan training toward your goal')}</span>
                  </div>
                </button>

                <button
                  onClick={handleManualCreate}
                  className="flex items-center gap-3.5 w-full p-3.5 rounded-xl bg-zinc-950 hover:bg-zinc-900 border border-zinc-800 hover:border-volt-400/50 transition-all group"
                >
                  <div className="bg-volt-400/10 border border-volt-400/25 p-2.5 rounded-lg text-volt-400 group-hover:bg-volt-400 group-hover:text-zinc-950 transition-colors">
                    <PenLine className="w-5 h-5" />
                  </div>
                  <div className="flex flex-col text-left">
                    <span className="font-bold text-sm text-zinc-100">{tr('Ručni unos treninga', 'Manual Workout Entry')}</span>
                    <span className="text-xs text-zinc-500">{tr('Kreiraj strukturirani biciklistički trening (npr. - 10m 65%)', 'Create a structured cycling workout (e.g. - 10m 65%)')}</span>
                  </div>
                </button>

                <button
                  onClick={handleManualStrengthCreate}
                  className="flex items-center gap-3.5 w-full p-3.5 rounded-xl bg-zinc-950 hover:bg-zinc-900 border border-zinc-800 hover:border-violet-400/50 transition-all group"
                >
                  <div className="bg-violet-500/10 border border-violet-500/25 p-2.5 rounded-lg text-violet-400 group-hover:bg-violet-400 group-hover:text-zinc-950 transition-colors">
                    <Dumbbell className="w-5 h-5" />
                  </div>
                  <div className="flex flex-col text-left">
                    <span className="font-bold text-sm text-zinc-100">{tr('Trening snage / Teretana', 'Strength Training / Gym')}</span>
                    <span className="text-xs text-zinc-500">{tr('Trajanje, naziv, procijenjeni TSS i podsjetnik vježbi', 'Duration, title, estimated TSS, and exercise notes')}</span>
                  </div>
                </button>

                <button
                  onClick={() => fileInputRef.current?.click()}
                  className="flex items-center gap-3.5 w-full p-3.5 rounded-xl bg-zinc-950 hover:bg-zinc-900 border border-zinc-800 hover:border-sky-500/50 transition-all group"
                >
                  <div className="bg-sky-500/10 border border-sky-500/25 p-2.5 rounded-lg text-sky-400 group-hover:bg-sky-500 group-hover:text-zinc-950 transition-colors">
                    <Upload className="w-5 h-5" />
                  </div>
                  <div className="flex flex-col text-left">
                    <span className="font-bold text-sm text-zinc-100">{tr('Uvezi recept datoteku', 'Import Workout File')}</span>
                    <span className="text-xs font-mono text-zinc-500">.ZWO · .ERG</span>
                  </div>
                </button>
                <input
                  type="file"
                  accept=".zwo,.erg"
                  ref={fileInputRef}
                  style={{ display: 'none' }}
                  onChange={handleFileUpload}
                />

                <button
                  onClick={() => activityFileInputRef.current?.click()}
                  className="flex items-center gap-3.5 w-full p-3.5 rounded-xl bg-zinc-950 hover:bg-zinc-900 border border-zinc-800 hover:border-emerald-500/50 transition-all group"
                >
                  <div className="bg-emerald-500/10 border border-emerald-500/25 p-2.5 rounded-lg text-emerald-400 group-hover:bg-emerald-500 group-hover:text-zinc-950 transition-colors">
                    <Activity className="w-5 h-5" />
                  </div>
                  <div className="flex flex-col text-left">
                    <span className="font-bold text-sm text-zinc-100">{tr('Odrađena aktivnost', 'Completed Activity')}</span>
                    <span className="text-xs font-mono text-zinc-500">{tr('.FIT · .TCX telemetrija', '.FIT · .TCX telemetry')}</span>
                  </div>
                </button>
                <input
                  type="file"
                  accept=".fit,.tcx"
                  ref={activityFileInputRef}
                  style={{ display: 'none' }}
                  onChange={handleActivityFileUpload}
                />
              </>
            )}
          </div>
        </div>
      )}

      {/* FIKSNO ZAGLAVLJE KALENDARA */}
      <div className="flex flex-col z-20 shrink-0 relative">
        <div className="flex items-center justify-between px-4 py-3 short:py-1.5 border-b border-zinc-800 bg-zinc-950 relative z-50">
        {/* Month/Year button that opens mini calendar picker */}
        <div className="relative" ref={monthPickerRef}>
          <button
            onClick={() => setShowMonthPicker(v => !v)}
            className="flex items-center gap-2 px-3 py-1.5 rounded-lg hover:bg-zinc-900 border border-transparent hover:border-zinc-800 transition-colors group"
          >
            <span className="font-display font-bold uppercase tracking-wide text-base md:text-lg text-zinc-100">{headerLabel}</span>
            <ChevronRight className={`w-4 h-4 text-zinc-400 group-hover:text-volt-400 transition-all duration-200 ${showMonthPicker ? 'rotate-90 text-volt-400' : 'rotate-0'}`} />
          </button>

          {/* Mini calendar dropdown */}
          {showMonthPicker && (
            <div className="absolute top-full left-0 mt-2 z-50 carbon-panel rounded-xl shadow-2xl p-4 w-72 select-none">
              {/* Picker header */}
              <div className="flex items-center justify-between mb-3">
                <button
                  onClick={() => {
                    if (pickerMonth === 0) { setPickerMonth(11); setPickerYear(y => y - 1); }
                    else setPickerMonth(m => m - 1);
                  }}
                  className="p-1.5 hover:bg-zinc-800 rounded-md text-zinc-400 hover:text-zinc-200 transition-colors"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <div className="flex items-center gap-2">
                  <span className="font-display font-bold uppercase tracking-wide text-sm text-zinc-100">{monthNames[pickerMonth]}</span>
                  <div className="flex items-center gap-1 bg-zinc-950 border border-zinc-800 rounded-md px-2 py-0.5 font-mono telemetry-num">
                    <button
                      onClick={(e) => { e.stopPropagation(); setPickerYear(y => y - 1); }}
                      className="text-zinc-400 hover:text-zinc-200 transition-colors text-xs font-bold"
                    >‹</button>
                    <span className="font-bold text-xs text-volt-400 min-w-[36px] text-center">{pickerYear}</span>
                    <button
                      onClick={(e) => { e.stopPropagation(); setPickerYear(y => y + 1); }}
                      className="text-zinc-400 hover:text-zinc-200 transition-colors text-xs font-bold"
                    >›</button>
                  </div>
                </div>
                <button
                  onClick={() => {
                    if (pickerMonth === 11) { setPickerMonth(0); setPickerYear(y => y + 1); }
                    else setPickerMonth(m => m + 1);
                  }}
                  className="p-1.5 hover:bg-zinc-800 rounded-md text-zinc-400 hover:text-zinc-200 transition-colors"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>

              {/* Day headers */}
              <div className="grid grid-cols-7 mb-1">
                {(isEn ? DAY_TWO_LETTER_EN : DAY_TWO_LETTER_HR).map((d, idx) => (
                  <div key={idx} className="text-center text-[10px] font-mono font-bold text-zinc-500 uppercase py-1">{d}</div>
                ))}
              </div>

              {/* Days grid */}
              {(() => {
                const firstDay = new Date(pickerYear, pickerMonth, 1).getDay();
                const offset = firstDay === 0 ? 6 : firstDay - 1;
                const daysInMonth = new Date(pickerYear, pickerMonth + 1, 0).getDate();
                const prevDays = new Date(pickerYear, pickerMonth, 0).getDate();
                const cells = [];

                for (let i = offset - 1; i >= 0; i--) {
                  cells.push({ day: prevDays - i, month: pickerMonth - 1, year: pickerMonth === 0 ? pickerYear - 1 : pickerYear, current: false });
                }
                for (let i = 1; i <= daysInMonth; i++) {
                  cells.push({ day: i, month: pickerMonth, year: pickerYear, current: true });
                }
                let nx = 1;
                while (cells.length % 7 !== 0) {
                  cells.push({ day: nx++, month: pickerMonth + 1, year: pickerMonth === 11 ? pickerYear + 1 : pickerYear, current: false });
                }

                const todayD = new Date();
                const rows = [];
                for (let i = 0; i < cells.length; i += 7) rows.push(cells.slice(i, i + 7));

                return rows.map((row, ri) => (
                  <div key={ri} className="grid grid-cols-7">
                    {row.map((cell, ci) => {
                      const isToday = cell.day === todayD.getDate() && cell.month === todayD.getMonth() && cell.year === todayD.getFullYear();
                      const isSelected = cell.day === currentDate.getDate() && cell.month === currentDate.getMonth() && cell.year === currentDate.getFullYear();
                      return (
                        <button
                          key={ci}
                          onClick={() => {
                            setCurrentDate(new Date(cell.year, cell.month, cell.day));
                            setShowMonthPicker(false);
                          }}
                          className={`
                            text-center text-xs font-mono telemetry-num py-1.5 rounded-md mx-0.5 my-0.5 transition-colors font-medium
                            ${isSelected ? 'bg-volt-400 text-zinc-950 font-bold' : ''}
                            ${isToday && !isSelected ? 'ring-1 ring-volt-400 text-volt-400 font-bold' : ''}
                            ${!isSelected && !isToday && cell.current ? 'text-zinc-200 hover:bg-zinc-800' : ''}
                            ${!isSelected && !isToday && !cell.current ? 'text-zinc-600 hover:bg-zinc-900' : ''}
                          `}
                        >
                          {cell.day}
                        </button>
                      );
                    })}
                  </div>
                ));
              })()}
            </div>
          )}
        </div>

        {/* Desna grupa akcija: Cilj countdown + AI Planer + Week navigation */}
        <div className="flex items-center flex-wrap justify-end gap-2 sm:gap-3">
          {upcomingGoal && (
            <button
              type="button"
              onClick={() => setCurrentDate(parseIsoLocal(upcomingGoal.date))}
              title={tr(
                'Skok na ciljni event: {title} ({date})',
                'Jump to target event: {title} ({date})',
                { title: upcomingGoal.title, date: upcomingGoal.date }
              )}
              className="hidden lg:flex items-center gap-2 px-3 py-1.5 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 text-amber-200 text-xs transition-colors"
            >
              <Trophy className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span className="font-semibold truncate max-w-[140px]">{upcomingGoal.title}</span>
              <span className="font-mono font-bold text-amber-400">
                {upcomingGoal.daysLeft === 0 ? tr('DANAS', 'TODAY') : `${upcomingGoal.daysLeft}d`}
              </span>
            </button>
          )}

          {onOpenAIPlanner && (
            <button
              type="button"
              onClick={() => onOpenAIPlanner({ openWizard: false })}
              title={tr('Otvori AI Planer treninga', 'Open AI Training Planner')}
              className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-volt-400/15 hover:bg-volt-400/25 border border-volt-400/35 text-volt-400 text-xs font-bold transition-colors"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{tr('AI Planer', 'AI Planner')}</span>
            </button>
          )}

          {/* View mode toggle */}
          <div className="flex items-stretch bg-zinc-900 rounded-lg p-1 border border-zinc-800 gap-0.5">
            <button
              type="button"
              onClick={() => handleViewModeChange('continuous')}
              title={tr('Kontinuirani skrol kalendar (TrainerRoad stil)', 'Continuous scroll calendar (TrainerRoad style)')}
              className={`px-2 sm:px-2.5 py-1 rounded text-[10px] sm:text-[11px] font-mono font-bold transition-colors ${
                viewMode === 'continuous'
                  ? 'bg-volt-400/15 text-volt-400 border border-volt-400/35'
                  : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
              }`}
            >
              {tr('Kontinuirano', 'Continuous')}
            </button>
            <button
              type="button"
              onClick={() => handleViewModeChange('threeWeeks')}
              title={tr('Klasični prikaz 3 tjedna', 'Classic 3-week view')}
              className={`px-2 sm:px-2.5 py-1 rounded text-[10px] sm:text-[11px] font-mono font-bold transition-colors ${
                viewMode === 'threeWeeks'
                  ? 'bg-volt-400/15 text-volt-400 border border-volt-400/35'
                  : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
              }`}
            >
              {tr('3 Tjedna', '3 Weeks')}
            </button>
            <button
              type="button"
              onClick={() => handleViewModeChange('oneWeek')}
              title={tr('Detaljni prikaz jednog tjedna', 'Detailed single-week view')}
              className={`px-2 sm:px-2.5 py-1 rounded text-[10px] sm:text-[11px] font-mono font-bold transition-colors ${
                viewMode === 'oneWeek'
                  ? 'bg-volt-400/15 text-volt-400 border border-volt-400/35'
                  : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
              }`}
            >
              {tr('1 Tjedan', '1 Week')}
            </button>
          </div>

          {/* Week navigation */}
          <div className="flex items-stretch bg-zinc-900 rounded-lg p-1 border border-zinc-800 gap-1">
            <button
              onClick={goWeekBack}
              title={tr('Prošli tjedan (-7 dana)', 'Previous week (-7 days)')}
              className="px-2 py-1 hover:bg-zinc-800 rounded text-zinc-400 hover:text-zinc-100 transition-colors flex flex-col items-center justify-center gap-0.5 group/nav"
            >
              <ChevronLeft className="w-4 h-4" />
              <span className="text-[8px] font-mono font-bold uppercase tracking-wider text-zinc-500 group-hover/nav:text-zinc-300 leading-none">{tr('-1 tjedan', '-1 week')}</span>
            </button>
            <button
              onClick={goToday}
              title={tr('Idi na današnji tjedan', 'Go to current week')}
              className="px-3 py-1 hover:bg-zinc-800 rounded text-[11px] font-mono font-bold text-volt-400 uppercase tracking-wider transition-colors flex flex-col items-center justify-center border-x border-zinc-800/80"
            >
              <span>{tr('Danas', 'Today')}</span>
            </button>
            <button
              onClick={goWeekForward}
              title={tr('Sljedeći tjedan (+7 dana)', 'Next week (+7 days)')}
              className="px-2 py-1 hover:bg-zinc-800 rounded text-zinc-400 hover:text-zinc-100 transition-colors flex flex-col items-center justify-center gap-0.5 group/nav"
            >
              <ChevronRight className="w-4 h-4" />
              <span className="text-[8px] font-mono font-bold uppercase tracking-wider text-zinc-500 group-hover/nav:text-zinc-300 leading-none">{tr('+1 tjedan', '+1 week')}</span>
            </button>
          </div>
        </div>
      </div>

        <div className="hidden md:grid grid-cols-8 border-b border-zinc-800 bg-zinc-900/95 font-mono font-bold text-[11px] text-zinc-400 uppercase tracking-[0.18em]">
          {dayNames.map((d, i) => <div key={i} className="py-2.5 short:py-1.5 px-3 border-r border-zinc-800/80">{d}</div>)}
          <div className="py-2.5 short:py-1.5 text-center bg-volt-400/10 text-volt-400 border-l border-zinc-800">{tr('Sažetak', 'Summary')}</div>
        </div>
      </div>

      <div ref={mobileScrollRef} className="flex md:hidden flex-col bg-zinc-950 gap-[1px] flex-1 overflow-y-auto">
        {mobileDays.map((dObj) => (
          <CalendarDay
            key={dObj.dateStr}
            dObj={dObj}
            dWorks={workoutsByDate[dObj.dateStr] || []}
            dPlans={planMarkersByDate[dObj.dateStr]}
            onPlanMarkerClick={handleOpenPlanMarker}
            isTdy={dObj.dateStr === todayStr}
            dWell={wellnessData[dObj.dateStr]}
            isDesktop={false}
            todayStr={todayStr}
            activeId={null}
            onSelectWorkout={onSelectWorkout}
            handleUnpair={handleUnpair}
            handlePair={handlePair}
            handleDeleteLocalActivity={handleDeleteLocalActivity}
            handleDeleteCompletedActivity={handleDeleteCompletedActivity}
            onViewActivity={setViewingActivity}
            onEditWorkout={handleOpenWorkoutOrRace}
            onAddWorkoutClick={setSelectedDateForNew}
          />
        ))}
      </div>

      <DndContext
        sensors={sensors}
        collisionDetection={pointerWithin}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
        onDragCancel={handleDragCancel}
      >
        <div
          ref={desktopScrollRef}
          onScroll={handleDesktopScroll}
          className={`hidden md:flex flex-1 flex-col bg-zinc-800 border-l border-zinc-800 gap-[1px] min-h-0 relative ${
            viewMode === 'threeWeeks' ? 'overflow-hidden' : 'overflow-y-auto'
          }`}
        >
          {(viewMode === 'continuous'
            ? continuousWeeks
            : viewMode === 'oneWeek'
            ? oneWeekList
            : threeWeeks
          ).map(({ days, isActive }) => (
            <CalendarWeekRow
              key={days[0].dateStr}
              days={days}
              isActive={isActive}
              isContinuous={viewMode === 'continuous'}
              isSingleWeek={viewMode === 'oneWeek'}
              todayStr={todayStr}
              workoutsByDate={workoutsByDate}
              planMarkersByDate={planMarkersByDate}
              wellnessData={wellnessData}
              activeId={activeId}
              onPlanMarkerClick={handleOpenPlanMarker}
              onSelectWorkout={onSelectWorkout}
              handleUnpair={handleUnpair}
              handlePair={handlePair}
              handleDeleteLocalActivity={handleDeleteLocalActivity}
              handleDeleteCompletedActivity={handleDeleteCompletedActivity}
              onViewActivity={setViewingActivity}
              onEditWorkout={handleOpenWorkoutOrRace}
              onAddWorkoutClick={setSelectedDateForNew}
            />
          ))}
        </div>

        <DragOverlay
          modifiers={[snapCenterToCursor]}
          dropAnimation={{
            duration: 200,
            easing: 'cubic-bezier(0.18, 0.67, 0.6, 1.22)',
          }}
        >
          {activeWorkout ? <DragOverlayCard workout={activeWorkout} activeWidth={activeWidth} /> : null}
        </DragOverlay>
      </DndContext>
    </div>
  );
}