import React, { useState, useMemo, useCallback } from 'react';
import { Activity, TrendingUp, AlertTriangle, Zap, CalendarDays } from 'lucide-react';
import { ComposedChart, Area, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ReferenceLine } from 'recharts';
import { useI18n } from '../i18n/I18nContext';

const CHART_MARGIN = { top: 10, right: 10, left: -20, bottom: 0 };
const AXIS_TICK = { fontSize: 11, fill: '#71717a', fontFamily: 'JetBrains Mono, monospace' };
const LEFT_DOMAIN = [0, 'auto'];
const TOOLTIP_CONTENT_STYLE = {
  borderRadius: '10px',
  backgroundColor: '#09090b',
  border: '1px solid #27272a',
  boxShadow: '0 12px 32px rgba(0,0,0,0.75)',
  fontFamily: 'JetBrains Mono, monospace',
  fontSize: '12px'
};
const TOOLTIP_LABEL_STYLE = { fontWeight: 'bold', color: '#f4f4f5', marginBottom: '4px' };
const ACTIVE_DOT_FITNESS = { r: 5, fill: '#38bdf8', stroke: '#09090b', strokeWidth: 2 };
const ACTIVE_DOT_FATIGUE = { r: 4, fill: '#a855f7', stroke: '#09090b', strokeWidth: 1.5 };

function getFormColor(tsb) {
  if (tsb > 25) return "text-amber-400";
  if (tsb >= 5 && tsb <= 25) return "text-volt-400";
  if (tsb >= -10 && tsb < 5) return "text-zinc-300";
  return "text-rose-500";
}

function getFormStatus(tsb, tr) {
  if (tsb > 25) return tr('Tranzicija / Gubitak forme', 'Transition / Detraining');
  if (tsb >= 5 && tsb <= 25) return tr('Optimalno · Spreman za utrku', 'Optimal · Race Ready');
  if (tsb >= -10 && tsb < 5) return tr('Produktivna zona treninga', 'Optimal Training Zone');
  return tr('Visoki zamor · Potreban odmor', 'High Fatigue · Recovery Needed');
}

