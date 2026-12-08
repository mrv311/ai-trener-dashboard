import React, { useState, useEffect, useMemo, useRef } from 'react';
import { X, Download, Activity, Heart, Zap, Clock, TrendingUp, BarChart2, Database, Pencil, Check, Loader2, Upload, Trash2, Sparkles, Dumbbell, Footprints, Waves, FileText, Image as ImageIcon, ExternalLink } from 'lucide-react';
import { downloadActivityFitFile, getActivityStreams, updateActivityName, deleteActivityFromIntervals } from '../services/intervalsApi';
import { uploadFitToStrava } from '../services/stravaService';
import { calculateEF, calculateVI, calculateCogganMetrics, calculateAerobicDecoupling } from '../utils/performanceMetrics';
import { exportFITFromStream, buildFitUint8ArrayFromStream } from '../utils/exportUtils';
import { supabase } from '../services/supabaseClient';
import { AreaChart, Area, XAxis, YAxis, Tooltip as RechartsTooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { parseFitFile, validateFitFile, calculateTSS } from '../utils/fitParser';
import WorkoutAIAnalysisPanel from './ai/WorkoutAIAnalysisPanel';
import RideCardModal from './RideCardModal';
import { flattenStructuredSteps, parseIntervalsCode } from '../utils/workoutParser';
import { getWorkoutSportKind, getSportLabel } from '../utils/sportTypes';
import { useI18n } from '../i18n/I18nContext';

const renderModalSportIcon = (sportKind, className) => {
  switch (sportKind) {
    case 'strength': return <Dumbbell className={className} />;
    case 'run': return <Footprints className={className} />;
    case 'swim': return <Waves className={className} />;
    default: return <Activity className={className} />;
  }
};

const formatDur = (mins) => {
  if (!mins) return '-';
  const h = Math.floor(mins / 60);
  return `${h > 0 ? h + 'h ' : ''}${String(Math.floor(mins % 60)).padStart(2, '0')}m`;
};

const formatSeconds = (secs) => {
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
};

// Parsira stream podatke koji mogu biti u Intervals formatu ili lokalnom formatu
const parseStreamData = (raw) => {
  if (!raw || !Array.isArray(raw) || raw.length === 0) {
    console.log('[parseStreamData] Nema podataka ili nije array');
    return [];
  }

  console.log('[parseStreamData] Primljeno:', raw.length, 'točaka, prvi element:', raw[0]);

  // Lokalni format: [{ t, p, hr, cad, spd, dist }] ili [{ time, power, hr, cadence }]
  if ('p' in raw[0] || 'watts' in raw[0] || 'power' in raw[0] || 'hr' in raw[0] || 't' in raw[0] || 'time' in raw[0]) {
    console.log('[parseStreamData] Detektiran lokalni format');
    return raw.map((pt, i) => ({
      t: pt.t !== undefined ? pt.t : (pt.time !== undefined ? pt.time : i),
      time: pt.t !== undefined ? pt.t : (pt.time !== undefined ? pt.time : i),
      p: pt.p || pt.watts || pt.power || 0,
      watts: pt.p || pt.watts || pt.power || 0,
      hr: pt.hr || pt.heartrate || 0,
      cad: pt.cad || pt.cadence || 0,
      spd: pt.spd || pt.velocity_smooth || 0
    }));
  }

  // Intervals format: [{ type: 'watts', data: [...] }, ...]
  if ('type' in raw[0] && 'data' in raw[0]) {
    console.log('[parseStreamData] Detektiran Intervals.icu format');
    const getStream = (type) => raw.find(s => s.type === type)?.data || [];
    const watts = getStream('watts');
    const hr = getStream('heartrate');
    const cad = getStream('cadence');
    const spd = getStream('velocity_smooth');
    const timeStream = getStream('time');

    const maxLen = Math.max(watts.length, hr.length, cad.length, spd.length);
    const res = [];
    for (let i = 0; i < maxLen; i++) {
      res.push({
        t: timeStream[i] !== undefined ? timeStream[i] : i,
        time: timeStream[i] !== undefined ? timeStream[i] : i,
        p: watts[i] || 0,
        watts: watts[i] || 0,
        hr: hr[i] || 0,
        cad: cad[i] || 0,
        spd: spd[i] ? (spd[i] * 3.6) : 0 // Intervals spd is m/s
      });
    }
    return res;
  }

  console.warn('[parseStreamData] Nepoznat format podataka');
  return [];
};

export default function ActivityDetailModal({
  activity,
  isOpen,
  onClose,
  intervalsId,
  intervalsKey,
  stravaConnection = null,
  onUpdateStravaConnection = null,
  userId,
  userProfile,
  workouts = [],
  wellnessData = {},
  onAddWorkoutToCalendar,
  onStartWorkoutInTrainer
}) {
  const { lang, tr, tCat } = useI18n();
  const [isDownloading, setIsDownloading] = useState(false);
  const [streamsData, setStreamsData] = useState([]);
  const [isLoadingStreams, setIsLoadingStreams] = useState(false);
  const [userFtp, setUserFtp] = useState(200);
  const [streamMetrics, setStreamMetrics] = useState({ np: 0, avgPower: 0, maxPower: 0, avgHr: 0 });
  const [supabaseMetrics, setSupabaseMetrics] = useState(null);
  const [dataSource, setDataSource] = useState(null); // 'intervals' | 'supabase' | null
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [isSavingTitle, setIsSavingTitle] = useState(false);
  const [displayTitle, setDisplayTitle] = useState('');
  const [isUploading, setIsUploading] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [showRideCard, setShowRideCard] = useState(false);
  const [stravaSendState, setStravaSendState] = useState({ status: null, error: null, activityUrl: null });
  const titleInputRef = useRef(null);
  const fileInputRef = useRef(null);
  const aiSectionRef = useRef(null);

  // Učitaj FTP iz profila
  useEffect(() => {
    if (userProfile?.ftp && Number(userProfile.ftp) > 0) {
      setUserFtp(Number(userProfile.ftp));
      return;
    }
    try {
      const stored = JSON.parse(localStorage.getItem(`ai_trener_profile_${userId || 'guest'}`) || localStorage.getItem('ai_trener_profile') || '{}');
      const fallbackFtp = Number(stored.ftp) || Number(localStorage.getItem('ai_trener_user_ftp'));
      if (fallbackFtp > 0) setUserFtp(fallbackFtp);
    } catch (e) { }
  }, [userProfile?.ftp, userId]);

  // Sync displayTitle s activity.title kad se modal otvori
  useEffect(() => {
    if (activity) {
      setDisplayTitle(activity.title || tr('Trening', 'Workout'));
      setShowRideCard(false);
      setStravaSendState({ status: null, error: null, activityUrl: null });
    }
  }, [activity?.id]); // Samo kad se aktivnost promijeni, NE na svaki re-render

  useEffect(() => {
    if (isEditingTitle && titleInputRef.current) {
      titleInputRef.current.focus();
      titleInputRef.current.select();
    }
  }, [isEditingTitle]);

  const handleStartEditTitle = () => {
    setEditTitle(displayTitle);
    setIsEditingTitle(true);
  };

  const handleCancelEdit = () => {
    setIsEditingTitle(false);
  };

  const handleSaveTitle = async () => {
    // Čitaj direktno iz DOM-a da izbjegnemo stale closure
    const newName = titleInputRef.current?.value?.trim();

    console.log('[Rename] saving:', newName, 'current:', displayTitle);

    if (!newName || newName === displayTitle) {
      setIsEditingTitle(false);
      return;
    }

    setIsSavingTitle(true);
    try {
      // 1. Pokušaj Intervals.icu (samo za Intervals aktivnosti kada su ključevi postavljeni)
      const realActId = activity.actId || activity.id?.toString().replace('act-', '');
      if (!activity.isSupabase && intervalsId && intervalsKey && realActId) {
        try {
          await updateActivityName(intervalsId, intervalsKey, realActId, newName);
        } catch (apiErr) {
          console.warn('[Rename] Intervals.icu skipped:', apiErr.message);
        }
      }

      // 2. Ažuriraj u localStorage ako postoji lokalni zapis
      try {
        const localKey = `ai_trener_local_completed_activities_${userId || 'guest'}`;
        const localList = JSON.parse(localStorage.getItem(localKey) || '[]');
        let changedLocal = false;
        const updatedList = localList.map(item => {
          if (String(item.id) === String(activity.supabaseId) || (activity.started_at && item.started_at === activity.started_at)) {
            changedLocal = true;
            return { ...item, title: newName };
          }
          return item;
        });
        if (changedLocal) {
          localStorage.setItem(localKey, JSON.stringify(updatedList));
        }
      } catch (e) { }

      // 3. Spremi u Supabase (samo za prijavljenog korisnika i pravi Supabase zapis)
      if (userId && userId !== 'guest') {
        let sbId = supabaseMetrics?.id || activity.supabaseId;
        if (!sbId && activity.date) {
          const { data } = await supabase
            .from('completed_activities')
            .select('id')
            .eq('user_id', userId)
            .gte('started_at', `${activity.date}T00:00:00`)
            .lte('started_at', `${activity.date}T23:59:59`)
            .order('started_at', { ascending: false })
            .limit(1);
          if (data?.[0]) sbId = data[0].id;
        }
        if (sbId && !String(sbId).startsWith('local_act_')) {
          await supabase.from('completed_activities').update({ title: newName }).eq('id', sbId);
        }
      }

      setDisplayTitle(newName);
      window.dispatchEvent(new CustomEvent('activity-title-updated', { detail: { activityId: activity.id, newTitle: newName } }));
    } catch (err) {
      console.error('[Rename] error:', err);
    } finally {
      setIsSavingTitle(false);
      setIsEditingTitle(false);
    }
  };

  const handleTitleKeyDown = (e) => {
    if (e.key === 'Enter') { e.preventDefault(); handleSaveTitle(); }
    if (e.key === 'Escape') handleCancelEdit();
  };

  useEffect(() => {
    if (!isOpen || !activity) {
      setStreamsData([]);
      setSupabaseMetrics(null);
      setDataSource(null);
      return;
    }

    let mounted = true;

    const fetchData = async () => {
      setIsLoadingStreams(true);
      setDataSource(null);

      const applyLocalRecord = (record) => {
        if (!record || !mounted) return false;
        setDataSource('supabase');
        setSupabaseMetrics(record);
        setStreamMetrics({
          np: record.np || 0,
          avgPower: record.avg_power || 0,
          maxPower: 0,
          avgHr: record.avg_hr || 0
        });

        if (record.stream_data && record.stream_data.length > 0) {
          const parsedData = parseStreamData(record.stream_data);
          const step = Math.max(1, Math.ceil(parsedData.length / 3000));
          const finalData = [];
          let maxP = 0;

          for (let i = 0; i < parsedData.length; i += step) {
            const pt = parsedData[i];
            if (pt.watts > maxP) maxP = pt.watts;
            finalData.push({ time: pt.time, watts: pt.watts, hr: pt.hr });
          }

          if (maxP > 0 && mounted) {
            setStreamMetrics(prev => ({ ...prev, maxPower: maxP }));
          }
          if (mounted) setStreamsData(finalData);
        }
        return true;
      };

      // 0. Ako je ErgVibe aktivnost (Supabase ili localStorage Gost/offline), dohvati direktno
      if (activity.isSupabase && activity.supabaseId) {
        const isLocalOnlyId = String(activity.supabaseId).startsWith('local_act_') || userId === 'guest';

        let resolvedRecord = null;

        if (!isLocalOnlyId && userId) {
          try {
            const { data, error } = await supabase
              .from('completed_activities')
              .select('id, started_at, title, workout_source, avg_power, np, avg_hr, avg_cadence, tss, if_factor, work_kj, duration_seconds, distance_m, avg_speed_kmh, ftp_used, stream_data')
              .eq('id', activity.supabaseId)
              .single();

            if (!error && data) {
              resolvedRecord = data;
            }
          } catch (err) {
            console.error('[ActivityDetail] Supabase greška:', err);
          }
        }

        // Fallback ili primarni izvor za Gosta iz localStorage-a
        if (!resolvedRecord || !resolvedRecord.stream_data) {
          try {
            const localList = JSON.parse(localStorage.getItem(`ai_trener_local_completed_activities_${userId || 'guest'}`) || '[]');
            const localMatch = localList.find(item => {
              if (String(item.id) === String(activity.supabaseId)) return true;
              if (activity.started_at && item.started_at) {
                return Math.abs(new Date(item.started_at).getTime() - new Date(activity.started_at).getTime()) < 60000;
              }
              return false;
            });
            if (localMatch) {
              resolvedRecord = resolvedRecord ? { ...localMatch, ...resolvedRecord, stream_data: resolvedRecord.stream_data || localMatch.stream_data } : localMatch;
            }
          } catch (e) { }
        }

        if (resolvedRecord) {
          applyLocalRecord(resolvedRecord);
        }

        if (mounted) setIsLoadingStreams(false);
        return;
      }

      // 1. Pokušaj Intervals.icu streamove
      let intervalsSuccess = false;
      if (intervalsId && intervalsKey && (activity.id || activity.actId)) {
        try {
          const realActivityId = activity.actId || activity.id.toString().replace('act-', '');
          const rawStreams = await getActivityStreams(intervalsId, intervalsKey, realActivityId);

          if (!mounted) return;

          const getStream = (type) => rawStreams.find(s => s.type === type)?.data || [];
          const wattsStream = getStream('watts');
          const hrStream = getStream('heartrate');

          if (wattsStream.length > 0 || hrStream.length > 0) {
            intervalsSuccess = true;
            if (!mounted) return;

            setDataSource('intervals');

            let maxP = 0;
            let totalHr = 0; let validHr = 0;
            for (let i = 0; i < wattsStream.length; i++) {
              if (wattsStream[i] > maxP) maxP = wattsStream[i];
            }
            for (let i = 0; i < hrStream.length; i++) {
              if (hrStream[i] > 0) { totalHr += hrStream[i]; validHr++; }
            }

            const cMetrics = calculateCogganMetrics(wattsStream, userFtp);
            if (mounted) {
              setStreamMetrics({
                np: cMetrics.np,
                avgPower: cMetrics.avgPower,
                maxPower: maxP,
                avgHr: validHr > 0 ? Math.round(totalHr / validHr) : 0
              });
            }

            let maxLength = Math.max(wattsStream.length, hrStream.length);
            const step = Math.max(1, Math.ceil(maxLength / 3000));
            const finalData = [];
            for (let i = 0; i < maxLength; i += step) {
              finalData.push({ time: i, watts: wattsStream[i] || 0, hr: hrStream[i] || 0 });
            }
            if (mounted) setStreamsData(finalData);
          }
        } catch (err) {
          console.warn("Intervals.icu streams nedostupni:", err.message);
        }
      }

      // 2. Fallback: Supabase completed_activities (po datumu, samo za prijavljene korisnike)
      if (!intervalsSuccess && mounted && userId && userId !== 'guest') {
        try {
          const actDate = activity.date;

          if (actDate) {
            const dayStart = `${actDate}T00:00:00`;
            const dayEnd = `${actDate}T23:59:59`;

            const { data, error } = await supabase
              .from('completed_activities')
              .select('id, started_at, title, workout_source, avg_power, np, avg_hr, avg_cadence, tss, if_factor, work_kj, duration_seconds, distance_m, avg_speed_kmh, ftp_used, stream_data')
              .eq('user_id', userId)
              .gte('started_at', dayStart)
              .lte('started_at', dayEnd)
              .order('started_at', { ascending: false })
              .limit(1);

            if (!mounted) return;

            if (!error && data && data.length > 0) {
              applyLocalRecord(data[0]);
            }
          }
        } catch (err) {
          console.error("[ActivityDetail] Supabase fallback error:", err);
        }
      }

      if (mounted) setIsLoadingStreams(false);
    };

    fetchData();
    return () => { mounted = false; };
  }, [activity, isOpen, intervalsId, intervalsKey, userFtp, userId]);

  const maxPowerStream = useMemo(() => {
    if (!streamsData.length) return 300;
    let md = Math.max(...streamsData.map(d => d.watts));
    return md > 0 ? md : 300;
  }, [streamsData]);

  const decouplingInfo = useMemo(() => {
    return calculateAerobicDecoupling(streamsData, userFtp);
  }, [streamsData, userFtp]);

  const rideCardPayload = useMemo(() => {
    if (!showRideCard || !activity) return null;
    const sbData = supabaseMetrics || {};
    const validHrs = streamsData.map((d) => Number(d?.hr || 0)).filter((v) => v > 35);
    const maxHrFromStream = validHrs.length > 0 ? Math.max(...validHrs) : 0;
    const durMin = activity.duration || (sbData.duration_seconds ? Math.round(sbData.duration_seconds / 60) : 0);
    const durationSeconds =
      Number(sbData.duration_seconds) ||
      (streamsData.length > 1 ? Number(streamsData[streamsData.length - 1]?.time || 0) : 0) ||
      durMin * 60;
    const npVal = activity.np || streamMetrics.np || sbData.np || 0;
    const avgPwrVal = activity.average_power || streamMetrics.avgPower || sbData.avg_power || 0;
    const avgHrVal = activity.average_heartrate || streamMetrics.avgHr || sbData.avg_hr || 0;
    const tssVal = activity.tss || activity.icu_training_load || sbData.tss || 0;
    const distMeters = Number(sbData.distance_m || activity.distance || 0);
    const distKm = distMeters > 500 ? distMeters / 1000 : distMeters;
    const speedKmh =
      Number(sbData.avg_speed_kmh) ||
      (distKm > 0 && durationSeconds > 0 ? distKm / (durationSeconds / 3600) : 0);
    const sourceBadge =
      activity.type === 'VirtualRide' || dataSource === 'supabase'
        ? 'INDOOR · ERGVIBE'
        : dataSource === 'intervals'
          ? 'INTERVALS.ICU SYNC'
          : 'CYCLING TELEMETRY';
    const ftpVal = Number(sbData.ftp_used || userFtp || 200);
    let resolvedSteps = [];
    if (Array.isArray(activity.steps) && activity.steps.length > 0) {
      resolvedSteps = activity.steps;
    } else if (activity.workout_doc?.steps && Array.isArray(activity.workout_doc.steps)) {
      resolvedSteps = flattenStructuredSteps(activity.workout_doc.steps, ftpVal, activity.workout_doc.ftp);
    } else if (typeof activity.workout_doc === 'string' && activity.workout_doc.trim()) {
      const parsed = parseIntervalsCode(activity.workout_doc, ftpVal);
      if (parsed?.allSteps?.length > 0) resolvedSteps = parsed.allSteps;
    }

    return {
      title: displayTitle || activity.title || tr('Trening', 'Workout'),
      category: activity.category ? tCat(activity.category) : '',
      date: sbData.started_at || activity.started_at || activity.date,
      modeBadge: sourceBadge,
      durationSeconds,
      avgPower: avgPwrVal,
      np: npVal,
      ifFactor: sbData.if_factor || (npVal && ftpVal ? (npVal / ftpVal).toFixed(2) : 0),
      tss: tssVal,
      workKj: sbData.work_kj || activity.work_kj || 0,
      avgHr: avgHrVal,
      maxHr: Number(activity.max_heartrate || maxHrFromStream || 0),
      avgCadence: Number(sbData.avg_cadence || activity.average_cadence || 0),
      distanceKm: distKm,
      avgSpeedKmh: speedKmh,
      ef: calculateEF(npVal, avgHrVal),
      decoupling: decouplingInfo?.decoupling ?? null,
      ftp: ftpVal,
      weight: Number(sbData.weight_kg || userProfile?.weight || 0) || null,
      steps: resolvedSteps,
      stream: streamsData
    };
  }, [
    showRideCard,
    activity,
    supabaseMetrics,
    streamsData,
    streamMetrics,
    dataSource,
    displayTitle,
    userFtp,
    userProfile?.weight,
    decouplingInfo,
    tr,
    tCat
  ]);

  if (!isOpen || !activity) return null;

  const handleDownload = async () => {
    try {
      setIsDownloading(true);

      // 1. Ako imamo lokalne/ErgVibe stream podatke, generiraj standardni .FIT direktno u pregledniku!
      if (supabaseMetrics?.stream_data && Array.isArray(supabaseMetrics.stream_data) && supabaseMetrics.stream_data.length > 0) {
        const firstPt = supabaseMetrics.stream_data[0];
        const streamForExport = ('t' in firstPt || 'time' in firstPt)
          ? supabaseMetrics.stream_data
          : parseStreamData(supabaseMetrics.stream_data);
        const startIso = supabaseMetrics.started_at || activity.started_at || (activity.date ? `${activity.date}T12:00:00` : new Date().toISOString());
        exportFITFromStream(streamForExport, displayTitle || activity.title || tr('Trening', 'Workout'), startIso);
        return;
      }

      // 2. Inače preuzmi originalni .FIT s Intervals.icu (ako je aktivnost s Intervals.icu i ključevi postoje)
      if (!activity.isSupabase && intervalsId && intervalsKey) {
        const realActivityId = activity.actId || activity.id.toString().replace('act-', '');
        await downloadActivityFitFile(intervalsId, intervalsKey, realActivityId);
        return;
      }

      throw new Error(tr('Za ovu aktivnost nisu pronađeni detaljni stream podaci za .FIT izvoz.', 'No detailed stream data found for .FIT export for this activity.'));
    } catch (error) {
      alert(error.message);
    } finally {
      setIsDownloading(false);
    }
  };

  const isStravaConnected = Boolean(stravaConnection?.accessToken || stravaConnection?.refreshToken);
  const canSendToStrava = Boolean(
    isStravaConnected &&
    supabaseMetrics?.stream_data &&
    Array.isArray(supabaseMetrics.stream_data) &&
    supabaseMetrics.stream_data.length > 0
  );

  const handleSendToStrava = async () => {
    if (!canSendToStrava || stravaSendState.status === 'uploading') return;
    setStravaSendState({ status: 'uploading', error: null, activityUrl: null });
    try {
      const firstPt = supabaseMetrics.stream_data[0];
      const streamForExport = ('t' in firstPt || 'time' in firstPt)
        ? supabaseMetrics.stream_data
        : parseStreamData(supabaseMetrics.stream_data);
      const startIso = supabaseMetrics.started_at || activity.started_at || (activity.date ? `${activity.date}T12:00:00` : new Date().toISOString());
      const built = buildFitUint8ArrayFromStream(streamForExport, startIso);
      if (!built || !built.uint8) {
        throw new Error(tr('Nije moguće generirati .FIT datoteku za ovu aktivnost.', 'Unable to generate .FIT file for this activity.'));
      }

      const res = await uploadFitToStrava(
        stravaConnection,
        built.uint8,
        {
          name: displayTitle || activity.title || tr('ErgVibe Trening', 'ErgVibe Workout'),
          startedAt: startIso,
          trainer: true
        },
        onUpdateStravaConnection
      );

      setStravaSendState({
        status: res?.isDuplicate ? 'duplicate' : 'uploaded',
        error: null,
        activityUrl: res?.activityUrl || null
      });
    } catch (err) {
      setStravaSendState({
        status: 'error',
        error: err.message || tr('Greška pri slanju na Stravu.', 'Failed to upload to Strava.'),
        activityUrl: null
      });
    }
  };

  const handleFileUpload = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;

    const validation = validateFitFile(file);
    if (!validation.valid) {
      alert(validation.error);
      return;
    }

    setIsUploading(true);
    try {
      const fitData = await parseFitFile(file);

      if (!fitData.tss && fitData.np && userFtp) {
        fitData.tss = calculateTSS(fitData.np, fitData.duration_seconds, userFtp);
      }

      const weightKg = userProfile?.weight || 75;

      const activityData = {
        started_at: fitData.started_at,
        title: activity.title || displayTitle || tr('Garmin Trening', 'Garmin Workout'),
        workout_source: 'garmin',
        duration_seconds: fitData.duration_seconds,
        avg_power: fitData.avg_power,
        np: fitData.np,
        avg_hr: fitData.avg_hr,
        avg_cadence: fitData.avg_cadence,
        tss: fitData.tss,
        if_factor: fitData.if_factor,
        work_kj: fitData.work_kj,
        distance_m: fitData.distance_m,
        avg_speed_kmh: fitData.avg_speed_kmh,
        ftp_used: userFtp,
        weight_kg: weightKg,
        stream_data: fitData.stream_data
      };

      // Ažuriraj u localStorage
      const localKey = `ai_trener_local_completed_activities_${userId || 'guest'}`;
      const localList = JSON.parse(localStorage.getItem(localKey) || '[]');
      if (activity.isSupabase && activity.supabaseId && localList.some(item => String(item.id) === String(activity.supabaseId))) {
        const updatedLocal = localList.map(item => String(item.id) === String(activity.supabaseId) ? { ...item, ...activityData } : item);
        localStorage.setItem(localKey, JSON.stringify(updatedLocal));
      } else if (userId === 'guest') {
        const newLocal = { id: 'local_act_' + Date.now(), ...activityData };
        localStorage.setItem(localKey, JSON.stringify([newLocal, ...localList].slice(0, 50)));
      }

      // Ako je prijavljeni korisnik, ažuriraj/unesi i u Supabase
      if (userId && userId !== 'guest') {
        if (activity.isSupabase && activity.supabaseId && !String(activity.supabaseId).startsWith('local_act_')) {
          const { error } = await supabase
            .from('completed_activities')
            .update(activityData)
            .eq('id', activity.supabaseId);
          if (error) throw error;
        } else {
          const { error } = await supabase
            .from('completed_activities')
            .insert([{ ...activityData, user_id: userId }]);
          if (error) throw error;
        }
      }

      window.dispatchEvent(new CustomEvent('activity-title-updated', { detail: { activityId: 'refresh', newTitle: '' } }));
      onClose();
    } catch (error) {
      console.error('[ActivityDetailModal] Greška pri uploadu:', error);
      alert(tr('Greška pri importu FIT datoteke: ', 'Error importing FIT file: ') + error.message);
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleDeleteActivity = async () => {
    const icuActId = activity.matchedIntervalsActId
      ? String(activity.matchedIntervalsActId)
      : (!activity.isSupabase && (activity.actId || activity.id))
        ? String(activity.actId || activity.id).replace(/^act-/, '')
        : null;
    const willDeleteOnIntervals = Boolean(icuActId && intervalsKey);

    const confirmMsg = willDeleteOnIntervals
      ? tr(
          'Sigurno želiš trajno obrisati ovaj trening iz ErgVibe kalendara I s Intervals.icu? Ova radnja se ne može poništiti.',
          'Are you sure you want to permanently delete this workout from both ErgVibe and Intervals.icu? This action cannot be undone.'
        )
      : tr(
          'Sigurno želiš obrisati ovaj trening? Ova radnja se ne može poništiti.',
          'Are you sure you want to delete this workout? This action cannot be undone.'
        );

    if (!window.confirm(confirmMsg)) {
      return;
    }

    setIsDeleting(true);
    try {
      const targetStartMs = activity.started_at ? new Date(activity.started_at).getTime() : NaN;

      // 1. Obriši iz Supabase ako je prijavljeni korisnik
      if (userId && userId !== 'guest') {
        if (activity.isSupabase && activity.supabaseId && !String(activity.supabaseId).startsWith('local_act_')) {
          const { error } = await supabase
            .from('completed_activities')
            .delete()
            .eq('id', activity.supabaseId)
            .eq('user_id', userId);
          if (error) {
            console.warn('[ActivityDetailModal] Supabase delete warning:', error);
          }
        } else if (Number.isFinite(targetStartMs)) {
          // Pokrij i slučaj brisanja preko local_act_ ili Intervals.icu kartice koja ima odgovarajući Supabase zapis
          const winStart = new Date(targetStartMs - 60000).toISOString();
          const winEnd = new Date(targetStartMs + 60000).toISOString();
          await supabase
            .from('completed_activities')
            .delete()
            .eq('user_id', userId)
            .gte('started_at', winStart)
            .lte('started_at', winEnd);
        }
      }

      // 2. Ukloni iz localStorage-a (po ID-u ILI po started_at unutar ±60s kako se backup ne bi vratio!)
      try {
        const localKey = `ai_trener_local_completed_activities_${userId || 'guest'}`;
        const localList = JSON.parse(localStorage.getItem(localKey) || '[]');
        const updatedLocal = localList.filter((item) => {
          if (activity.supabaseId != null && String(item.id) === String(activity.supabaseId)) return false;
          if (Number.isFinite(targetStartMs) && item.started_at) {
            const itemMs = new Date(item.started_at).getTime();
            if (Number.isFinite(itemMs) && Math.abs(itemMs - targetStartMs) < 60000) return false;
          }
          return true;
        });
        localStorage.setItem(localKey, JSON.stringify(updatedLocal));
      } catch (e) {
        console.warn('[ActivityDetailModal] localStorage cleanup warning:', e);
      }

      // 3. Ako postoji povezana ili izvorna Intervals.icu aktivnost, obriši je i na Intervals.icu
      if (willDeleteOnIntervals) {
        try {
          await deleteActivityFromIntervals(intervalsKey, icuActId);
        } catch (icuErr) {
          console.warn('[ActivityDetailModal] Intervals.icu delete warning:', icuErr);
        }
      }

      window.dispatchEvent(new CustomEvent('activity-title-updated', { detail: { activityId: 'refresh', newTitle: '' } }));
      onClose();
    } catch (error) {
      console.error('[ActivityDetailModal] Greška pri brisanju:', error);
      alert(tr('Greška pri brisanju: ', 'Error deleting: ') + error.message);
    } finally {
      setIsDeleting(false);
    }
  };

  // Metrike: koristimo Supabase ako je dostupan kao fallback
  const sb = supabaseMetrics || {};
  const actualTss = activity.tss || activity.icu_training_load || sb.tss || 0;
  const plannedTss = activity.plannedTss || 0;
  const actualDur = activity.duration || (sb.duration_seconds ? Math.round(sb.duration_seconds / 60) : 0);
  const plannedDur = activity.plannedDuration || 0;
  const actualNp = activity.np || streamMetrics.np || sb.np || 0;
  const actualAvgPower = activity.average_power || streamMetrics.avgPower || sb.avg_power || 0;
  const actualAvgHr = activity.average_heartrate || streamMetrics.avgHr || sb.avg_hr || 0;
  const actualMaxPower = activity.max_power || streamMetrics.maxPower || 0;

  const ef = calculateEF(actualNp, actualAvgHr);
  const vi = calculateVI(actualNp, actualAvgPower);

  const sportKind = getWorkoutSportKind(activity);
  const isNonCycling = sportKind !== 'ride' && sportKind !== 'race';
  const isStrength = sportKind === 'strength';

  // Detekcija "prazne" aktivnosti (nema power podataka)
  const hasNoPowerData = !actualAvgPower && !actualNp && (!streamsData || streamsData.length === 0);
  const isExternalActivity = activity.workout_source === 'external' || supabaseMetrics?.workout_source === 'external';
  const needsFitUpload = !isNonCycling && hasNoPowerData && isExternalActivity;
  const hideCyclingTelemetry = isNonCycling && hasNoPowerData;

  // Compliance calculations
  let tssColor = "text-zinc-100"; let tssBgColor = "bg-zinc-800/50";
  if (plannedTss > 0) {
    const ratio = actualTss / plannedTss;
    if (ratio >= 0.95 && ratio <= 1.05) { tssColor = "text-emerald-400"; tssBgColor = "bg-emerald-500/10 border-emerald-500/20"; }
    else if (ratio >= 0.8 && ratio <= 1.2) { tssColor = "text-amber-400"; tssBgColor = "bg-amber-500/10 border-amber-500/20"; }
    else { tssColor = "text-rose-400"; tssBgColor = "bg-rose-500/10 border-rose-500/20"; }
  }

  let durColor = "text-zinc-100"; let durBgColor = "bg-zinc-800/50";
  if (plannedDur > 0) {
    const ratio = actualDur / plannedDur;
    if (ratio >= 0.95 && ratio <= 1.05) { durColor = "text-emerald-400"; durBgColor = "bg-emerald-500/10 border-emerald-500/20"; }
    else if (ratio >= 0.8 && ratio <= 1.2) { durColor = "text-amber-400"; durBgColor = "bg-amber-500/10 border-amber-500/20"; }
    else { durColor = "text-rose-400"; durBgColor = "bg-rose-500/10 border-rose-500/20"; }
  }

  // Definicija gradienta ovisno o max snazi na grafu
  const z1 = Math.min((userFtp * 0.55 / maxPowerStream) * 100, 100);
  const z2 = Math.min((userFtp * 0.75 / maxPowerStream) * 100, 100);
  const z3 = Math.min((userFtp * 0.90 / maxPowerStream) * 100, 100);
  const z4 = Math.min((userFtp * 1.05 / maxPowerStream) * 100, 100);
  const z5 = Math.min((userFtp * 1.20 / maxPowerStream) * 100, 100);
  const z6 = Math.min((userFtp * 1.50 / maxPowerStream) * 100, 100);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200" onClick={onClose}>
      <div
        className="carbon-panel rounded-2xl shadow-2xl w-full max-w-4xl overflow-hidden flex flex-col max-h-[90vh] transform transition-all"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex justify-between items-center p-5 border-b border-zinc-800 bg-zinc-950">
          <div className="min-w-0 flex-1 pr-3">
            {isEditingTitle ? (
              <div className="flex items-center gap-2">
                {renderModalSportIcon(sportKind, `w-5 h-5 shrink-0 ${isStrength ? 'text-violet-400' : 'text-volt-400'}`)}
                <input
                  ref={titleInputRef}
                  type="text"
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  onKeyDown={handleTitleKeyDown}
                  disabled={isSavingTitle}
                  className="text-xl font-display font-bold uppercase tracking-wide text-zinc-100 bg-zinc-900 border border-zinc-700 rounded-lg px-3 py-1 outline-none focus:border-volt-400 transition-all w-full"
                />
                <button
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={handleSaveTitle}
                  disabled={isSavingTitle}
                  title={tr('Spremi', 'Save')}
                  className="p-1.5 text-volt-400 hover:text-volt-300 bg-volt-400/10 hover:bg-volt-400/20 rounded-lg transition-colors border border-volt-400/25 shrink-0"
                >
                  {isSavingTitle ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                </button>
                <button
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={handleCancelEdit}
                  title={tr('Odustani', 'Cancel')}
                  className="p-1.5 text-zinc-500 hover:text-zinc-300 bg-zinc-900 hover:bg-zinc-800 rounded-lg transition-colors border border-zinc-800 shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            ) : (
              <h2
                className="text-xl font-display font-bold uppercase tracking-wide text-zinc-100 leading-tight flex items-center gap-2 group/title cursor-pointer hover:text-volt-400 transition-colors"
                onClick={handleStartEditTitle}
                title={tr('Klikni za promjenu naziva', 'Click to rename')}
              >
                {renderModalSportIcon(sportKind, `w-5 h-5 shrink-0 ${isStrength ? 'text-violet-400' : 'text-volt-400'}`)}
                <span className="truncate">{displayTitle || tr('Detalji aktivnosti', 'Activity Details')}</span>
                <Pencil className="w-3.5 h-3.5 text-zinc-600 group-hover/title:text-volt-400 transition-colors shrink-0" />
              </h2>
            )}
            <div className="flex items-center gap-2 mt-1 flex-wrap">
              <p className="text-xs font-mono text-zinc-400">{activity.date}</p>
              {isNonCycling && (
                <span className={`text-[9px] font-mono font-bold uppercase tracking-wider px-2 py-0.5 rounded border ${
                  isStrength ? 'bg-violet-500/15 text-violet-300 border-violet-500/30' : 'bg-sky-500/15 text-sky-300 border-sky-500/30'
                }`}>
                  {getSportLabel(sportKind, lang)}
                </span>
              )}
              {dataSource && (
                <span className={`text-[9px] font-mono font-bold uppercase tracking-wider px-2 py-0.5 rounded border ${dataSource === 'supabase' ? 'bg-violet-500/10 text-violet-300 border-violet-500/25' : 'bg-sky-500/10 text-sky-300 border-sky-500/25'}`}>
                  {dataSource === 'supabase' ? tr('LOKALNA TELEMETRIJA', 'LOCAL TELEMETRY') : 'INTERVALS.ICU'}
                </span>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => aiSectionRef.current?.scrollIntoView({ behavior: 'smooth' })}
              className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-mono font-bold uppercase tracking-wider bg-volt-400/12 hover:bg-volt-400/25 text-volt-400 border border-volt-400/35 transition-all"
              title={tr('Skoči na AI analizu treninga', 'Jump to AI workout analysis')}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{tr('AI Analiza', 'AI Analysis')}</span>
            </button>
            <button
              onClick={onClose}
              title={tr('Zatvori', 'Close')}
              aria-label={tr('Zatvori', 'Close')}
              className="p-2 text-zinc-400 hover:text-white bg-zinc-900 hover:bg-zinc-800 rounded-lg transition-colors border border-zinc-800"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="p-6 space-y-6 flex-1 overflow-y-auto custom-scrollbar">

          {/* Banner za upload .FIT kada nema podataka o snazi */}
          {needsFitUpload && !isLoadingStreams && (
            <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl p-4 flex flex-col sm:flex-row items-start sm:items-center gap-4">
              <div className="flex items-center gap-3 flex-1">
                <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-500/30 flex items-center justify-center shrink-0">
                  <Upload className="w-5 h-5 text-amber-400" />
                </div>
                <div>
                  <p className="text-sm font-bold text-amber-300">{tr('Nema podataka o snazi', 'No power data available')}</p>
                  <p className="text-xs text-amber-500/80 mt-0.5">
                    {tr(
                      'Ova aktivnost je sinkronizirana s Intervals.icu ali nema power stream podatke. Uploadaj originalnu ',
                      'This activity is synced from Intervals.icu but has no power stream data. Upload the original '
                    )}
                    <strong>{tr('.FIT datoteku', '.FIT file')}</strong>
                    {tr(
                      ' s Garmina da dobiješ sve metrike.',
                      ' from your head unit to get full telemetry.'
                    )}
                  </p>
                </div>
              </div>
              <button
                onClick={() => fileInputRef.current?.click()}
                disabled={isUploading}
                className="shrink-0 flex items-center gap-2 px-4 py-2.5 bg-amber-400 hover:bg-amber-300 text-zinc-950 font-bold text-xs uppercase font-mono tracking-wider rounded-lg transition-all disabled:opacity-50"
              >
                {isUploading ? (
                  <span className="w-4 h-4 border-2 border-black/30 border-t-black rounded-full animate-spin" />
                ) : (
                  <Upload className="w-4 h-4" />
                )}
                {tr('Uploadaj .FIT', 'Upload .FIT')}
              </button>
            </div>
          )}

          {/* Glavne Metrike - Grid */}
          {hideCyclingTelemetry ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-4 flex flex-col items-center justify-center">
                <span className="text-zinc-500 text-[10px] font-mono font-bold uppercase tracking-widest mb-1 flex items-center gap-1">
                  <Clock className="w-3 h-3 text-violet-400" /> {tr('Trajanje', 'Duration')}
                </span>
                <span className="text-3xl font-display font-bold telemetry-num text-zinc-100">
                  {actualDur ? formatDur(actualDur) : '-'}
                </span>
              </div>
              <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-4 flex flex-col items-center justify-center">
                <span className="text-zinc-500 text-[10px] font-mono font-bold uppercase tracking-widest mb-1 flex items-center gap-1">
                  <Zap className="w-3 h-3 text-amber-400" /> TSS Load
                </span>
                <span className="text-3xl font-display font-bold telemetry-num text-violet-300">
                  {actualTss > 0 ? actualTss : '-'}
                </span>
              </div>
              <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-4 flex flex-col items-center justify-center col-span-2 sm:col-span-1">
                <span className="text-zinc-500 text-[10px] font-mono font-bold uppercase tracking-widest mb-1 flex items-center gap-1">
                  <Heart className="w-3 h-3 text-rose-500" /> Average HR
                </span>
                <span className="text-3xl font-display font-bold telemetry-num text-zinc-200">
                  {actualAvgHr || '-'} <span className="text-xs font-mono text-zinc-500">bpm</span>
                </span>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-4 flex flex-col items-center justify-center">
                <span className="text-zinc-500 text-[10px] font-mono font-bold uppercase tracking-widest mb-1 flex items-center gap-1"><Zap className="w-3 h-3 text-volt-400" /> Normalized Pwr</span>
                <span className="text-3xl font-display font-bold telemetry-num text-zinc-100">{actualNp || '-'} <span className="text-xs font-mono text-zinc-500">W</span></span>
              </div>
              <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-4 flex flex-col items-center justify-center">
                <span className="text-zinc-500 text-[10px] font-mono font-bold uppercase tracking-widest mb-1 flex items-center gap-1"><BarChart2 className="w-3 h-3 text-sky-400" /> Average Pwr</span>
                <span className="text-3xl font-display font-bold telemetry-num text-zinc-200">{actualAvgPower || '-'} <span className="text-xs font-mono text-zinc-500">W</span></span>
              </div>
              <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-4 flex flex-col items-center justify-center">
                <span className="text-zinc-500 text-[10px] font-mono font-bold uppercase tracking-widest mb-1 flex items-center gap-1"><TrendingUp className="w-3 h-3 text-amber-400" /> Max Power</span>
                <span className="text-3xl font-display font-bold telemetry-num text-zinc-200">{actualMaxPower || '-'} <span className="text-xs font-mono text-zinc-500">W</span></span>
              </div>
              <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-4 flex flex-col items-center justify-center">
                <span className="text-zinc-500 text-[10px] font-mono font-bold uppercase tracking-widest mb-1 flex items-center gap-1"><Heart className="w-3 h-3 text-rose-500" /> Average HR</span>
                <span className="text-3xl font-display font-bold telemetry-num text-zinc-200">{actualAvgHr || '-'} <span className="text-xs font-mono text-zinc-500">bpm</span></span>
              </div>
            </div>
          )}

          {/* Bilješke / Raspored vježbi za ne-biciklističke treninge */}
          {isNonCycling && activity.descriptionText && (
            <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-4 space-y-2">
              <h3 className="text-xs font-mono font-bold text-zinc-300 uppercase tracking-[0.18em] flex items-center gap-2">
                <FileText className="w-4 h-4 text-violet-400" />
                {isStrength ? tr('Raspored vježbi / Podsjetnik', 'Exercise Plan / Notes') : tr('Bilješke treninga', 'Workout Notes')}
              </h3>
              <p className="text-sm text-zinc-200 leading-relaxed whitespace-pre-wrap">
                {activity.descriptionText}
              </p>
            </div>
          )}

          {/* Performance Chart */}
          {!hideCyclingTelemetry && (
            <div className="bg-zinc-950 bg-telemetry-grid border border-zinc-800 rounded-xl p-5">
              <h3 className="text-xs font-mono font-bold text-zinc-300 uppercase tracking-[0.18em] mb-4 flex items-center gap-2"><TrendingUp className="w-4 h-4 text-volt-400" /> {tr('Telemetrija Snage', 'Power Telemetry')}</h3>
              <div className="h-64 w-full relative">
                {isLoadingStreams ? (
                  <div className="absolute inset-0 flex items-center justify-center text-zinc-500 text-sm font-medium">{tr('Dohvaćanje podataka...', 'Loading data...')}</div>
                ) : streamsData.length > 0 ? (
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={streamsData} margin={{ top: 5, right: 0, left: -20, bottom: 0 }}>
                      <defs>
                        <linearGradient id="powerZones" x1="0" y1="1" x2="0" y2="0">
                          {/* Y-axis ide od 0 dolje do 1 gore za gradient */}
                          <stop offset="0%" stopColor="#64748b" stopOpacity={0.6} /> {/* Z1 Slate */}
                          <stop offset={`${z1}%`} stopColor="#64748b" stopOpacity={0.6} />

                          <stop offset={`${z1}%`} stopColor="#10b981" stopOpacity={0.6} /> {/* Z2 Emerald */}
                          <stop offset={`${z2}%`} stopColor="#10b981" stopOpacity={0.6} />

                          <stop offset={`${z2}%`} stopColor="#fbbf24" stopOpacity={0.6} /> {/* Z3 Amber */}
                          <stop offset={`${z3}%`} stopColor="#fbbf24" stopOpacity={0.6} />

                          <stop offset={`${z3}%`} stopColor="#f97316" stopOpacity={0.6} /> {/* Z4 Orange */}
                          <stop offset={`${z4}%`} stopColor="#f97316" stopOpacity={0.6} />

                          <stop offset={`${z4}%`} stopColor="#f43f5e" stopOpacity={0.6} /> {/* Z5 Rose */}
                          <stop offset={`${z5}%`} stopColor="#f43f5e" stopOpacity={0.6} />

                          <stop offset={`${z5}%`} stopColor="#a855f7" stopOpacity={0.6} /> {/* Z6 Purple */}
                          <stop offset={`${z6}%`} stopColor="#a855f7" stopOpacity={0.6} />

                          <stop offset={`${z6}%`} stopColor="#d946ef" stopOpacity={0.6} /> {/* Z7 Fuchsia */}
                          <stop offset="100%" stopColor="#d946ef" stopOpacity={0.6} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="#27272a" vertical={false} />
                      <XAxis
                        dataKey="time"
                        tickFormatter={formatSeconds}
                        stroke="#52525b"
                        tick={{ fill: '#71717a', fontSize: 10 }}
                        minTickGap={30}
                      />
                      <YAxis
                        yAxisId="left"
                        stroke="#52525b"
                        tick={{ fill: '#71717a', fontSize: 10 }}
                        domain={[0, 'dataMax']}
                      />
                      <RechartsTooltip
                        contentStyle={{ backgroundColor: '#18181b', borderColor: '#3f3f46', borderRadius: '8px', color: '#e4e4e7', fontSize: '12px' }}
                        itemStyle={{ color: '#e4e4e7' }}
                        labelFormatter={formatSeconds}
                        formatter={(value, name) => {
                          if (name === 'watts') return [<span className="font-bold text-amber-500">{value} W</span>, tr('Snaga', 'Power')];
                          if (name === 'hr') return [<span className="font-bold text-rose-500">{value} bpm</span>, tr('Puls', 'Heart Rate')];
                          return [value, name];
                        }}
                      />
                      <Area yAxisId="left" type="linear" dataKey="watts" stroke="#f59e0b" strokeWidth={1.5} fill="url(#powerZones)" isAnimationActive={false} />
                    </AreaChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 border border-dashed border-zinc-800 rounded-lg">
                    {needsFitUpload ? (
                      <>
                        <Upload className="w-8 h-8 text-zinc-600" />
                        <p className="text-zinc-500 font-medium text-sm">{tr('Uploadaj .FIT datoteku za prikaz grafa', 'Upload a .FIT file to display the chart')}</p>
                        <button
                          onClick={() => fileInputRef.current?.click()}
                          className="flex items-center gap-2 px-4 py-2 bg-amber-500/10 hover:bg-amber-500/20 text-amber-400 rounded-xl text-xs font-bold border border-amber-500/20 transition-colors"
                        >
                          <Upload className="w-3.5 h-3.5" /> {tr('Odaberi .FIT datoteku', 'Choose .FIT file')}
                        </button>
                      </>
                    ) : (
                      <p className="text-zinc-600 font-medium text-sm">{tr('Graf nije dostupan (nema podataka)', 'Chart unavailable (no data)')}</p>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Usporedba i Advanced Metrics */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">

            <div className={`flex flex-col gap-3 ${hideCyclingTelemetry ? 'md:col-span-2' : ''}`}>
              <h3 className="text-xs font-mono font-bold text-zinc-400 uppercase tracking-[0.18em] border-b border-zinc-800 pb-2">{tr('Plan vs Realizacija', 'Planned vs Actual')}</h3>
              <div className="overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950">
                <table className="w-full text-left text-sm whitespace-nowrap font-mono telemetry-num">
                  <thead className="bg-zinc-900 border-b border-zinc-800 text-zinc-500 text-[10px] uppercase tracking-wider">
                    <tr>
                      <th className="px-4 py-2.5 font-bold">{tr('Metrika', 'Metric')}</th>
                      <th className="px-4 py-2.5 font-bold">{tr('Planirano', 'Planned')}</th>
                      <th className="px-4 py-2.5 font-bold">{tr('Ostvareno', 'Actual')}</th>
                      <th className="px-4 py-2.5 font-bold">{tr('Status', 'Status')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800/70 text-xs">
                    <tr className="hover:bg-zinc-900/50 transition-colors">
                      <td className="px-4 py-3 font-sans font-bold text-zinc-300 flex items-center gap-2"><Clock className="w-3.5 h-3.5 text-zinc-500" /> {tr('Trajanje', 'Duration')}</td>
                      <td className="px-4 py-3 text-zinc-400">{plannedDur ? formatDur(plannedDur) : '-'}</td>
                      <td className="px-4 py-3 font-bold text-zinc-100">{actualDur ? formatDur(actualDur) : '-'}</td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-bold border ${durBgColor} ${durColor}`}>
                          {plannedDur ? `${Math.round((actualDur / plannedDur) * 100)}%` : 'N/A'}
                        </span>
                      </td>
                    </tr>
                    <tr className="hover:bg-zinc-900/50 transition-colors">
                      <td className="px-4 py-3 font-sans font-bold text-zinc-300 flex items-center gap-2"><Activity className="w-3.5 h-3.5 text-zinc-500" /> TSS</td>
                      <td className="px-4 py-3 text-zinc-400">{plannedTss || '-'}</td>
                      <td className="px-4 py-3 font-bold text-zinc-100">{actualTss || actualTss === 0 ? actualTss : '-'}</td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-bold border ${tssBgColor} ${tssColor}`}>
                          {plannedTss ? `${Math.round((actualTss / plannedTss) * 100)}%` : 'N/A'}
                        </span>
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            {!hideCyclingTelemetry && (
              <>
                <div className="flex flex-col gap-3">
                  <h3 className="text-xs font-mono font-bold text-zinc-400 uppercase tracking-[0.18em] border-b border-zinc-800 pb-2">{tr('Kategorizacija', 'Categorization')}</h3>
                  <div className="grid grid-cols-2 gap-3">
                    <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-4 flex flex-col justify-center">
                      <span className="text-zinc-500 text-[10px] font-mono font-bold uppercase tracking-widest mb-1">{tr('Zona fokusa', 'Focus Zone')}</span>
                      <div className="flex items-baseline gap-2">
                        <span className="text-lg font-display font-bold uppercase text-zinc-100">{activity.category ? tCat(activity.category) : 'N/A'}</span>
                      </div>
                    </div>
                    <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-4 flex flex-col justify-center">
                      <span className="text-zinc-500 text-[10px] font-mono font-bold uppercase tracking-widest mb-1">{tr('Težina (LVL)', 'Difficulty (LVL)')}</span>
                      <div className="flex items-baseline gap-1.5 font-mono telemetry-num">
                        <span className="text-2xl font-display font-bold text-volt-400">{activity.difficulty_score ? activity.difficulty_score.toFixed(1) : '-'}</span>
                        <span className="text-xs text-zinc-500">/ 10</span>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="flex flex-col gap-3 md:col-span-2">
                  <h3 className="text-xs font-mono font-bold text-zinc-400 uppercase tracking-[0.18em] border-b border-zinc-800 pb-2">{tr('Napredne Metrike', 'Advanced Metrics')}</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-4 flex flex-col justify-center">
                      <span className="text-zinc-500 text-[10px] font-mono font-bold uppercase tracking-widest mb-1">Variability Index (VI)</span>
                      <div className="flex items-baseline gap-2">
                        <span className="text-2xl font-display font-bold telemetry-num text-zinc-100">{vi || '-'}</span>
                        <span className="text-[11px] font-mono text-zinc-500">NP / Avg Pwr</span>
                      </div>
                      <div className="text-[10px] text-zinc-500 mt-1">
                        {vi > 1.1
                          ? tr('Neravnomjeran napor (intervali, MTB)', 'Variable effort (intervals, MTB)')
                          : vi > 1.0
                          ? tr('Umjereno ravnomjerno', 'Moderately steady')
                          : tr('Vrlo glatko (ERG / TT)', 'Very smooth (ERG / TT)')}
                      </div>
                    </div>
                    <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-4 flex flex-col justify-center">
                      <span className="text-zinc-500 text-[10px] font-mono font-bold uppercase tracking-widest mb-1">Efficiency Factor (EF)</span>
                      <div className="flex items-baseline gap-2">
                        <span className="text-2xl font-display font-bold telemetry-num text-sky-400">{ef || '-'}</span>
                        <span className="text-[11px] font-mono text-zinc-500">NP / Avg HR</span>
                      </div>
                      <div className="text-[10px] text-zinc-500 mt-1">
                        {tr('Pokazatelj aerobne efikasnosti pogona', 'Indicator of aerobic efficiency')}
                      </div>
                    </div>
                    <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-4 flex flex-col justify-center">
                      <span className="text-zinc-500 text-[10px] font-mono font-bold uppercase tracking-widest mb-1">Aerobic Decoupling (Pw:HR)</span>
                      <div className="flex items-baseline gap-2">
                        <span className={`text-2xl font-display font-bold telemetry-num ${
                          decouplingInfo?.decoupling != null
                            ? decouplingInfo.decoupling <= 5 ? 'text-volt-400' : 'text-amber-400'
                            : 'text-zinc-100'
                        }`}>
                          {decouplingInfo?.decoupling != null ? `${decouplingInfo.decoupling}%` : '-'}
                        </span>
                        <span className="text-[11px] font-mono text-zinc-500">Drift</span>
                      </div>
                      <div className="text-[10px] text-zinc-500 mt-1">
                        {decouplingInfo?.decoupling != null
                          ? decouplingInfo.decoupling <= 5
                            ? tr('Stabilna baza ({first} → {second})', 'Stable aerobic base ({first} → {second})', {
                                first: decouplingInfo.efFirst,
                                second: decouplingInfo.efSecond
                              })
                            : tr('Kardijalni drift / intervali ({first} → {second})', 'Cardiac drift / intervals ({first} → {second})', {
                                first: decouplingInfo.efFirst,
                                second: decouplingInfo.efSecond
                              })
                          : tr('Zahtijeva snagu i puls (>10 min)', 'Requires power & HR (>10 min)')}
                      </div>
                    </div>
                  </div>
                </div>
              </>
            )}

          </div>

          {/* AI TRENER ANALIZA TRENINGA */}
          <div ref={aiSectionRef}>
            <WorkoutAIAnalysisPanel
              activity={{ ...activity, title: displayTitle || activity.title }}
              metrics={{
                np: actualNp,
                avgPower: actualAvgPower,
                maxPower: actualMaxPower,
                avgHr: actualAvgHr,
                avgCadence: sb.avg_cadence || activity.average_cadence || 0,
                durationMin: actualDur,
                plannedDurationMin: plannedDur,
                tss: actualTss,
                plannedTss: plannedTss,
                ef,
                vi,
                decoupling: decouplingInfo?.decoupling ?? null,
                efFirst: decouplingInfo?.efFirst ?? null,
                efSecond: decouplingInfo?.efSecond ?? null,
                workKj: sb.work_kj || 0,
                ftp: userFtp
              }}
              athleteProfile={userProfile}
              liveWorkouts={workouts}
              wellnessData={wellnessData}
              userId={userId}
              onAddWorkoutToCalendar={onAddWorkoutToCalendar}
              onStartWorkoutInTrainer={
                onStartWorkoutInTrainer
                  ? (w) => {
                      onClose();
                      onStartWorkoutInTrainer(w);
                    }
                  : undefined
              }
            />
          </div>
        </div>

        <div className="flex flex-wrap justify-between p-4 px-5 border-t border-zinc-800 bg-zinc-950 gap-2.5">
          <div className="flex gap-2">
            {/* Brisanje (Supabase + povezani/izvorni Intervals.icu) */}
            {(activity.isSupabase || Boolean(intervalsKey && (activity.actId || activity.id))) && (
              <button
                onClick={handleDeleteActivity}
                disabled={isDeleting}
                className="px-4 py-2 rounded-lg font-mono font-bold uppercase tracking-wider text-xs text-rose-300 bg-rose-500/15 hover:bg-rose-500 hover:text-white border border-rose-500/35 transition-all flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isDeleting ? (
                  <span className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                {tr('Obriši', 'Delete')}
              </button>
            )}

            {/* Upload FIT datoteke */}
            <button
              onClick={() => fileInputRef.current?.click()}
              disabled={isUploading}
              className="px-4 py-2 rounded-lg font-mono font-bold uppercase tracking-wider text-xs text-zinc-200 bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 transition-all flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isUploading ? (
                <span className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
              ) : (
                <Upload className="w-3.5 h-3.5 text-volt-400" />
              )}
              {activity.isSupabase ? tr('Zamijeni .FIT', 'Replace .FIT') : tr('Importaj .FIT', 'Import .FIT')}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".fit"
              onChange={handleFileUpload}
              className="hidden"
            />
          </div>

          <div className="flex flex-wrap gap-2 ml-auto">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg font-mono font-bold uppercase tracking-wider text-xs text-zinc-400 bg-zinc-900 hover:bg-zinc-800 hover:text-zinc-100 transition-all border border-zinc-800"
            >
              {tr('Zatvori', 'Close')}
            </button>

            {!hideCyclingTelemetry && (
              <button
                type="button"
                onClick={() => setShowRideCard(true)}
                className="px-4 py-2 rounded-lg font-mono font-bold uppercase tracking-wider text-xs text-volt-400 bg-volt-400/12 hover:bg-volt-400/20 border border-volt-400/35 transition-all flex items-center gap-2"
                title={tr('Generiraj 1200×900 PNG karticu za Stravu', 'Generate 1200×900 PNG card for Strava')}
              >
                <ImageIcon className="w-3.5 h-3.5" />
                {tr('Strava Kartica', 'Ride Card')}
              </button>
            )}

            {canSendToStrava && (
              stravaSendState.status === 'uploaded' || stravaSendState.status === 'duplicate' ? (
                stravaSendState.activityUrl ? (
                  <a
                    href={stravaSendState.activityUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3.5 py-2 rounded-lg font-mono font-bold uppercase tracking-wider text-xs text-emerald-300 bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 transition-all flex items-center gap-1.5"
                  >
                    <Check className="w-3.5 h-3.5" />
                    {stravaSendState.status === 'duplicate'
                      ? tr('Već na Stravi', 'Already on Strava')
                      : tr('Poslano na Stravu', 'Sent to Strava')}
                    <ExternalLink className="w-3 h-3" />
                  </a>
                ) : (
                  <span className="px-3.5 py-2 rounded-lg font-mono font-bold uppercase tracking-wider text-xs text-emerald-300 bg-emerald-500/15 border border-emerald-500/30 flex items-center gap-1.5">
                    <Check className="w-3.5 h-3.5" />
                    {stravaSendState.status === 'duplicate'
                      ? tr('Već na Stravi', 'Already on Strava')
                      : tr('Poslano na Stravu', 'Sent to Strava')}
                  </span>
                )
              ) : (
                <button
                  type="button"
                  onClick={handleSendToStrava}
                  disabled={stravaSendState.status === 'uploading'}
                  title={stravaSendState.error || tr('Pošalji .FIT ove vožnje direktno na Stravu', 'Upload this ride .FIT directly to Strava')}
                  className={`px-3.5 py-2 rounded-lg font-mono font-bold uppercase tracking-wider text-xs transition-all flex items-center gap-2 disabled:opacity-50 ${
                    stravaSendState.status === 'error'
                      ? 'text-rose-300 bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35'
                      : 'text-white bg-[#FC4C02] hover:bg-[#e34402] shadow-md shadow-[#FC4C02]/20'
                  }`}
                >
                  {stravaSendState.status === 'uploading' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Upload className="w-3.5 h-3.5" />
                  )}
                  {stravaSendState.status === 'uploading'
                    ? tr('Slanje...', 'Uploading...')
                    : stravaSendState.status === 'error'
                      ? tr('Ponovi Stravu', 'Retry Strava')
                      : tr('Pošalji na Stravu', 'Send to Strava')}
                </button>
              )
            )}

            <button
              onClick={handleDownload}
              disabled={isDownloading || (!activity.id && !activity.actId)}
              className="px-4 py-2 rounded-lg font-mono font-bold uppercase tracking-wider text-xs text-zinc-950 bg-volt-400 hover:bg-volt-300 shadow-volt-glow transition-all flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isDownloading ? (
                <span className="w-3.5 h-3.5 border-2 border-zinc-950/30 border-t-zinc-950 rounded-full animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              {tr('Preuzmi .FIT', 'Download .FIT')}
            </button>
          </div>
        </div>
      </div>

      <RideCardModal
        isOpen={showRideCard}
        onClose={() => setShowRideCard(false)}
        payload={rideCardPayload}
      />
    </div>
  );
}