function FilterButton({ label, value, active, onClick }) {
  return (
    <button 
      type="button"
      onClick={() => onClick(value)}
      className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
        active 
          ? 'bg-zinc-800 text-zinc-100 shadow-sm' 
          : 'text-zinc-400 hover:text-zinc-200'
      }`}
    >
      {label}
    </button>
  );
}

export default function FitnessTab({ wellnessData }) {
  const { tr, isEn } = useI18n();
  const [timeFilter, setTimeFilter] = useState('3M'); // '1M', '3M', '6M', '1Y'
  const [visibleLines, setVisibleLines] = useState({
    Fitness: true,
    Fatigue: true,
    Form: true
  });

  const todayStr = useMemo(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }, []);

  // 1. Pretvaramo objekt u niz i sortiramo (za danas koristimo actualCtl ako postoji za KPI kartice, a projekciju na grafu)
  const allChartData = useMemo(() => {
    if (!wellnessData || typeof wellnessData !== 'object') return [];
    return Object.entries(wellnessData)
      .map(([date, vals]) => {
        if (!vals) return null;
        const ctl = typeof vals.ctl === 'number' ? vals.ctl : Number(vals.ctl) || 0;
        const atl = typeof vals.atl === 'number' ? vals.atl : Number(vals.atl) || 0;
        const tsb = ctl - atl;
        const actCtl = vals.actualCtl != null ? Number(vals.actualCtl) : ctl;
        const actAtl = vals.actualAtl != null ? Number(vals.actualAtl) : atl;
        return {
          date: String(date),
          Fitness: Math.round(ctl),
          Fatigue: Math.round(atl),
          Form: Math.round(tsb),
          ActualFitness: Math.round(actCtl),
          ActualFatigue: Math.round(actAtl),
          ActualForm: Math.round(actCtl - actAtl)
        };
      })
      .filter(Boolean)
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [wellnessData]);

  // 2. Filtriramo podatke ovisno o odabranom periodu + 21 dan projekcije unaprijed
  const filteredChartData = useMemo(() => {
    if (!allChartData.length) return [];
    
    const today = new Date();
    const cutoffDate = new Date(today);

    if (timeFilter === '1M') cutoffDate.setMonth(today.getMonth() - 1);
    else if (timeFilter === '3M') cutoffDate.setMonth(today.getMonth() - 3);
    else if (timeFilter === '6M') cutoffDate.setMonth(today.getMonth() - 6);
    else if (timeFilter === '1Y') cutoffDate.setFullYear(today.getFullYear() - 1);

    const cutoffStr = `${cutoffDate.getFullYear()}-${String(cutoffDate.getMonth() + 1).padStart(2, '0')}-${String(cutoffDate.getDate()).padStart(2, '0')}`;

    const futureCap = new Date(today);
    futureCap.setDate(today.getDate() + 21);
    const futureCapStr = `${futureCap.getFullYear()}-${String(futureCap.getMonth() + 1).padStart(2, '0')}-${String(futureCap.getDate()).padStart(2, '0')}`;
    
    return allChartData.filter(d => d.date >= cutoffStr && d.date <= futureCapStr);
  }, [allChartData, timeFilter]);

  // 3. Podaci za DANAŠNJI dan (za velike kartice na vrhu — trenutna stvarna forma)
  const latest = useMemo(() => {
    if (!allChartData.length) return { Fitness: 0, Fatigue: 0, Form: 0 };
    const pastAndPresentData = allChartData.filter(d => d.date <= todayStr);
    const pt = pastAndPresentData.length > 0 
      ? pastAndPresentData[pastAndPresentData.length - 1] 
      : allChartData[0] || { Fitness: 0, Fatigue: 0, Form: 0 };
    return {
      Fitness: pt.ActualFitness ?? pt.Fitness,
      Fatigue: pt.ActualFatigue ?? pt.Fatigue,
      Form: pt.ActualForm ?? pt.Form
    };
  }, [allChartData, todayStr]);

  const hasTodayInChart = useMemo(() => {
    return filteredChartData.some(d => d.date === todayStr);
  }, [filteredChartData, todayStr]);

  const formatDateTick = useCallback((val) => {
    if (!val) return '';
    const d = new Date(val);
    if (isNaN(d.getTime())) return String(val);
    if (timeFilter === '1Y') {
      return `${d.getMonth() + 1}/${d.getFullYear().toString().slice(-2)}`;
    }
    return isEn ? `${d.getMonth() + 1}/${d.getDate()}` : `${d.getDate()}.${d.getMonth() + 1}.`;
  }, [timeFilter, isEn]);

  const toggleLine = useCallback((key) => {
    setVisibleLines(prev => ({ ...prev, [key]: !prev[key] }));
  }, []);

  return (
    <div className="max-w-[1600px] mx-auto flex flex-col gap-4 short:gap-3 animate-in fade-in pb-8 short:pb-3">
      
      {/* KARTICE STATUSNA FORMA */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 short:gap-2.5 shrink-0">
        <div className="carbon-panel rounded-xl p-4 md:p-5 short:p-3.5 flex flex-col justify-between hover:border-zinc-700 transition-colors">
          <div className="flex items-center justify-between gap-2 mb-1">
            <span className="text-xs font-medium text-zinc-400 flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-sky-400" />
              Fitness · CTL
            </span>
            <TrendingUp className="w-4 h-4 text-zinc-600" />
          </div>
          <div className="text-4xl md:text-[42px] short:text-3xl font-display font-bold telemetry-num text-zinc-100 my-1.5 short:my-0.5 leading-none">{latest.Fitness}</div>
          <div className="text-xs text-zinc-500 mt-1">{tr('42-dnevno kronično opterećenje', '42-day chronic training load')}</div>
        </div>

        <div className="carbon-panel rounded-xl p-4 md:p-5 short:p-3.5 flex flex-col justify-between hover:border-zinc-700 transition-colors">
          <div className="flex items-center justify-between gap-2 mb-1">
            <span className="text-xs font-medium text-zinc-400 flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-purple-400" />
              Fatigue · ATL
            </span>
            <Zap className="w-4 h-4 text-zinc-600" />
          </div>
          <div className="text-4xl md:text-[42px] short:text-3xl font-display font-bold telemetry-num text-zinc-100 my-1.5 short:my-0.5 leading-none">{latest.Fatigue}</div>
          <div className="text-xs text-zinc-500 mt-1">{tr('7-dnevni akutni zamor', '7-day acute training load')}</div>
        </div>

        <div className="carbon-panel rounded-xl p-4 md:p-5 short:p-3.5 flex flex-col justify-between hover:border-zinc-700 transition-colors">
          <div className="flex items-center justify-between gap-2 mb-1">
            <span className="text-xs font-medium text-zinc-400 flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-volt-400" />
              Form · TSB
            </span>
            <Activity className="w-4 h-4 text-zinc-600" />
          </div>
          <div className={`text-4xl md:text-[42px] short:text-3xl font-display font-bold telemetry-num my-1.5 short:my-0.5 leading-none ${getFormColor(latest.Form)}`}>{latest.Form > 0 ? `+${latest.Form}` : latest.Form}</div>
          <div className="text-xs font-medium mt-1 text-zinc-400">{getFormStatus(latest.Form, tr)}</div>
        </div>
      </div>

      {/* GRAFIKON KARTICA */}
      <div className="carbon-panel rounded-xl p-4 md:p-5 short:p-3.5 flex flex-col">
        
        {/* ZAGLAVLJE GRAFA S FILTERIMA */}
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between mb-4 short:mb-2.5 gap-3">
          <div>
            <h3 className="text-zinc-100 font-sans font-semibold tracking-tight text-base md:text-lg">Performance Management Chart</h3>
            <p className="text-xs text-zinc-500 mt-0.5">{tr('Praćenje forme, zamora i projekcije sljedećih 21 dan', 'Fitness, fatigue, and 21-day form projection')}</p>
          </div>
          
          <div className="flex items-center gap-0.5 bg-zinc-950 p-0.5 rounded-lg border border-zinc-800/90 w-full sm:w-auto overflow-x-auto shrink-0">
            <CalendarDays className="w-3.5 h-3.5 text-zinc-500 ml-2 mr-1 shrink-0" />
            <FilterButton label="1M" value="1M" active={timeFilter === '1M'} onClick={setTimeFilter} />
            <FilterButton label="3M" value="3M" active={timeFilter === '3M'} onClick={setTimeFilter} />
            <FilterButton label="6M" value="6M" active={timeFilter === '6M'} onClick={setTimeFilter} />
            <FilterButton label="1Y" value="1Y" active={timeFilter === '1Y'} onClick={setTimeFilter} />
          </div>
        </div>

        {/* INTERAKTIVNA KORISNIČKA LEGENDA (Sprječava Recharts v3 Legend dispatcher crash) */}
        <div className="flex flex-wrap items-center justify-center gap-2 sm:gap-3 mb-4 short:mb-2 select-none">
          <button
            type="button"
            onClick={() => toggleLine('Fitness')}
            className={`flex items-center gap-2 px-3 py-1 rounded-lg border text-xs font-medium transition-colors ${
              visibleLines.Fitness 
                ? 'bg-zinc-950/90 border-zinc-700/90 text-zinc-200' 
                : 'bg-zinc-950/50 border-zinc-800/70 text-zinc-600 line-through opacity-60 hover:opacity-80'
            }`}
          >
            <span className={`w-2 h-2 rounded-full ${visibleLines.Fitness ? 'bg-sky-400' : 'bg-zinc-600'}`} />
            <span>CTL Fitness</span>
          </button>

          <button
            type="button"
            onClick={() => toggleLine('Fatigue')}
            className={`flex items-center gap-2 px-3 py-1 rounded-lg border text-xs font-medium transition-colors ${
              visibleLines.Fatigue 
                ? 'bg-zinc-950/90 border-zinc-700/90 text-zinc-200' 
                : 'bg-zinc-950/50 border-zinc-800/70 text-zinc-600 line-through opacity-60 hover:opacity-80'
            }`}
          >
            <span className={`w-2 h-2 rounded-full ${visibleLines.Fatigue ? 'bg-purple-400' : 'bg-zinc-600'}`} />
            <span>ATL Fatigue</span>
          </button>

          <button
            type="button"
            onClick={() => toggleLine('Form')}
            className={`flex items-center gap-2 px-3 py-1 rounded-lg border text-xs font-medium transition-colors ${
              visibleLines.Form 
                ? 'bg-zinc-950/90 border-zinc-700/90 text-zinc-200' 
                : 'bg-zinc-950/50 border-zinc-800/70 text-zinc-600 line-through opacity-60 hover:opacity-80'
            }`}
          >
            <span className={`w-2 h-2 rounded-full ${visibleLines.Form ? 'bg-amber-400' : 'bg-zinc-600'}`} />
            <span>TSB Form</span>
          </button>
        </div>
        
        {filteredChartData.length > 0 ? (
          <div className="w-full h-[360px] md:h-[440px] short:h-[260px] vshort:h-[210px] min-h-[300px] short:min-h-[195px] relative">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={filteredChartData} margin={CHART_MARGIN}>
                <defs>
                  <linearGradient id="ctlAreaFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#38bdf8" stopOpacity={0.28} />
                    <stop offset="100%" stopColor="#38bdf8" stopOpacity={0.0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#23252c" />
                <XAxis 
                  dataKey="date" 
                  tick={AXIS_TICK} 
                  tickMargin={10}
                  stroke="#27272a"
                  tickFormatter={formatDateTick}
                />
                <YAxis yAxisId="left" tick={AXIS_TICK} stroke="#27272a" domain={LEFT_DOMAIN} />
                <YAxis yAxisId="right" orientation="right" tick={AXIS_TICK} stroke="#27272a" />
                
                <ReferenceLine yAxisId="right" y={25} stroke="#f59e0b" strokeDasharray="3 3" opacity={0.25} />
                <ReferenceLine yAxisId="right" y={5} stroke="#a3e635" strokeDasharray="3 3" opacity={0.35} />
                <ReferenceLine yAxisId="right" y={-10} stroke="#f43f5e" strokeDasharray="3 3" opacity={0.3} />
                {hasTodayInChart && (
                  <ReferenceLine x={todayStr} yAxisId="left" stroke="#a3e635" strokeWidth={1.5} strokeDasharray="4 4" />
                )}

                <Tooltip 
                  contentStyle={TOOLTIP_CONTENT_STYLE}
                  labelStyle={TOOLTIP_LABEL_STYLE}
                />
                
                {visibleLines.Fitness && (
                  <Area 
                    yAxisId="left" 
                    type="monotone" 
                    dataKey="Fitness" 
                    stroke="#38bdf8" 
                    strokeWidth={2.5} 
                    fill="url(#ctlAreaFill)"
                    dot={false} 
                    activeDot={ACTIVE_DOT_FITNESS} 
                    name="Fitness (CTL)" 
                    isAnimationActive={false}
                  />
                )}
                {visibleLines.Fatigue && (
                  <Line 
                    yAxisId="left" 
                    type="monotone" 
                    dataKey="Fatigue" 
                    stroke="#a855f7" 
                    strokeWidth={2} 
                    dot={false} 
                    activeDot={ACTIVE_DOT_FATIGUE} 
                    opacity={0.85} 
                    name="Fatigue (ATL)" 
                    isAnimationActive={false}
                  />
                )}
                {visibleLines.Form && (
                  <Line 
                    yAxisId="right" 
                    type="step" 
                    dataKey="Form" 
                    stroke="#f59e0b" 
                    strokeWidth={2} 
                    dot={false} 
                    name="Form (TSB)" 
                    isAnimationActive={false}
                  />
                )}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <div className="h-64 flex flex-col items-center justify-center text-center px-4 text-zinc-500 font-medium gap-1.5 bg-zinc-950/60 rounded-xl border border-dashed border-zinc-800">
            <p className="text-zinc-300 font-display font-bold uppercase tracking-wide text-base">
              {tr('Nema zabilježene telemetrije forme', 'No fitness telemetry recorded yet')}
            </p>
            <p className="text-xs font-mono text-zinc-500">
              {tr(
                'Odvozi trening na trenažeru, sinkroniziraj Intervals.icu ili uvezi .FIT/.TCX datoteku.',
                'Complete a ride on the trainer, sync Intervals.icu, or import a .FIT/.TCX file.'
              )}
            </p>
          </div>
        )}
      </div>

    </div>
  );
}
