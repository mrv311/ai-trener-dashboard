import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Bluetooth, BluetoothConnected, Heart, Zap, Play, Pause, Square, FastForward, Plus, Minus, Settings2, Award, UploadCloud, CheckCircle2, Activity, X, Gamepad2, Radio, ArrowUpDown, RotateCcw, Battery, Maximize2, Minimize2, PictureInPicture2, Loader2, AlertCircle, FileText, Copy, Trash2, Search, ShieldCheck, ListChecks } from 'lucide-react';
import TrainerModals from './trainer/TrainerModals';
import TrainerGraph from './trainer/TrainerGraph';
import TrainerIntervalList from './trainer/TrainerIntervalList';
import { useTrainerMiniHud, TrainerMiniHudPortal } from './trainer/TrainerMiniHud';
import { getZoneColorForTrainer, calculateCogganMetrics, calculateEF, calculateVI, calculateAerobicDecoupling } from '../utils/performanceMetrics';
import { exportToTCX, exportToFIT, buildFitUint8Array } from '../utils/exportUtils';
import { calculateDistanceStream } from '../utils/virtualDistance';
import { parseIntervalsCode, flattenStructuredSteps, resolveStepPowerPct } from '../utils/workoutParser';
import { getWorkoutSportKind } from '../utils/sportTypes';
import { uploadActivityToIntervals, deleteActivityFromIntervals } from '../services/intervalsApi';
import { uploadFitToStrava } from '../services/stravaService';
import { supabase } from '../services/supabaseClient';
import {
  saveActiveWorkoutCheckpoint,
  saveActiveWorkoutSyncBackup,
  clearActiveWorkoutCheckpoint,
  requestPersistentStorageOnce,
  MIN_RECOVERY_SECONDS
} from '../services/workoutRecoveryStorage';
import {
  logBleEvent,
  getBleLogs,
  clearBleLogs,
  subscribeBleLogs,
  getSessionBleLogs,
  formatBleLogsAsText
} from '../utils/bleDiagnosticLogger';
import {
  ZwiftClickController,
  VIRTUAL_GEAR_MIN,
  VIRTUAL_GEAR_MAX,
  VIRTUAL_GEAR_DEFAULT,
  gearToResistancePercent,
  gearToSimulatedGrade
} from '../services/zwiftClickService';
import {
  OpenBikeControlController,
  OBC_BUTTON,
  OBC_HAPTIC_PATTERN
} from '../services/openBikeControlService';
import {
  BLE_SENSOR_ROLES,
  getBrowserBleFlagUrl,
  isErgVibeDesktop,
  getBleAutoConnectCapabilities,
  isBleAutoConnectEnabled,
  setBleAutoConnectEnabled,
  getKnownBleDevices,
  rememberKnownBleDevice,
  forgetKnownBleDevice,
  clearKnownBleDevices,
  startBleAutoConnectSession
} from '../services/bleAutoConnectService';
import { useI18n } from '../i18n/I18nContext';
import { tr as coreTr } from '../i18n/i18nCore.js';

let sharedAudioCtx = null;
let trainerAudioCuesEnabled = true;
const getAudioCtx = () => {
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!AudioContext) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    sharedAudioCtx = new AudioContext();
  }
  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
};

const playBeep = (freq = 800, duration = 0.2, force = false) => {
  if (!force && !trainerAudioCuesEnabled) return;
  try {
    const ctx = getAudioCtx();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, ctx.currentTime);
    gain.gain.setValueAtTime(0.001, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(0.28, ctx.currentTime + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + duration);

    osc.start();
    osc.stop(ctx.currentTime + duration);
  } catch (e) {
    console.warn("AudioContext nije dostupan", e);
  }
};

// Kratki elektronički Di2 / AXS zvuk promjene brzine
const playShiftSound = (direction = 'up') => {
  if (!trainerAudioCuesEnabled) return;
  try {
    const ctx = getAudioCtx();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.type = 'triangle';
    const startFreq = direction === 'up' ? 1050 : 950;
    const endFreq = direction === 'up' ? 1480 : 660;
    osc.frequency.setValueAtTime(startFreq, ctx.currentTime);
    osc.frequency.linearRampToValueAtTime(endFreq, ctx.currentTime + 0.045);

    gain.gain.setValueAtTime(0.001, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(0.18, ctx.currentTime + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.005, ctx.currentTime + 0.055);

    osc.start();
    osc.stop(ctx.currentTime + 0.06);
  } catch {
    // ignore audio errors
  }
};

// --- POWER MATCH PID KONTROLER (Prigušen za koračne trenažere poput Elite Direto XR) ---
const ERG_STANDBY_WATTS = 50;      // Otpuštena kočnica dok stojiš na 0 RPM ili je trening pauziran
const ERG_SOFT_START_MS = 3200;    // 3.2s glatki uspon otpora pri pokretanju/nastavku pedaliranja
const PID_SETTLE_DELAY_MS = 4000;  // 4s smirivanja trenažera nakon starta ili promjene intervala prije PID korekcije

class PowerMatchPID {
  constructor() {
    this.kP = 0.30;         // Blagi proporcionalni faktor bez naglog skoka
    this.kI = 0.12;         // Integralni faktor za uklanjanje trajnog offseta pedale vs trenažer
    this.kD = 0.0;
    this.integral = 0;
    this.prevError = 0;
    this.lastCorrection = 0;
    this.lastTime = null;
    this.maxIntegral = 250; // max kI * integral = ±30W trajne korekcije
    this.maxStep = 10;      // Slew-rate limit: najviše ±10W promjene korekcije po ciklusu (2s)
    this.deadband = 2;      // ±2W mirna zona sprječava stalno "lovljenje" koračnog motora
  }

  reset() {
    this.integral = 0;
    this.prevError = 0;
    this.lastCorrection = 0;
    this.lastTime = null;
  }

  compute(targetPower, measuredPower, cadence = 85) {
    const now = Date.now();
    const dt = this.lastTime ? Math.min((now - this.lastTime) / 1000, 2.5) : 1.0;
    this.lastTime = now;

    const rawError = targetPower - measuredPower;
    const error = Math.abs(rawError) <= this.deadband ? 0 : rawError;

    // Anti-spiral: ako kadenca pada (< 55 rpm), ne gomilaj pozitivan integral i ne pojačavaj kočnicu
    if (error > 0 && cadence > 0 && cadence < 55) {
      this.integral = Math.min(this.integral, 0);
    } else {
      this.integral = Math.max(-this.maxIntegral, Math.min(this.maxIntegral, this.integral + error * dt));
    }

    const derivative = dt > 0 ? (error - this.prevError) / dt : 0;
    this.prevError = error;

    const rawCorrection = this.kP * error + this.kI * this.integral + this.kD * derivative;
    const maxPositive = cadence > 0 && cadence < 55 ? 0 : 35;
    const targetCorrection = Math.max(-40, Math.min(maxPositive, rawCorrection));

    // Ograniči korak promjene (slew-rate) kako Direto nikad ne bi dobio nagli udar snage
    const delta = Math.max(-this.maxStep, Math.min(this.maxStep, targetCorrection - this.lastCorrection));
    this.lastCorrection = Math.max(-40, Math.min(maxPositive, this.lastCorrection + delta));

    return Math.round(targetPower + this.lastCorrection);
  }
}

const pidController = new PowerMatchPID();
const FTMS_SERVICE_UUID = '00001826-0000-1000-8000-00805f9b34fb';
const FTMS_INDOOR_BIKE_DATA_UUID = '00002ad2-0000-1000-8000-00805f9b34fb';
const FTMS_SUPPORTED_RESISTANCE_RANGE_UUID = '00002ad6-0000-1000-8000-00805f9b34fb';
const FTMS_CONTROL_POINT_UUID = '00002ad9-0000-1000-8000-00805f9b34fb';

// Cycling Power (0x1818) + Favero Assioma 128-bitni servis (Microchip/ISSC transparent UART u primarnom ADV_IND paketu)
const CYCLING_POWER_SERVICE_UUID = '00001818-0000-1000-8000-00805f9b34fb';
const CYCLING_POWER_MEASUREMENT_UUID = '00002a63-0000-1000-8000-00805f9b34fb';
const FAVERO_PROPRIETARY_SERVICE_UUID = '49535343-fe7d-4ae5-8fa9-9fafd205e455';
const BATTERY_SERVICE_UUID = '0000180f-0000-1000-8000-00805f9b34fb';
const BATTERY_LEVEL_UUID = '00002a19-0000-1000-8000-00805f9b34fb';

const PM_OPTIONAL_SERVICES = [
  'cycling_power',
  CYCLING_POWER_SERVICE_UUID,
  FAVERO_PROPRIETARY_SERVICE_UUID,
  'battery_service',
  BATTERY_SERVICE_UUID,
  'device_information'
];

// Multi-filter lista za PowerMetre: hvata uređaje i kad Windows BLE propusti SCAN_RSP s 0x1818 dok drži trenažer/HR/Click aktivnima
const PM_DEVICE_FILTERS = [
  { services: ['cycling_power'] },
  { services: [CYCLING_POWER_SERVICE_UUID] },
  { services: [FAVERO_PROPRIETARY_SERVICE_UUID] },
  { namePrefix: 'ASSIOMA' },
  { namePrefix: 'Assioma' },
  { namePrefix: 'FAVERO' },
  { namePrefix: 'Favero' },
  { namePrefix: 'Stages' },
  { namePrefix: '4iiii' },
  { namePrefix: 'Garmin' },
  { namePrefix: 'Rally' },
  { namePrefix: 'Vector' },
  { namePrefix: 'QUARQ' },
  { namePrefix: 'Magene' },
  { namePrefix: 'Rotor' }
];

const HEART_RATE_SERVICE_UUID = '0000180d-0000-1000-8000-00805f9b34fb';
const HEART_RATE_MEASUREMENT_UUID = '00002a37-0000-1000-8000-00805f9b34fb';
const HR_OPTIONAL_SERVICES = [
  'heart_rate',
  HEART_RATE_SERVICE_UUID,
  'battery_service',
  BATTERY_SERVICE_UUID,
  'device_information'
];

// Multi-filter lista za HR trake: hvata senzore i kad Windows BLE propusti SCAN_RSP s 0x180D dok su drugi senzori aktivni
const HR_DEVICE_FILTERS = [
  { services: ['heart_rate'] },
  { services: [HEART_RATE_SERVICE_UUID] },
  { namePrefix: 'HRM' },
  { namePrefix: 'Polar' },
  { namePrefix: 'POLAR' },
  { namePrefix: 'TICKR' },
  { namePrefix: 'Wahoo' },
  { namePrefix: 'Garmin' },
  { namePrefix: 'Xingzhe' },
  { namePrefix: 'XOSS' },
  { namePrefix: 'Magene' },
  { namePrefix: 'Coospo' },
  { namePrefix: 'COOSPO' },
  { namePrefix: 'Cycplus' },
  { namePrefix: 'CYCPLUS' },
  { namePrefix: 'IGPSPORT' },
  { namePrefix: 'iGPSPORT' },
  { namePrefix: 'Bryton' },
  { namePrefix: 'Suunto' },
  { namePrefix: 'COROS' },
  { namePrefix: 'Scosche' },
  { namePrefix: 'Rhythm' },
  { namePrefix: 'WHOOP' },
  { namePrefix: 'Decathlon' },
  { namePrefix: 'Kalenji' },
  { namePrefix: 'Geonaute' }
];

const HR_STALE_TIMEOUT_MS = 15000;
const HR_CONNECT_TIMEOUT_MS = 10000;
const HR_RECONNECT_DELAYS_MS = [1200, 1800, 2500, 3500, 4500, 6000];

const sleepMs = (ms) => new Promise(resolve => setTimeout(resolve, ms));

const withTimeout = (promise, ms, label = 'Operation timeout') => {
  let timerId = null;
  const timeoutPromise = new Promise((_, reject) => {
    timerId = setTimeout(() => reject(new Error(label)), ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timerId !== null) clearTimeout(timerId);
  });
};

const isBrowserFullscreenActive = () =>
  typeof document !== 'undefined' && Boolean(document.fullscreenElement || document.webkitFullscreenElement);

const isUserCancelledBle = (err) => {
  if (!err) return false;
  const msg = String(err.message || '');
  return err.name === 'NotFoundError' && /cancel|canceled|cancelled|dismiss|abort/i.test(msg);
};

const formatBleErrorMessage = (err, deviceLabel, isPowerMeter = false) => {
  if (isUserCancelledBle(err)) return null;
  const msg = String(err?.message || err || coreTr('Nepoznata greška', 'Unknown error'));
  const isHr = /pulsmetar|heart rate|hr monitor/i.test(String(deviceLabel || ''));
  if (/adapter not available|globally disabled|not supported/i.test(msg)) {
    return coreTr(
      `Bluetooth nije dostupan ili je isključen (${deviceLabel}). Provjeri je li Bluetooth uključen u Windows postavkama.`,
      `Bluetooth is unavailable or disabled (${deviceLabel}). Check that Bluetooth is enabled in your system settings.`
    );
  }
  if (/gesture|activation/i.test(msg)) {
    return coreTr(
      `Preglednik traži izravan klik na gumb za otvaranje Bluetooth popisa (${deviceLabel}). Klikni ponovno.`,
      `The browser requires a direct button click to open the Bluetooth device list (${deviceLabel}). Click again.`
    );
  }
  if (/already in progress/i.test(msg)) {
    return coreTr(
      'Bluetooth traženje je već u tijeku u pregledniku. Pričekaj trenutak ili osvježi stranicu (F5).',
      'A Bluetooth scan is already in progress in the browser. Wait a moment or refresh the page (F5).'
    );
  }
  if (/ne emitira Cycling Power|does not broadcast Cycling Power|ne emitira Heart Rate|does not broadcast Heart Rate/i.test(msg)) {
    return msg;
  }
  if (/gatt|connection attempt failed|disconnected|timeout/i.test(msg)) {
    if (isPowerMeter || deviceLabel === 'PowerMeter') {
      return coreTr(
        'Spajanje na PowerMeter (Assioma) nije uspjelo. Provjeri: (1) zavrti pedale 2 kruga, (2) ugasi Bluetooth na mobitelu / zatvori Favero aplikaciju i Garmin, (3) ukloni Assioma iz Windows Bluetooth postavki ako je tamo uparena.',
        'Connecting to PowerMeter (Assioma) failed. Check: (1) spin the pedals 2 revolutions, (2) turn off Bluetooth on your phone / close the Favero app and Garmin, (3) remove Assioma from OS Bluetooth settings if paired there.'
      );
    }
    if (isHr) {
      return coreTr(
        `Spajanje na ${deviceLabel} nije uspjelo. Provjeri: (1) je li traka uklonjena iz Windows Bluetooth postavki (ne smije biti uparena u OS-u), (2) drži li mobitel ili Garmin sat/Edge otvorenu BLE vezu uz ANT+, (3) probaj gumb "Svi BLE (HR)".`,
        `Connecting to ${deviceLabel} failed. Check: (1) remove the HR strap from Windows Bluetooth settings (do not pair it in OS), (2) make sure no phone app or Garmin watch/Edge is holding its BLE channel alongside ANT+, (3) try the "All BLE (HR)" button.`
      );
    }
    return coreTr(
      `Spajanje na ${deviceLabel} nije uspjelo. Provjeri je li uređaj budan i da nije već spojen na mobitel, Garmin ili Zwift.`,
      `Connecting to ${deviceLabel} failed. Check that the device is awake and not already connected to your phone, Garmin, or Zwift.`
    );
  }
  return coreTr(
    `Nije uspjelo spajanje na ${deviceLabel}: ${msg}`,
    `Failed to connect to ${deviceLabel}: ${msg}`
  );
};

const AUTO_PAUSE_STORAGE_KEY = 'ergvibe_auto_pause';
const AUTO_PAUSE_DELAY_MS = 3000;
const AUTO_PAUSE_POWER_THRESHOLD_W = 10;
const AUTO_PAUSE_CADENCE_THRESHOLD_RPM = 10;
const AUTO_PAUSE_CADENCE_FRESH_MS = 2000;
const MANUAL_PAUSE_COOLDOWN_MS = 2500;
const EXTEND_PROMPT_AUTO_FINISH_SEC = 15;

export default function TrainerTab({
  profile,
  userId,
  workoutFromCalendar,
  onClose,
  intervalsId,
  intervalsKey,
  stravaConnection = null,
  onUpdateStravaConnection = null,
  workouts = [],
  wellnessData = {},
  onAddWorkoutToCalendar,
  onPlayingChange,
  onFullscreenChange,
  recoveryRequest = null,
  onRecoveryConsumed,
  onActiveSessionPersisted,
  bleControllerRef = null,
  onBleStatusChange = null,
  isSettingsDevicesActive = false,
  powerSmoothingSec = 3,
  intervalBeepsEnabled = true
}) {
  const { isEn, locale, tr, tStep } = useI18n();
  const [isPlaying, setIsPlaying] = useState(false);

  trainerAudioCuesEnabled = intervalBeepsEnabled !== false;
  useEffect(() => {
    trainerAudioCuesEnabled = intervalBeepsEnabled !== false;
  }, [intervalBeepsEnabled]);
  const effectiveSmoothingSec = [1, 3, 5, 10].includes(Number(powerSmoothingSec)) ? Number(powerSmoothingSec) : 3;

  const displayStepName = (name) => {
    if (!name) return '';
    if (isEn) {
      if (name === 'Z2 Aerobna Baza') return 'Z2 Aerobic Base';
      if (name === 'Radni Interval') return 'Work Interval';
    }
    return tStep(name);
  };

  const localizeSensorName = (name) => {
    if (name === 'FTMS Trenažer' || name === 'FTMS Trainer') return tr('FTMS Trenažer', 'FTMS Trainer');
    if (name === 'Trenažer' || name === 'Trainer') return tr('Trenažer', 'Trainer');
    if (name === 'Pulsmetar' || name === 'HR Monitor') return tr('Pulsmetar', 'HR Monitor');
    return name;
  };

  useEffect(() => {
    if (onPlayingChange) onPlayingChange(isPlaying);
  }, [isPlaying, onPlayingChange]);
  const [elapsedTime, setElapsedTime] = useState(0);
  const [sessionStartTime, setSessionStartTime] = useState(null);

  const [currentHR, setCurrentHR] = useState(0);
  const [currentPower, setCurrentPower] = useState(0);       // Snaga s trenažera
  const [pmPower, setPmPower] = useState(0);                 // Sirova snaga s powermetra
  const [pmDoublePower, setPmDoublePower] = useState(() => {
    try {
      return localStorage.getItem('ergvibe_pm_double_watts') === 'true';
    } catch {
      return false;
    }
  });
  const [halfPowerDetected, setHalfPowerDetected] = useState(false);
  const [currentCadence, setCurrentCadence] = useState(0);
  const [isHrConnected, setIsHrConnected] = useState(false);
  const [isPowerConnected, setIsPowerConnected] = useState(false);   // Trenažer
  const [isPmConnected, setIsPmConnected] = useState(false);         // Powermetar
  const [trainerDeviceName, setTrainerDeviceName] = useState('');
  const [pmDeviceName, setPmDeviceName] = useState('');
  const [pmBatteryLevel, setPmBatteryLevel] = useState(null);
  const [hrDeviceName, setHrDeviceName] = useState('');
  const [hrBatteryLevel, setHrBatteryLevel] = useState(null);
  const [isHrReconnecting, setIsHrReconnecting] = useState(false);
  const [powerMatchEnabled, setPowerMatchEnabled] = useState(false); // Power Match toggle

  const [controlMode, setControlMode] = useState('ERG');
  const [ergIntensity, setErgIntensity] = useState(100);
  const [virtualGear, setVirtualGear] = useState(() => {
    try {
      const saved = parseInt(localStorage.getItem('ergvibe_virtual_gear') || '', 10);
      if (Number.isFinite(saved) && saved >= VIRTUAL_GEAR_MIN && saved <= VIRTUAL_GEAR_MAX) {
        return saved;
      }
    } catch {
      // ignore
    }
    return VIRTUAL_GEAR_DEFAULT;
  });
  const [resPhysicsMode, setResPhysicsMode] = useState(() => {
    try {
      return localStorage.getItem('ergvibe_res_physics_mode') === 'SIM' ? 'SIM' : 'RES';
    } catch {
      return 'RES';
    }
  });
  const resistanceLevel = useMemo(() => gearToResistancePercent(virtualGear), [virtualGear]);
  const simulatedGrade = useMemo(() => gearToSimulatedGrade(virtualGear), [virtualGear]);
  const [ftmsControlChar, setFtmsControlChar] = useState(null);
  const [ftmsStatus, setFtmsStatus] = useState('idle'); // 'idle' | 'connecting' | 'ready' | 'unsupported' | 'error'

  // Zwift Click (Virtual Shifting & ERG daljinski upravljač)
  const zwiftClickRef = useRef(null);
  if (!zwiftClickRef.current) {
    zwiftClickRef.current = new ZwiftClickController();
  }
  const [zwiftClickState, setZwiftClickState] = useState(() => zwiftClickRef.current.getSnapshot());
  const [showClickSettings, setShowClickSettings] = useState(false);
  const [shiftToast, setShiftToast] = useState(null);
  const shiftToastTimerRef = useRef(null);
  const resHoldTimerRef = useRef(null);
  const resHoldIntervalRef = useRef(null);
  const ergHoldTimerRef = useRef(null);
  const ergLongPressFiredRef = useRef(false);

  // OpenBikeControl (standardni otvoreni BLE protokol za kontrolere i pametne bicikle)
  const obcRef = useRef(null);
  if (!obcRef.current) {
    obcRef.current = new OpenBikeControlController();
  }
  const [obcState, setObcState] = useState(() => obcRef.current.getSnapshot());
  const [showObcSettings, setShowObcSettings] = useState(false);
  const obcHoldTimerRef = useRef(null);
  const obcHoldIntervalRef = useRef(null);

  // BLE spajanje i siguran prijelaz iz punog zaslona (sprječava Chromium ChooserBubbleUi deadlock u Fullscreenu)
  const [bleConnectingType, setBleConnectingType] = useState(null); // 'trainer' | 'pm' | 'hr' | 'click' | 'obc' | null
  const bleConnectingRef = useRef(null);
  const [bleErrorBanner, setBleErrorBanner] = useState(null);
  const [fullscreenBleModal, setFullscreenBleModal] = useState(null); // { target: 'trainer'|'pm'|'hr'|'click'|'obc', lastConnectedLabel: string|null }
  const [fsSettling, setFsSettling] = useState(false);
  const exitingFsForBleRef = useRef(false);
  const [showBleLogModal, setShowBleLogModal] = useState(false);
  const [bleLogs, setBleLogs] = useState(() => getBleLogs());
  const [bleLogCopied, setBleLogCopied] = useState(false);
  const [autoBleEnabled, setAutoBleEnabled] = useState(() => isBleAutoConnectEnabled());
  const [knownBleDevices, setKnownBleDevices] = useState(() => getKnownBleDevices());
  const [autoBleStatus, setAutoBleStatus] = useState({
    active: false,
    phase: 'idle',
    matchedRoles: [],
    waitingRoles: [],
    connectingRole: null,
    connectedRoles: [],
    failedRoles: [],
    permittedCount: 0,
    flagNeeded: false,
    reason: null
  });
  const [bleFlagCopied, setBleFlagCopied] = useState(false);
  const [dismissedPreRideAutoBle, setDismissedPreRideAutoBle] = useState(false);
  const autoBleSessionRef = useRef(null);
  const skipNextAutoBleEffectRef = useRef(false);
  const manualDisconnectedRolesRef = useRef(new Set());
  const desktopSelectedBleRef = useRef(null); // { role, address, name } captured from Desktop picker
  const autoBleCaps = useMemo(() => getBleAutoConnectCapabilities(), []);
  const isDesktopApp = useMemo(() => isErgVibeDesktop(), []);
  const browserBleFlagUrl = useMemo(() => getBrowserBleFlagUrl(), []);
  const [desktopBlePicker, setDesktopBlePicker] = useState({
    open: false,
    role: null,
    devices: [],
    selectingId: null
  });

  const haltAutoBleForManualConnect = useCallback(() => {
    if (autoBleSessionRef.current) {
      try {
        autoBleSessionRef.current.stop('manual_connect', { skipDesktopCancel: isDesktopApp });
      } catch { /* ignore */ }
      autoBleSessionRef.current = null;
    }
  }, [isDesktopApp]);

  const consumeDesktopSelectedAddress = useCallback((role) => {
    const picked = desktopSelectedBleRef.current;
    desktopSelectedBleRef.current = null;
    if (picked && picked.role === role && typeof picked.address === 'string') {
      return picked.address;
    }
    return '';
  }, []);

  useEffect(() => {
    if (!isDesktopApp || !window.ergvibeDesktop) return undefined;
    window.ergvibeDesktop.setKeepAwake?.(true);
    const unsub = window.ergvibeDesktop.onBleDevices?.((payload) => {
      if (!payload) return;
      if (payload.active) {
        setDesktopBlePicker((prev) => ({
          open: true,
          role: bleConnectingRef.current || prev.role,
          devices: Array.isArray(payload.devices) ? payload.devices : [],
          selectingId: null
        }));
      } else {
        setDesktopBlePicker({ open: false, role: null, devices: [], selectingId: null });
      }
    });
    return () => {
      if (typeof unsub === 'function') unsub();
      window.ergvibeDesktop?.cancelBleSelect?.();
      window.ergvibeDesktop?.setKeepAwake?.(false);
    };
  }, [isDesktopApp]);

  useEffect(() => {
    return subscribeBleLogs((updated) => {
      setBleLogs([...updated]);
    });
  }, []);

  const showHudToast = useCallback((text, subtext = '', tone = 'indigo') => {
    if (shiftToastTimerRef.current) clearTimeout(shiftToastTimerRef.current);
    setShiftToast({ text, subtext, tone, id: Date.now() });
    shiftToastTimerRef.current = setTimeout(() => {
      setShiftToast(null);
    }, 1800);
  }, []);

  const openFullscreenBleHandoff = useCallback((sensorKey) => {
    exitingFsForBleRef.current = true;
    setFsSettling(true);
    setBleErrorBanner(null);
    setFullscreenBleModal({ target: sensorKey, lastConnectedLabel: null });

    const exitPromise = document.exitFullscreen
      ? document.exitFullscreen()
      : document.webkitExitFullscreen
      ? document.webkitExitFullscreen()
      : Promise.resolve();

    Promise.resolve(exitPromise)
      .catch(() => {})
      .finally(() => {
        setTimeout(() => {
          setFsSettling(false);
          exitingFsForBleRef.current = false;
        }, 220);
      });
  }, []);

  const [workoutHistory, setWorkoutHistory] = useState([]);
  const [isFinished, setIsFinished] = useState(false);
  const [showStopPrompt, setShowStopPrompt] = useState(false);
  const [showExtendPrompt, setShowExtendPrompt] = useState(false);
  const [extendCountdown, setExtendCountdown] = useState(EXTEND_PROMPT_AUTO_FINISH_SEC);
  const [extendCountdownPaused, setExtendCountdownPaused] = useState(false);
  const handleFinishWorkoutRef = useRef(null);
  const lastSavedSessionRef = useRef(null);
  const [isDiscardingFinished, setIsDiscardingFinished] = useState(false);
  const [showHardwareDrawer, setShowHardwareDrawer] = useState(false);
  const hardwareDrawerRef = useRef(null);

  useEffect(() => {
    if (!showHardwareDrawer) return;
    const handleOutside = (e) => {
      if (hardwareDrawerRef.current && !hardwareDrawerRef.current.contains(e.target)) {
        setShowHardwareDrawer(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [showHardwareDrawer]);
  const [showIntervalList, setShowIntervalList] = useState(true);
  const [stepCompletionMap, setStepCompletionMap] = useState({});
  const [intervalSummary, setIntervalSummary] = useState(null);
  const intervalSummaryTimerRef = useRef(null);
  const prevStepIndexRef = useRef(0);
  const suppressNextIntervalSummaryRef = useRef(false);

  const dismissIntervalSummary = useCallback(() => {
    if (intervalSummaryTimerRef.current) {
      clearTimeout(intervalSummaryTimerRef.current);
      intervalSummaryTimerRef.current = null;
    }
    setIntervalSummary(null);
  }, []);

  const [summaryStats, setSummaryStats] = useState(null);
  const [intervalsUploadStatus, setIntervalsUploadStatus] = useState(null); // null | 'uploading' | 'uploaded' | 'error'
  const [intervalsUploadError, setIntervalsUploadError] = useState(null);
  const [stravaUploadStatus, setStravaUploadStatus] = useState(null); // null | 'uploading' | 'uploaded' | 'duplicate' | 'error'
  const [stravaUploadError, setStravaUploadError] = useState(null);
  const [stravaActivityUrl, setStravaActivityUrl] = useState(null);
  const [saveStatus, setSaveStatus] = useState(null); // null | 'saving' | 'saved' | 'saved_local' | 'error'

  // Crash Recovery & Autosave ("Crna kutija") stanja
  const [awaitingManualResume, setAwaitingManualResume] = useState(false);
  const [recoveredSensors, setRecoveredSensors] = useState(null);
  const [lastAutosaveTime, setLastAutosaveTime] = useState(null);

  const awaitingManualResumeRef = useRef(false);
  const activeRecoveryNonceRef = useRef(null);
  const lastSavedElapsedRef = useRef(-1);
  const autosaveDirtyRef = useRef(false);
  const sessionSensorsRef = useRef({ trainer: null, pm: null, hr: null, click: null, obc: null });
  const notifiedParentPersistedRef = useRef(false);

  useEffect(() => {
    awaitingManualResumeRef.current = awaitingManualResume;
  }, [awaitingManualResume]);

  const crankDataRef = useRef({ revs: -1, time: -1 });
  const pmCrankDataRef = useRef({ revs: -1, time: -1 });
  const lastCadenceUpdateTimeRef = useRef(0);
  const hrDeviceRef = useRef(null);
  const hrServerRef = useRef(null);
  const hrServiceRef = useRef(null);
  const hrCharRef = useRef(null);
  const isHrConnectedRef = useRef(false);
  const hrIntentionalDisconnectRef = useRef(false);
  const hrReconnectingRef = useRef(false);
  const hrGattBusyRef = useRef(false);
  const hrDisconnectCleanupRef = useRef(null);
  const hrCharCleanupRef = useRef(null);
  const hrLastPacketAtRef = useRef(0);
  const hrConnectedAtRef = useRef(0);
  const hrPacketCountRef = useRef(0);
  const hrWatchdogTimerRef = useRef(null);
  const trainerDeviceRef = useRef(null);
  const pmDeviceRef = useRef(null);
  const isPmConnectedRef = useRef(false);
  const pmIntentionalDisconnectRef = useRef(false);
  const pmReconnectingRef = useRef(false);
  const pmDisconnectCleanupRef = useRef(null);
  const pmCharCleanupRef = useRef(null);
  const trainerDisconnectCleanupRef = useRef(null);
  const trainerCharCleanupsRef = useRef([]);
  const ftmsPendingRespRef = useRef(null);
  const ftmsLastWriteWarnAtRef = useRef(0);
  const ftmsWriteQueueRef = useRef(Promise.resolve());
  const ftmsResRangeRef = useRef({ rawMin: 0, rawMax: 100, rawInc: 1, hasRangeChar: false });
  const ftmsResFormatRef = useRef('uint8'); // 'uint8' | 'sint16'
  const resFormatFlippedRef = useRef(false);
  const dispatchResTargetRef = useRef(null);
  const dispatchErgTargetRef = useRef(null);
  const ergRampRef = useRef({ active: false, startAt: 0, startWatts: ERG_STANDBY_WATTS, durationMs: ERG_SOFT_START_MS });
  const ergActiveSinceRef = useRef(0);
  const ergTargetChangedAtRef = useRef(0);
  const ergWasActiveRef = useRef(false);
  const ergLastSentRef = useRef({ watts: null, at: 0 });
  const displayRollingRef = useRef([]);
  const pmLiveBufferRef = useRef([]);
  const halfPowerCounterRef = useRef(0);
  const loadedWorkoutKeyRef = useRef(null);
  const closeMiniHudRef = useRef(() => {});
  const [autoPauseEnabled, setAutoPauseEnabled] = useState(() => {
    try {
      return localStorage.getItem(AUTO_PAUSE_STORAGE_KEY) !== 'false';
    } catch {
      return true;
    }
  });
  const [isAutoPaused, setIsAutoPaused] = useState(false);
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;
  const lastPedalingAtRef = useRef(Date.now());
  const manualPauseAtRef = useRef(0);

  const toggleAutoPause = useCallback(() => {
    const next = !autoPauseEnabled;
    setAutoPauseEnabled(next);
    try {
      localStorage.setItem(AUTO_PAUSE_STORAGE_KEY, String(next));
    } catch {
      // ignore storage error
    }
    if (!next) {
      setIsAutoPaused(false);
    }
    lastPedalingAtRef.current = Date.now();
    showHudToast(
      next ? coreTr('Auto-Pauza (3s) ON', 'Auto-Pause (3s) ON') : coreTr('Auto-Pauza OFF', 'Auto-Pause OFF'),
      next
        ? coreTr('Pauzira nakon 3s bez pedaliranja', 'Pauses after 3s without pedaling')
        : coreTr('Ručno upravljanje pauzom', 'Manual pause control'),
      next ? 'emerald' : 'indigo'
    );
  }, [autoPauseEnabled, showHudToast]);

  useEffect(() => {
    isPmConnectedRef.current = isPmConnected;
  }, [isPmConnected]);

  useEffect(() => {
    isHrConnectedRef.current = isHrConnected;
  }, [isHrConnected]);

  const togglePmDoublePower = useCallback(() => {
    setPmDoublePower(prev => {
      const next = !prev;
      try {
        localStorage.setItem('ergvibe_pm_double_watts', String(next));
      } catch {
        // ignore storage error
      }
      if (next) setHalfPowerDetected(false);
      displayRollingRef.current = [];
      pmLiveBufferRef.current = [];
      pidController.reset();
      return next;
    });
  }, []);

  const effectivePmPower = useMemo(
    () => (pmDoublePower ? pmPower * 2 : pmPower),
    [pmPower, pmDoublePower]
  );

  const historyRef = useRef([]);
  useEffect(() => { historyRef.current = workoutHistory; }, [workoutHistory]);

  useEffect(() => {
    if (isPlaying && !sessionStartTime) {
      setSessionStartTime(new Date().toISOString());
    }
  }, [isPlaying, sessionStartTime]);

  const cleanupHrListeners = useCallback((includeDisconnect = true) => {
    if (hrWatchdogTimerRef.current) {
      clearInterval(hrWatchdogTimerRef.current);
      hrWatchdogTimerRef.current = null;
    }
    if (hrCharCleanupRef.current) {
      try { hrCharCleanupRef.current(); } catch { /* ignore */ }
      hrCharCleanupRef.current = null;
    }
    hrCharRef.current = null;
    hrServiceRef.current = null;
    hrServerRef.current = null;
    if (includeDisconnect && hrDisconnectCleanupRef.current) {
      try { hrDisconnectCleanupRef.current(); } catch { /* ignore */ }
      hrDisconnectCleanupRef.current = null;
    }
  }, []);

  const cleanupTrainerListeners = useCallback((includeDisconnect = true) => {
    if (Array.isArray(trainerCharCleanupsRef.current) && trainerCharCleanupsRef.current.length > 0) {
      trainerCharCleanupsRef.current.forEach((fn) => {
        try { fn(); } catch { /* ignore */ }
      });
      trainerCharCleanupsRef.current = [];
    }
    if (includeDisconnect && trainerDisconnectCleanupRef.current) {
      try { trainerDisconnectCleanupRef.current(); } catch { /* ignore */ }
      trainerDisconnectCleanupRef.current = null;
    }
    if (ftmsPendingRespRef.current) {
      try { ftmsPendingRespRef.current.resolve(null); } catch { /* ignore */ }
      ftmsPendingRespRef.current = null;
    }
    ergLastSentRef.current = { watts: null, at: 0 };
  }, []);

  // --- Centralizirana funkcija za odspajanje svih BLE senzora ---
  const disconnectAllSensors = useCallback(() => {
    hrIntentionalDisconnectRef.current = true;
    hrReconnectingRef.current = false;
    hrGattBusyRef.current = false;
    cleanupHrListeners(true);
    try {
      if (hrDeviceRef.current && hrDeviceRef.current.gatt?.connected) {
        hrDeviceRef.current.gatt.disconnect();
      }
    } catch (e) { console.warn('HR disconnect error:', e); }
    hrDeviceRef.current = null;
    isHrConnectedRef.current = false;
    setIsHrConnected(false);
    setIsHrReconnecting(false);
    setHrDeviceName('');
    setHrBatteryLevel(null);
    setCurrentHR(0);

    cleanupTrainerListeners(true);
    try {
      if (trainerDeviceRef.current && trainerDeviceRef.current.gatt?.connected) {
        trainerDeviceRef.current.gatt.disconnect();
      }
    } catch (e) { console.warn('Trainer disconnect error:', e); }
    trainerDeviceRef.current = null;
    ergWasActiveRef.current = false;
    ergRampRef.current = { active: false, startAt: 0, startWatts: ERG_STANDBY_WATTS, durationMs: ERG_SOFT_START_MS };
    setIsPowerConnected(false);
    setTrainerDeviceName('');
    setCurrentPower(0);
    setFtmsControlChar(null);
    setFtmsStatus('idle');

    pmIntentionalDisconnectRef.current = true;
    pmReconnectingRef.current = false;
    try {
      if (pmCharCleanupRef.current) {
        pmCharCleanupRef.current();
        pmCharCleanupRef.current = null;
      }
      if (pmDisconnectCleanupRef.current) {
        pmDisconnectCleanupRef.current();
        pmDisconnectCleanupRef.current = null;
      }
      if (pmDeviceRef.current && pmDeviceRef.current.gatt?.connected) {
        pmDeviceRef.current.gatt.disconnect();
      }
    } catch (e) { console.warn('PM disconnect error:', e); }
    pmDeviceRef.current = null;
    isPmConnectedRef.current = false;
    setIsPmConnected(false);
    setPmDeviceName('');
    setPmBatteryLevel(null);
    setPmPower(0);
    setHalfPowerDetected(false);
    halfPowerCounterRef.current = 0;
    setPowerMatchEnabled(false);
    pidController.reset();

    try {
      if (zwiftClickRef.current) {
        zwiftClickRef.current.disconnect();
      }
    } catch (e) { console.warn('Zwift Click disconnect error:', e); }
    try {
      if (autoBleSessionRef.current) {
        autoBleSessionRef.current.stop('disconnect_all');
        autoBleSessionRef.current = null;
      }
    } catch { /* ignore */ }
    try {
      if (obcRef.current) {
        obcRef.current.disconnect();
      }
    } catch (e) { console.warn('OBC disconnect error:', e); }
    if (resHoldTimerRef.current) clearTimeout(resHoldTimerRef.current);
    if (resHoldIntervalRef.current) clearInterval(resHoldIntervalRef.current);
    if (ergHoldTimerRef.current) clearTimeout(ergHoldTimerRef.current);
    if (obcHoldTimerRef.current) clearTimeout(obcHoldTimerRef.current);
    if (obcHoldIntervalRef.current) clearInterval(obcHoldIntervalRef.current);
    if (shiftToastTimerRef.current) clearTimeout(shiftToastTimerRef.current);

    setCurrentCadence(0);
    crankDataRef.current = { revs: -1, time: -1 };
    pmCrankDataRef.current = { revs: -1, time: -1 };
    displayRollingRef.current = [];
    pmLiveBufferRef.current = [];
  }, [cleanupHrListeners, cleanupTrainerListeners]);

  // Čišćenje BLE konekcija pri unmount-u komponente
  useEffect(() => {
    return () => {
      if (intervalSummaryTimerRef.current) clearTimeout(intervalSummaryTimerRef.current);
      disconnectAllSensors();
    };
  }, [disconnectAllSensors]);

  const [liveMetrics, setLiveMetrics] = useState({ np: 0, ifFactor: "0.00", tss: 0, workKj: 0 });

  useEffect(() => {
    if (!isPlaying) return;
    const interval = setInterval(() => {
      const pwrArray = historyRef.current.map(h => h.power);
      if (pwrArray.length > 0) {
        const metrics = calculateCogganMetrics(pwrArray, profile?.ftp || 200);
        setLiveMetrics(metrics);
      }
    }, 5000);
    return () => clearInterval(interval);
  }, [isPlaying, profile]);

  const [workoutRecipe, setWorkoutRecipe] = useState([
    { name: 'Zagrijavanje', duration: 10 * 60, power: 50 },
    { name: 'Z2 Aerobna Baza', duration: 5 * 60, power: 65 },
    { name: 'SweetSpot 1', duration: 15 * 60, power: 90 },
    { name: 'Oporavak', duration: 3 * 60, power: 50 },
    { name: 'SweetSpot 2', duration: 15 * 60, power: 90 },
    { name: 'Hlađenje', duration: 7 * 60, power: 45 },
  ]);

  useEffect(() => {
    if (!workoutFromCalendar) {
      loadedWorkoutKeyRef.current = null;
      return;
    }
    if (getWorkoutSportKind(workoutFromCalendar) !== 'ride') {
      loadedWorkoutKeyRef.current = null;
      return;
    }

    // Oporavljeni trening — recept, elapsedTime i workoutHistory učitava recoveryRequest efekt (ne pregazi +5m ni telemetriju)
    if (workoutFromCalendar.__recoveredNonce) {
      return;
    }

    const currentFtp = Number(profile?.ftp) || 200;
    let parsedRecipe = [];

    if (workoutFromCalendar.workout_doc && workoutFromCalendar.workout_doc.steps) {
      // Intervals API struktura (workout_doc.steps) — zone / %FTP / vati / _power
      parsedRecipe = flattenStructuredSteps(workoutFromCalendar.workout_doc.steps, currentFtp, workoutFromCalendar.workout_doc.ftp);
    } else if (workoutFromCalendar.steps && Array.isArray(workoutFromCalendar.steps)) {
      // Supabase / Library / prethodno parsirani koraci
      parsedRecipe = workoutFromCalendar.steps.map(s => {
        const pwr = resolveStepPowerPct(s, currentFtp);
        const isRange = pwr.min !== pwr.max;

        return {
          ...s,
          name: s.name || s.text || (pwr.min >= 85 ? 'Radni Interval' : (pwr.max <= 75 ? 'Oporavak' : 'Tempo')),
          duration: s.duration || 60,
          power: pwr.avg,
          powerMin: pwr.min,
          powerMax: pwr.max,
          isRange,
          ramp: !!(s.ramp || (s.power && s.power.ramp) || /\bramp\b/i.test(s.text || ''))
        };
      });
    } else if (typeof workoutFromCalendar.workout_doc === 'string' && workoutFromCalendar.workout_doc.trim()) {
      const parsed = parseIntervalsCode(workoutFromCalendar.workout_doc, currentFtp);
      if (parsed?.allSteps?.length > 0) {
        parsedRecipe = parsed.allSteps.map(s => ({ ...s, name: s.name || s.text || 'Interval' }));
      }
    } else if (typeof workoutFromCalendar.steps === 'string' && workoutFromCalendar.steps.trim()) {
      const parsed = parseIntervalsCode(workoutFromCalendar.steps, currentFtp);
      if (parsed?.allSteps?.length > 0) {
        parsedRecipe = parsed.allSteps.map(s => ({ ...s, name: s.name || s.text || 'Interval' }));
      }
    }

    if (parsedRecipe.length > 0) {
      setWorkoutRecipe(parsedRecipe);
      // Resetiraj tijek treninga samo ako je odabran novi trening (ne ako se asinkrono učitao FTP)
      const workoutIdentity = `${workoutFromCalendar.id || ''}_${workoutFromCalendar.title || ''}_${parsedRecipe.length}`;
      if (loadedWorkoutKeyRef.current !== workoutIdentity) {
        loadedWorkoutKeyRef.current = workoutIdentity;
        setElapsedTime(0);
        setSessionStartTime(null);
        setWorkoutHistory([]);
        historyRef.current = [];
        setIsFinished(false);
        setShowStopPrompt(false);
        setShowExtendPrompt(false);
        dismissIntervalSummary();
        setStepCompletionMap({});
        prevStepIndexRef.current = 0;
        suppressNextIntervalSummaryRef.current = true;
        setIntervalsUploadStatus(null);
        setIntervalsUploadError(null);
        setStravaUploadStatus(null);
        setStravaUploadError(null);
        setStravaActivityUrl(null);
        setSaveStatus(null);
        setIsPlaying(false);
        setIsAutoPaused(false);
        setAwaitingManualResume(false);
        setRecoveredSensors(null);
        setLastAutosaveTime(null);
        lastSavedElapsedRef.current = -1;
        autosaveDirtyRef.current = false;
        notifiedParentPersistedRef.current = false;
      }
    }
  }, [workoutFromCalendar, profile?.ftp]);

  const totalDuration = useMemo(() => workoutRecipe.reduce((acc, step) => acc + step.duration, 0), [workoutRecipe]);

  const usePmAsPrimary = isPmConnected && (powerMatchEnabled || !isPowerConnected);

  const stateRef = useRef({
    powerMatchEnabled, usePmAsPrimary, isPmConnected, isPowerConnected, isHrConnected,
    effectivePmPower, currentPower, currentHR, currentCadence
  });

  useEffect(() => {
    stateRef.current = {
      powerMatchEnabled, usePmAsPrimary, isPmConnected, isPowerConnected, isHrConnected,
      effectivePmPower, currentPower, currentHR, currentCadence
    };
  }, [powerMatchEnabled, usePmAsPrimary, isPmConnected, isPowerConnected, isHrConnected, effectivePmPower, currentPower, currentHR, currentCadence]);

  const lastUpdateRef = useRef(Date.now());
  const workerRef = useRef(null);
  const wakeLockRef = useRef(null);

  const requestWakeLock = useCallback(async () => {
    try {
      if ('wakeLock' in navigator) {
        wakeLockRef.current = await navigator.wakeLock.request('screen');
        wakeLockRef.current.addEventListener('release', () => {
          console.log('Wake Lock was released');
        });
        console.log('Wake Lock is active');
      }
    } catch (err) {
      console.warn(`Wake Lock error: ${err.name}, ${err.message}`);
    }
  }, []);

  const releaseWakeLock = useCallback(async () => {
    if (wakeLockRef.current !== null) {
      try {
        await wakeLockRef.current.release();
        wakeLockRef.current = null;
        console.log('Wake Lock released manually');
      } catch (err) {
        console.warn(`Error releasing Wake Lock: ${err.message}`);
      }
    }
  }, []);

  useEffect(() => {
    if (isPlaying && !isFinished) {
      requestWakeLock();
    } else {
      releaseWakeLock();
    }
  }, [isPlaying, isFinished, requestWakeLock, releaseWakeLock]);

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && isPlaying && !isFinished) {
        requestWakeLock();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      releaseWakeLock();
    };
  }, [isPlaying, isFinished, requestWakeLock, releaseWakeLock]);

  // --- Zatvaranje treninga: reset svih lokalnih stateova + poziv onClose propa ---
  const handleCloseWorkout = useCallback(() => {
    // Zaustavi worker/timer
    if (workerRef.current) workerRef.current.postMessage('stop');

    // Odspoji sve senzore
    disconnectAllSensors();

    // Očisti lokalni recovery checkpoint
    clearActiveWorkoutCheckpoint(userId);
    lastSavedElapsedRef.current = -1;
    autosaveDirtyRef.current = false;
    activeRecoveryNonceRef.current = null;
    notifiedParentPersistedRef.current = false;
    sessionSensorsRef.current = { trainer: null, pm: null, hr: null, click: null, obc: null };

    // Reset svih lokalnih stanja trenažera
    setIsPlaying(false);
    setIsAutoPaused(false);
    setElapsedTime(0);
    setSessionStartTime(null);
    setWorkoutHistory([]);
    historyRef.current = [];
    setIsFinished(false);
    setShowStopPrompt(false);
    setShowExtendPrompt(false);
    dismissIntervalSummary();
    setStepCompletionMap({});
    prevStepIndexRef.current = 0;
    suppressNextIntervalSummaryRef.current = true;
    setSummaryStats(null);
    setIntervalsUploadStatus(null);
    setIntervalsUploadError(null);
    setStravaUploadStatus(null);
    setStravaUploadError(null);
    setStravaActivityUrl(null);
    setSaveStatus(null);
    setErgIntensity(100);
    setVirtualGear(VIRTUAL_GEAR_DEFAULT);
    setControlMode('ERG');
    setLiveMetrics({ np: 0, ifFactor: "0.00", tss: 0, workKj: 0 });
    setAwaitingManualResume(false);
    setRecoveredSensors(null);
    setLastAutosaveTime(null);
    setFullscreenBleModal(null);
    setBleErrorBanner(null);
    exitingFsForBleRef.current = false;
    closeMiniHudRef.current();
    if (isBrowserFullscreenActive() && document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    }

    // Pozovi parent callback za navigaciju
    lastSavedSessionRef.current = null;
    setIsDiscardingFinished(false);
    setExtendCountdownPaused(false);
    if (onClose) onClose();
  }, [disconnectAllSensors, onClose, userId, dismissIntervalSummary]);

  const handleDiscardWorkout = useCallback(() => {
    handleCloseWorkout();
    if (onActiveSessionPersisted) onActiveSessionPersisted();
  }, [handleCloseWorkout, onActiveSessionPersisted]);

  const handleDiscardFinishedWorkout = useCallback(async () => {
    if (isDiscardingFinished) return;
    setIsDiscardingFinished(true);
    const saved = lastSavedSessionRef.current;

    try {
      // 1. Ukloni iz lokalne liste završenih aktivnosti
      if (saved?.localId) {
        const localKey = `ai_trener_local_completed_activities_${userId || 'guest'}`;
        const existing = JSON.parse(localStorage.getItem(localKey) || '[]');
        const filtered = Array.isArray(existing) ? existing.filter((a) => a?.id !== saved.localId) : [];
        localStorage.setItem(localKey, JSON.stringify(filtered));
      }

      // 2. Ukloni iz lokalnog zapisa napretka ako je upisan
      if (saved?.completedLevelRecordId) {
        const lvlKey = `ai_trener_completed_workouts_${userId || 'guest'}`;
        const existingLvl = JSON.parse(localStorage.getItem(lvlKey) || '[]');
        const filteredLvl = Array.isArray(existingLvl)
          ? existingLvl.filter((r) => r?.id !== saved.completedLevelRecordId)
          : [];
        localStorage.setItem(lvlKey, JSON.stringify(filteredLvl));
      }
    } catch (e) {
      console.warn('[TrainerTab] Greška pri lokalnom brisanju odbačene sesije:', e);
    }

    try {
      // 3. Ukloni iz Supabase baze za prijavljenog korisnika
      if (userId && userId !== 'guest' && saved) {
        if (saved.supabaseId != null) {
          await supabase
            .from('completed_activities')
            .delete()
            .eq('id', saved.supabaseId)
            .eq('user_id', userId);
        } else if (saved.startedAtIso) {
          await supabase
            .from('completed_activities')
            .delete()
            .eq('user_id', userId)
            .eq('started_at', saved.startedAtIso);
        }
      }
      // 4. Ako je aktivnost upravo poslana na Intervals.icu, obriši je i tamo
      if (saved?.intervalsActivityId && intervalsKey) {
        await deleteActivityFromIntervals(intervalsKey, saved.intervalsActivityId).catch((icuErr) => {
          console.warn('[TrainerTab] Upozorenje pri brisanju s Intervals.icu:', icuErr);
        });
      }
    } catch (e) {
      console.error('[TrainerTab] Greška pri brisanju odbačene sesije:', e);
    } finally {
      window.dispatchEvent(new CustomEvent('supabase-activity-saved'));
      window.dispatchEvent(new CustomEvent('activity-title-updated', { detail: { activityId: 'refresh', newTitle: '' } }));
      handleCloseWorkout();
      if (onActiveSessionPersisted) onActiveSessionPersisted();
    }
  }, [isDiscardingFinished, userId, intervalsKey, handleCloseWorkout, onActiveSessionPersisted]);

  // Inicijalizacija Web Workera za precizno mjerenje vremena (zaobilazi pozadinsko usporavanje taba)
  useEffect(() => {
    const workerCode = `
      let intervalId = null;
      self.onmessage = function(e) {
        if (e.data === 'start') {
          if (!intervalId) intervalId = setInterval(() => self.postMessage('tick'), 1000);
        } else if (e.data === 'stop') {
          if (intervalId) { clearInterval(intervalId); intervalId = null; }
        }
      };
    `;
    const blob = new Blob([workerCode], { type: 'application/javascript' });
    const workerUrl = URL.createObjectURL(blob);
    workerRef.current = new Worker(workerUrl);

    return () => {
      workerRef.current.terminate();
      URL.revokeObjectURL(workerUrl);
    };
  }, []);

  useEffect(() => {
    if (isPlaying && elapsedTime < totalDuration) {
      lastUpdateRef.current = Date.now();

      workerRef.current.onmessage = () => {
        const now = Date.now();
        const deltaSecs = Math.floor((now - lastUpdateRef.current) / 1000);

        if (deltaSecs > 0) {
          lastUpdateRef.current += deltaSecs * 1000;

          setElapsedTime(prev => {
            const newElapsed = prev + deltaSecs;

            const s = stateRef.current;
            const recordedPower = s.usePmAsPrimary ? s.effectivePmPower : (s.isPowerConnected ? s.currentPower : 0);
            const hr = s.isHrConnected ? s.currentHR : 0;
            const cad = (s.isPmConnected || s.isPowerConnected) ? s.currentCadence : 0;

            if (prev < totalDuration) {
              setWorkoutHistory(hist => {
                const newHist = [...hist];
                if (hist.length === 0 && prev === 0) {
                  newHist.push({ time: 0, power: recordedPower, hr, cadence: cad });
                }
                for (let i = 0; i < deltaSecs; i++) {
                  if (prev + i + 1 <= totalDuration) {
                    newHist.push({ time: prev + i + 1, power: recordedPower, hr, cadence: cad });
                  }
                }
                return newHist;
              });
            }

            return newElapsed > totalDuration ? totalDuration : newElapsed;
          });
        }
      };

      workerRef.current.postMessage('start');
    } else if (workerRef.current) {
      workerRef.current.postMessage('stop');
    }

    return () => {
      if (workerRef.current) workerRef.current.postMessage('stop');
    };
  }, [isPlaying, totalDuration]);

  const evaluateStepCompletionRef = useRef(null);

  useEffect(() => {
    if (isPlaying && elapsedTime >= totalDuration && !isFinished && !showExtendPrompt && !showStopPrompt) {
      if (workoutRecipe.length > 0 && evaluateStepCompletionRef.current) {
        evaluateStepCompletionRef.current(workoutRecipe.length - 1);
      }
      setIsPlaying(false);
      setIsAutoPaused(false);
      dismissIntervalSummary();
      setExtendCountdown(EXTEND_PROMPT_AUTO_FINISH_SEC);
      setExtendCountdownPaused(false);
      setShowExtendPrompt(true);
      playBeep(980, 0.16);
      closeMiniHudRef.current();
    }
  }, [elapsedTime, isPlaying, totalDuration, isFinished, showExtendPrompt, showStopPrompt, dismissIntervalSummary, workoutRecipe.length]);

  // 15s automatsko odbrojavanje na Extend prozoru (ako korisnik već siđe s bicikla, samo spremi trening)
  useEffect(() => {
    if (!showExtendPrompt || isFinished || extendCountdownPaused) return;
    const timer = setInterval(() => {
      setExtendCountdown((prev) => {
        if (prev <= 1) {
          clearInterval(timer);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [showExtendPrompt, isFinished, extendCountdownPaused]);

  useEffect(() => {
    if (showExtendPrompt && !isFinished && extendCountdown <= 0) {
      setShowExtendPrompt(false);
      if (handleFinishWorkoutRef.current) {
        handleFinishWorkoutRef.current();
      }
    }
  }, [showExtendPrompt, isFinished, extendCountdown]);

  useEffect(() => {
    const anyPower = Math.max(isPmConnected ? effectivePmPower : 0, isPowerConnected ? currentPower : 0);
    const hasFreshCadence =
      currentCadence > 20 &&
      lastCadenceUpdateTimeRef.current > 0 &&
      Date.now() - lastCadenceUpdateTimeRef.current <= AUTO_PAUSE_CADENCE_FRESH_MS;
    const pedalTriggered = anyPower > 15 || (isAutoPaused && hasFreshCadence);
    const inManualPauseCooldown =
      !isAutoPaused &&
      manualPauseAtRef.current > 0 &&
      Date.now() - manualPauseAtRef.current < MANUAL_PAUSE_COOLDOWN_MS;

    // Ne pokreći automatski ako je trening završen, modal otvoren, u kratkom cooldownu nakon ručne pauze ili čeka ručni "Nastavi" nakon oporavka
    if (
      !isPlaying &&
      !isFinished &&
      !showStopPrompt &&
      !showExtendPrompt &&
      !summaryStats &&
      !awaitingManualResume &&
      !inManualPauseCooldown &&
      pedalTriggered
    ) {
      const wasAutoPaused = isAutoPaused;
      lastPedalingAtRef.current = Date.now();
      manualPauseAtRef.current = 0;
      setIsAutoPaused(false);
      setIsPlaying(true);

      if (wasAutoPaused) {
        playBeep(880, 0.12);
        showHudToast(
          coreTr('Trening nastavljen', 'Workout resumed'),
          coreTr('Auto-Pauza isključena', 'Auto-Pause resumed'),
          'emerald'
        );
        setTimeout(() => {
          if (controlMode === 'ERG' && dispatchErgTargetRef.current) {
            dispatchErgTargetRef.current(true);
          } else if (controlMode === 'RES' && dispatchResTargetRef.current) {
            dispatchResTargetRef.current();
          }
        }, 100);
      }
    }
  }, [
    currentPower,
    effectivePmPower,
    currentCadence,
    isPlaying,
    isAutoPaused,
    isFinished,
    showStopPrompt,
    showExtendPrompt,
    summaryStats,
    awaitingManualResume,
    isPowerConnected,
    isPmConnected,
    controlMode,
    showHudToast
  ]);

  // Auto-Pauza: automatski pauzira trening nakon 3 sekunde bez pedaliranja (samo kad je spojen trenažer ili PowerMeter)
  useEffect(() => {
    if (!isPlaying || !autoPauseEnabled || (!isPowerConnected && !isPmConnected) || isFinished || showStopPrompt || showExtendPrompt || summaryStats) {
      return;
    }

    lastPedalingAtRef.current = Date.now();

    const timer = setInterval(() => {
      const now = Date.now();
      const s = stateRef.current;
      const anyPower = Math.max(
        s.isPmConnected ? s.effectivePmPower : 0,
        s.isPowerConnected ? s.currentPower : 0
      );

      if (anyPower > AUTO_PAUSE_POWER_THRESHOLD_W) {
        lastPedalingAtRef.current = now;
        return;
      }

      const lastCadenceAt =
        s.currentCadence > AUTO_PAUSE_CADENCE_THRESHOLD_RPM ? lastCadenceUpdateTimeRef.current : 0;
      const lastActivityAt = Math.max(lastPedalingAtRef.current, lastCadenceAt);

      if (now - lastActivityAt >= AUTO_PAUSE_DELAY_MS) {
        setIsPlaying(false);
        setIsAutoPaused(true);
        pidController.reset();
        playBeep(440, 0.16);
        showHudToast(
          coreTr('Auto-Pauza', 'Auto-Pause'),
          coreTr('Zavrti pedale za nastavak treninga', 'Pedal to resume workout'),
          'amber'
        );
      }
    }, 500);

    return () => clearInterval(timer);
  }, [isPlaying, autoPauseEnabled, isPowerConnected, isPmConnected, isFinished, showStopPrompt, showExtendPrompt, summaryStats, showHudToast]);

  // Automatsko nuliranje kadence nakon prestanka okretanja pedala (>3.5s bez impulsa)
  // i detekcija jednostranog PowerMetra koji šalje ~50% snage (npr. Assioma UNO bez uključenog BLE ×2)
  useEffect(() => {
    if (!isPowerConnected && !isPmConnected) return;
    const watchdog = setInterval(() => {
      if (lastCadenceUpdateTimeRef.current > 0 && Date.now() - lastCadenceUpdateTimeRef.current > 3500) {
        setCurrentCadence(0);
      }
      const trW = stateRef.current.currentPower;
      const rawPmW = pmPower;
      if (isPowerConnected && isPmConnected && !pmDoublePower && trW >= 75 && rawPmW >= 20) {
        const ratio = rawPmW / trW;
        if (ratio >= 0.36 && ratio <= 0.62) {
          halfPowerCounterRef.current += 1;
          if (halfPowerCounterRef.current >= 4) {
            setHalfPowerDetected(true);
          }
        } else if (ratio > 0.75) {
          halfPowerCounterRef.current = 0;
          setHalfPowerDetected(false);
        }
      }
    }, 1000);
    return () => clearInterval(watchdog);
  }, [isPowerConnected, isPmConnected, pmDoublePower, pmPower]);

  useEffect(() => {
    pidController.reset();
    displayRollingRef.current = [];
  }, [powerMatchEnabled, usePmAsPrimary, pmDoublePower, effectiveSmoothingSec]);

  let currentStepIndex = 0;
  let timeAccumulated = 0;
  let stepElapsed = 0;

  for (let i = 0; i < workoutRecipe.length; i++) {
    if (elapsedTime >= timeAccumulated && elapsedTime < timeAccumulated + workoutRecipe[i].duration) {
      currentStepIndex = i;
      stepElapsed = elapsedTime - timeAccumulated;
      break;
    }
    timeAccumulated += workoutRecipe[i].duration;
  }

  if (elapsedTime >= totalDuration) {
    currentStepIndex = workoutRecipe.length - 1;
    stepElapsed = workoutRecipe[workoutRecipe.length - 1].duration;
  }

  const currentStep = workoutRecipe[currentStepIndex];
  const stepRemaining = currentStep.duration - stepElapsed;
  const progressPercent = (elapsedTime / totalDuration) * 100;

  useEffect(() => {
    if (isPlaying && stepRemaining <= 3 && stepRemaining > 0 && currentStepIndex < workoutRecipe.length - 1) {
      playBeep(800, 0.2);
      obcRef.current?.sendHaptic(OBC_HAPTIC_PATTERN.SHORT, 2, 0x45);
    }
  }, [elapsedTime, isPlaying]);

  const hasValidFtp = profile && profile.ftp && profile.ftp > 0;
  const ftpValue = hasValidFtp ? profile.ftp : 200;

  // Podrška za raspone snage (npr. 65-75%):
  // Kao ERG bazu uzimamo donju granicu (powerMin), kako je zatraženo, a korisnik Zwift Clickom lako povisuje.
  const isStepRange = !!(currentStep.isRange && currentStep.powerMin && currentStep.powerMax && currentStep.powerMin !== currentStep.powerMax);
  const effectiveBasePct = (isStepRange && !currentStep.ramp) ? currentStep.powerMin : (currentStep.power || 50);
  const baseTargetPower = Math.round((effectiveBasePct / 100) * ftpValue);
  const activeTargetPower = Math.round(baseTargetPower * (ergIntensity / 100));

  const minTargetWatts = Math.round(((currentStep.powerMin || currentStep.power || 50) / 100) * ftpValue * (ergIntensity / 100));
  const maxTargetWatts = Math.round(((currentStep.powerMax || currentStep.power || 50) / 100) * ftpValue * (ergIntensity / 100));

  // Evaluacija odrađenog intervala za Zwift-stil popis intervala (kvačica SAMO ako je blok odrađen!)
  const evaluateStepCompletion = useCallback((stepIdx) => {
    if (stepIdx < 0 || stepIdx >= workoutRecipe.length) return;
    const step = workoutRecipe[stepIdx];
    if (!step) return;

    const durationSec = Math.max(1, Number(step.duration) || 0);
    let stepStart = 0;
    for (let i = 0; i < stepIdx; i += 1) {
      stepStart += Number(workoutRecipe[i]?.duration) || 0;
    }
    const stepEnd = stepStart + durationSec;

    const samples = (historyRef.current || []).filter((h) =>
      stepStart === 0 ? h.time >= 0 && h.time <= stepEnd : h.time > stepStart && h.time <= stepEnd
    );

    const minRequiredSamples = Math.max(1, Math.floor(durationSec * 0.65));
    if (samples.length < minRequiredSamples) {
      setStepCompletionMap((prev) => ({
        ...prev,
        [stepIdx]: { status: 'missed', avgPower: 0, compliancePct: 0 }
      }));
      return;
    }

    const avgPower = Math.round(
      samples.reduce((sum, s) => sum + (Number(s.power) || 0), 0) / samples.length
    );

    const stepPct = Number(step.power) || 50;
    const scale = ergIntensity / 100;
    const stepIsRange = !!(
      step.isRange &&
      !step.ramp &&
      step.powerMin &&
      step.powerMax &&
      step.powerMin !== step.powerMax
    );
    const stepIsRamp = !!(step.ramp && step.powerStart != null && step.powerEnd != null && step.powerStart !== step.powerEnd);
    const targetMinW = Math.round(((step.powerMin || stepPct) / 100) * ftpValue * scale);
    const targetMaxW = Math.round(((step.powerMax || stepPct) / 100) * ftpValue * scale);
    const targetPower = stepIsRamp
      ? Math.round((((Number(step.powerStart) + Number(step.powerEnd)) / 2) / 100) * ftpValue * scale)
      : stepIsRange
      ? Math.round((targetMinW + targetMaxW) / 2)
      : Math.round((stepPct / 100) * ftpValue * scale);

    const hasLivePowerSensor = isPowerConnected || isPmConnected;
    const compliancePct = targetPower > 0 ? Math.round((avgPower / targetPower) * 100) : 100;

    let earned = false;
    if (!hasLivePowerSensor) {
      // Demo / bez spojenog senzora: prirodno odvožen cijeli interval dobiva oznaku
      earned = true;
    } else if (avgPower > 0) {
      const floorRef = stepIsRange ? targetMinW : targetPower;
      const minAcceptableW = Math.max(25, floorRef - Math.max(18, floorRef * 0.15));
      earned = avgPower >= minAcceptableW;
    }

    setStepCompletionMap((prev) => ({
      ...prev,
      [stepIdx]: {
        status: earned ? 'completed' : 'missed',
        avgPower,
        compliancePct: hasLivePowerSensor ? compliancePct : 100
      }
    }));
  }, [workoutRecipe, ergIntensity, ftpValue, isPowerConnected, isPmConnected]);

  evaluateStepCompletionRef.current = evaluateStepCompletion;

  // Sažetak odrađenog intervala (TrainerRoad stil) pri prirodnom prijelazu na sljedeći blok
  useEffect(() => {
    const prevIdx = prevStepIndexRef.current;
    prevStepIndexRef.current = currentStepIndex;

    if (suppressNextIntervalSummaryRef.current) {
      suppressNextIntervalSummaryRef.current = false;
      return;
    }

    if (
      !isPlaying ||
      isFinished ||
      showExtendPrompt ||
      showStopPrompt ||
      currentStepIndex !== prevIdx + 1 ||
      prevIdx < 0 ||
      prevIdx >= workoutRecipe.length
    ) {
      return;
    }

    // Zabilježi odrađeni status za SVAKI prirodno završeni interval (uključujući i kratke 15s/30s blokove)
    evaluateStepCompletion(prevIdx);

    const completedStep = workoutRecipe[prevIdx];
    if (!completedStep) return;

    const durationSec = Number(completedStep.duration) || 0;
    // Pametni filter za guste intervale (npr. 30/15s i rampe):
    // - blokovi < 20s (15s pauze, kratki ramp koraci): ne prikazuj
    // - blokovi 20–44s (npr. 30s radni u 30/15s): prikaži samo radne (>=75% FTP) na 5s
    // - blokovi >= 45s: prikaži punih 8s
    if (durationSec < 20) return;
    const stepPowerPct = Number(completedStep.power) || 50;
    if (durationSec < 45 && stepPowerPct < 75) return;
    const displayMs = durationSec < 45 ? 5000 : 8000;

    let stepStart = 0;
    for (let i = 0; i < prevIdx; i += 1) {
      stepStart += Number(workoutRecipe[i]?.duration) || 0;
    }
    const stepEnd = stepStart + durationSec;

    const samples = (historyRef.current || []).filter((h) =>
      stepStart === 0 ? h.time >= 0 && h.time <= stepEnd : h.time > stepStart && h.time <= stepEnd
    );
    const minSamples = Math.min(10, Math.max(5, Math.floor(durationSec * 0.4)));
    if (samples.length < minSamples) return;

    const avgPower = Math.round(
      samples.reduce((sum, s) => sum + (Number(s.power) || 0), 0) / samples.length
    );

    const hrSamples = samples.filter((s) => Number(s.hr) > 35);
    const avgHr = hrSamples.length
      ? Math.round(hrSamples.reduce((sum, s) => sum + Number(s.hr), 0) / hrSamples.length)
      : 0;

    const cadSamples = samples.filter((s) => Number(s.cadence) > 0);
    const avgCadence = cadSamples.length
      ? Math.round(cadSamples.reduce((sum, s) => sum + Number(s.cadence), 0) / cadSamples.length)
      : 0;

    const completedIsRange = !!(
      completedStep.isRange &&
      !completedStep.ramp &&
      completedStep.powerMin &&
      completedStep.powerMax &&
      completedStep.powerMin !== completedStep.powerMax
    );
    const scale = ergIntensity / 100;
    const targetMinW = Math.round(((completedStep.powerMin || stepPowerPct) / 100) * ftpValue * scale);
    const targetMaxW = Math.round(((completedStep.powerMax || stepPowerPct) / 100) * ftpValue * scale);
    const targetPower = completedIsRange
      ? Math.round((targetMinW + targetMaxW) / 2)
      : Math.round((stepPowerPct / 100) * ftpValue * scale);
    const targetLabel = completedIsRange ? `${targetMinW}–${targetMaxW}W` : `${targetPower}W`;

    const deltaWatts = avgPower - targetPower;
    const compliancePct = targetPower > 0 ? Math.round((avgPower / targetPower) * 100) : 100;

    let accuracyTone = 'volt';
    if (completedIsRange) {
      if (avgPower >= targetMinW - 5 && avgPower <= targetMaxW + 5) {
        accuracyTone = 'volt';
      } else if (avgPower >= targetMinW - 18 && avgPower <= targetMaxW + 18) {
        accuracyTone = 'amber';
      } else {
        accuracyTone = 'rose';
      }
    } else {
      const absDelta = Math.abs(deltaWatts);
      if (absDelta <= Math.max(8, targetPower * 0.05)) {
        accuracyTone = 'volt';
      } else if (absDelta <= Math.max(20, targetPower * 0.12)) {
        accuracyTone = 'amber';
      } else {
        accuracyTone = 'rose';
      }
    }

    if (intervalSummaryTimerRef.current) {
      clearTimeout(intervalSummaryTimerRef.current);
    }

    setIntervalSummary({
      id: Date.now(),
      stepNumber: prevIdx + 1,
      name: completedStep.name || '',
      durationSec,
      avgPower,
      targetPower,
      targetLabel,
      deltaWatts,
      compliancePct,
      avgHr,
      avgCadence,
      accuracyTone,
      displayMs
    });

    intervalSummaryTimerRef.current = setTimeout(() => {
      setIntervalSummary(null);
      intervalSummaryTimerRef.current = null;
    }, displayMs);
  }, [currentStepIndex, isPlaying, isFinished, showExtendPrompt, showStopPrompt, workoutRecipe, ftpValue, ergIntensity]);

  const nextStepWattsLabel = useMemo(() => {
    const nextStep = currentStepIndex < workoutRecipe.length - 1 ? workoutRecipe[currentStepIndex + 1] : null;
    if (!nextStep) return null;
    if (nextStep.isRange && nextStep.powerMin !== nextStep.powerMax) {
      return `${Math.round((nextStep.powerMin / 100) * ftpValue * (ergIntensity / 100))}–${Math.round((nextStep.powerMax / 100) * ftpValue * (ergIntensity / 100))} W`;
    }
    return `${Math.round((nextStep.power / 100) * ftpValue * (ergIntensity / 100))} W`;
  }, [currentStepIndex, workoutRecipe, ftpValue, ergIntensity]);

  // Konzistentan zaglađeni prikaz (1s/3s/5s/10s) isključivo s aktivnog izvora snage (nikada ne miješa Trenažer i PM)
  const displayPower = useMemo(() => {
    const rawActive = usePmAsPrimary
      ? effectivePmPower
      : (isPowerConnected ? currentPower : 0);

    if (rawActive <= 0) {
      displayRollingRef.current = [];
      return 0;
    }

    if (effectiveSmoothingSec <= 1) {
      displayRollingRef.current = [];
      return Math.round(rawActive);
    }

    const now = Date.now();
    const cutoff = now - effectiveSmoothingSec * 1000;
    const buf = displayRollingRef.current;
    buf.push({ ts: now, val: rawActive });
    while (buf.length > 1 && (buf[0].ts < cutoff || buf.length > 60)) {
      buf.shift();
    }
    const sum = buf.reduce((acc, item) => acc + item.val, 0);
    return Math.round(sum / buf.length);
  }, [usePmAsPrimary, effectivePmPower, currentPower, isPowerConnected, effectiveSmoothingSec]);

  const displayHR = isHrConnected ? currentHR : 0;
  const displayCadence = currentCadence;

  const getPowerColor = () => {
    if (!isPlaying && displayPower === 0) return "text-zinc-600";
    if (isStepRange) {
      if (displayPower >= minTargetWatts && displayPower <= maxTargetWatts) {
        return "text-volt-400 drop-shadow-[0_0_18px_rgba(var(--accent-400),0.32)]";
      }
      const diff = displayPower < minTargetWatts ? (minTargetWatts - displayPower) : (displayPower - maxTargetWatts);
      if (diff <= 14) return "text-amber-400 drop-shadow-[0_0_14px_rgba(251,191,36,0.28)]";
      return "text-rose-500 drop-shadow-[0_0_14px_rgba(244,63,94,0.32)]";
    }
    const diff = Math.abs(displayPower - activeTargetPower);
    if (diff <= 8) return "text-volt-400 drop-shadow-[0_0_18px_rgba(var(--accent-400),0.32)]";
    if (diff <= 22) return "text-amber-400 drop-shadow-[0_0_14px_rgba(251,191,36,0.28)]";
    return "text-rose-500 drop-shadow-[0_0_14px_rgba(244,63,94,0.32)]";
  };

  const getZoneTextColor = (pwr) => {
    if (pwr < 55) return 'text-zinc-400';
    if (pwr < 76) return 'text-sky-400';
    if (pwr < 88) return 'text-emerald-400';
    if (pwr < 95) return 'text-volt-400';
    if (pwr < 106) return 'text-amber-400';
    if (pwr < 121) return 'text-rose-400';
    return 'text-purple-400';
  };

  const formatTime = (secs) => {
    const m = Math.floor(secs / 60);
    const s = Math.floor(secs % 60);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  // Serijalizirani red čekanja za FTMS GATT upise — sprječava "GATT operation already in progress" kolizije!
  const enqueueFtmsWrite = useCallback((char, data) => {
    if (!char) return Promise.resolve(false);
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    const nextOp = ftmsWriteQueueRef.current
      .then(async () => {
        if (!trainerDeviceRef.current?.gatt?.connected) return false;
        if (typeof char.writeValueWithResponse === 'function') {
          await char.writeValueWithResponse(bytes);
        } else {
          await char.writeValue(bytes);
        }
        return true;
      })
      .catch((err) => {
        console.warn('[FTMS] GATT write upozorenje:', err);
        const now = Date.now();
        if (now - ftmsLastWriteWarnAtRef.current > 3500) {
          ftmsLastWriteWarnAtRef.current = now;
          const opHex = bytes.length > 0 ? `0x${bytes[0].toString(16).padStart(2, '0')}` : '??';
          logBleEvent('warn', 'TRAINER', coreTr(`FTMS GATT upis (${opHex}) neuspješan`, `FTMS GATT write (${opHex}) failed`), err);
        }
        return false;
      });
    ftmsWriteQueueRef.current = nextOp;
    return nextOp;
  }, []);

  const parseCyclingPowerData = (view, crankRef, onPower, onCadence) => {
    if (!view || view.byteLength < 4) return;
    const flags = view.getUint16(0, true);
    const watts = Math.max(0, view.getInt16(2, true));
    onPower(watts);

    if ((flags & 0x20) !== 0 && onCadence) {
      let offset = 4;
      if ((flags & 0x01) !== 0) offset += 1;
      if ((flags & 0x04) !== 0) offset += 2;
      if ((flags & 0x10) !== 0) offset += 6;

      if (view.byteLength >= offset + 4) {
        const crankRevs = view.getUint16(offset, true);
        const crankTime = view.getUint16(offset + 2, true);

        if (crankRef.current.time !== -1) {
          let timeDiff = crankTime - crankRef.current.time;
          let revDiff = crankRevs - crankRef.current.revs;
          if (timeDiff < 0) timeDiff += 65536;
          if (revDiff < 0) revDiff += 65536;
          if (timeDiff > 0 && revDiff > 0) {
            const rpm = Math.round((revDiff / (timeDiff / 1024)) * 60);
            if (rpm > 0 && rpm < 200) {
              lastCadenceUpdateTimeRef.current = Date.now();
              onCadence(rpm);
            }
          }
        }
        crankRef.current = { revs: crankRevs, time: crankTime };
      }
    }
  };

  // FTMS Indoor Bike Data (0x2AD2) parser — služi kao fallback za snagu/kadencu i održava FTMS sesiju aktivnom
  const parseIndoorBikeData = (view, useForPower, useForCadence) => {
    if (!view || view.byteLength < 2) return;
    const flags = view.getUint16(0, true);
    let offset = 2;

    // Bit 0 (More Data): 0 = Instantaneous Speed je prisutan (2 bajta)
    if ((flags & 0x0001) === 0) offset += 2;
    // Bit 1: Average Speed (2 bajta)
    if ((flags & 0x0002) !== 0) offset += 2;
    // Bit 2: Instantaneous Cadence (uint16, 0.5 rpm rezolucija)
    if ((flags & 0x0004) !== 0) {
      if (useForCadence && view.byteLength >= offset + 2 && !isPmConnectedRef.current) {
        const rpm = Math.round(view.getUint16(offset, true) * 0.5);
        if (rpm > 0 && rpm < 200) {
          lastCadenceUpdateTimeRef.current = Date.now();
          setCurrentCadence(rpm);
        } else if (rpm === 0) {
          setCurrentCadence(0);
        }
      }
      offset += 2;
    }
    // Bit 3: Average Cadence (2 bajta)
    if ((flags & 0x0008) !== 0) offset += 2;
    // Bit 4: Total Distance (uint24 = 3 bajta)
    if ((flags & 0x0010) !== 0) offset += 3;
    // Bit 5: Resistance Level (sint16 = 2 bajta)
    if ((flags & 0x0020) !== 0) offset += 2;
    // Bit 6: Instantaneous Power (sint16 = 2 bajta)
    if ((flags & 0x0040) !== 0 && useForPower && view.byteLength >= offset + 2) {
      const watts = Math.max(0, view.getInt16(offset, true));
      setCurrentPower(watts);
    }
  };

  // setup helperi za BLE uređaje
  const connectHrGattAndSubscribe = async (device, maxAttempts = 3) => {
    const savedHrName = getKnownBleDevices().hr?.name;
    const devLabel = (device?.name && device.name.trim()) || savedHrName || device?.id || coreTr('Pulsmetar', 'HR Monitor');
    let lastError = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      if (hrIntentionalDisconnectRef.current || hrDeviceRef.current !== device) {
        throw new Error('HR connection aborted');
      }

      if (attempt > 1) {
        try {
          if (device.gatt?.connected) device.gatt.disconnect();
        } catch {
          // ignore
        }
        await sleepMs(400 * attempt);
        if (hrIntentionalDisconnectRef.current || hrDeviceRef.current !== device) {
          throw new Error('HR connection aborted');
        }
      }

      hrGattBusyRef.current = true;
      try {
        logBleEvent(
          'info',
          'HR',
          coreTr(`GATT spajanje (${attempt}/${maxAttempts})`, `GATT connecting (${attempt}/${maxAttempts})`),
          devLabel
        );

        const server = await withTimeout(
          device.gatt.connect(),
          HR_CONNECT_TIMEOUT_MS,
          'HR GATT connect timeout'
        );
        // Stabilizacijska pauza za Windows WinRT BLE GATT cache (posebno dok su trenažer/PM/Click već spojeni)
        await sleepMs(300);

        if (hrIntentionalDisconnectRef.current || hrDeviceRef.current !== device) {
          try {
            if (device.gatt?.connected) device.gatt.disconnect();
          } catch {
            // ignore
          }
          throw new Error('HR connection aborted');
        }

        if (!device.gatt?.connected) {
          throw new Error('HR GATT server disconnected right after connect');
        }

        let hrService = null;
        try {
          hrService = await server.getPrimaryService('heart_rate');
        } catch (svcErr1) {
          logBleEvent(
            'warn',
            'HR',
            coreTr('Alias heart_rate nije odmah pronađen, tražim puni 0x180D UUID', 'heart_rate alias not immediately found, trying full 0x180D UUID'),
            svcErr1
          );
          try {
            hrService = await server.getPrimaryService(HEART_RATE_SERVICE_UUID);
          } catch (svcErr2) {
            if (attempt >= 2 && /No Services matching|NotFoundError/i.test(`${svcErr2?.name} ${svcErr2?.message}`)) {
              throw new Error(
                coreTr(
                  `Odabrani uređaj (${devLabel}) ne emitira Heart Rate servis (0x180D). Provjeri je li traka budna i da nije već spojena na mobitel ili Garmin putem BLE.`,
                  `Selected device (${devLabel}) does not broadcast Heart Rate service (0x180D). Check that the strap is awake and not already connected to your phone or Garmin via BLE.`
                )
              );
            }
            throw svcErr2;
          }
        }

        let hrChar = null;
        try {
          hrChar = await hrService.getCharacteristic('heart_rate_measurement');
        } catch {
          hrChar = await hrService.getCharacteristic(HEART_RATE_MEASUREMENT_UUID);
        }

        if (hrCharCleanupRef.current) {
          try { hrCharCleanupRef.current(); } catch { /* ignore */ }
          hrCharCleanupRef.current = null;
        }

        const onHrValueChanged = (e) => {
          const val = e?.target?.value;
          if (!val || val.byteLength < 2) return;
          const flags = val.getUint8(0);
          const is16Bit = (flags & 0x01) !== 0;
          if (is16Bit && val.byteLength < 3) return;
          const bpm = is16Bit ? val.getUint16(1, true) : val.getUint8(1);
          hrLastPacketAtRef.current = Date.now();
          hrPacketCountRef.current += 1;
          if (bpm > 0 && bpm < 250) {
            setCurrentHR(bpm);
          } else if (bpm === 0) {
            setCurrentHR(0);
          }
        };

        hrChar.addEventListener('characteristicvaluechanged', onHrValueChanged);
        hrServerRef.current = server;
        hrServiceRef.current = hrService;
        hrCharRef.current = hrChar;
        hrCharCleanupRef.current = () => {
          try { hrChar.removeEventListener('characteristicvaluechanged', onHrValueChanged); } catch { /* ignore */ }
        };

        await sleepMs(120);
        await hrChar.startNotifications();
        hrLastPacketAtRef.current = Date.now();

        // Sekvencijalno čitanje razine baterije pulsmetra (0x180F -> 0x2A19) ako je podržano
        try {
          let battSvc = null;
          try {
            battSvc = await server.getPrimaryService('battery_service');
          } catch {
            battSvc = await server.getPrimaryService(BATTERY_SERVICE_UUID);
          }
          let battChar = null;
          try {
            battChar = await battSvc.getCharacteristic('battery_level');
          } catch {
            battChar = await battSvc.getCharacteristic(BATTERY_LEVEL_UUID);
          }
          const battVal = await battChar.readValue();
          if (battVal && battVal.byteLength >= 1) {
            const pct = battVal.getUint8(0);
            if (pct >= 0 && pct <= 100) {
              setHrBatteryLevel(pct);
              logBleEvent('info', 'HR', coreTr(`Baterija pulsmetra: ${pct}%`, `HR battery: ${pct}%`), devLabel);
            }
          }
        } catch {
          // Baterija nije obvezna — ignoriraj ako nije dostupna
        }

        return true;
      } catch (err) {
        if (/timeout/i.test(String(err?.message || ''))) {
          try {
            device.gatt?.disconnect();
          } catch {
            // ignore
          }
        }
        if (hrCharCleanupRef.current) {
          try { hrCharCleanupRef.current(); } catch { /* ignore */ }
          hrCharCleanupRef.current = null;
        }
        hrCharRef.current = null;
        hrServiceRef.current = null;
        hrServerRef.current = null;
        lastError = err;
        if (hrIntentionalDisconnectRef.current || hrDeviceRef.current !== device) {
          throw err;
        }
        logBleEvent(
          'warn',
          'HR',
          coreTr(`GATT pokušaj ${attempt}/${maxAttempts} neuspješan`, `GATT attempt ${attempt}/${maxAttempts} failed`),
          err
        );
      } finally {
        hrGattBusyRef.current = false;
      }
    }

    throw lastError || new Error(coreTr('GATT spajanje na pulsmetar nije uspjelo.', 'GATT connection to HR monitor failed.'));
  };

  const setupHRDevice = async (device) => {
    const savedHrName = getKnownBleDevices().hr?.name;
    const devLabel = (device?.name && device.name.trim()) || savedHrName || coreTr('Pulsmetar', 'HR Monitor');
    cleanupHrListeners(true);

    hrIntentionalDisconnectRef.current = false;
    hrReconnectingRef.current = false;
    hrGattBusyRef.current = false;
    setIsHrReconnecting(false);

    hrDeviceRef.current = device;
    setHrDeviceName(devLabel);
    setHrBatteryLevel(null);
    hrPacketCountRef.current = 0;
    hrConnectedAtRef.current = 0;
    hrLastPacketAtRef.current = 0;

    let isSettingUp = true;

    const startHrWatchdog = () => {
      if (hrWatchdogTimerRef.current) {
        clearInterval(hrWatchdogTimerRef.current);
        hrWatchdogTimerRef.current = null;
      }
      hrWatchdogTimerRef.current = setInterval(() => {
        if (
          hrIntentionalDisconnectRef.current ||
          hrReconnectingRef.current ||
          !isHrConnectedRef.current ||
          hrDeviceRef.current !== device
        ) {
          return;
        }
        const lastAt = hrLastPacketAtRef.current;
        if (lastAt > 0 && Date.now() - lastAt >= HR_STALE_TIMEOUT_MS) {
          logBleEvent(
            'warn',
            'HR',
            coreTr(
              'HR tok podataka zamrznut (>15s bez paketa) — pokrećem auto-reconnect',
              'HR data stream stalled (>15s without packets) — starting auto-reconnect'
            ),
            devLabel
          );
          runHrAutoReconnect(true);
        }
      }, 4000);
    };

    const runHrAutoReconnect = async (forceDisconnectFirst = false) => {
      if (hrReconnectingRef.current || hrIntentionalDisconnectRef.current || hrDeviceRef.current !== device) return;
      hrReconnectingRef.current = true;
      setIsHrReconnecting(true);
      isHrConnectedRef.current = false;
      setIsHrConnected(false);
      setCurrentHR(0);
      cleanupHrListeners(false);

      if (forceDisconnectFirst) {
        try {
          if (device.gatt?.connected) device.gatt.disconnect();
        } catch {
          // ignore
        }
      }

      try {
        const total = HR_RECONNECT_DELAYS_MS.length;
        for (let idx = 0; idx < total; idx += 1) {
          await sleepMs(HR_RECONNECT_DELAYS_MS[idx]);
          if (hrIntentionalDisconnectRef.current || hrDeviceRef.current !== device) return;
          try {
            await connectHrGattAndSubscribe(device, 1);
            if (hrIntentionalDisconnectRef.current || hrDeviceRef.current !== device) return;
            isHrConnectedRef.current = true;
            setIsHrConnected(true);
            setIsHrReconnecting(false);
            hrConnectedAtRef.current = Date.now();
            hrPacketCountRef.current = 0;
            startHrWatchdog();
            logBleEvent(
              'ok',
              'HR',
              coreTr(
                `Auto-reconnect uspio (pokušaj ${idx + 1}/${total})`,
                `Auto-reconnect succeeded (attempt ${idx + 1}/${total})`
              ),
              devLabel
            );
            showHudToast(coreTr('Pulsmetar ponovno spojen!', 'HR Monitor reconnected!'), devLabel, 'emerald');
            return;
          } catch (reErr) {
            logBleEvent(
              'warn',
              'HR',
              coreTr(
                `Auto-reconnect ${idx + 1}/${total} nije uspio`,
                `Auto-reconnect ${idx + 1}/${total} failed`
              ),
              reErr
            );
          }
        }
        if (!hrIntentionalDisconnectRef.current && hrDeviceRef.current === device) {
          logBleEvent(
            'error',
            'HR',
            coreTr(
              `Auto-reconnect odustao nakon ${total} pokušaja`,
              `Auto-reconnect gave up after ${total} attempts`
            ),
            devLabel
          );
          showHudToast(
            coreTr('Pulsmetar odspojen', 'HR Monitor disconnected'),
            coreTr('Klikni Puls za ponovno spajanje', 'Click HR to reconnect'),
            'amber'
          );
        }
      } finally {
        hrReconnectingRef.current = false;
        hrGattBusyRef.current = false;
        setIsHrReconnecting(false);
      }
    };

    const onHrDisconnected = () => {
      if (isSettingUp || hrDeviceRef.current !== device) return;
      if (hrReconnectingRef.current) {
        isHrConnectedRef.current = false;
        setIsHrConnected(false);
        setCurrentHR(0);
        return;
      }
      const now = Date.now();
      const connectedSec = hrConnectedAtRef.current > 0 ? Math.round((now - hrConnectedAtRef.current) / 1000) : 0;
      const packets = hrPacketCountRef.current;
      const lastAgoSec = hrLastPacketAtRef.current > 0 ? ((now - hrLastPacketAtRef.current) / 1000).toFixed(1) : '?';

      isHrConnectedRef.current = false;
      setIsHrConnected(false);
      setCurrentHR(0);
      cleanupHrListeners(false);

      if (hrIntentionalDisconnectRef.current) {
        logBleEvent('info', 'HR', coreTr('Pulsmetar ručno odspojen', 'HR monitor manually disconnected'), devLabel);
        return;
      }

      logBleEvent(
        'warn',
        'HR',
        coreTr(
          `Pulsmetar odspojen (nakon ${connectedSec}s, ${packets} paketa, zadnji prije ${lastAgoSec}s) — pokrećem auto-reconnect`,
          `HR monitor disconnected (after ${connectedSec}s, ${packets} packets, last ${lastAgoSec}s ago) — starting auto-reconnect`
        ),
        devLabel
      );
      runHrAutoReconnect(false);
    };

    device.addEventListener('gattserverdisconnected', onHrDisconnected);
    hrDisconnectCleanupRef.current = () => {
      try { device.removeEventListener('gattserverdisconnected', onHrDisconnected); } catch { /* ignore */ }
    };

    try {
      await connectHrGattAndSubscribe(device, 3);
      isSettingUp = false;
      isHrConnectedRef.current = true;
      setIsHrConnected(true);
      hrConnectedAtRef.current = Date.now();
      startHrWatchdog();
      logBleEvent('ok', 'HR', coreTr('Pulsmetar spojen (0x180D)', 'HR monitor connected (0x180D)'), devLabel);
    } catch (err) {
      isSettingUp = false;
      hrIntentionalDisconnectRef.current = true;
      cleanupHrListeners(true);
      hrDeviceRef.current = null;
      isHrConnectedRef.current = false;
      setIsHrConnected(false);
      setIsHrReconnecting(false);
      setHrDeviceName('');
      setHrBatteryLevel(null);
      setCurrentHR(0);
      logBleEvent('error', 'HR', coreTr('Inicijalno spajanje pulsmetra nije uspjelo', 'Initial HR monitor connection failed'), err);
      throw err;
    }
  };

  const setupTrainerDevice = async (device, maxAttempts = 3) => {
    const savedName = getKnownBleDevices().trainer?.name;
    const devLabel = (device?.name && device.name.trim()) || savedName || coreTr('Trenažer', 'Trainer');
    cleanupTrainerListeners(true);
    trainerDeviceRef.current = device;
    setTrainerDeviceName(devLabel);
    setFtmsStatus('connecting');
    crankDataRef.current = { revs: -1, time: -1 };
    ergWasActiveRef.current = false;
    ergRampRef.current = { active: false, startAt: 0, startWatts: ERG_STANDBY_WATTS, durationMs: ERG_SOFT_START_MS };

    let isSettingUp = true;

    const onTrainerDisconnected = () => {
      if (isSettingUp) return;
      if (trainerDeviceRef.current === device) {
        cleanupTrainerListeners(false);
        ergWasActiveRef.current = false;
        ergRampRef.current = { active: false, startAt: 0, startWatts: ERG_STANDBY_WATTS, durationMs: ERG_SOFT_START_MS };
        pidController.reset();
        setIsPowerConnected(false);
        setCurrentPower(0);
        setFtmsControlChar(null);
        setFtmsStatus('idle');
        if (!isPmConnectedRef.current) setCurrentCadence(0);
        logBleEvent('warn', 'TRAINER', coreTr('Trenažer odspojen (gattserverdisconnected)', 'Trainer disconnected (gattserverdisconnected)'), devLabel);
      }
    };
    device.addEventListener('gattserverdisconnected', onTrainerDisconnected);
    trainerDisconnectCleanupRef.current = () => {
      try { device.removeEventListener('gattserverdisconnected', onTrainerDisconnected); } catch { /* ignore */ }
    };

    const sendFtmsHandshakeOp = async (controlPoint, opCode, opLabel, acceptCodes = [0x01]) => {
      for (let opTry = 1; opTry <= 2; opTry += 1) {
        let waiterTimer = null;
        const respPromise = new Promise((resolve) => {
          ftmsPendingRespRef.current = { opCode, resolve };
          waiterTimer = setTimeout(() => {
            if (ftmsPendingRespRef.current?.opCode === opCode) {
              ftmsPendingRespRef.current = null;
            }
            resolve(null);
          }, 900);
        });

        const wrote = await enqueueFtmsWrite(controlPoint, new Uint8Array([opCode]));
        if (!wrote) {
          if (waiterTimer) clearTimeout(waiterTimer);
          if (ftmsPendingRespRef.current?.opCode === opCode) ftmsPendingRespRef.current = null;
          await sleepMs(220);
          continue;
        }

        const respCode = await respPromise;
        if (waiterTimer) clearTimeout(waiterTimer);

        // 0x01 = Success, null = neki trenažeri ne šalju 0x80 indikaciju; za 0x07 (Start) 0x04 znači da je trenažer već pokrenut
        if (respCode === null || acceptCodes.includes(respCode)) {
          return { ok: true, respCode };
        }
        logBleEvent(
          'warn',
          'TRAINER',
          coreTr(
            `FTMS ${opLabel} vratio kod 0x${respCode.toString(16).padStart(2, '0')} (pokušaj ${opTry}/2)`,
            `FTMS ${opLabel} returned code 0x${respCode.toString(16).padStart(2, '0')} (attempt ${opTry}/2)`
          ),
          devLabel
        );
        await sleepMs(250);
      }
      return { ok: false, respCode: null };
    };

    let lastError = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      cleanupTrainerListeners(false);
      let hasCpsPower = false;
      let hasCpsCadence = false;
      let lastControlReacquireAt = 0;
      let lastFtmsRespWarnAt = 0;

      try {
        logBleEvent(
          'info',
          'TRAINER',
          coreTr(`GATT spajanje na trenažer (${attempt}/${maxAttempts})`, `GATT connecting to trainer (${attempt}/${maxAttempts})`),
          devLabel
        );

        if (attempt > 1) {
          try {
            if (device.gatt?.connected) device.gatt.disconnect();
          } catch { /* ignore */ }
          await sleepMs(450 * attempt);
        }

        const server = await device.gatt.connect();
        await sleepMs(120);

        if (!device.gatt?.connected) {
          throw new Error('GATT server disconnected right after connect');
        }

        // 1. Pokušaj spojiti Cycling Power Service (0x1818) za čitanje snage trenažera
        try {
          const powerService = await server.getPrimaryService('cycling_power');
          const powerChar = await powerService.getCharacteristic('cycling_power_measurement');
          await powerChar.startNotifications();
          hasCpsPower = true;

          const onCpsValueChanged = (e) => {
            const view = e.target.value;
            if (view && view.byteLength >= 2 && (view.getUint16(0, true) & 0x20) !== 0) {
              hasCpsCadence = true;
            }
            parseCyclingPowerData(
              view,
              crankDataRef,
              setCurrentPower,
              // Ako je spojen vanjski PowerMeter (npr. Assioma), kadencu čitamo isključivo s pedala!
              (rpm) => {
                if (!isPmConnectedRef.current) setCurrentCadence(rpm);
              }
            );
          };
          powerChar.addEventListener('characteristicvaluechanged', onCpsValueChanged);
          trainerCharCleanupsRef.current.push(() => {
            try { powerChar.removeEventListener('characteristicvaluechanged', onCpsValueChanged); } catch { /* ignore */ }
          });
        } catch (cpsErr) {
          if (!device.gatt?.connected) throw cpsErr;
          console.info('[Trainer] Cycling Power servis nije dostupan, koristim FTMS Indoor Bike Data:', cpsErr);
        }

        // 2. Spoji FTMS servis (0x1826) STROGO SEKVENCIJALNO bez GATT kolizija:
        //    Indoor Bike Data (0x2AD2) -> Control Point (0x2AD9) -> Request Control (0x00) -> Start/Resume (0x07)
        try {
          const ftmsService = await server.getPrimaryService(FTMS_SERVICE_UUID);

          try {
            const ibdChar = await ftmsService.getCharacteristic(FTMS_INDOOR_BIKE_DATA_UUID);
            await ibdChar.startNotifications();
            const onIbdValueChanged = (e) => {
              parseIndoorBikeData(e.target.value, !hasCpsPower, !hasCpsCadence);
            };
            ibdChar.addEventListener('characteristicvaluechanged', onIbdValueChanged);
            trainerCharCleanupsRef.current.push(() => {
              try { ibdChar.removeEventListener('characteristicvaluechanged', onIbdValueChanged); } catch { /* ignore */ }
            });
          } catch (ibdErr) {
            if (!device.gatt?.connected) throw ibdErr;
            console.info('[FTMS] Indoor Bike Data nije dostupan:', ibdErr);
          }

          // Očitaj stvarni hardverski raspon kočnice (0x2AD6 Supported Resistance Level Range) za precizne virtualne brzine
          ftmsResRangeRef.current = { rawMin: 0, rawMax: 100, rawInc: 1, hasRangeChar: false };
          ftmsResFormatRef.current = 'uint8';
          resFormatFlippedRef.current = false;
          try {
            const rangeChar = await ftmsService.getCharacteristic(FTMS_SUPPORTED_RESISTANCE_RANGE_UUID);
            const rangeVal = await rangeChar.readValue();
            if (rangeVal && rangeVal.byteLength >= 6) {
              const rawMin = rangeVal.getInt16(0, true);
              const rawMax = rangeVal.getInt16(2, true);
              const rawInc = rangeVal.getUint16(4, true) || 1;
              if (rawMax > rawMin) {
                ftmsResRangeRef.current = { rawMin, rawMax, rawInc, hasRangeChar: true };
                ftmsResFormatRef.current = rawMax > 255 ? 'sint16' : 'uint8';
                console.log('[FTMS] Podržani raspon otpora (0x2AD6):', {
                  rawMin,
                  rawMax,
                  rawInc,
                  initialFormat: ftmsResFormatRef.current
                });
              }
            }
          } catch (rangeErr) {
            if (!device.gatt?.connected) throw rangeErr;
            console.info('[FTMS] 0x2AD6 Supported Resistance Range nije dostupan (koristim 0-100):', rangeErr);
          }

          const controlPoint = await ftmsService.getCharacteristic(FTMS_CONTROL_POINT_UUID);
          await controlPoint.startNotifications();

          const onControlPointIndication = (e) => {
            const v = e.target.value;
            if (v && v.byteLength >= 3 && v.getUint8(0) === 0x80) {
              const reqOp = v.getUint8(1);
              const result = v.getUint8(2);

              if (ftmsPendingRespRef.current && ftmsPendingRespRef.current.opCode === reqOp) {
                const pending = ftmsPendingRespRef.current;
                ftmsPendingRespRef.current = null;
                pending.resolve(result);
              }

              // Tijekom inicijalnog FTMS handshakea (0x00/0x07) odgovore obrađuje sendFtmsHandshakeOp — ne šalji paralelne komande!
              if (isSettingUp) return;

              // Bluetooth SIG FTMS 1.0 tablica rezultata:
              // 0x01=Success, 0x02=Op Code Not Supported, 0x03=Invalid Parameter,
              // 0x04=Operation Failed (npr. 0x07 kad je trenažer već pokrenut), 0x05=Control Not Permitted!
              if (result === 0x05 && reqOp !== 0x00 && reqOp !== 0x07) {
                const now = Date.now();
                if (now - lastControlReacquireAt >= 5000) {
                  lastControlReacquireAt = now;
                  logBleEvent(
                    'warn',
                    'TRAINER',
                    coreTr(
                      `FTMS odbio 0x${reqOp.toString(16).padStart(2, '0')} (Control Not Permitted 0x05) — ponovno preuzimam kontrolu (0x00)`,
                      `FTMS rejected 0x${reqOp.toString(16).padStart(2, '0')} (Control Not Permitted 0x05) — re-acquiring control (0x00)`
                    ),
                    devLabel
                  );
                  enqueueFtmsWrite(controlPoint, new Uint8Array([0x00]));
                  setTimeout(() => {
                    if (dispatchErgTargetRef.current) dispatchErgTargetRef.current(false, true);
                    if (dispatchResTargetRef.current) dispatchResTargetRef.current();
                  }, 280);
                }
              } else if (reqOp === 0x04 && result === 0x03) {
                // Invalid Parameter za Set Target Resistance (razlika uint8 vs sint16 među FTMS firmwareima)
                if (!resFormatFlippedRef.current) {
                  resFormatFlippedRef.current = true;
                  ftmsResFormatRef.current = ftmsResFormatRef.current === 'uint8' ? 'sint16' : 'uint8';
                  console.warn(`[FTMS] 0x04 otpor vratio 0x03; prebacujem format na ${ftmsResFormatRef.current} i ponavljam...`);
                  if (dispatchResTargetRef.current) dispatchResTargetRef.current();
                } else {
                  console.warn('[FTMS] 0x04 odbijen u oba formata; automatski prebacujem na 0x11 SIM nagib.');
                  setResPhysicsMode('SIM');
                }
              } else if (reqOp === 0x04 && result === 0x02) {
                console.warn('[FTMS] 0x04 nije podržan na ovom trenažeru; automatski prebacujem na 0x11 SIM nagib.');
                setResPhysicsMode('SIM');
              } else if (result !== 0x01 && reqOp !== 0x00 && reqOp !== 0x07) {
                const now = Date.now();
                if (now - lastFtmsRespWarnAt >= 4000) {
                  lastFtmsRespWarnAt = now;
                  const resultNames = {
                    0x02: 'Not Supported',
                    0x03: 'Invalid Parameter',
                    0x04: 'Operation Failed',
                    0x05: 'Control Not Permitted'
                  };
                  const label = resultNames[result] ? ` (${resultNames[result]})` : '';
                  logBleEvent(
                    'warn',
                    'TRAINER',
                    coreTr(
                      `FTMS odgovor za 0x${reqOp.toString(16).padStart(2, '0')}: 0x${result.toString(16).padStart(2, '0')}${label}`,
                      `FTMS response for 0x${reqOp.toString(16).padStart(2, '0')}: 0x${result.toString(16).padStart(2, '0')}${label}`
                    ),
                    devLabel
                  );
                }
              }
            }
          };
          controlPoint.addEventListener('characteristicvaluechanged', onControlPointIndication);
          trainerCharCleanupsRef.current.push(() => {
            try { controlPoint.removeEventListener('characteristicvaluechanged', onControlPointIndication); } catch { /* ignore */ }
          });

          // Prvo zatraži kontrolu (0x00), zatim Start/Resume (0x07) — na Diretu 0x07 vraća 0x04 (Operation Failed) ako je sesija već aktivna!
          const ctrlRes = await sendFtmsHandshakeOp(controlPoint, 0x00, 'Request Control (0x00)', [0x01]);
          if (!ctrlRes.ok) {
            throw new Error('FTMS Request Control (0x00) failed');
          }
          await sleepMs(120);
          const startRes = await sendFtmsHandshakeOp(controlPoint, 0x07, 'Start/Resume (0x07)', [0x01, 0x04, 0x02]);
          await sleepMs(120);

          isSettingUp = false;
          setIsPowerConnected(true);
          setFtmsStatus('ready');
          setFtmsControlChar(controlPoint);
          const startNote =
            startRes.respCode === 0x04
              ? coreTr(' (već aktivan)', ' (already active)')
              : startRes.ok
                ? ''
                : coreTr(' (0x07 bez potvrde)', ' (0x07 unconfirmed)');
          logBleEvent(
            'ok',
            'TRAINER',
            coreTr(
              `FTMS kontrola (0x00) i Start (0x07) potvrđeni${startNote}`,
              `FTMS control (0x00) & Start (0x07) verified${startNote}`
            ),
            devLabel
          );
          return true;
        } catch (ftmsErr) {
          // Ako je pukla GATT veza usred spajanja, ponovi spajanje u vanjskoj petlji umjesto lažnog "unsupported"!
          if (!device.gatt?.connected || attempt < maxAttempts) {
            throw ftmsErr;
          }
          logBleEvent('warn', 'TRAINER', coreTr('FTMS kontrola otpora nije dostupna', 'FTMS resistance control unavailable'), ftmsErr);
          if (hasCpsPower) {
            isSettingUp = false;
            setIsPowerConnected(true);
            setFtmsStatus('unsupported');
            return true;
          }
          setFtmsStatus('error');
          throw new Error(coreTr('Odabrani uređaj ne podržava ni FTMS ni Cycling Power.', 'Selected device supports neither FTMS nor Cycling Power.'));
        }
      } catch (err) {
        lastError = err;
        logBleEvent(
          'warn',
          'TRAINER',
          coreTr(`GATT pokušaj trenažera ${attempt}/${maxAttempts} neuspješan`, `Trainer GATT attempt ${attempt}/${maxAttempts} failed`),
          err
        );
      }
    }

    isSettingUp = false;
    cleanupTrainerListeners(true);
    trainerDeviceRef.current = null;
    setFtmsStatus('error');
    throw lastError || new Error(coreTr('GATT spajanje na trenažer nije uspjelo.', 'GATT connection to trainer failed.'));
  };

  const connectPmGattAndSubscribe = async (device, maxAttempts = 3) => {
    const savedPmName = getKnownBleDevices().pm?.name;
    const devLabel = (device?.name && device.name.trim()) || savedPmName || device?.id || 'PowerMeter';
    let lastError = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        logBleEvent('info', 'PM', coreTr(`GATT spajanje (${attempt}/${maxAttempts})`, `GATT connecting (${attempt}/${maxAttempts})`), devLabel);
        if (attempt > 1) {
          try {
            if (device.gatt?.connected) device.gatt.disconnect();
          } catch {
            // ignore
          }
          await sleepMs(400 * attempt);
        }

        const server = await device.gatt.connect();
        // Stabilizacijska pauza za Windows WinRT BLE GATT cache (posebno dok su trenažer/HR/Click već spojeni)
        await sleepMs(350);

        let powerService = null;
        try {
          powerService = await server.getPrimaryService('cycling_power');
        } catch (svcErr1) {
          logBleEvent('warn', 'PM', coreTr('Alias cycling_power nije odmah pronađen, tražim puni 0x1818 UUID', 'cycling_power alias not immediately found, trying full 0x1818 UUID'), svcErr1);
          try {
            powerService = await server.getPrimaryService(CYCLING_POWER_SERVICE_UUID);
          } catch (svcErr2) {
            if (attempt >= 2 && /No Services matching|NotFoundError/i.test(`${svcErr2?.name} ${svcErr2?.message}`)) {
              throw new Error(
                coreTr(
                  `Odabrani uređaj (${devLabel}) ne emitira Cycling Power servis (0x1818). Provjeri jesi li odabrao Assioma pedalu i da Favero aplikacija na mobitelu nije spojena na nju.`,
                  `Selected device (${devLabel}) does not broadcast Cycling Power service (0x1818). Check that you selected the Assioma pedal and that the Favero app on your phone is not connected to it.`
                )
              );
            }
            throw svcErr2;
          }
        }

        let powerChar = null;
        try {
          powerChar = await powerService.getCharacteristic('cycling_power_measurement');
        } catch {
          powerChar = await powerService.getCharacteristic(CYCLING_POWER_MEASUREMENT_UUID);
        }

        await sleepMs(120);
        await powerChar.startNotifications();

        if (pmCharCleanupRef.current) {
          try { pmCharCleanupRef.current(); } catch { /* ignore */ }
          pmCharCleanupRef.current = null;
        }

        const onPmValueChanged = (e) => {
          parseCyclingPowerData(
            e.target.value,
            pmCrankDataRef,
            (rawWatts) => {
              setPmPower(rawWatts);
              const buf = pmLiveBufferRef.current;
              buf.push(rawWatts);
              if (buf.length > 3) buf.shift();
            },
            setCurrentCadence
          );
        };
        powerChar.addEventListener('characteristicvaluechanged', onPmValueChanged);
        pmCharCleanupRef.current = () => {
          try { powerChar.removeEventListener('characteristicvaluechanged', onPmValueChanged); } catch { /* ignore */ }
        };

        // Sekvencijalno čitanje razine baterije pedale (0x180F -> 0x2A19) bez paralelnih GATT sudara
        try {
          let battSvc = null;
          try {
            battSvc = await server.getPrimaryService('battery_service');
          } catch {
            battSvc = await server.getPrimaryService(BATTERY_SERVICE_UUID);
          }
          let battChar = null;
          try {
            battChar = await battSvc.getCharacteristic('battery_level');
          } catch {
            battChar = await battSvc.getCharacteristic(BATTERY_LEVEL_UUID);
          }
          const battVal = await battChar.readValue();
          if (battVal && battVal.byteLength >= 1) {
            const pct = battVal.getUint8(0);
            if (pct >= 0 && pct <= 100) {
              setPmBatteryLevel(pct);
              logBleEvent('info', 'PM', coreTr(`Baterija pedale: ${pct}%`, `Pedal battery: ${pct}%`), devLabel);
            }
          }
        } catch {
          // Baterija nije obvezna — ignoriraj ako nije dostupna
        }

        return true;
      } catch (err) {
        lastError = err;
        logBleEvent('warn', 'PM', coreTr(`GATT pokušaj ${attempt}/${maxAttempts} neuspješan`, `GATT attempt ${attempt}/${maxAttempts} failed`), err);
      }
    }

    throw lastError || new Error(coreTr('GATT spajanje na PowerMeter nije uspjelo.', 'GATT connection to PowerMeter failed.'));
  };

  const setupPmDevice = async (device) => {
    const savedPmName = getKnownBleDevices().pm?.name;
    const devLabel = (device?.name && device.name.trim()) || savedPmName || 'PowerMeter';
    pmIntentionalDisconnectRef.current = false;
    pmReconnectingRef.current = false;

    if (pmDisconnectCleanupRef.current) {
      try { pmDisconnectCleanupRef.current(); } catch { /* ignore */ }
      pmDisconnectCleanupRef.current = null;
    }

    pmDeviceRef.current = device;
    setPmDeviceName(devLabel);
    setPmBatteryLevel(null);
    pmCrankDataRef.current = { revs: -1, time: -1 };
    pmLiveBufferRef.current = [];
    halfPowerCounterRef.current = 0;
    setHalfPowerDetected(false);

    const onPmDisconnected = async () => {
      if (pmDeviceRef.current !== device) return;
      isPmConnectedRef.current = false;
      setIsPmConnected(false);
      setPmPower(0);
      setHalfPowerDetected(false);
      pidController.reset();

      if (pmIntentionalDisconnectRef.current) {
        logBleEvent('info', 'PM', coreTr('PowerMeter ručno odspojen', 'PowerMeter manually disconnected'), devLabel);
        return;
      }

      logBleEvent('warn', 'PM', coreTr('Prekid BLE veze s pedalom — pokrećem auto-reconnect', 'BLE connection to pedal dropped — starting auto-reconnect'), devLabel);
      if (pmReconnectingRef.current) return;
      pmReconnectingRef.current = true;

      try {
        for (let r = 1; r <= 4; r++) {
          await sleepMs(1500);
          if (pmIntentionalDisconnectRef.current || pmDeviceRef.current !== device) return;
          try {
            await connectPmGattAndSubscribe(device, 1);
            isPmConnectedRef.current = true;
            setIsPmConnected(true);
            pidController.reset();
            logBleEvent('ok', 'PM', coreTr(`Auto-reconnect uspio (pokušaj ${r}/4)`, `Auto-reconnect succeeded (attempt ${r}/4)`), devLabel);
            showHudToast(coreTr('PowerMeter ponovno spojen!', 'PowerMeter reconnected!'), devLabel, 'emerald');
            return;
          } catch (reErr) {
            logBleEvent('warn', 'PM', coreTr(`Auto-reconnect ${r}/4 nije uspio`, `Auto-reconnect ${r}/4 failed`), reErr);
          }
        }
        logBleEvent('error', 'PM', coreTr('Auto-reconnect odustao nakon 4 pokušaja', 'Auto-reconnect gave up after 4 attempts'), devLabel);
        showHudToast(coreTr('PowerMeter odspojen', 'PowerMeter disconnected'), coreTr('Klikni PowerMeter za ponovno spajanje', 'Click PowerMeter to reconnect'), 'amber');
      } finally {
        pmReconnectingRef.current = false;
      }
    };

    device.addEventListener('gattserverdisconnected', onPmDisconnected);
    pmDisconnectCleanupRef.current = () => {
      try { device.removeEventListener('gattserverdisconnected', onPmDisconnected); } catch { /* ignore */ }
    };

    try {
      await connectPmGattAndSubscribe(device, 3);
      isPmConnectedRef.current = true;
      setIsPmConnected(true);
      setPowerMatchEnabled(true);
      pidController.reset();
      logBleEvent('ok', 'PM', coreTr('PowerMeter uspješno spojen (0x1818 Cycling Power + Power Match ON)', 'PowerMeter connected (0x1818 Cycling Power + Power Match ON)'), devLabel);
    } catch (err) {
      pmIntentionalDisconnectRef.current = true;
      if (pmDisconnectCleanupRef.current) {
        pmDisconnectCleanupRef.current();
        pmDisconnectCleanupRef.current = null;
      }
      pmDeviceRef.current = null;
      isPmConnectedRef.current = false;
      setIsPmConnected(false);
      setPmDeviceName('');
      setPmBatteryLevel(null);
      logBleEvent('error', 'PM', coreTr('Inicijalno spajanje PowerMetra nije uspjelo', 'Initial PowerMeter connection failed'), err);
      throw err;
    }
  };


  const connectHRDirect = async (acceptAll = false) => {
    if (bleConnectingRef.current) {
      showHudToast(coreTr('Bluetooth zauzet', 'Bluetooth busy'), coreTr('Pričekaj završetak trenutnog traženja', 'Wait for current scan to finish'), 'amber');
      return;
    }
    if (!navigator.bluetooth) {
      logBleEvent('error', 'HR', coreTr('Web Bluetooth nije podržan u pregledniku', 'Web Bluetooth not supported in browser'));
      setBleErrorBanner(coreTr('Tvoj preglednik ne podržava Web Bluetooth (koristi Google Chrome ili Microsoft Edge).', 'Your browser does not support Web Bluetooth (use Google Chrome or Microsoft Edge).'));
      return;
    }
    try {
      haltAutoBleForManualConnect();
      if (hrReconnectingRef.current) {
        hrIntentionalDisconnectRef.current = true;
        hrReconnectingRef.current = false;
        hrGattBusyRef.current = false;
        setIsHrReconnecting(false);
        cleanupHrListeners(true);
        try {
          if (hrDeviceRef.current && hrDeviceRef.current.gatt?.connected) {
            hrDeviceRef.current.gatt.disconnect();
          }
        } catch {
          // ignore
        }
        hrDeviceRef.current = null;
      }
      const reqOptions = acceptAll === true
        ? { acceptAllDevices: true, optionalServices: HR_OPTIONAL_SERVICES }
        : { filters: HR_DEVICE_FILTERS, optionalServices: HR_OPTIONAL_SERVICES };

      if (isDesktopApp) {
        desktopSelectedBleRef.current = null;
        window.ergvibeDesktop?.prepareBleScan?.();
        setDesktopBlePicker({ open: true, role: 'hr', devices: [], selectingId: null });
      }
      const reqPromise = navigator.bluetooth.requestDevice(reqOptions);
      bleConnectingRef.current = 'hr';
      setBleConnectingType('hr');
      setBleErrorBanner(null);
      logBleEvent(
        'info',
        'HR',
        acceptAll === true
          ? coreTr('Otvoren Bluetooth izbornik (SVI BLE UREĐAJI - Pulsmetar Fallback)', 'Opened Bluetooth picker (ALL BLE DEVICES - HR Fallback)')
          : coreTr('Otvoren Bluetooth izbornik (0x180D + HRM prefiksi)', 'Opened Bluetooth picker (0x180D + HRM prefixes)'),
        coreTr(
          `Aktivni senzori: Trenažer=${isPowerConnected ? 'DA' : 'NE'}, PM=${isPmConnected ? 'DA' : 'NE'}, Click=${zwiftClickState.connected ? 'DA' : 'NE'}`,
          `Active sensors: Trainer=${isPowerConnected ? 'YES' : 'NO'}, PM=${isPmConnected ? 'YES' : 'NO'}, Click=${zwiftClickState.connected ? 'YES' : 'NO'}`
        )
      );

      const device = await reqPromise;
      const desktopAddress = consumeDesktopSelectedAddress('hr');
      setDesktopBlePicker({ open: false, role: null, devices: [], selectingId: null });
      logBleEvent('info', 'HR', coreTr('Korisnik odabrao uređaj', 'User selected device'), `${device.name || coreTr('(bez imena)', '(unnamed)')} [id=${device.id || '?'}]`);
      await setupHRDevice(device);
      manualDisconnectedRolesRef.current.delete('hr');
      setKnownBleDevices(rememberKnownBleDevice('hr', device, 'Heart Rate', { desktopAddress }));
      const resolvedHrName = (device.name && device.name.trim()) || 'Heart Rate';
      showHudToast(coreTr('Pulsmetar spojen!', 'HR Monitor connected!'), resolvedHrName, 'emerald');
      setFullscreenBleModal(prev => (prev ? { ...prev, lastConnectedLabel: resolvedHrName } : null));
    } catch (err) {
      if (isUserCancelledBle(err)) {
        logBleEvent(
          'info',
          'HR',
          acceptAll === true
            ? coreTr('Izbornik (Svi BLE uređaji - HR) zatvoren bez odabira', 'Picker (All BLE devices - HR) closed without selecting')
            : coreTr('Korisnik zatvorio Bluetooth izbornik bez odabira', 'User closed Bluetooth picker without selecting')
        );
      } else {
        logBleEvent('error', 'HR', coreTr('Greška pri spajanju pulsmetra', 'Error connecting HR monitor'), err);
      }
      const msg = formatBleErrorMessage(err, coreTr('Pulsmetar', 'HR Monitor'));
      if (msg) setBleErrorBanner(msg);
    } finally {
      bleConnectingRef.current = null;
      setBleConnectingType(null);
      if (isDesktopApp) setDesktopBlePicker({ open: false, role: null, devices: [], selectingId: null });
    }
  };

  const connectHR = () => {
    if (isHrConnected) {
      manualDisconnectedRolesRef.current.add('hr');
      hrIntentionalDisconnectRef.current = true;
      hrReconnectingRef.current = false;
      hrGattBusyRef.current = false;
      cleanupHrListeners(true);
      try {
        if (hrDeviceRef.current && hrDeviceRef.current.gatt?.connected) {
          hrDeviceRef.current.gatt.disconnect();
        }
      } catch (e) { console.warn('HR disconnect error:', e); }
      logBleEvent('info', 'HR', coreTr('Korisnik ručno odspojio pulsmetar', 'User manually disconnected HR monitor'), hrDeviceName || coreTr('Pulsmetar', 'HR Monitor'));
      sessionSensorsRef.current.hr = null;
      isHrConnectedRef.current = false;
      setIsHrConnected(false);
      setIsHrReconnecting(false);
      setHrDeviceName('');
      setHrBatteryLevel(null);
      setCurrentHR(0);
      hrDeviceRef.current = null;
      return;
    }
    if (isHrReconnecting) {
      hrIntentionalDisconnectRef.current = true;
      hrReconnectingRef.current = false;
      hrGattBusyRef.current = false;
      setIsHrReconnecting(false);
      cleanupHrListeners(true);
      hrDeviceRef.current = null;
    }
    if (!isDesktopApp && isBrowserFullscreenActive()) {
      openFullscreenBleHandoff('hr');
      return;
    }
    connectHRDirect(false);
  };

  const connectTrainerDirect = async () => {
    if (bleConnectingRef.current) {
      showHudToast(coreTr('Bluetooth zauzet', 'Bluetooth busy'), coreTr('Pričekaj završetak trenutnog traženja', 'Wait for current scan to finish'), 'amber');
      return;
    }
    if (!navigator.bluetooth) {
      logBleEvent('error', 'TRAINER', coreTr('Web Bluetooth nije podržan u pregledniku', 'Web Bluetooth not supported in browser'));
      setBleErrorBanner(coreTr('Tvoj preglednik ne podržava Web Bluetooth (koristi Google Chrome ili Microsoft Edge).', 'Your browser does not support Web Bluetooth (use Google Chrome or Microsoft Edge).'));
      return;
    }
    try {
      haltAutoBleForManualConnect();
      if (isDesktopApp) {
        desktopSelectedBleRef.current = null;
        window.ergvibeDesktop?.prepareBleScan?.();
        setDesktopBlePicker({ open: true, role: 'trainer', devices: [], selectingId: null });
      }
      const reqPromise = navigator.bluetooth.requestDevice({
        filters: [
          { services: [FTMS_SERVICE_UUID] },
          { services: ['cycling_power'] }
        ],
        optionalServices: ['cycling_power', CYCLING_POWER_SERVICE_UUID, FTMS_SERVICE_UUID]
      });
      bleConnectingRef.current = 'trainer';
      setBleConnectingType('trainer');
      setBleErrorBanner(null);
      logBleEvent('info', 'TRAINER', coreTr('Otvoren Bluetooth izbornik (FTMS + Cycling Power)', 'Opened Bluetooth picker (FTMS + Cycling Power)'));

      const device = await reqPromise;
      const desktopAddress = consumeDesktopSelectedAddress('trainer');
      setDesktopBlePicker({ open: false, role: null, devices: [], selectingId: null });
      logBleEvent('info', 'TRAINER', coreTr('Korisnik odabrao trenažer', 'User selected trainer'), device.name || device.id || coreTr('bez imena', 'unnamed'));
      await setupTrainerDevice(device);
      manualDisconnectedRolesRef.current.delete('trainer');
      setKnownBleDevices(rememberKnownBleDevice('trainer', device, 'FTMS Trainer', { desktopAddress }));
      showHudToast(coreTr('Trenažer spojen!', 'Trainer connected!'), device.name || coreTr('FTMS Trenažer', 'FTMS Trainer'), 'emerald');
      setFullscreenBleModal(prev => (prev ? { ...prev, lastConnectedLabel: device.name || coreTr('FTMS Trenažer', 'FTMS Trainer') } : null));
    } catch (err) {
      setFtmsStatus('idle');
      if (isUserCancelledBle(err)) {
        logBleEvent('info', 'TRAINER', coreTr('Korisnik zatvorio Bluetooth izbornik bez odabira', 'User closed Bluetooth picker without selecting'));
      } else {
        logBleEvent('error', 'TRAINER', coreTr('Greška pri spajanju trenažera', 'Error connecting trainer'), err);
      }
      const msg = formatBleErrorMessage(err, coreTr('FTMS Trenažer', 'FTMS Trainer'));
      if (msg) setBleErrorBanner(msg);
    } finally {
      bleConnectingRef.current = null;
      setBleConnectingType(null);
      if (isDesktopApp) setDesktopBlePicker({ open: false, role: null, devices: [], selectingId: null });
    }
  };

  const connectTrainer = () => {
    if (isPowerConnected) {
      manualDisconnectedRolesRef.current.add('trainer');
      cleanupTrainerListeners(true);
      if (trainerDeviceRef.current && trainerDeviceRef.current.gatt?.connected) {
        trainerDeviceRef.current.gatt.disconnect();
      }
      logBleEvent(
        'info',
        'TRAINER',
        coreTr('Korisnik ručno odspojio trenažer', 'User manually disconnected trainer'),
        trainerDeviceName || coreTr('Trenažer', 'Trainer')
      );
      sessionSensorsRef.current.trainer = null;
      ergWasActiveRef.current = false;
      ergRampRef.current = { active: false, startAt: 0, startWatts: ERG_STANDBY_WATTS, durationMs: ERG_SOFT_START_MS };
      pidController.reset();
      setIsPowerConnected(false);
      setTrainerDeviceName('');
      setCurrentPower(0);
      setCurrentCadence(prevCadence => (isPmConnected ? prevCadence : 0));
      trainerDeviceRef.current = null;
      setFtmsControlChar(null);
      setFtmsStatus('idle');
      return;
    }
    if (!isDesktopApp && isBrowserFullscreenActive()) {
      openFullscreenBleHandoff('trainer');
      return;
    }
    connectTrainerDirect();
  };

  const connectPowerMeterDirect = async (acceptAll = false) => {
    if (bleConnectingRef.current) {
      showHudToast(coreTr('Bluetooth zauzet', 'Bluetooth busy'), coreTr('Pričekaj završetak trenutnog traženja', 'Wait for current scan to finish'), 'amber');
      return;
    }
    if (!navigator.bluetooth) {
      logBleEvent('error', 'PM', coreTr('Web Bluetooth nije podržan u pregledniku', 'Web Bluetooth not supported in browser'));
      setBleErrorBanner(coreTr('Tvoj preglednik ne podržava Web Bluetooth (koristi Google Chrome ili Microsoft Edge).', 'Your browser does not support Web Bluetooth (use Google Chrome or Microsoft Edge).'));
      return;
    }
    try {
      haltAutoBleForManualConnect();
      // VAŽNO: requestDevice MORA biti prvi poziv unutar klika radi očuvanja Chrome User Activation geste!
      const reqOptions = acceptAll === true
        ? { acceptAllDevices: true, optionalServices: PM_OPTIONAL_SERVICES }
        : { filters: PM_DEVICE_FILTERS, optionalServices: PM_OPTIONAL_SERVICES };

      if (isDesktopApp) {
        desktopSelectedBleRef.current = null;
        window.ergvibeDesktop?.prepareBleScan?.();
        setDesktopBlePicker({ open: true, role: 'pm', devices: [], selectingId: null });
      }
      const reqPromise = navigator.bluetooth.requestDevice(reqOptions);
      bleConnectingRef.current = 'pm';
      setBleConnectingType('pm');
      setBleErrorBanner(null);
      logBleEvent(
        'info',
        'PM',
        acceptAll === true
          ? coreTr('Otvoren Bluetooth izbornik (SVI BLE UREĐAJI - Assioma Fallback)', 'Opened Bluetooth picker (ALL BLE DEVICES - Assioma Fallback)')
          : coreTr('Otvoren Bluetooth izbornik (0x1818 + Favero UUID + Assioma/PM prefiksi)', 'Opened Bluetooth picker (0x1818 + Favero UUID + Assioma/PM prefixes)'),
        coreTr(
          `Aktivni senzori: Trenažer=${isPowerConnected ? 'DA' : 'NE'}, HR=${isHrConnected ? 'DA' : 'NE'}, Click=${zwiftClickState.connected ? 'DA' : 'NE'}`,
          `Active sensors: Trainer=${isPowerConnected ? 'YES' : 'NO'}, HR=${isHrConnected ? 'YES' : 'NO'}, Click=${zwiftClickState.connected ? 'YES' : 'NO'}`
        )
      );

      const device = await reqPromise;
      const desktopAddress = consumeDesktopSelectedAddress('pm');
      setDesktopBlePicker({ open: false, role: null, devices: [], selectingId: null });
      logBleEvent('info', 'PM', coreTr('Korisnik odabrao PowerMeter u izborniku', 'User selected PowerMeter in picker'), `${device.name || coreTr('(bez imena)', '(unnamed)')} [id=${device.id || '?'}]`);
      await setupPmDevice(device);
      manualDisconnectedRolesRef.current.delete('pm');
      setKnownBleDevices(rememberKnownBleDevice('pm', device, 'PowerMeter', { desktopAddress }));
      showHudToast(coreTr('PowerMeter spojen!', 'PowerMeter connected!'), device.name || 'PowerMeter', 'emerald');
      setFullscreenBleModal(prev => (prev ? { ...prev, lastConnectedLabel: device.name || 'PowerMeter' } : null));
    } catch (err) {
      if (isUserCancelledBle(err)) {
        logBleEvent(
          'warn',
          'PM',
          acceptAll === true
            ? coreTr('Izbornik (Svi BLE uređaji) zatvoren bez odabira — pedala možda spava ili je spojena na mobitel/Windows', 'Picker (All BLE devices) closed without selection — pedal may be asleep or connected to phone/OS')
            : coreTr('Izbornik zatvoren bez odabira — probaj gumb "Svi BLE uređaji (Assioma)" ili provjeri je li pedala spojena na mobitel', 'Picker closed without selection — try "All BLE Devices (Assioma)" or check if pedal is connected to phone')
        );
      } else {
        logBleEvent('error', 'PM', coreTr('Greška pri spajanju PowerMetra', 'Error connecting PowerMeter'), err);
      }
      const msg = formatBleErrorMessage(err, 'PowerMeter', true);
      if (msg) setBleErrorBanner(msg);
    } finally {
      bleConnectingRef.current = null;
      setBleConnectingType(null);
      if (isDesktopApp) setDesktopBlePicker({ open: false, role: null, devices: [], selectingId: null });
    }
  };

  const connectPowerMeter = () => {
    if (isPmConnected) {
      manualDisconnectedRolesRef.current.add('pm');
      pmIntentionalDisconnectRef.current = true;
      pmReconnectingRef.current = false;
      if (pmCharCleanupRef.current) {
        try { pmCharCleanupRef.current(); } catch { /* ignore */ }
        pmCharCleanupRef.current = null;
      }
      if (pmDisconnectCleanupRef.current) {
        try { pmDisconnectCleanupRef.current(); } catch { /* ignore */ }
        pmDisconnectCleanupRef.current = null;
      }
      if (pmDeviceRef.current && pmDeviceRef.current.gatt?.connected) {
        pmDeviceRef.current.gatt.disconnect();
      }
      logBleEvent('info', 'PM', coreTr('Korisnik ručno odspojio PowerMeter', 'User manually disconnected PowerMeter'), pmDeviceName || 'PowerMeter');
      sessionSensorsRef.current.pm = null;
      isPmConnectedRef.current = false;
      setIsPmConnected(false);
      setPmDeviceName('');
      setPmBatteryLevel(null);
      setPmPower(0);
      setHalfPowerDetected(false);
      halfPowerCounterRef.current = 0;
      setPowerMatchEnabled(false);
      pidController.reset();
      pmDeviceRef.current = null;
      pmLiveBufferRef.current = [];
      return;
    }
    if (!isDesktopApp && isBrowserFullscreenActive()) {
      openFullscreenBleHandoff('pm');
      return;
    }
    connectPowerMeterDirect(false);
  };

  const activeLivePower = Math.max(
    isPmConnected ? effectivePmPower : 0,
    isPowerConnected ? currentPower : 0
  );
  // ERG se aktivira tek dok trening teče i vozač stvarno okreće pedale — na 0 RPM ili u pauzi kočnica ostaje otvorena (50W Standby)!
  const isErgPedalingActive = Boolean(
    isPlaying && (currentCadence >= 35 || activeLivePower >= 45)
  );

  const ergParamsRef = useRef({});
  ergParamsRef.current = {
    activeTargetPower,
    controlMode,
    ftmsControlChar,
    powerMatchEnabled,
    isPmConnected,
    pmDoublePower,
    halfPowerDetected,
    currentCadence,
    isPlaying,
    activeLivePower,
    isErgPedalingActive,
    ftp: profile?.ftp || 250
  };

  const dispatchErgTarget = useCallback((resetPid = false, force = false) => {
    const p = ergParamsRef.current;
    if (!p.ftmsControlChar || p.controlMode !== 'ERG') return;

    if (resetPid) {
      pidController.reset();
    }

    const now = Date.now();
    const safeTarget = Math.max(30, Math.round(p.activeTargetPower || 100));
    const maxTrainerW = Math.max(safeTarget + 35, Math.round((p.ftp || 250) * 1.5));
    const standbyWatts = Math.max(30, Math.min(safeTarget, ERG_STANDBY_WATTS));

    let commandPower = safeTarget;

    if (!p.isErgPedalingActive) {
      // Standby / Anti-Spiral: otpuštena kočnica (50W) dok je trening na pauzi ili dok pedale stoje
      pidController.reset();
      ergRampRef.current.active = false;
      commandPower = standbyWatts;
    } else {
      const ramp = ergRampRef.current;
      if (ramp.active) {
        const elapsed = Math.max(0, now - ramp.startAt);
        const frac = ramp.durationMs > 0 ? Math.min(1, elapsed / ramp.durationMs) : 1;
        if (frac < 1) {
          commandPower = Math.round(ramp.startWatts + (safeTarget - ramp.startWatts) * frac);
          pidController.reset();
        } else {
          ramp.active = false;
          commandPower = safeTarget;
        }
      }

      const isHalfPowerBlocked = p.halfPowerDetected && !p.pmDoublePower;
      if (!ramp.active && p.powerMatchEnabled && p.isPmConnected && !isHalfPowerBlocked) {
        const rawBuf = pmLiveBufferRef.current;
        const mult = p.pmDoublePower ? 2 : 1;
        const scaledAvg = rawBuf.length > 0
          ? Math.round((rawBuf.reduce((a, b) => a + b, 0) / rawBuf.length) * mult)
          : 0;

        // 4s faza smirivanja nakon starta ili promjene intervala kako Direto koračni motor ne bi dobio PID prelet
        const settled =
          now - ergActiveSinceRef.current >= PID_SETTLE_DELAY_MS &&
          now - ergTargetChangedAtRef.current >= PID_SETTLE_DELAY_MS;

        // Korigiraj otpor samo kad se trenažer smirio i vozač aktivno okreće pedale (>=45 rpm i >=35 W)
        if (settled && scaledAvg >= 35 && p.currentCadence >= 45) {
          commandPower = pidController.compute(safeTarget, scaledAvg, p.currentCadence);
        }
      }
      commandPower = Math.max(30, Math.min(maxTrainerW, Math.round(commandPower)));
    }

    // Izbjegni dupli identični GATT upis unutar 350ms (npr. simultani okidač dva effecta pri spajanju)
    if (
      !force &&
      ergLastSentRef.current.watts === commandPower &&
      now - ergLastSentRef.current.at < 350
    ) {
      return;
    }
    ergLastSentRef.current = { watts: commandPower, at: now };

    const buffer = new ArrayBuffer(3);
    const view = new DataView(buffer);
    view.setUint8(0, 0x05);
    view.setInt16(1, commandPower, true);
    enqueueFtmsWrite(p.ftmsControlChar, new Uint8Array(buffer));
  }, [enqueueFtmsWrite]);

  useEffect(() => {
    dispatchErgTargetRef.current = dispatchErgTarget;
  }, [dispatchErgTarget]);

  // Soft-Start rampa (3.2s) pri pokretanju/nastavku pedaliranja i Standby (50W) kad pedale stanu ili je pauza!
  useEffect(() => {
    if (!ftmsControlChar || controlMode !== 'ERG') {
      ergWasActiveRef.current = false;
      ergRampRef.current.active = false;
      ergLastSentRef.current = { watts: null, at: 0 };
      return;
    }

    let rampTimer = null;

    if (isErgPedalingActive && !ergWasActiveRef.current) {
      const now = Date.now();
      const p = ergParamsRef.current;
      const target = Math.max(30, Math.round(p.activeTargetPower || 100));
      const startWatts = Math.max(
        30,
        Math.min(target, Math.max(ERG_STANDBY_WATTS, Math.round(p.activeLivePower || ERG_STANDBY_WATTS)))
      );

      ergWasActiveRef.current = true;
      ergActiveSinceRef.current = now;

      if (target - startWatts > 15) {
        // Kreni odmah od 25% koraka rampe (npr. 50W -> 85W -> 120W -> 155W -> 190W kroz ~2.4s) bez praznog čekanja
        ergRampRef.current = {
          active: true,
          startAt: now - Math.round(ERG_SOFT_START_MS / 4),
          startWatts,
          durationMs: ERG_SOFT_START_MS
        };
        logBleEvent(
          'info',
          'TRAINER',
          coreTr(
            `ERG Soft-Start rampa: ${startWatts}W → ${target}W`,
            `ERG Soft-Start ramp: ${startWatts}W → ${target}W`
          )
        );
        dispatchErgTarget(true, true);

        rampTimer = setInterval(() => {
          if (!ergRampRef.current.active) {
            clearInterval(rampTimer);
            rampTimer = null;
            return;
          }
          if (bleConnectingRef.current || pmReconnectingRef.current || hrGattBusyRef.current) return;
          dispatchErgTarget(false);
        }, 800);
      } else {
        ergRampRef.current.active = false;
        dispatchErgTarget(true, true);
      }
    } else if (!isErgPedalingActive && ergWasActiveRef.current) {
      ergWasActiveRef.current = false;
      ergRampRef.current.active = false;
      logBleEvent(
        'info',
        'TRAINER',
        coreTr(
          `ERG Standby: otpor otpušten na ${ERG_STANDBY_WATTS}W (pauza/0 RPM)`,
          `ERG Standby: resistance released to ${ERG_STANDBY_WATTS}W (paused/0 RPM)`
        )
      );
      dispatchErgTarget(true, true);
    }

    return () => {
      if (rampTimer) clearInterval(rampTimer);
    };
  }, [isErgPedalingActive, ftmsControlChar, controlMode, dispatchErgTarget]);

  // Trenutno slanje nove ERG snage čim se promijeni interval, intenzitet, mod (RES->ERG), P.Match ON/OFF ili ×2 prekidač!
  useEffect(() => {
    if (!ftmsControlChar || controlMode !== 'ERG') return;
    ergTargetChangedAtRef.current = Date.now();
    dispatchErgTarget(true);
  }, [activeTargetPower, controlMode, ftmsControlChar, powerMatchEnabled, pmDoublePower, halfPowerDetected, dispatchErgTarget]);

  // Periodičko osvježavanje ERG cilja (svake 2s uz Power Match, inače svake 4s za stabilan FTMS lock)
  // Pauzira se dok traje BLE spajanje / GATT otkrivanje servisa na drugom senzoru kako Windows BLE adapter ne bi imao koliziju paketa!
  useEffect(() => {
    if (!ftmsControlChar || controlMode !== 'ERG') return;
    const intervalMs = (powerMatchEnabled && isPmConnected) ? 2000 : 4000;
    const timer = setInterval(() => {
      if (bleConnectingRef.current || pmReconnectingRef.current || hrGattBusyRef.current) return;
      dispatchErgTarget(false);
    }, intervalMs);
    return () => clearInterval(timer);
  }, [ftmsControlChar, controlMode, powerMatchEnabled, isPmConnected, dispatchErgTarget]);

  // --- VIRTUAL SHIFTING & RESISTANCE / SIM FTMS SLANJE ---
  const resParamsRef = useRef({
    ftmsControlChar,
    controlMode,
    virtualGear,
    resistanceLevel,
    simulatedGrade,
    resPhysicsMode
  });

  useEffect(() => {
    resParamsRef.current = {
      ftmsControlChar,
      controlMode,
      virtualGear,
      resistanceLevel,
      simulatedGrade,
      resPhysicsMode
    };
  }, [ftmsControlChar, controlMode, virtualGear, resistanceLevel, simulatedGrade, resPhysicsMode]);

  const dispatchResTarget = useCallback(() => {
    const p = resParamsRef.current;
    if (!p.ftmsControlChar || p.controlMode !== 'RES') return;

    if (p.resPhysicsMode === 'SIM') {
      // FTMS 0x11: Set Indoor Bike Simulation Parameters (Wind=0, Grade=0.01% units, Crr=0.0040, Cw=0.51)
      const buf = new ArrayBuffer(7);
      const view = new DataView(buf);
      view.setUint8(0, 0x11);
      view.setInt16(1, 0, true); // wind speed 0 m/s
      view.setInt16(3, Math.round(p.simulatedGrade * 100), true); // grade u 0.01% koracima
      view.setUint8(5, 40); // Crr = 0.0040
      view.setUint8(6, 51); // Cw = 0.51 kg/m
      enqueueFtmsWrite(p.ftmsControlChar, new Uint8Array(buf));
      return;
    }

    // FTMS 0x04: Set Target Resistance Level (skalirano na hardverski 0x2AD6 raspon trenažera, npr. Elite Direto)
    const range = ftmsResRangeRef.current;
    const pct = p.resistanceLevel; // 5..97%
    let rawTarget = pct;

    if (range.hasRangeChar && range.rawMax > range.rawMin) {
      const inc = range.rawInc || 1;
      const mapped = range.rawMin + (pct / 100) * (range.rawMax - range.rawMin);
      rawTarget = Math.round(mapped / inc) * inc;
      rawTarget = Math.max(range.rawMin, Math.min(range.rawMax, rawTarget));
    } else if (ftmsResFormatRef.current === 'sint16') {
      rawTarget = Math.round(pct * 10);
    }

    if (ftmsResFormatRef.current === 'sint16') {
      const buf = new ArrayBuffer(3);
      const view = new DataView(buf);
      view.setUint8(0, 0x04);
      view.setInt16(1, rawTarget, true);
      enqueueFtmsWrite(p.ftmsControlChar, new Uint8Array(buf));
    } else {
      // uint8 format: ako je rawMax > 255 a format je prisilno uint8, skaliraj sa 0.1 na 0..100
      const byteVal = rawTarget > 255 ? Math.round(rawTarget / 10) : rawTarget;
      const clampedByte = Math.max(0, Math.min(255, Math.round(byteVal)));
      enqueueFtmsWrite(p.ftmsControlChar, new Uint8Array([0x04, clampedByte]));
    }
  }, [enqueueFtmsWrite]);

  useEffect(() => {
    dispatchResTargetRef.current = dispatchResTarget;
  }, [dispatchResTarget]);

  // Trenutno slanje nove brzine / otpora u RES modu
  useEffect(() => {
    if (!ftmsControlChar || controlMode !== 'RES') return;
    dispatchResTarget();
  }, [virtualGear, resistanceLevel, simulatedGrade, resPhysicsMode, controlMode, ftmsControlChar, dispatchResTarget]);

  // Lagano osvježavanje otpora u RES modu svake 5s kako kočnica ne bi zaspala u pauzi pedaliranja
  useEffect(() => {
    if (!ftmsControlChar || controlMode !== 'RES') return;
    const timer = setInterval(() => {
      if (bleConnectingRef.current || pmReconnectingRef.current || hrGattBusyRef.current) return;
      dispatchResTarget();
    }, 5000);
    return () => clearInterval(timer);
  }, [ftmsControlChar, controlMode, dispatchResTarget]);

  const shiftVirtualGear = useCallback((delta, source = '') => {
    setVirtualGear(prev => {
      const next = Math.max(VIRTUAL_GEAR_MIN, Math.min(VIRTUAL_GEAR_MAX, prev + delta));
      if (next !== prev) {
        playShiftSound(delta > 0 ? 'up' : 'down');
        try {
          localStorage.setItem('ergvibe_virtual_gear', String(next));
        } catch {
          // ignore
        }
      }
      const nextPct = gearToResistancePercent(next);
      const nextGrade = gearToSimulatedGrade(next);
      const modeDetail = resParamsRef.current.resPhysicsMode === 'SIM'
        ? coreTr(`Nagib ${nextGrade > 0 ? '+' : ''}${nextGrade.toFixed(1)}%`, `Grade ${nextGrade > 0 ? '+' : ''}${nextGrade.toFixed(1)}%`)
        : coreTr(`Otpor ${nextPct}%`, `Resistance ${nextPct}%`);
      showHudToast(
        coreTr(`Brzina ${next} / ${VIRTUAL_GEAR_MAX}`, `Gear ${next} / ${VIRTUAL_GEAR_MAX}`),
        `${source ? `${source} · ` : ''}${modeDetail}`,
        'indigo'
      );
      return next;
    });
  }, [showHudToast]);

  const setVirtualGearDirect = useCallback((targetGear, source = '') => {
    const clamped = Math.max(VIRTUAL_GEAR_MIN, Math.min(VIRTUAL_GEAR_MAX, Math.round(Number(targetGear) || VIRTUAL_GEAR_DEFAULT)));
    setVirtualGear(prev => {
      if (clamped !== prev) {
        playShiftSound(clamped > prev ? 'up' : 'down');
        try {
          localStorage.setItem('ergvibe_virtual_gear', String(clamped));
        } catch {
          // ignore
        }
      }
      const nextPct = gearToResistancePercent(clamped);
      const nextGrade = gearToSimulatedGrade(clamped);
      const modeDetail = resParamsRef.current.resPhysicsMode === 'SIM'
        ? coreTr(`Nagib ${nextGrade > 0 ? '+' : ''}${nextGrade.toFixed(1)}%`, `Grade ${nextGrade > 0 ? '+' : ''}${nextGrade.toFixed(1)}%`)
        : coreTr(`Otpor ${nextPct}%`, `Resistance ${nextPct}%`);
      showHudToast(
        coreTr(`Brzina ${clamped} / ${VIRTUAL_GEAR_MAX}`, `Gear ${clamped} / ${VIRTUAL_GEAR_MAX}`),
        `${source ? `${source} · ` : ''}${modeDetail}`,
        'indigo'
      );
      return clamped;
    });
  }, [showHudToast]);

  const toggleResPhysicsMode = useCallback(() => {
    setResPhysicsMode(prev => {
      const next = prev === 'RES' ? 'SIM' : 'RES';
      try {
        localStorage.setItem('ergvibe_res_physics_mode', next);
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const connectZwiftClickDirect = async () => {
    const controller = zwiftClickRef.current;
    if (!controller) return;
    if (bleConnectingRef.current) {
      showHudToast(coreTr('Bluetooth zauzet', 'Bluetooth busy'), coreTr('Pričekaj završetak trenutnog traženja', 'Wait for current scan to finish'), 'amber');
      return;
    }
    if (!navigator.bluetooth) {
      setBleErrorBanner(coreTr('Tvoj preglednik ne podržava Web Bluetooth (koristi Google Chrome ili Microsoft Edge).', 'Your browser does not support Web Bluetooth (use Google Chrome or Microsoft Edge).'));
      return;
    }
    try {
      haltAutoBleForManualConnect();
      if (isDesktopApp) {
        desktopSelectedBleRef.current = null;
        window.ergvibeDesktop?.prepareBleScan?.();
        setDesktopBlePicker({ open: true, role: 'click', devices: [], selectingId: null });
      }
      const connectPromise = controller.requestAndConnect();
      bleConnectingRef.current = 'click';
      setBleConnectingType('click');
      setBleErrorBanner(null);
      logBleEvent('info', 'CLICK', coreTr('Otvoren Bluetooth izbornik za Zwift Click', 'Opened Bluetooth picker for Zwift Click'));

      const snap = await connectPromise;
      const desktopAddress = consumeDesktopSelectedAddress('click');
      setDesktopBlePicker({ open: false, role: null, devices: [], selectingId: null });
      manualDisconnectedRolesRef.current.delete('click');
      if (controller.device) {
        setKnownBleDevices(rememberKnownBleDevice('click', controller.device, snap?.deviceName || 'Zwift Click', { desktopAddress }));
      }
      logBleEvent('ok', 'CLICK', coreTr('Zwift Click spojen', 'Zwift Click connected'), snap?.deviceName || 'Zwift Click');
      showHudToast(coreTr('Zwift Click spojen!', 'Zwift Click connected!'), coreTr('Spremno za virtualne brzine i ERG kontrolu', 'Ready for virtual shifting & ERG control'), 'emerald');
      setFullscreenBleModal(prev => (prev ? { ...prev, lastConnectedLabel: snap?.deviceName || 'Zwift Click' } : null));
    } catch (err) {
      if (isUserCancelledBle(err)) {
        logBleEvent('info', 'CLICK', coreTr('Korisnik zatvorio Zwift Click izbornik bez odabira', 'User closed Zwift Click picker without selecting'));
      } else {
        logBleEvent('error', 'CLICK', coreTr('Greška pri spajanju Zwift Clicka', 'Error connecting Zwift Click'), err);
      }
      const msg = formatBleErrorMessage(err, 'Zwift Click');
      if (msg) setBleErrorBanner(msg);
    } finally {
      bleConnectingRef.current = null;
      setBleConnectingType(null);
      if (isDesktopApp) setDesktopBlePicker({ open: false, role: null, devices: [], selectingId: null });
    }
  };

  const connectZwiftClick = () => {
    const controller = zwiftClickRef.current;
    if (!controller) return;
    if (controller.connected) {
      manualDisconnectedRolesRef.current.add('click');
      sessionSensorsRef.current.click = null;
      controller.disconnect();
      setShowClickSettings(false);
      return;
    }
    if (!isDesktopApp && isBrowserFullscreenActive()) {
      openFullscreenBleHandoff('click');
      return;
    }
    connectZwiftClickDirect();
  };

  const connectObcDirect = async (acceptAll = false) => {
    const controller = obcRef.current;
    if (!controller) return;
    if (bleConnectingRef.current) {
      showHudToast(coreTr('Bluetooth zauzet', 'Bluetooth busy'), coreTr('Pričekaj završetak trenutnog traženja', 'Wait for current scan to finish'), 'amber');
      return;
    }
    if (!navigator.bluetooth) {
      setBleErrorBanner(coreTr('Tvoj preglednik ne podržava Web Bluetooth (koristi Google Chrome ili Microsoft Edge).', 'Your browser does not support Web Bluetooth (use Google Chrome or Microsoft Edge).'));
      return;
    }
    try {
      haltAutoBleForManualConnect();
      if (isDesktopApp) {
        desktopSelectedBleRef.current = null;
        window.ergvibeDesktop?.prepareBleScan?.();
        setDesktopBlePicker({ open: true, role: 'obc', devices: [], selectingId: null });
      }
      const connectPromise = controller.requestAndConnect({ acceptAll });
      bleConnectingRef.current = 'obc';
      setBleConnectingType('obc');
      setBleErrorBanner(null);
      logBleEvent(
        'info',
        'OBC',
        acceptAll
          ? coreTr('Otvoren fallback Bluetooth izbornik za sve uređaje (OBC)', 'Opened fallback all-devices Bluetooth picker (OBC)')
          : coreTr('Otvoren Bluetooth izbornik za OpenBikeControl', 'Opened Bluetooth picker for OpenBikeControl')
      );

      const snap = await connectPromise;
      const desktopAddress = consumeDesktopSelectedAddress('obc');
      setDesktopBlePicker({ open: false, role: null, devices: [], selectingId: null });
      manualDisconnectedRolesRef.current.delete('obc');
      if (controller.device) {
        setKnownBleDevices(rememberKnownBleDevice('obc', controller.device, snap?.deviceName || 'OpenBikeControl', { desktopAddress }));
      }
      logBleEvent('ok', 'OBC', coreTr('OpenBikeControl spojen', 'OpenBikeControl connected'), snap?.deviceName || 'OpenBikeControl');
      showHudToast(coreTr('OpenBikeControl spojen!', 'OpenBikeControl connected!'), snap?.deviceName || 'BLE Controller', 'emerald');
      setFullscreenBleModal(prev => (prev ? { ...prev, lastConnectedLabel: snap?.deviceName || 'OpenBikeControl' } : null));
    } catch (err) {
      if (isUserCancelledBle(err)) {
        logBleEvent('info', 'OBC', coreTr('Korisnik zatvorio OBC izbornik bez odabira', 'User closed OBC picker without selecting'));
      } else {
        logBleEvent('error', 'OBC', coreTr('Greška pri spajanju OpenBikeControla', 'Error connecting OpenBikeControl'), err);
      }
      const msg = formatBleErrorMessage(err, 'OpenBikeControl');
      if (msg) setBleErrorBanner(msg);
    } finally {
      bleConnectingRef.current = null;
      setBleConnectingType(null);
      if (isDesktopApp) setDesktopBlePicker({ open: false, role: null, devices: [], selectingId: null });
    }
  };

  const connectObc = () => {
    const controller = obcRef.current;
    if (!controller) return;
    if (controller.connected) {
      manualDisconnectedRolesRef.current.add('obc');
      sessionSensorsRef.current.obc = null;
      controller.disconnect();
      setShowObcSettings(false);
      return;
    }
    if (!isDesktopApp && isBrowserFullscreenActive()) {
      openFullscreenBleHandoff('obc');
      return;
    }
    connectObcDirect(false);
  };

  const triggerDirectBleByKey = (sensorKey) => {
    if (sensorKey === 'trainer') connectTrainerDirect();
    else if (sensorKey === 'pm') connectPowerMeterDirect(false);
    else if (sensorKey === 'pm_all') connectPowerMeterDirect(true);
    else if (sensorKey === 'hr') connectHRDirect(false);
    else if (sensorKey === 'hr_all') connectHRDirect(true);
    else if (sensorKey === 'click') connectZwiftClickDirect();
    else if (sensorKey === 'obc') connectObcDirect(false);
    else if (sensorKey === 'obc_all') connectObcDirect(true);
  };

  // --- GARAŽA AUTO-BLE (OPCIONALNO AUTOMATSKO SPAJANJE POZNATIH UREĐAJA) ---
  const stopAutoBleScan = useCallback((reason = 'stopped') => {
    if (autoBleSessionRef.current) {
      try {
        autoBleSessionRef.current.stop(reason);
      } catch { /* ignore */ }
      autoBleSessionRef.current = null;
    }
  }, []);

  const autoBleAttachRef = useRef(null);
  autoBleAttachRef.current = async (role, device, meta = {}) => {
    const extra = meta?.desktopAddress ? { desktopAddress: meta.desktopAddress } : {};
    const resolvedName = (device?.name && device.name.trim()) || (meta?.knownName && meta.knownName.trim()) || '';
    bleConnectingRef.current = role;
    setBleConnectingType(role);
    try {
      if (role === 'trainer') {
        try {
          await setupTrainerDevice(device);
        } catch (err) {
          setFtmsStatus('idle');
          setTrainerDeviceName('');
          throw err;
        }
        setKnownBleDevices(rememberKnownBleDevice('trainer', device, 'FTMS Trainer', extra));
        showHudToast(coreTr('Auto-BLE: Trenažer spojen!', 'Auto-BLE: Trainer connected!'), resolvedName || coreTr('FTMS Trenažer', 'FTMS Trainer'), 'emerald');
      } else if (role === 'pm') {
        await setupPmDevice(device);
        setKnownBleDevices(rememberKnownBleDevice('pm', device, 'PowerMeter', extra));
        showHudToast(coreTr('Auto-BLE: PowerMeter spojen!', 'Auto-BLE: PowerMeter connected!'), resolvedName || 'PowerMeter', 'emerald');
      } else if (role === 'hr') {
        await setupHRDevice(device);
        setKnownBleDevices(rememberKnownBleDevice('hr', device, 'Heart Rate', extra));
        showHudToast(coreTr('Auto-BLE: Pulsmetar spojen!', 'Auto-BLE: HR Monitor connected!'), resolvedName || 'Heart Rate', 'emerald');
      } else if (role === 'click') {
        const controller = zwiftClickRef.current;
        if (!controller) throw new Error('Zwift Click controller missing');
        await controller.connectDevice(device);
        setKnownBleDevices(rememberKnownBleDevice('click', device, 'Zwift Click', extra));
        showHudToast(coreTr('Auto-BLE: Zwift Click spojen!', 'Auto-BLE: Zwift Click connected!'), resolvedName || 'Zwift Click', 'emerald');
      } else if (role === 'obc') {
        const controller = obcRef.current;
        if (!controller) throw new Error('OBC controller missing');
        await controller.connectDevice(device);
        setKnownBleDevices(rememberKnownBleDevice('obc', device, 'OpenBikeControl', extra));
        showHudToast(coreTr('Auto-BLE: OBC spojen!', 'Auto-BLE: OBC connected!'), resolvedName || 'OpenBikeControl', 'emerald');
      }
    } finally {
      if (bleConnectingRef.current === role) {
        bleConnectingRef.current = null;
        setBleConnectingType(null);
      }
    }
  };

  const isBleRoleConnectedLive = useCallback((role) => {
    if (role === 'trainer') return Boolean(trainerDeviceRef.current?.gatt?.connected);
    if (role === 'pm') return Boolean(isPmConnectedRef.current);
    if (role === 'hr') return Boolean(isHrConnectedRef.current);
    if (role === 'click') return Boolean(zwiftClickRef.current?.connected);
    if (role === 'obc') return Boolean(obcRef.current?.connected);
    return false;
  }, []);

  const startAutoBleScan = useCallback(({ clearManualSkips = false, userInitiated = false } = {}) => {
    if (clearManualSkips) {
      manualDisconnectedRolesRef.current.clear();
    }
    stopAutoBleScan('restart');

    let notifiedUser = false;
    const tagMap = { trainer: 'TRAINER', pm: 'PM', hr: 'HR', click: 'CLICK', obc: 'OBC', SYS: 'SYS' };
    const session = startBleAutoConnectSession({
      skippedRoles: new Set(manualDisconnectedRolesRef.current),
      isRoleConnected: isBleRoleConnectedLive,
      isManualBusy: () => Boolean(bleConnectingRef.current),
      attachRoleDevice: (role, device, meta) => autoBleAttachRef.current(role, device, meta),
      onStatus: (nextStatus) => {
        setAutoBleStatus(nextStatus);
        if (userInitiated && !notifiedUser && !nextStatus.active) {
          if (nextStatus.reason === 'unsupported_browser' || nextStatus.reason === 'no_permitted_devices' || nextStatus.reason === 'get_devices_failed') {
            notifiedUser = true;
            showHudToast(
              coreTr('Auto-BLE treba Chrome/Edge flag', 'Auto-BLE needs Chrome/Edge flag'),
              coreTr('Uključi #enable-web-bluetooth-new-permissions-backend i jednom ručno upari senzore', 'Enable #enable-web-bluetooth-new-permissions-backend and pair sensors once'),
              'amber'
            );
            setShowBleLogModal(true);
          } else if (nextStatus.reason === 'desktop_update_needed') {
            notifiedUser = true;
            showHudToast(
              coreTr('Potrebna nova ErgVibe Desktop verzija', 'ErgVibe Desktop update required'),
              coreTr('Preuzmi v1.1.1+ za nativni Auto-BLE bez rušenja', 'Download v1.1.1+ for crash-free native Auto-BLE'),
              'amber'
            );
            setShowBleLogModal(true);
          } else if (nextStatus.reason === 'no_permitted_match') {
            notifiedUser = true;
            showHudToast(
              coreTr('Auto-BLE: ponovno upari senzore', 'Auto-BLE: re-pair sensors once'),
              coreTr('Preglednik nema dozvolu za spremljene senzore — spoji ih jednom ručno', 'Browser lacks permission for saved sensors — connect them once manually'),
              'amber'
            );
          }
        }
      },
      onLog: (level, role, event, detail) => {
        logBleEvent(level, tagMap[role] || 'SYS', event, detail);
      },
      timeoutMs: 90000,
      settleDelayMs: 650
    });
    autoBleSessionRef.current = session;
  }, [isBleRoleConnectedLive, showHudToast, stopAutoBleScan]);

  const toggleAutoBleEnabled = useCallback(() => {
    setAutoBleEnabled(prev => {
      const next = setBleAutoConnectEnabled(!prev);
      if (!next) {
        stopAutoBleScan('disabled');
      }
      return next;
    });
  }, [stopAutoBleScan]);

  const handleForgetKnownDevice = useCallback((role) => {
    setKnownBleDevices(forgetKnownBleDevice(role));
  }, []);

  const handleClearKnownDevices = useCallback(() => {
    stopAutoBleScan('cleared');
    setKnownBleDevices(clearKnownBleDevices());
  }, [stopAutoBleScan]);

  const handleCopyBleFlagUrl = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(browserBleFlagUrl);
      setBleFlagCopied(true);
      setTimeout(() => setBleFlagCopied(false), 2000);
    } catch {
      // Fallback
    }
  }, [browserBleFlagUrl]);

  // Pokreni Auto-BLE samo ako ga je korisnik eksplicitno uključio (opt-in za garažu)
  useEffect(() => {
    if (!autoBleEnabled) return undefined;
    if (skipNextAutoBleEffectRef.current) {
      skipNextAutoBleEffectRef.current = false;
      return undefined;
    }
    const known = getKnownBleDevices();
    if (Object.keys(known).length === 0) return undefined;

    const timer = setTimeout(() => {
      startAutoBleScan({ clearManualSkips: false });
    }, 800);

    return () => {
      clearTimeout(timer);
    };
  }, [autoBleEnabled, startAutoBleScan]);

  const toggleMode = () => setControlMode(prev => prev === 'ERG' ? 'RES' : 'ERG');
  const increaseErg = () => setErgIntensity(prev => prev + 2);
  const decreaseErg = () => setErgIntensity(prev => Math.max(50, prev - 2));
  const increaseRes = () => shiftVirtualGear(1);
  const decreaseRes = () => shiftVirtualGear(-1);

  const handleStopClick = () => {
    if (elapsedTime > 0) {
      setIsPlaying(false);
      setIsAutoPaused(false);
      setShowExtendPrompt(false);
      dismissIntervalSummary();
      setShowStopPrompt(true);
    }
  };

  const confirmStop = () => { setShowStopPrompt(false); handleFinishWorkout(); };
  const cancelStop = () => setShowStopPrompt(false);

  const handleFinishWorkout = (override = null) => {
    const effectiveHistory = override?.workoutHistory ?? workoutHistory;
    const effectiveElapsed = override?.elapsedTime ?? elapsedTime;
    const effectiveTotalDur = override?.totalDuration ?? totalDuration;
    const effectiveWorkout = override !== null ? override.workoutFromCalendar : workoutFromCalendar;
    const effectiveStartTime = override?.sessionStartTime ?? sessionStartTime;

    setIsPlaying(false);
    setIsAutoPaused(false);
    setShowExtendPrompt(false);
    dismissIntervalSummary();
    setIsFinished(true);
    setAwaitingManualResume(false);
    setRecoveredSensors(null);
    setLastAutosaveTime(null);
    lastSavedElapsedRef.current = -1;
    autosaveDirtyRef.current = false;
    clearActiveWorkoutCheckpoint(userId);

    const pwrData = effectiveHistory.filter(h => h.power > 0);
    const hrData = effectiveHistory.filter(h => h.hr > 0);
    const cadData = effectiveHistory.filter(h => h.cadence > 0);

    // Provjera prava na upis razine (preko 85% dovršenosti)
    let completedLevelRecordId = null;
    const isLevelUpEligible = effectiveTotalDur > 0 && (effectiveElapsed / effectiveTotalDur >= 0.85);
    if (isLevelUpEligible && effectiveWorkout && effectiveWorkout.difficulty_score) {
      try {
        const existingHistory = JSON.parse(localStorage.getItem(`ai_trener_completed_workouts_${userId || 'guest'}`) || '[]');
        const newRecord = {
          id: Date.now().toString(),
          date: new Date().toISOString(),
          title: effectiveWorkout.title || coreTr('Nepoznat trening', 'Unknown workout'),
          category: effectiveWorkout.category || 'Endurance',
          difficulty_score: effectiveWorkout.difficulty_score || 1.0,
          duration_seconds: effectiveElapsed
        };
        completedLevelRecordId = newRecord.id;
        localStorage.setItem(`ai_trener_completed_workouts_${userId || 'guest'}`, JSON.stringify([...existingHistory, newRecord]));
        console.log("Napredak zabilježen!", newRecord);
      } catch (e) {
        console.error("Greška pri spremanju napretka", e);
      }
    }

    const finalMetrics = calculateCogganMetrics(effectiveHistory.map(h => h.power), profile?.ftp || 200);
    setLiveMetrics(finalMetrics);

    // Izračun virtualne udaljenosti
    const mass = profile?.weight || 75;
    console.log('[TrainerTab] workoutHistory duljina:', effectiveHistory.length);
    const distResult = calculateDistanceStream(effectiveHistory, mass);
    console.log('[TrainerTab] distResult.stream duljina:', distResult.stream.length);
    console.log('[TrainerTab] Prvi stream element:', distResult.stream[0]);
    const distanceKm = Math.round((distResult.totalDistanceM / 1000) * 10) / 10;
    const avgSpeedKmh = distResult.avgSpeedKmh;

    const avgPower = pwrData.length ? Math.round(pwrData.reduce((a, b) => a + b.power, 0) / pwrData.length) : 0;
    const avgHr = hrData.length ? Math.round(hrData.reduce((a, b) => a + b.hr, 0) / hrData.length) : 0;
    const avgCadence = cadData.length ? Math.round(cadData.reduce((a, b) => a + b.cadence, 0) / cadData.length) : 0;
    const maxPower = pwrData.length ? Math.max(...pwrData.map(x => x.power)) : 0;
    const ef = calculateEF(finalMetrics.np, avgHr);
    const vi = calculateVI(finalMetrics.np, avgPower);
    const decouplingInfo = calculateAerobicDecoupling(effectiveHistory, profile?.ftp || 200);

    setSummaryStats({
      avgPower,
      maxPower,
      avgHr,
      avgCadence,
      totalDur: effectiveElapsed,
      isLevelUpEligible,
      np: finalMetrics.np,
      ifFactor: finalMetrics.ifFactor,
      tss: finalMetrics.tss,
      workKj: finalMetrics.workKj,
      ef,
      vi,
      decoupling: decouplingInfo?.decoupling ?? null,
      efFirst: decouplingInfo?.efFirst ?? null,
      efSecond: decouplingInfo?.efSecond ?? null,
      distanceKm,
      avgSpeedKmh
    });

    // --- AUTO SAVE u ErgVibe (localStorage + Supabase za prijavljene korisnike) ---
    let startedAt;
    if (effectiveStartTime) {
      startedAt = new Date(effectiveStartTime);
    } else {
      startedAt = new Date();
      startedAt.setSeconds(startedAt.getSeconds() - effectiveElapsed);
    }

    const workoutTitle = effectiveWorkout ? effectiveWorkout.title : coreTr('Slobodna Vožnja', 'Free Ride');
    let workoutSource = 'free_ride';
    if (effectiveWorkout) {
      workoutSource = effectiveWorkout.workout_doc ? 'calendar' : 'library';
    }

    setSaveStatus('saving');

    // Eksplicitno pretvori stream u JSON format (+ priloži BLE dijagnostički log sesije u prvi zapis za sinkronizaciju s garažnog PC-a u Supabase)
    const sessionBleLog = getSessionBleLogs(startedAt.toISOString(), 80);
    const streamDataToSave = distResult.stream.length > 0
      ? distResult.stream.map((pt, idx) => (idx === 0 && sessionBleLog.length > 0 ? { ...pt, ble_log: sessionBleLog } : pt))
      : null;

    const activityPayload = {
      started_at: startedAt.toISOString(),
      title: workoutTitle,
      workout_source: workoutSource,
      duration_seconds: effectiveElapsed,
      avg_power: avgPower,
      avg_hr: avgHr,
      avg_cadence: avgCadence,
      np: finalMetrics.np,
      tss: finalMetrics.tss,
      if_factor: parseFloat(finalMetrics.ifFactor),
      work_kj: finalMetrics.workKj,
      distance_m: distResult.totalDistanceM,
      avg_speed_kmh: avgSpeedKmh,
      ftp_used: profile?.ftp || 200,
      weight_kg: mass,
      stream_data: streamDataToSave
    };

    // 1. Spremi u localStorage (primarno za Gosta + offline backup za prijavljene)
    let localSavedOk = false;
    const localId = 'local_act_' + Date.now();
    lastSavedSessionRef.current = {
      localId,
      supabaseId: null,
      intervalsActivityId: null,
      startedAtIso: startedAt.toISOString(),
      completedLevelRecordId
    };
    try {
      const localActivities = JSON.parse(localStorage.getItem(`ai_trener_local_completed_activities_${userId || 'guest'}`) || '[]');
      const localActivity = {
        id: localId,
        ...activityPayload,
        workout_doc: effectiveWorkout?.steps || effectiveWorkout?.workout_doc || null
      };

      // Ograniči na zadnjih 50 aktivnosti da ne napunimo localStorage
      const updatedLocal = [localActivity, ...localActivities].slice(0, 50);
      localStorage.setItem(`ai_trener_local_completed_activities_${userId || 'guest'}`, JSON.stringify(updatedLocal));
      localSavedOk = true;
    } catch (e) {
      console.warn('Nije uspjelo spremanje u localStorage backup', e);
    }

    // 2. Ako je Gost, odmah označi kao spremljeno i osvježi Kalendar
    if (!userId || userId === 'guest') {
      setSaveStatus(localSavedOk ? 'saved' : 'error');
      setTimeout(() => {
        window.dispatchEvent(new CustomEvent('supabase-activity-saved'));
      }, 300);
    } else {
      // Prijavljeni korisnik: spremi i u Supabase (uz user_id)
      supabase
        .from('completed_activities')
        .insert({ ...activityPayload, user_id: userId })
        .select('id')
        .single()
        .then(({ data: savedRow, error: saveErr }) => {
          if (saveErr) {
            console.error('Greška pri spremanju u Supabase:', saveErr);
            setSaveStatus(localSavedOk ? 'saved_local' : 'error');
          } else {
            if (savedRow?.id != null && lastSavedSessionRef.current?.localId === localId) {
              lastSavedSessionRef.current.supabaseId = savedRow.id;
            }
            setSaveStatus('saved');
          }
          setTimeout(() => {
            window.dispatchEvent(new CustomEvent('supabase-activity-saved'));
          }, 300);
        });
    }

    // 3. Opcionalni automatski .FIT upload na Intervals.icu i/ili Stravu (preskoči prazne 0W/0HR/0RPM demo vožnje bez senzora!)
    const hasRealTelemetry = avgPower > 0 || avgHr > 0 || avgCadence > 0;
    const shouldUploadIntervals = Boolean(intervalsId && intervalsKey && effectiveHistory.length > 0 && hasRealTelemetry);
    const isStravaConnected = Boolean(stravaConnection?.accessToken || stravaConnection?.refreshToken);
    const shouldAutoUploadStrava = Boolean(isStravaConnected && stravaConnection?.autoSync !== false && effectiveHistory.length > 0 && hasRealTelemetry);

    let sharedBuiltFit = null;
    if (shouldUploadIntervals || shouldAutoUploadStrava) {
      try {
        sharedBuiltFit = buildFitUint8Array(effectiveHistory, startedAt.toISOString(), mass);
      } catch (fitErr) {
        console.error('[TrainerTab] Greška pri generiranju .FIT datoteke:', fitErr);
      }
    }

    if (shouldUploadIntervals) {
      setIntervalsUploadStatus('uploading');
      setIntervalsUploadError(null);
      if (sharedBuiltFit && sharedBuiltFit.uint8) {
        uploadActivityToIntervals(intervalsId, intervalsKey, sharedBuiltFit.uint8, workoutTitle)
          .then((uploaded) => {
            if (uploaded?.id != null && lastSavedSessionRef.current?.localId === localId) {
              lastSavedSessionRef.current.intervalsActivityId = String(uploaded.id);
            }
            setIntervalsUploadStatus('uploaded');
          })
          .catch((upErr) => {
            console.error('[TrainerTab] Intervals.icu upload error:', upErr);
            setIntervalsUploadStatus('error');
            setIntervalsUploadError(upErr.message || coreTr('Greška pri slanju na Intervals.icu', 'Failed to upload to Intervals.icu'));
          });
      } else {
        setIntervalsUploadStatus('error');
        setIntervalsUploadError(coreTr('Nema podataka za .FIT datoteku.', 'No data available for .FIT file.'));
      }
    }

    if (shouldAutoUploadStrava) {
      setStravaUploadStatus('uploading');
      setStravaUploadError(null);
      setStravaActivityUrl(null);
      if (sharedBuiltFit && sharedBuiltFit.uint8) {
        uploadFitToStrava(
          stravaConnection,
          sharedBuiltFit.uint8,
          {
            name: workoutTitle,
            startedAt: startedAt.toISOString(),
            trainer: true
          },
          onUpdateStravaConnection
        )
          .then((res) => {
            setStravaActivityUrl(res?.activityUrl || null);
            setStravaUploadStatus(res?.isDuplicate ? 'duplicate' : 'uploaded');
          })
          .catch((upErr) => {
            console.error('[TrainerTab] Strava upload error:', upErr);
            setStravaUploadStatus('error');
            setStravaUploadError(upErr.message || coreTr('Greška pri slanju na Stravu', 'Failed to upload to Strava'));
          });
      } else {
        setStravaUploadStatus('error');
        setStravaUploadError(coreTr('Nema podataka za .FIT datoteku.', 'No data available for .FIT file.'));
      }
    }
  };

  const handleRetryIntervalsUpload = useCallback(async () => {
    if (!intervalsId || !intervalsKey || workoutHistory.length === 0) return;
    setIntervalsUploadStatus('uploading');
    setIntervalsUploadError(null);
    try {
      const mass = profile?.weight || 75;
      const workoutTitle = workoutFromCalendar ? workoutFromCalendar.title : coreTr('Slobodna Vožnja', 'Free Ride');
      const built = buildFitUint8Array(workoutHistory, sessionStartTime, mass);
      if (!built || !built.uint8) throw new Error(coreTr('Nema podataka za .FIT datoteku.', 'No data available for .FIT file.'));
      await uploadActivityToIntervals(intervalsId, intervalsKey, built.uint8, workoutTitle);
      setIntervalsUploadStatus('uploaded');
    } catch (err) {
      setIntervalsUploadStatus('error');
      setIntervalsUploadError(err.message || coreTr('Greška pri slanju na Intervals.icu', 'Failed to upload to Intervals.icu'));
    }
  }, [intervalsId, intervalsKey, workoutHistory, profile?.weight, workoutFromCalendar, sessionStartTime]);

  const handleUploadToStrava = useCallback(async () => {
    if ((!stravaConnection?.accessToken && !stravaConnection?.refreshToken) || workoutHistory.length === 0) return;
    setStravaUploadStatus('uploading');
    setStravaUploadError(null);
    setStravaActivityUrl(null);
    try {
      const mass = profile?.weight || 75;
      const workoutTitle = workoutFromCalendar ? workoutFromCalendar.title : coreTr('Slobodna Vožnja', 'Free Ride');
      const built = buildFitUint8Array(workoutHistory, sessionStartTime, mass);
      if (!built || !built.uint8) throw new Error(coreTr('Nema podataka za .FIT datoteku.', 'No data available for .FIT file.'));
      const res = await uploadFitToStrava(
        stravaConnection,
        built.uint8,
        {
          name: workoutTitle,
          startedAt: built.startTime?.toISOString() || sessionStartTime || new Date().toISOString(),
          trainer: true
        },
        onUpdateStravaConnection
      );
      setStravaActivityUrl(res?.activityUrl || null);
      setStravaUploadStatus(res?.isDuplicate ? 'duplicate' : 'uploaded');
    } catch (err) {
      setStravaUploadStatus('error');
      setStravaUploadError(err.message || coreTr('Greška pri slanju na Stravu', 'Failed to upload to Strava'));
    }
  }, [stravaConnection, onUpdateStravaConnection, workoutHistory, profile?.weight, workoutFromCalendar, sessionStartTime]);

  const handleSkip = () => {
    suppressNextIntervalSummaryRef.current = true;
    dismissIntervalSummary();
    const currentDur = Number(workoutRecipe[currentStepIndex]?.duration) || 0;
    if (currentDur > 0 && stepElapsed >= currentDur * 0.8) {
      evaluateStepCompletion(currentStepIndex);
    } else {
      setStepCompletionMap((prev) => ({
        ...prev,
        [currentStepIndex]: { status: 'missed', avgPower: 0, compliancePct: 0 }
      }));
    }
    let accumulatedToNext = 0;
    for (let i = 0; i <= currentStepIndex; i++) accumulatedToNext += workoutRecipe[i].duration;
    if (currentStepIndex < workoutRecipe.length - 1) {
      setElapsedTime(accumulatedToNext);
      autosaveDirtyRef.current = true;
      setTimeout(() => {
        persistCheckpointNow(true);
      }, 100);
    } else {
      setIsPlaying(false);
      setIsAutoPaused(false);
      setElapsedTime(totalDuration);
      setExtendCountdown(EXTEND_PROMPT_AUTO_FINISH_SEC);
      setExtendCountdownPaused(false);
      setShowExtendPrompt(true);
      closeMiniHudRef.current();
    }
  };

  const handlePreviousInterval = () => {
    if (!workoutRecipe.length) return;
    suppressNextIntervalSummaryRef.current = true;
    dismissIntervalSummary();
    let stepStart = 0;
    for (let i = 0; i < currentStepIndex; i++) {
      stepStart += workoutRecipe[i].duration;
    }
    const targetIdx = (stepElapsed > 5 || currentStepIndex === 0)
      ? currentStepIndex
      : Math.max(0, currentStepIndex - 1);
    setStepCompletionMap((prev) => {
      if (!(targetIdx in prev)) return prev;
      const next = { ...prev };
      delete next[targetIdx];
      return next;
    });
    if (stepElapsed > 5 || currentStepIndex === 0) {
      setElapsedTime(stepStart);
    } else {
      const prevStart = Math.max(0, stepStart - (workoutRecipe[currentStepIndex - 1]?.duration || 0));
      setElapsedTime(prevStart);
    }
    autosaveDirtyRef.current = true;
    setTimeout(() => {
      persistCheckpointNow(true);
    }, 100);
  };

  const handleExtend = () => {
    setWorkoutRecipe(prev => {
      const newRecipe = [...prev];
      newRecipe[currentStepIndex] = { ...newRecipe[currentStepIndex], duration: newRecipe[currentStepIndex].duration + 300 };
      return newRecipe;
    });
    autosaveDirtyRef.current = true;
  };

  handleFinishWorkoutRef.current = handleFinishWorkout;

  const extendCooldownPct = useMemo(() => {
    const lastStep = workoutRecipe[workoutRecipe.length - 1];
    const lastPct = Number(lastStep?.power) || 50;
    if (lastPct >= 40 && lastPct <= 55) return Math.round(lastPct);
    return 50;
  }, [workoutRecipe]);

  const extendCooldownWatts = Math.round((extendCooldownPct / 100) * ftpValue * (ergIntensity / 100));

  const handleExtendAfterFinish = useCallback((minutes = 5) => {
    const safeMinutes = Math.max(1, Math.round(Number(minutes) || 5));
    setWorkoutRecipe(prev => [
      ...prev,
      {
        name: coreTr('Produženo hlađenje', 'Extended Cooldown'),
        duration: safeMinutes * 60,
        power: extendCooldownPct
      }
    ]);
    autosaveDirtyRef.current = true;
    lastPedalingAtRef.current = Date.now();
    manualPauseAtRef.current = 0;
    setShowExtendPrompt(false);
    setIsAutoPaused(false);
    setIsPlaying(true);
    playBeep(880, 0.12);
    showHudToast(
      coreTr(`Produženo hlađenje +${safeMinutes} min`, `Extended Cooldown +${safeMinutes} min`),
      `${extendCooldownPct}% FTP · ${extendCooldownWatts}W`,
      'emerald'
    );
    setTimeout(() => {
      if (controlMode === 'ERG' && dispatchErgTargetRef.current) {
        dispatchErgTargetRef.current(true);
      } else if (controlMode === 'RES' && dispatchResTargetRef.current) {
        dispatchResTargetRef.current();
      }
    }, 100);
  }, [extendCooldownPct, extendCooldownWatts, controlMode, showHudToast]);

  const handleConfirmFinishFromExtend = useCallback(() => {
    setShowExtendPrompt(false);
    if (handleFinishWorkoutRef.current) {
      handleFinishWorkoutRef.current();
    }
  }, []);

  // --- CRASH RECOVERY & LOKALNI AUTOSAVE ("Crna kutija" treninga) ---
  // Pamti sve senzore koji su bili spojeni u ovoj sesiji (ostaje zapamćeno i ako trenažer izgubi struju trenutak prije PC-a)
  useEffect(() => {
    if (isPowerConnected) {
      sessionSensorsRef.current.trainer = trainerDeviceName || coreTr('FTMS Trenažer', 'FTMS Trainer');
    }
  }, [isPowerConnected, trainerDeviceName]);

  useEffect(() => {
    if (isPmConnected) {
      sessionSensorsRef.current.pm = pmDeviceName || 'PowerMeter';
    }
  }, [isPmConnected, pmDeviceName]);

  useEffect(() => {
    if (isHrConnected) {
      sessionSensorsRef.current.hr = hrDeviceName || coreTr('Pulsmetar', 'HR Monitor');
    }
  }, [isHrConnected, hrDeviceName]);

  useEffect(() => {
    if (zwiftClickState.connected) {
      sessionSensorsRef.current.click = zwiftClickState.deviceName || 'Zwift Click';
    }
  }, [zwiftClickState.connected, zwiftClickState.deviceName]);

  useEffect(() => {
    if (obcState.connected) {
      sessionSensorsRef.current.obc = obcState.deviceName || 'OpenBikeControl';
    }
  }, [obcState.connected, obcState.deviceName]);

  const autosaveStateRef = useRef({
    userId,
    isPlaying,
    isFinished,
    elapsedTime,
    sessionStartTime,
    workoutFromCalendar,
    workoutRecipe,
    ergIntensity,
    controlMode,
    virtualGear,
    powerMatchEnabled
  });

  useEffect(() => {
    autosaveStateRef.current = {
      userId,
      isPlaying,
      isFinished,
      elapsedTime,
      sessionStartTime,
      workoutFromCalendar,
      workoutRecipe,
      ergIntensity,
      controlMode,
      virtualGear,
      powerMatchEnabled
    };
  }, [
    userId,
    isPlaying,
    isFinished,
    elapsedTime,
    sessionStartTime,
    workoutFromCalendar,
    workoutRecipe,
    ergIntensity,
    controlMode,
    virtualGear,
    powerMatchEnabled
  ]);

  const buildCheckpointPayload = useCallback(() => {
    const s = autosaveStateRef.current;
    return {
      sessionStartTime: s.sessionStartTime,
      elapsedTime: s.elapsedTime,
      workoutFromCalendar: s.workoutFromCalendar,
      workoutRecipe: s.workoutRecipe,
      workoutHistory: historyRef.current,
      ergIntensity: s.ergIntensity,
      controlMode: s.controlMode,
      virtualGear: s.virtualGear,
      powerMatchEnabled: s.powerMatchEnabled,
      sensors: { ...sessionSensorsRef.current }
    };
  }, []);

  const persistCheckpointNow = useCallback(async (force = false) => {
    const s = autosaveStateRef.current;
    if (s.isFinished || s.elapsedTime < MIN_RECOVERY_SECONDS) return;
    if (!force && s.elapsedTime === lastSavedElapsedRef.current && !autosaveDirtyRef.current) return;

    const payload = buildCheckpointPayload();
    const ok = await saveActiveWorkoutCheckpoint(s.userId, payload);
    if (ok) {
      lastSavedElapsedRef.current = s.elapsedTime;
      autosaveDirtyRef.current = false;
      setLastAutosaveTime(new Date());
      if (!notifiedParentPersistedRef.current && onActiveSessionPersisted) {
        notifiedParentPersistedRef.current = true;
        onActiveSessionPersisted();
      }
    }
  }, [buildCheckpointPayload, onActiveSessionPersisted]);

  const flushSyncCheckpoint = useCallback(() => {
    const s = autosaveStateRef.current;
    if (s.isFinished || s.elapsedTime < MIN_RECOVERY_SECONDS) return;
    const payload = buildCheckpointPayload();
    saveActiveWorkoutSyncBackup(s.userId, payload);
    lastSavedElapsedRef.current = s.elapsedTime;
    autosaveDirtyRef.current = false;
  }, [buildCheckpointPayload]);

  const hasActiveRecoverableSession = elapsedTime >= MIN_RECOVERY_SECONDS && !isFinished;

  // 1. Periodični autosave svakih 5 sekundi dok trening traje
  useEffect(() => {
    if (!isPlaying || isFinished) return;
    requestPersistentStorageOnce();
    const timer = setInterval(() => {
      persistCheckpointNow(false);
    }, 5000);
    return () => clearInterval(timer);
  }, [isPlaying, isFinished, persistCheckpointNow]);

  // 2. Trenutno prvo spremanje čim prijeđemo 5 sekundi treninga
  useEffect(() => {
    if (hasActiveRecoverableSession && lastSavedElapsedRef.current < MIN_RECOVERY_SECONDS) {
      requestPersistentStorageOnce();
      persistCheckpointNow(true);
    }
  }, [hasActiveRecoverableSession, persistCheckpointNow]);

  // 3. Trenutno spremanje na pauzu, skip intervala, +5m produžetak ili promjenu ERG/RES postavki
  const prevIsPlayingRef = useRef(isPlaying);
  useEffect(() => {
    const wasPlaying = prevIsPlayingRef.current;
    prevIsPlayingRef.current = isPlaying;
    if (wasPlaying && !isPlaying && hasActiveRecoverableSession) {
      persistCheckpointNow(true);
    }
  }, [isPlaying, hasActiveRecoverableSession, persistCheckpointNow]);

  useEffect(() => {
    if (!hasActiveRecoverableSession) return;
    autosaveDirtyRef.current = true;
    const t = setTimeout(() => {
      persistCheckpointNow(false);
    }, 350);
    return () => clearTimeout(t);
  }, [ergIntensity, controlMode, virtualGear, totalDuration, hasActiveRecoverableSession, persistCheckpointNow]);

  // 4. Zaštita od slučajnog izlaza (Chrome X / Ctrl+W / F5) + hitni sinkroni zapis na pagehide / skrivanje taba
  useEffect(() => {
    if (!hasActiveRecoverableSession) return;

    const handleBeforeUnload = (e) => {
      flushSyncCheckpoint();
      e.preventDefault();
      e.returnValue = '';
      return '';
    };

    const handlePageHide = () => {
      flushSyncCheckpoint();
    };

    const handleVisibilitySave = () => {
      if (document.visibilityState === 'hidden') {
        flushSyncCheckpoint();
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('pagehide', handlePageHide);
    document.addEventListener('visibilitychange', handleVisibilitySave);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('pagehide', handlePageHide);
      document.removeEventListener('visibilitychange', handleVisibilitySave);
    };
  }, [hasActiveRecoverableSession, flushSyncCheckpoint]);

  // 5. Ručni nastavak nakon oporavka (gasi blokadu auto-starta i odmah šalje ERG/RES cilj trenažeru)
  const handleManualResume = useCallback(() => {
    setAwaitingManualResume(false);
    setRecoveredSensors(null);
    lastPedalingAtRef.current = Date.now();
    manualPauseAtRef.current = 0;
    setIsAutoPaused(false);
    setIsPlaying(true);
    playBeep(980, 0.14);
    showHudToast(coreTr('Trening nastavljen!', 'Workout resumed!'), formatTime(autosaveStateRef.current.elapsedTime), 'emerald');
    setTimeout(() => {
      if (autosaveStateRef.current.controlMode === 'ERG' && dispatchErgTargetRef.current) {
        dispatchErgTargetRef.current(true);
      } else if (autosaveStateRef.current.controlMode === 'RES' && dispatchResTargetRef.current) {
        dispatchResTargetRef.current();
      }
    }, 100);
  }, [showHudToast]);

  const togglePlayPause = useCallback(() => {
    if (awaitingManualResumeRef.current) {
      handleManualResume();
      return;
    }
    const next = !isPlayingRef.current;
    if (next) {
      manualPauseAtRef.current = 0;
      lastPedalingAtRef.current = Date.now();
    } else {
      manualPauseAtRef.current = Date.now();
    }
    setIsAutoPaused(false);
    setIsPlaying(next);
  }, [handleManualResume]);

  // 6. Obrada zahtjeva za oporavak sesije (iz WorkoutRecoveryModal u App.jsx)
  useEffect(() => {
    if (!recoveryRequest || !recoveryRequest.snapshot) return;
    if (activeRecoveryNonceRef.current === recoveryRequest.nonce) return;
    activeRecoveryNonceRef.current = recoveryRequest.nonce;

    const snap = recoveryRequest.snapshot;
    const restoredRecipe = Array.isArray(snap.workoutRecipe) && snap.workoutRecipe.length > 0
      ? snap.workoutRecipe
      : workoutRecipe;
    const restoredHistory = Array.isArray(snap.workoutHistory) ? snap.workoutHistory : [];
    const restoredTotalDur = restoredRecipe.reduce((acc, step) => acc + (Number(step?.duration) || 0), 0);
    const restoredElapsed = Math.min(
      Math.max(0, Number(snap.elapsedTime) || 0),
      restoredTotalDur || Number(snap.elapsedTime) || 0
    );
    const restoredStartIso = snap.sessionStartTime || new Date(Date.now() - restoredElapsed * 1000).toISOString();

    if (workerRef.current) workerRef.current.postMessage('stop');

    setWorkoutRecipe(restoredRecipe);
    setElapsedTime(restoredElapsed);
    setSessionStartTime(restoredStartIso);
    setWorkoutHistory(restoredHistory);
    historyRef.current = restoredHistory;
    setErgIntensity(Number(snap.ergIntensity) || 100);
    setControlMode(snap.controlMode === 'RES' ? 'RES' : 'ERG');
    if (Number.isFinite(snap.virtualGear) && snap.virtualGear >= VIRTUAL_GEAR_MIN && snap.virtualGear <= VIRTUAL_GEAR_MAX) {
      setVirtualGear(snap.virtualGear);
    }
    setPowerMatchEnabled(Boolean(snap.powerMatchEnabled));
    setShowStopPrompt(false);
    setShowExtendPrompt(false);
    dismissIntervalSummary();
    suppressNextIntervalSummaryRef.current = true;
    setIntervalsUploadStatus(null);
    setIntervalsUploadError(null);
    setStravaUploadStatus(null);
    setStravaUploadError(null);
    setStravaActivityUrl(null);
    setSaveStatus(null);
    setIsPlaying(false);
    setIsAutoPaused(false);

    const pwrArray = restoredHistory.map((h) => h.power);
    if (pwrArray.length > 0) {
      setLiveMetrics(calculateCogganMetrics(pwrArray, profile?.ftp || 200));
    } else {
      setLiveMetrics({ np: 0, ifFactor: '0.00', tss: 0, workKj: 0 });
    }

    if (snap.sensors) {
      sessionSensorsRef.current = {
        trainer: snap.sensors.trainer || null,
        pm: snap.sensors.pm || null,
        hr: snap.sensors.hr || null,
        click: snap.sensors.click || null,
        obc: snap.sensors.obc || null
      };
    }

    if (recoveryRequest.mode === 'finish') {
      setAwaitingManualResume(false);
      setRecoveredSensors(null);
      handleFinishWorkout({
        workoutHistory: restoredHistory,
        elapsedTime: restoredElapsed,
        totalDuration: restoredTotalDur,
        workoutFromCalendar: snap.workoutFromCalendar || null,
        sessionStartTime: restoredStartIso
      });
    } else {
      setIsFinished(false);
      setSummaryStats(null);
      setAwaitingManualResume(true);
      setRecoveredSensors(snap.sensors || null);
      lastSavedElapsedRef.current = restoredElapsed;
      autosaveDirtyRef.current = false;
      notifiedParentPersistedRef.current = true;
      setLastAutosaveTime(snap.savedAt ? new Date(snap.savedAt) : new Date());
      requestPersistentStorageOnce();
      showHudToast(coreTr('Trening oporavljen!', 'Workout recovered!'), coreTr('Spoji senzore i klikni Nastavi', 'Reconnect sensors and click Resume'), 'amber');
    }

    if (onRecoveryConsumed) onRecoveryConsumed();
  }, [recoveryRequest]);

  // --- ZWIFT CLICK POVEZIVANJE AKCIJA (RES 24 brzine + ERG kontrola) ---
  const clickActionRef = useRef({
    controlMode,
    showStopPrompt,
    showExtendPrompt,
    isFinished,
    handleSkip,
    togglePlayPause,
    shiftVirtualGear,
    showHudToast
  });

  useEffect(() => {
    clickActionRef.current = {
      controlMode,
      showStopPrompt,
      showExtendPrompt,
      isFinished,
      handleSkip,
      togglePlayPause,
      shiftVirtualGear,
      showHudToast
    };
  }, [controlMode, showStopPrompt, showExtendPrompt, isFinished, handleSkip, togglePlayPause, shiftVirtualGear, showHudToast]);

  useEffect(() => {
    const controller = zwiftClickRef.current;
    if (!controller) return;

    const clearHoldTimers = () => {
      if (resHoldTimerRef.current) clearTimeout(resHoldTimerRef.current);
      if (resHoldIntervalRef.current) clearInterval(resHoldIntervalRef.current);
      if (ergHoldTimerRef.current) clearTimeout(ergHoldTimerRef.current);
      resHoldTimerRef.current = null;
      resHoldIntervalRef.current = null;
      ergHoldTimerRef.current = null;
    };

    controller.onStateChange = (snap) => {
      setZwiftClickState(snap);
    };

    controller.onButtonDown = (dir) => {
      const ctx = clickActionRef.current;
      if (ctx.showStopPrompt || ctx.showExtendPrompt || ctx.isFinished) return;

      clearHoldTimers();

      if (ctx.controlMode === 'RES') {
        const delta = dir === 'up' ? 1 : -1;
        ctx.shiftVirtualGear(delta, 'Zwift Click');
        // Di2 / AXS Multi-Shift pri držanju tipke (>450ms, svake 220ms)
        resHoldTimerRef.current = setTimeout(() => {
          resHoldIntervalRef.current = setInterval(() => {
            clickActionRef.current.shiftVirtualGear(delta, 'Multi-Shift');
          }, 220);
        }, 450);
      } else {
        // ERG mod: dugi pritisak (850ms) = Preskoči interval (+) ili Play/Pause (-)
        ergLongPressFiredRef.current = false;
        ergHoldTimerRef.current = setTimeout(() => {
          ergLongPressFiredRef.current = true;
          const liveCtx = clickActionRef.current;
          if (dir === 'up') {
            playBeep(950, 0.12);
            setTimeout(() => playBeep(1280, 0.16), 130);
            liveCtx.handleSkip();
            liveCtx.showHudToast(coreTr('Sljedeći interval', 'Next interval'), coreTr('Zwift Click (dugi +)', 'Zwift Click (long +)'), 'emerald');
          } else {
            playBeep(720, 0.18);
            if (awaitingManualResumeRef.current) {
              liveCtx.togglePlayPause();
            } else {
              setIsPlaying(prev => {
                const next = !prev;
                liveCtx.showHudToast(
                  next ? coreTr('Trening pokrenut', 'Workout started') : coreTr('Trening pauziran', 'Workout paused'),
                  coreTr('Zwift Click (dugi -)', 'Zwift Click (long -)'),
                  next ? 'emerald' : 'amber'
                );
                return next;
              });
            }
          }
        }, 850);
      }
    };

    controller.onButtonUp = (dir) => {
      const ctx = clickActionRef.current;
      const wasLongPress = ergLongPressFiredRef.current;
      clearHoldTimers();

      if (ctx.showStopPrompt || ctx.showExtendPrompt || ctx.isFinished) return;

      if (ctx.controlMode === 'ERG' && !wasLongPress) {
        if (dir === 'up') {
          playShiftSound('up');
          setErgIntensity(prev => {
            const next = prev + 2;
            ctx.showHudToast(coreTr(`ERG Intenzitet: ${next}%`, `ERG Intensity: ${next}%`), 'Zwift Click (+2%)', 'cyan');
            return next;
          });
        } else {
          playShiftSound('down');
          setErgIntensity(prev => {
            const next = Math.max(50, prev - 2);
            ctx.showHudToast(coreTr(`ERG Intenzitet: ${next}%`, `ERG Intensity: ${next}%`), 'Zwift Click (-2%)', 'cyan');
            return next;
          });
        }
      }
    };

    return () => {
      clearHoldTimers();
    };
  }, []);

  const [isBrowserFs, setIsBrowserFs] = useState(() => isBrowserFullscreenActive());
  const [isCockpitMode, setIsCockpitMode] = useState(false);
  const isFullscreen = isBrowserFs || isCockpitMode;

  const miniHudProps = {
    isPlaying,
    isAutoPaused,
    isFinished,
    summaryStats,
    displayPower,
    displayHR,
    displayCadence,
    isHrConnected,
    isPmConnected,
    isPowerConnected,
    controlMode,
    ergIntensity,
    virtualGear,
    resistanceLevel,
    simulatedGrade,
    resPhysicsMode,
    currentStep,
    currentStepIndex,
    workoutRecipe,
    stepName: displayStepName(currentStep?.name),
    stepRemaining,
    elapsedTime,
    totalDuration,
    progressPercent,
    isStepRange,
    minTargetWatts,
    maxTargetWatts,
    activeTargetPower,
    nextStepWattsLabel,
    shiftToast,
    showHudToast,
    ftp: Number(profile?.ftp) || 200,
    onTogglePlayPause: togglePlayPause,
    onPreviousInterval: handlePreviousInterval,
    onSkip: handleSkip,
    onExtend: handleExtend,
    onToggleMode: toggleMode,
    onIncreaseErg: () => {
      playShiftSound('up');
      increaseErg();
    },
    onDecreaseErg: () => {
      playShiftSound('down');
      decreaseErg();
    },
    onIncreaseRes: increaseRes,
    onDecreaseRes: decreaseRes
  };

  const miniHud = useTrainerMiniHud(miniHudProps);

  useEffect(() => {
    closeMiniHudRef.current = miniHud.closeMiniHud;
  }, [miniHud.closeMiniHud]);

  // --- OPENBIKECONTROL POVEZIVANJE AKCIJA ---
  const obcActionRef = useRef({
    controlMode,
    showStopPrompt,
    showExtendPrompt,
    isFinished,
    handleSkip,
    handlePreviousInterval,
    togglePlayPause,
    shiftVirtualGear,
    setVirtualGearDirect,
    showHudToast,
    toggleMiniHud: miniHud.toggleMiniHud
  });

  useEffect(() => {
    obcActionRef.current = {
      controlMode,
      showStopPrompt,
      showExtendPrompt,
      isFinished,
      handleSkip,
      handlePreviousInterval,
      togglePlayPause,
      shiftVirtualGear,
      setVirtualGearDirect,
      showHudToast,
      toggleMiniHud: miniHud.toggleMiniHud
    };
  }, [controlMode, showStopPrompt, showExtendPrompt, isFinished, handleSkip, handlePreviousInterval, togglePlayPause, shiftVirtualGear, setVirtualGearDirect, showHudToast, miniHud.toggleMiniHud]);

  useEffect(() => {
    const controller = obcRef.current;
    if (!controller) return;

    const clearObcHoldTimers = () => {
      if (obcHoldTimerRef.current) clearTimeout(obcHoldTimerRef.current);
      if (obcHoldIntervalRef.current) clearInterval(obcHoldIntervalRef.current);
      obcHoldTimerRef.current = null;
      obcHoldIntervalRef.current = null;
    };

    const adjustErgBias = (deltaDir) => {
      const ctx = obcActionRef.current;
      const step = deltaDir > 0 ? 2 : -2;
      playShiftSound(deltaDir > 0 ? 'up' : 'down');
      setErgIntensity(prev => {
        const next = Math.max(50, prev + step);
        ctx.showHudToast(
          coreTr(`ERG Intenzitet: ${next}%`, `ERG Intensity: ${next}%`),
          `OBC (${step > 0 ? '+2%' : '-2%'})`,
          'cyan'
        );
        return next;
      });
    };

    controller.onStateChange = (snap) => {
      setObcState(snap);
    };

    controller.onButtonDown = (buttonId, state) => {
      const ctx = obcActionRef.current;
      if (ctx.showStopPrompt || ctx.showExtendPrompt || ctx.isFinished) return;

      clearObcHoldTimers();

      if (buttonId === OBC_BUTTON.SHIFT_UP || buttonId === OBC_BUTTON.SHIFT_DOWN) {
        const delta = buttonId === OBC_BUTTON.SHIFT_UP ? 1 : -1;
        if (ctx.controlMode === 'RES') {
          ctx.shiftVirtualGear(delta, 'OBC');
          controller.sendHaptic(OBC_HAPTIC_PATTERN.SHORT, 2, 0x55);
          obcHoldTimerRef.current = setTimeout(() => {
            obcHoldIntervalRef.current = setInterval(() => {
              obcActionRef.current.shiftVirtualGear(delta, 'OBC Multi-Shift');
              controller.sendHaptic(OBC_HAPTIC_PATTERN.SHORT, 2, 0x45);
            }, 220);
          }, 450);
        } else {
          adjustErgBias(delta);
          controller.sendHaptic(OBC_HAPTIC_PATTERN.SHORT, 2, 0x55);
          obcHoldTimerRef.current = setTimeout(() => {
            obcHoldIntervalRef.current = setInterval(() => {
              adjustErgBias(delta);
            }, 250);
          }, 450);
        }
        return;
      }

      if (buttonId === OBC_BUTTON.GEAR_SET) {
        if (state >= 1) {
          ctx.setVirtualGearDirect(state, 'OBC');
          controller.sendHaptic(OBC_HAPTIC_PATTERN.SHORT, 2, 0x55);
        }
        return;
      }

      if (buttonId === OBC_BUTTON.DIFFICULTY_UP || buttonId === OBC_BUTTON.DIFFICULTY_DOWN) {
        const delta = buttonId === OBC_BUTTON.DIFFICULTY_UP ? 1 : -1;
        if (ctx.controlMode === 'ERG') {
          adjustErgBias(delta);
          controller.sendHaptic(OBC_HAPTIC_PATTERN.SHORT, 2, 0x55);
          obcHoldTimerRef.current = setTimeout(() => {
            obcHoldIntervalRef.current = setInterval(() => {
              adjustErgBias(delta);
            }, 250);
          }, 450);
        } else {
          ctx.shiftVirtualGear(delta, 'OBC');
          controller.sendHaptic(OBC_HAPTIC_PATTERN.SHORT, 2, 0x55);
          obcHoldTimerRef.current = setTimeout(() => {
            obcHoldIntervalRef.current = setInterval(() => {
              obcActionRef.current.shiftVirtualGear(delta, 'OBC Multi-Shift');
              controller.sendHaptic(OBC_HAPTIC_PATTERN.SHORT, 2, 0x45);
            }, 220);
          }, 450);
        }
        return;
      }

      if (buttonId === OBC_BUTTON.SKIP_INTERVAL) {
        playBeep(950, 0.12);
        setTimeout(() => playBeep(1280, 0.16), 130);
        ctx.handleSkip();
        ctx.showHudToast(coreTr('Sljedeći interval', 'Next interval'), 'OpenBikeControl', 'emerald');
        controller.sendHaptic(OBC_HAPTIC_PATTERN.SUCCESS, 5, 0x80);
        return;
      }

      if (buttonId === OBC_BUTTON.PREV_INTERVAL) {
        playBeep(760, 0.12);
        ctx.handlePreviousInterval();
        ctx.showHudToast(coreTr('Prethodni interval', 'Previous interval'), 'OpenBikeControl', 'emerald');
        controller.sendHaptic(OBC_HAPTIC_PATTERN.SHORT, 4, 0x70);
        return;
      }

      if (buttonId === OBC_BUTTON.PAUSE) {
        setIsPlaying(prev => {
          if (!prev) return prev;
          playBeep(720, 0.18);
          ctx.showHudToast(coreTr('Trening pauziran', 'Workout paused'), 'OpenBikeControl', 'amber');
          controller.sendHaptic(OBC_HAPTIC_PATTERN.SHORT, 4, 0x70);
          return false;
        });
        return;
      }

      if (buttonId === OBC_BUTTON.RESUME) {
        if (awaitingManualResumeRef.current) {
          ctx.togglePlayPause();
          controller.sendHaptic(OBC_HAPTIC_PATTERN.SUCCESS, 5, 0x80);
        } else {
          setIsPlaying(prev => {
            if (prev) return prev;
            playBeep(920, 0.15);
            ctx.showHudToast(coreTr('Trening nastavljen', 'Workout resumed'), 'OpenBikeControl', 'emerald');
            controller.sendHaptic(OBC_HAPTIC_PATTERN.SUCCESS, 5, 0x80);
            return true;
          });
        }
        return;
      }

      if (buttonId === OBC_BUTTON.CHANGE_MODE) {
        setControlMode(prev => {
          const next = prev === 'ERG' ? 'RES' : 'ERG';
          playBeep(880, 0.1);
          ctx.showHudToast(coreTr(`Mod: ${next}`, `Mode: ${next}`), 'OpenBikeControl', 'cyan');
          return next;
        });
        controller.sendHaptic(OBC_HAPTIC_PATTERN.DOUBLE, 4, 0x75);
        return;
      }

      if (buttonId === OBC_BUTTON.HUD_TOGGLE) {
        ctx.toggleMiniHud();
        controller.sendHaptic(OBC_HAPTIC_PATTERN.SHORT, 2, 0x50);
      }
    };

    controller.onAnalogChange = (buttonId, state) => {
      const ctx = obcActionRef.current;
      if (ctx.showStopPrompt || ctx.showExtendPrompt || ctx.isFinished) return;
      if (buttonId === OBC_BUTTON.GEAR_SET && state >= 1) {
        ctx.setVirtualGearDirect(state, 'OBC');
        controller.sendHaptic(OBC_HAPTIC_PATTERN.SHORT, 2, 0x55);
      }
    };

    controller.onButtonUp = () => {
      clearObcHoldTimers();
    };

    return () => {
      clearObcHoldTimers();
    };
  }, []);

  useEffect(() => {
    if (onFullscreenChange) onFullscreenChange(isFullscreen || miniHud.isDesktopMiniHud);
  }, [isFullscreen, miniHud.isDesktopMiniHud, onFullscreenChange]);

  useEffect(() => {
    const onFsChange = () => {
      const active = isBrowserFullscreenActive();
      setIsBrowserFs(active);
      if (!active && !exitingFsForBleRef.current) {
        setIsCockpitMode(false);
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('webkitfullscreenchange', onFsChange);
    };
  }, []);

  const enterBrowserFullscreen = useCallback(async () => {
    setIsCockpitMode(true);
    try {
      const root = document.documentElement;
      if (!isBrowserFullscreenActive()) {
        if (root.requestFullscreen) {
          await root.requestFullscreen();
        } else if (root.webkitRequestFullscreen) {
          await root.webkitRequestFullscreen();
        }
      }
    } catch (err) {
      console.warn('[Fullscreen] Browser fullscreen odbijen, aktivan Cockpit fokus prikaz:', err);
      showHudToast(coreTr('Cockpit fokus aktivan', 'Cockpit focus active'), coreTr('Za skrivanje trake preglednika pritisni F11', 'Press F11 to hide the browser bar'), 'amber');
    }
  }, [showHudToast]);

  const exitAllFullscreen = useCallback(async () => {
    exitingFsForBleRef.current = false;
    setIsCockpitMode(false);
    try {
      if (isBrowserFullscreenActive()) {
        if (document.exitFullscreen) {
          await document.exitFullscreen();
        } else if (document.webkitExitFullscreen) {
          await document.webkitExitFullscreen();
        }
      }
    } catch (err) {
      console.warn('[Fullscreen] Greška pri izlasku iz punog zaslona:', err);
    }
  }, []);

  const toggleFullscreen = useCallback(() => {
    if (isBrowserFullscreenActive() || isCockpitMode) {
      exitAllFullscreen();
    } else {
      enterBrowserFullscreen();
    }
  }, [isCockpitMode, enterBrowserFullscreen, exitAllFullscreen]);

  const returnToFullscreenFromModal = () => {
    setFullscreenBleModal(null);
    setBleErrorBanner(null);
    enterBrowserFullscreen();
  };

  const closeFullscreenBleModal = () => {
    setFullscreenBleModal(null);
    setIsCockpitMode(false);
  };

  useEffect(() => {
    const handleKeyDown = (e) => {
      // Allow default behavior inside text inputs or textareas
      if (['INPUT', 'TEXTAREA'].includes(e.target.tagName) || e.target.isContentEditable) {
        return;
      }

      if (desktopBlePicker.open) {
        if (e.code === 'Escape') {
          e.preventDefault();
          window.ergvibeDesktop?.cancelBleSelect?.();
          setDesktopBlePicker({ open: false, role: null, devices: [], selectingId: null });
        }
        return;
      }

      if (fullscreenBleModal) {
        if (e.code === 'Escape') {
          e.preventDefault();
          setFullscreenBleModal(null);
          setIsCockpitMode(false);
        }
        return;
      }

      if (showBleLogModal) {
        if (e.code === 'Escape') {
          e.preventDefault();
          setShowBleLogModal(false);
        }
        return;
      }

      if (e.code === 'Escape' && miniHud.isDesktopMiniHud) {
        e.preventDefault();
        miniHud.closeMiniHud();
        return;
      }

      if (e.code === 'KeyF' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        toggleFullscreen();
        return;
      }

      if (e.code === 'KeyP' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        miniHud.toggleMiniHud();
        return;
      }

      if (showStopPrompt || showExtendPrompt || isFinished) return;

      if (e.code === 'Space') {
        e.preventDefault();
        togglePlayPause();
      } else if (e.code === 'ArrowUp' || e.code === 'Equal' || e.code === 'NumpadAdd') {
        e.preventDefault();
        if (controlMode === 'ERG') {
          playShiftSound('up');
          setErgIntensity(p => p + 2);
        } else {
          shiftVirtualGear(1, coreTr('Tipkovnica', 'Keyboard'));
        }
      } else if (e.code === 'ArrowDown' || e.code === 'Minus' || e.code === 'NumpadSubtract') {
        e.preventDefault();
        if (controlMode === 'ERG') {
          playShiftSound('down');
          setErgIntensity(p => Math.max(50, p - 2));
        } else {
          shiftVirtualGear(-1, coreTr('Tipkovnica', 'Keyboard'));
        }
      } else if (e.code === 'KeyM') {
        e.preventDefault();
        setControlMode(prev => prev === 'ERG' ? 'RES' : 'ERG');
      } else if (e.code === 'KeyS') {
        e.preventDefault();
        handleSkip();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [desktopBlePicker.open, fullscreenBleModal, showBleLogModal, showStopPrompt, showExtendPrompt, isFinished, controlMode, handleSkip, togglePlayPause, shiftVirtualGear, toggleFullscreen, miniHud.toggleMiniHud, miniHud.isDesktopMiniHud, miniHud.closeMiniHud]);

  const hasRecentBleError = useMemo(() => {
    const cutoff = Date.now() - 30 * 60 * 1000;
    return bleLogs.some(l => l.level === 'error' && new Date(l.ts).getTime() >= cutoff);
  }, [bleLogs]);

  const handleCopyBleLogs = async () => {
    try {
      await navigator.clipboard.writeText(formatBleLogsAsText(bleLogs));
      setBleLogCopied(true);
      setTimeout(() => setBleLogCopied(false), 2000);
    } catch {
      showHudToast(coreTr('Kopiranje nije uspjelo', 'Copy failed'), coreTr('Označi tekst ručno', 'Select text manually'), 'amber');
    }
  };

  const openBleDiagnosticModal = () => {
    if (isBrowserFullscreenActive()) {
      try {
        if (document.exitFullscreen) document.exitFullscreen().catch(() => {});
        else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
      } catch {
        // ignore
      }
    }
    setShowBleLogModal(true);
  };

  const sensorMetaMap = {
    trainer: { label: tr('FTMS Trenažer', 'FTMS Trainer'), connected: isPowerConnected, detail: localizeSensorName(trainerDeviceName) || tr('Trenažer', 'Trainer') },
    pm: { label: 'PowerMeter', connected: isPmConnected, detail: pmDeviceName || 'PowerMeter' },
    hr: { label: tr('Pulsmetar', 'HR Monitor'), connected: isHrConnected, detail: hrDeviceName || tr('Pulsmetar', 'HR Monitor') },
    click: { label: 'Zwift Click', connected: zwiftClickState.connected, detail: zwiftClickState.deviceName || 'Zwift Click' },
    obc: { label: 'OpenBikeControl', connected: obcState.connected, detail: obcState.deviceName || 'OpenBikeControl' }
  };

  const autoBleRoleLabel = (r) => (
    r === 'trainer' ? tr('Trenažer', 'Trainer')
      : r === 'pm' ? 'PowerMeter'
      : r === 'hr' ? tr('Pulsmetar', 'HR')
      : r === 'click' ? 'Zwift Click'
      : 'OBC'
  );
  const autoBleKnownRoles = BLE_SENSOR_ROLES.filter((r) => Boolean(knownBleDevices[r]));
  const autoBleConnectedCount = autoBleKnownRoles.filter((r) => Boolean(sensorMetaMap[r]?.connected)).length;
  const autoBleAllConnected = autoBleKnownRoles.length > 0 && autoBleConnectedCount === autoBleKnownRoles.length;
  const hasAnyConnectedSensor = isPowerConnected || isPmConnected || isHrConnected || zwiftClickState.connected || obcState.connected;
  const showPreRideAutoBleBanner = (
    elapsedTime === 0 &&
    !isPlaying &&
    !isFinished &&
    !awaitingManualResume &&
    !dismissedPreRideAutoBle &&
    (
      (autoBleKnownRoles.length > 0 && !autoBleAllConnected) ||
      (autoBleKnownRoles.length === 0 && !hasAnyConnectedSensor)
    )
  );
  const handleAutoBlePrimaryClick = () => {
    if (autoBleStatus.active) {
      stopAutoBleScan('user_stop');
    } else if (autoBleKnownRoles.length === 0 || autoBleAllConnected) {
      openBleDiagnosticModal();
    } else {
      if (!autoBleEnabled) {
        skipNextAutoBleEffectRef.current = true;
        setAutoBleEnabled(setBleAutoConnectEnabled(true));
      }
      startAutoBleScan({ clearManualSkips: true, userInitiated: true });
    }
  };
  const handleEnableAutoBleSetup = () => {
    if (!autoBleEnabled) {
      setAutoBleEnabled(setBleAutoConnectEnabled(true));
    }
    if (!isDesktopApp) {
      openBleDiagnosticModal();
    }
  };

  if (bleControllerRef) {
    bleControllerRef.current = {
      connectTrainer,
      connectPowerMeter,
      connectPowerMeterAll: () => connectPowerMeterDirect(true),
      connectHR,
      connectHRAll: () => connectHRDirect(true),
      connectZwiftClick,
      connectObc,
      connectObcAll: () => connectObcDirect(true),
      triggerAutoBle: handleAutoBlePrimaryClick,
      enableAutoBleSetup: handleEnableAutoBleSetup,
      stopAutoBle: () => stopAutoBleScan('user_stop'),
      toggleAutoBleEnabled,
      forgetKnownDevice: handleForgetKnownDevice,
      clearKnownDevices: handleClearKnownDevices,
      togglePowerMatch: () => { setPowerMatchEnabled(prev => !prev); pidController.reset(); },
      togglePmDoublePower,
      toggleAutoPause,
      toggleResPhysicsMode,
      toggleClickSwap: () => zwiftClickRef.current?.toggleSwapButtons(),
      toggleObcHaptics: () => obcRef.current?.toggleHaptics(),
      toggleObcSwap: () => obcRef.current?.toggleSwapShiftButtons(),
      openBleDiagnosticModal,
      dismissBleError: () => setBleErrorBanner(null),
      testBeep: () => playBeep(880, 0.16, true),
    };
  }

  const livePowerForSettings = isSettingsDevicesActive ? displayPower : 0;
  const liveHrForSettings = isSettingsDevicesActive ? displayHR : 0;
  const liveCadenceForSettings = isSettingsDevicesActive ? displayCadence : 0;
  const localizedTrainerName = localizeSensorName(trainerDeviceName);
  const bleConnectedCount =
    (isPowerConnected ? 1 : 0) +
    (isPmConnected ? 1 : 0) +
    (isHrConnected ? 1 : 0) +
    (zwiftClickState.connected ? 1 : 0) +
    (obcState.connected ? 1 : 0);

  useEffect(() => {
    if (typeof onBleStatusChange !== 'function') return;
    onBleStatusChange({
      isPowerConnected,
      trainerDeviceName: localizedTrainerName,
      ftmsStatus,
      isPmConnected,
      pmDeviceName,
      pmBatteryLevel,
      powerMatchEnabled,
      pmDoublePower,
      halfPowerDetected,
      isHrConnected,
      hrDeviceName,
      hrBatteryLevel,
      isHrReconnecting,
      zwiftClickState,
      obcState,
      bleConnectingType,
      bleErrorBanner,
      autoBleEnabled,
      autoBleStatus,
      knownBleDevices,
      autoBleCaps,
      browserBleFlagUrl,
      isDesktopApp,
      autoPauseEnabled,
      resPhysicsMode,
      hasRecentBleError,
      bleLogCount: bleLogs.length,
      connectedCount: bleConnectedCount,
      livePower: livePowerForSettings,
      liveHr: liveHrForSettings,
      liveCadence: liveCadenceForSettings,
    });
  }, [
    onBleStatusChange,
    isPowerConnected,
    localizedTrainerName,
    ftmsStatus,
    isPmConnected,
    pmDeviceName,
    pmBatteryLevel,
    powerMatchEnabled,
    pmDoublePower,
    halfPowerDetected,
    isHrConnected,
    hrDeviceName,
    hrBatteryLevel,
    isHrReconnecting,
    zwiftClickState,
    obcState,
    bleConnectingType,
    bleErrorBanner,
    autoBleEnabled,
    autoBleStatus,
    knownBleDevices,
    autoBleCaps,
    browserBleFlagUrl,
    isDesktopApp,
    autoPauseEnabled,
    resPhysicsMode,
    hasRecentBleError,
    bleLogs.length,
    bleConnectedCount,
    livePowerForSettings,
    liveHrForSettings,
    liveCadenceForSettings,
  ]);

  return (
    <div className="w-full max-w-[1800px] mx-auto flex flex-col flex-1 md:h-full gap-1.5 md:gap-2 xl:gap-2.5 short:gap-1.5 vshort:gap-1 animate-in fade-in relative px-1 md:px-2 min-h-0">

      {/* MODAL ZA SIGURNO BLUETOOTH UPARIVANJE IZ PUNOG ZASLONA (izbjegava Chromium ChooserBubbleUi bug) */}
      {fullscreenBleModal && (
        <div className="fixed inset-0 z-[110] bg-black/85 backdrop-blur-sm flex items-center justify-center p-3 md:p-6 animate-in fade-in duration-150">
          <div className="carbon-panel border-volt-400/40 rounded-2xl p-5 md:p-6 max-w-md w-full shadow-2xl flex flex-col gap-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2.5 rounded-xl bg-volt-400/15 border border-volt-400/35 text-volt-400 shrink-0">
                  <Bluetooth className="w-5 h-5" />
                </div>
                <div>
                  <div className="font-mono text-[10px] font-bold uppercase tracking-[0.2em] text-volt-400">
                    {tr('BLUETOOTH UPARIVANJE', 'BLUETOOTH PAIRING')}
                  </div>
                  <h3 className="font-display font-bold text-lg md:text-xl uppercase tracking-wide text-zinc-100">
                    {sensorMetaMap[fullscreenBleModal.target]?.label || tr('Senzor', 'Sensor')}
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={closeFullscreenBleModal}
                className="p-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-400 hover:text-zinc-100 border border-zinc-800"
                title={tr('Zatvori', 'Close')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs md:text-sm text-zinc-400 leading-relaxed">
              {tr(
                'Chrome i Edge sigurnosno ne dopuštaju otvaranje Bluetooth popisa dok je skrivena traka preglednika. Spoji željene senzore ispod i vrati se u ',
                'For security reasons, Chrome and Edge block the Bluetooth picker while the browser bar is hidden. Connect your sensors below and return to '
              )}
              <strong className="text-zinc-200">{tr('TV Puni zaslon', 'TV Fullscreen')}</strong>
              {tr(' jednim klikom.', ' with one click.')}
            </p>

            {bleErrorBanner && (
              <div className="bg-rose-950/60 border border-rose-500/40 text-rose-200 rounded-xl px-3 py-2 text-xs font-medium flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <span>{bleErrorBanner}</span>
              </div>
            )}

            {/* Brzi odabir svih 5 senzora na jednom mjestu prije povratka u Fullscreen */}
            <div className="grid grid-cols-2 gap-2">
              {(['trainer', 'pm', 'hr', 'click', 'obc']).map((sKey) => {
                const info = sensorMetaMap[sKey];
                const isBusy = bleConnectingType === sKey;
                const isSelected = fullscreenBleModal.target === sKey;
                return (
                  <button
                    key={sKey}
                    type="button"
                    disabled={fsSettling || Boolean(bleConnectingType)}
                    onClick={() => {
                      if (!info.connected) {
                        triggerDirectBleByKey(sKey);
                      }
                      setFullscreenBleModal(prev => (prev ? { ...prev, target: sKey } : null));
                    }}
                    className={`flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border text-xs font-bold transition-all text-left disabled:opacity-50 ${
                      info.connected
                        ? 'bg-emerald-500/12 text-emerald-300 border-emerald-500/35'
                        : isSelected
                        ? 'bg-volt-400/15 text-volt-300 border-volt-400/50 hover:bg-volt-400/25'
                        : 'bg-zinc-950 hover:bg-zinc-900 text-zinc-200 border-zinc-800 hover:border-zinc-700'
                    }`}
                  >
                    <span className="truncate">{info.connected ? info.detail : info.label}</span>
                    {isBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-volt-400 shrink-0" />
                    ) : info.connected ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    ) : (
                      <span className="font-mono text-[10px] uppercase text-volt-400 shrink-0">{tr('Traži', 'Scan')}</span>
                    )}
                  </button>
                );
              })}
            </div>

            {fullscreenBleModal.target === 'pm' && !isPmConnected && (
              <div className="flex flex-wrap items-center justify-between gap-2 bg-violet-950/30 border border-violet-500/30 rounded-xl px-3 py-2">
                <span className="text-[11px] text-zinc-300">
                  {tr('Assioma se ne prikazuje na popisu?', 'Assioma not showing in the list?')}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={fsSettling || Boolean(bleConnectingType)}
                    onClick={() => triggerDirectBleByKey('pm_all')}
                    className="px-2.5 py-1 rounded-lg bg-violet-500/20 hover:bg-violet-500/30 text-violet-200 border border-violet-400/40 font-mono text-[10px] font-bold uppercase tracking-wider transition-colors"
                  >
                    {tr('Svi BLE uređaji (Assioma)', 'All BLE Devices (Assioma)')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFullscreenBleModal(null);
                      setShowBleLogModal(true);
                    }}
                    className="px-2 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-300 border border-zinc-700 font-mono text-[10px] font-bold uppercase tracking-wider transition-colors"
                  >
                    BLE Log
                  </button>
                </div>
              </div>
            )}

            {fullscreenBleModal.target === 'hr' && !isHrConnected && (
              <div className="flex flex-wrap items-center justify-between gap-2 bg-rose-950/30 border border-rose-500/30 rounded-xl px-3 py-2">
                <span className="text-[11px] text-zinc-300">
                  {tr('Pulsmetar se ne prikazuje na popisu?', 'HR monitor not showing in the list?')}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={fsSettling || Boolean(bleConnectingType)}
                    onClick={() => triggerDirectBleByKey('hr_all')}
                    className="px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 border border-rose-400/40 font-mono text-[10px] font-bold uppercase tracking-wider transition-colors"
                  >
                    {tr('Svi BLE uređaji (Pulsmetar)', 'All BLE Devices (HR)')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFullscreenBleModal(null);
                      setShowBleLogModal(true);
                    }}
                    className="px-2 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-300 border border-zinc-700 font-mono text-[10px] font-bold uppercase tracking-wider transition-colors"
                  >
                    BLE Log
                  </button>
                </div>
              </div>
            )}

            {fullscreenBleModal.target === 'obc' && !obcState.connected && (
              <div className="flex flex-wrap items-center justify-between gap-2 bg-teal-950/30 border border-teal-500/30 rounded-xl px-3 py-2">
                <span className="text-[11px] text-zinc-300">
                  {tr('OBC kontroler nije na popisu?', 'OBC controller not showing?')}
                </span>
                <button
                  type="button"
                  disabled={fsSettling || Boolean(bleConnectingType)}
                  onClick={() => triggerDirectBleByKey('obc_all')}
                  className="px-2.5 py-1 rounded-lg bg-teal-500/20 hover:bg-teal-500/30 text-teal-200 border border-teal-400/40 font-mono text-[10px] font-bold uppercase tracking-wider transition-colors"
                >
                  {tr('Svi BLE uređaji (OBC)', 'All BLE Devices (OBC)')}
                </button>
              </div>
            )}

            <div className="flex flex-col sm:flex-row gap-2 pt-1">
              {!sensorMetaMap[fullscreenBleModal.target]?.connected ? (
                <button
                  type="button"
                  autoFocus
                  disabled={fsSettling || Boolean(bleConnectingType)}
                  onClick={() => triggerDirectBleByKey(fullscreenBleModal.target)}
                  className="flex-1 flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-volt-400 hover:bg-volt-300 disabled:opacity-60 text-zinc-950 font-display font-bold uppercase tracking-wider text-sm transition-all shadow-volt-glow"
                >
                  {fsSettling || bleConnectingType ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>{fsSettling ? tr('Priprema...', 'Preparing...') : tr('Spajanje...', 'Connecting...')}</span>
                    </>
                  ) : (
                    <>
                      <Bluetooth className="w-4 h-4" />
                      <span>
                        {tr('Otvori Bluetooth popis ({sensor})', 'Open Bluetooth list ({sensor})', {
                          sensor: sensorMetaMap[fullscreenBleModal.target]?.label
                        })}
                      </span>
                    </>
                  )}
                </button>
              ) : (
                <button
                  type="button"
                  autoFocus
                  onClick={returnToFullscreenFromModal}
                  className="flex-1 flex items-center justify-center gap-2 py-3 px-4 rounded-xl bg-volt-400 hover:bg-volt-300 text-zinc-950 font-display font-bold uppercase tracking-wider text-sm transition-all shadow-volt-glow"
                >
                  <Maximize2 className="w-4 h-4" />
                  <span>{tr('Vrati u TV Puni zaslon', 'Return to TV Fullscreen')}</span>
                </button>
              )}

              {!sensorMetaMap[fullscreenBleModal.target]?.connected && (
                <button
                  type="button"
                  onClick={returnToFullscreenFromModal}
                  className="py-3 px-3.5 rounded-xl bg-zinc-950 hover:bg-zinc-900 text-zinc-300 border border-zinc-800 font-mono text-xs font-bold uppercase tracking-wider transition-colors shrink-0"
                >
                  {tr('Natrag u Fullscreen', 'Back to Fullscreen')}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* MODAL: ERGVIBE DESKTOP BLE SKENER (z-[130], radi i iz Postavki i unutar TV Fullscreena!) */}
      {isDesktopApp && desktopBlePicker.open && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-[130] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-150">
          <div className="carbon-panel border-sky-400/45 rounded-2xl p-5 max-w-md w-full shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-xl bg-sky-500/15 border border-sky-400/35 text-sky-300 shrink-0">
                  <Bluetooth className="w-5 h-5" />
                </div>
                <div>
                  <div className="font-mono text-[10px] font-bold uppercase tracking-[0.2em] text-sky-300">
                    ERGVIBE DESKTOP // BLUETOOTH
                  </div>
                  <h3 className="font-display font-bold text-lg uppercase tracking-wide text-zinc-100">
                    {desktopBlePicker.role === 'trainer' ? tr('Odaberi FTMS Trenažer', 'Select FTMS Trainer')
                      : desktopBlePicker.role === 'pm' ? tr('Odaberi PowerMeter', 'Select PowerMeter')
                      : desktopBlePicker.role === 'hr' ? tr('Odaberi Pulsmetar', 'Select HR Monitor')
                      : desktopBlePicker.role === 'click' ? tr('Odaberi Zwift Click', 'Select Zwift Click')
                      : desktopBlePicker.role === 'obc' ? tr('Odaberi OpenBikeControl', 'Select OpenBikeControl')
                      : tr('Odaberi BLE uređaj', 'Select BLE Device')}
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  window.ergvibeDesktop?.cancelBleSelect?.();
                  setDesktopBlePicker({ open: false, role: null, devices: [], selectingId: null });
                }}
                className="p-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-400 hover:text-zinc-100 border border-zinc-800"
                title={tr('Odustani (Esc)', 'Cancel (Esc)')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-2 text-xs text-zinc-400 font-mono bg-zinc-950/90 border border-zinc-800 rounded-xl px-3 py-2">
              <Loader2 className="w-3.5 h-3.5 text-sky-400 animate-spin shrink-0" />
              <span>
                {desktopBlePicker.devices.length === 0
                  ? tr('Skeniram uređaje u blizini... Zavrti pedale ili probudi senzor.', 'Scanning nearby devices... Spin pedals or wake sensor.')
                  : tr('Pronađeno uređaja: {count} — klikni za spajanje', 'Devices found: {count} — click to connect', { count: desktopBlePicker.devices.length })}
              </span>
            </div>

            <div className="max-h-64 overflow-y-auto space-y-2 pr-0.5">
              {desktopBlePicker.devices.length === 0 ? (
                <div className="py-8 text-center text-xs text-zinc-500 font-mono border border-dashed border-zinc-800 rounded-xl">
                  {tr('Čekam Bluetooth signal...', 'Waiting for Bluetooth signal...')}
                </div>
              ) : (
                desktopBlePicker.devices.map((dev) => {
                  const isPicking = desktopBlePicker.selectingId === dev.deviceId;
                  return (
                    <button
                      key={dev.deviceId}
                      type="button"
                      disabled={Boolean(desktopBlePicker.selectingId)}
                      onClick={() => {
                        desktopSelectedBleRef.current = {
                          role: desktopBlePicker.role || bleConnectingRef.current,
                          address: dev.deviceId,
                          name: dev.deviceName || ''
                        };
                        setDesktopBlePicker((prev) => ({ ...prev, selectingId: dev.deviceId }));
                        window.ergvibeDesktop?.selectBleDevice?.(dev.deviceId);
                      }}
                      className="w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-zinc-950 hover:bg-sky-500/15 border border-zinc-800 hover:border-sky-400/50 text-left transition-all disabled:opacity-60"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-zinc-100 truncate">
                          {dev.deviceName || tr('Nepoznati BLE uređaj', 'Unknown BLE device')}
                        </div>
                        <div className="text-[10px] font-mono text-zinc-500 truncate">
                          ID: {dev.deviceId}
                        </div>
                      </div>
                      <span className="px-2.5 py-1 rounded-lg bg-sky-400 text-zinc-950 font-mono text-[11px] font-bold uppercase tracking-wider shrink-0">
                        {isPicking ? tr('Spajam...', 'Connecting...') : tr('Spoji', 'Connect')}
                      </span>
                    </button>
                  );
                })
              )}
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => {
                  window.ergvibeDesktop?.cancelBleSelect?.();
                  setDesktopBlePicker({ open: false, role: null, devices: [], selectingId: null });
                }}
                className="px-4 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-zinc-300 border border-zinc-700 font-mono text-xs font-bold uppercase tracking-wider transition-colors"
              >
                {tr('Odustani (Esc)', 'Cancel (Esc)')}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* MODAL: BLE DIJAGNOSTIKA, LOGOVI I FAVERO ASSIOMA FALLBACK */}
      {showBleLogModal && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-[120] bg-black/85 backdrop-blur-sm flex items-center justify-center p-3 md:p-6 animate-in fade-in duration-150">
          <div className="carbon-panel border-violet-400/40 rounded-2xl p-4 md:p-5 max-w-2xl w-full max-h-[90vh] overflow-y-auto shadow-2xl flex flex-col gap-3">
            <div className="flex items-start justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-violet-500/15 border border-violet-500/35 text-violet-300 shrink-0">
                  <FileText className="w-5 h-5" />
                </div>
                <div>
                  <div className="font-mono text-[10px] font-bold uppercase tracking-[0.2em] text-violet-300">
                    {tr('WEB BLUETOOTH CRNA KUTIJA', 'WEB BLUETOOTH BLACK BOX')}
                  </div>
                  <h3 className="font-display font-bold text-base md:text-lg uppercase tracking-wide text-zinc-100">
                    {tr('BLE Dijagnostika & Assioma Spajanje', 'BLE Diagnostics & Assioma Pairing')}
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowBleLogModal(false)}
                className="p-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-400 hover:text-zinc-100 border border-zinc-800"
                title={tr('Zatvori (Esc)', 'Close (Esc)')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Garaža Auto-BLE: opcionalno automatsko spajanje poznatih uređaja */}
            {(() => {
              const knownRoles = BLE_SENSOR_ROLES.filter((r) => Boolean(knownBleDevices[r]));
              const roleConnected = (r) => (
                r === 'trainer' ? isPowerConnected
                  : r === 'pm' ? isPmConnected
                  : r === 'hr' ? isHrConnected
                  : r === 'click' ? zwiftClickState.connected
                  : obcState.connected
              );
              const roleLabel = (r) => (
                r === 'trainer' ? tr('Trenažer', 'Trainer')
                  : r === 'pm' ? 'PowerMeter'
                  : r === 'hr' ? tr('Pulsmetar', 'HR')
                  : r === 'click' ? 'Zwift Click'
                  : 'OBC'
              );
              const showFlagHint = !isDesktopApp && autoBleEnabled && (
                autoBleStatus.flagNeeded ||
                !autoBleCaps.hasGetDevices ||
                !autoBleCaps.hasWatchAdvertisements ||
                autoBleStatus.reason === 'no_permitted_devices'
              );
              const inactiveReasonMessage = !autoBleStatus.active
                ? autoBleStatus.reason === 'no_permitted_devices'
                  ? tr(
                      'Preglednik je vratio 0 trajnih BLE dozvola — uključi flag ispod, restartaj preglednik i jednom ručno upari senzore.',
                      'Browser returned 0 persistent BLE permissions — enable the flag below, restart browser, and pair each sensor once manually.'
                    )
                  : autoBleStatus.reason === 'no_permitted_match'
                  ? tr(
                      'Dozvole preglednika ne odgovaraju spremljenim senzorima — spoji ih jednom ručno da se osvježe.',
                      'Browser permissions do not match remembered sensors — connect them once manually to refresh.'
                    )
                  : autoBleStatus.reason === 'unsupported_browser' || autoBleStatus.reason === 'get_devices_failed'
                  ? tr(
                      'Preglednik trenutno ne podržava getDevices() — uključi flag ispod i restartaj Chrome/Edge.',
                      'Browser currently does not expose getDevices() — enable the flag below and restart Chrome/Edge.'
                    )
                  : autoBleStatus.reason === 'timeout'
                  ? tr(
                      'Isteklo vrijeme čekanja — probudi senzore i klikni „Spoji poznate sada”.',
                      'Waiting window expired — wake sensors and click "Connect known now".'
                    )
                  : null
                : null;
              return (
                <div className="bg-zinc-950/90 border border-sky-500/30 rounded-xl p-3 space-y-2.5 shrink-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-sky-300 flex items-center gap-1.5">
                        <BluetoothConnected className="w-3.5 h-3.5" />
                        <span>{tr('Garaža Auto-BLE (poznati uređaji)', 'Garage Auto-BLE (known devices)')}</span>
                      </div>
                      <p className="text-[11px] text-zinc-400 mt-0.5">
                        {tr(
                          'Opcionalno: automatski spoji jednom uparene senzore čim se probude, bez Chrome izbornika.',
                          'Optional: automatically reconnect previously paired sensors when they wake up, without the Chrome picker.'
                        )}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={toggleAutoBleEnabled}
                      className={`px-3 py-1.5 rounded-lg font-mono text-xs font-bold uppercase tracking-wider border transition-all shrink-0 ${
                        autoBleEnabled
                          ? 'bg-sky-400 text-zinc-950 border-sky-300 shadow-[0_0_12px_rgba(56,189,248,0.28)]'
                          : 'bg-zinc-900 hover:bg-zinc-800 text-zinc-300 border-zinc-700'
                      }`}
                    >
                      {autoBleEnabled ? 'Auto-BLE ON' : 'Auto-BLE OFF'}
                    </button>
                  </div>

                  {knownRoles.length === 0 ? (
                    <div className="text-[11px] text-zinc-500 font-mono">
                      {tr(
                        'Još nema zapamćenih senzora — spoji ih jednom ručno pa će ih ErgVibe zapamtiti.',
                        'No remembered sensors yet — connect them once manually so ErgVibe remembers them.'
                      )}
                    </div>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {knownRoles.map((role) => {
                          const entry = knownBleDevices[role];
                          const connected = roleConnected(role);
                          const isConnectingThis = autoBleStatus.connectingRole === role;
                          const isWaitingThis = autoBleStatus.waitingRoles.includes(role);
                          return (
                            <span
                              key={role}
                              className={`inline-flex items-center gap-1.5 pl-2 pr-1 py-1 rounded-lg border text-[11px] font-mono ${
                                connected
                                  ? 'bg-emerald-500/12 border-emerald-500/35 text-emerald-300'
                                  : isConnectingThis
                                  ? 'bg-sky-500/15 border-sky-400/40 text-sky-200'
                                  : isWaitingThis
                                  ? 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                                  : 'bg-zinc-900 border-zinc-800 text-zinc-300'
                              }`}
                            >
                              <span
                                className={`w-1.5 h-1.5 rounded-full ${
                                  connected
                                    ? 'bg-emerald-400'
                                    : isConnectingThis || isWaitingThis
                                    ? 'bg-sky-400 animate-pulse'
                                    : 'bg-zinc-600'
                                }`}
                              />
                              <span className="font-bold">{roleLabel(role)}:</span>
                              <span className="truncate max-w-[130px]">{entry.name || tr('uređaj', 'device')}</span>
                              <button
                                type="button"
                                onClick={() => handleForgetKnownDevice(role)}
                                title={tr('Zaboravi ovaj uređaj', 'Forget this device')}
                                className="p-0.5 rounded hover:bg-zinc-800 text-zinc-500 hover:text-rose-300 transition-colors"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </span>
                          );
                        })}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {autoBleStatus.active ? (
                          <button
                            type="button"
                            onClick={() => stopAutoBleScan('user_stop')}
                            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/35 font-mono text-[11px] font-bold uppercase tracking-wider transition-colors"
                          >
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            <span>{tr('Zaustavi čekanje', 'Stop waiting')}</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => startAutoBleScan({ clearManualSkips: true, userInitiated: true })}
                            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border border-sky-500/35 font-mono text-[11px] font-bold uppercase tracking-wider transition-colors"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>{tr('Spoji poznate sada', 'Connect known now')}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={handleClearKnownDevices}
                          className="px-2 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-400 hover:text-rose-300 border border-zinc-800 font-mono text-[11px] transition-colors"
                        >
                          {tr('Zaboravi sve', 'Forget all')}
                        </button>
                        {autoBleStatus.active && (
                          <span className="text-[11px] text-sky-300/90 font-mono">
                            {autoBleStatus.connectingRole
                              ? tr('Spajam {role}...', 'Connecting {role}...', { role: roleLabel(autoBleStatus.connectingRole) })
                              : tr('Čekam buđenje senzora (zavrti pedale / pritisni tipku)...', 'Waiting for sensors to wake (spin pedals / press button)...')}
                          </span>
                        )}
                      </div>

                      {inactiveReasonMessage && (
                        <div className="text-[11px] text-amber-300/90 font-mono leading-relaxed">
                          {inactiveReasonMessage}
                        </div>
                      )}
                    </>
                  )}

                  {isDesktopApp && (
                    autoBleCaps.hasNativeDesktopAutoBle ? (
                      <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-lg px-2.5 py-1.5 text-[11px] text-emerald-300 font-mono flex items-center gap-2">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {tr(
                            'ErgVibe Desktop — nativno automatsko spajanje poznatih senzora je aktivno.',
                            'ErgVibe Desktop — native automatic reconnection for known sensors is active.'
                          )}
                        </span>
                      </div>
                    ) : (
                      <div className="bg-amber-500/10 border border-amber-500/30 rounded-lg px-2.5 py-1.5 text-[11px] text-amber-200 font-mono flex items-center gap-2">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {tr(
                            'Instaliraj novu ErgVibe Desktop verziju (v1.1.1+) za stabilno BLE spajanje i nativni Auto-BLE.',
                            'Install the latest ErgVibe Desktop (v1.1.1+) for crash-free BLE connections and native Auto-BLE.'
                          )}
                        </span>
                      </div>
                    )
                  )}

                  {showFlagHint && (
                    <div className="bg-amber-500/10 border border-amber-500/30 rounded-lg p-2.5 text-[11px] text-amber-200/95 space-y-1.5">
                      <p className="leading-relaxed">
                        {tr(
                          '1) Uključi ovaj Chrome/Edge flag (Enabled) i restartaj preglednik — on omogućuje trajno pamćenje BLE senzora i automatsko spajanje:',
                          '1) Enable this Chrome/Edge flag and restart your browser — it enables persistent BLE permissions and automatic reconnection:'
                        )}
                      </p>
                      <div className="flex items-center gap-2">
                        <code className="flex-1 bg-black/50 border border-amber-500/25 rounded px-2 py-1 text-[10px] font-mono text-amber-100 select-all truncate">
                          {browserBleFlagUrl}
                        </code>
                        <button
                          type="button"
                          onClick={handleCopyBleFlagUrl}
                          className="flex items-center gap-1 px-2 py-1 rounded bg-amber-400/20 hover:bg-amber-400/30 text-amber-100 border border-amber-400/35 font-mono text-[10px] font-bold uppercase shrink-0"
                        >
                          <Copy className="w-3 h-3" />
                          <span>{bleFlagCopied ? tr('Kopirano!', 'Copied!') : tr('Kopiraj', 'Copy')}</span>
                        </button>
                      </div>
                      <p className="leading-relaxed text-[10px] text-amber-200/80">
                        {tr(
                          '2) Nakon restarta preglednika, jednom ručno spoji svaki senzor (stare dozvole prije flaga se ne prenose). Od idućeg ulaza spajat će se automatski.',
                          '2) After restarting the browser, manually connect each sensor once (permissions granted before enabling the flag are not persisted). Next visit it will reconnect automatically.'
                        )}
                      </p>
                    </div>
                  )}
                </div>
              );
            })()}

            {/* Brze radnje: Svi BLE uređaji (Assioma Fallback) + Kopiraj + Očisti */}
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {!isPmConnected && (
                <button
                  type="button"
                  disabled={Boolean(bleConnectingType)}
                  onClick={() => {
                    connectPowerMeterDirect(true);
                    setShowBleLogModal(false);
                  }}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-violet-500 hover:bg-violet-400 disabled:opacity-50 text-zinc-950 font-mono text-xs font-bold uppercase tracking-wider transition-all"
                >
                  <Search className="w-3.5 h-3.5" />
                  <span>{tr('Traži sve BLE uređaje (Assioma Fallback)', 'Scan all BLE devices (Assioma Fallback)')}</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleCopyBleLogs}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-zinc-200 border border-zinc-700 font-mono text-xs font-bold uppercase tracking-wider transition-colors"
              >
                <Copy className="w-3.5 h-3.5 text-volt-400" />
                <span>{bleLogCopied ? tr('Kopirano!', 'Copied!') : tr('Kopiraj Log', 'Copy Log')}</span>
              </button>
              <button
                type="button"
                onClick={() => clearBleLogs()}
                className="flex items-center gap-1.5 px-2.5 py-2 rounded-xl bg-zinc-950 hover:bg-zinc-900 text-zinc-400 hover:text-rose-300 border border-zinc-800 font-mono text-xs font-bold uppercase tracking-wider transition-colors ml-auto"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{tr('Očisti', 'Clear')}</span>
              </button>
            </div>

            {/* Kratki podsjetnik za Favero Assioma UNO / Windows u garaži */}
            <div className="bg-zinc-950/90 border border-zinc-800 rounded-xl p-3 text-xs text-zinc-300 space-y-1.5 shrink-0">
              <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-amber-300">
                {tr('3 najčešća uzroka kad se Assioma UNO ne spaja na PC:', '3 most common reasons Assioma UNO won’t connect to PC:')}
              </div>
              <p className="leading-relaxed">
                <strong className="text-zinc-100">{tr('1. Mobitel / Favero App / Garmin:', '1. Phone / Favero App / Garmin:')}</strong>{' '}
                {tr('Assioma UNO standardno prima samo ', 'Assioma UNO normally accepts only ')}
                <strong className="text-amber-300">{tr('1 aktivnu BLE vezu', '1 active BLE connection')}</strong>
                {tr(
                  '. Ako je ostala spojena na Favero aplikaciju na mobitelu ili Garmin, pedala prestaje emitirati BLE prema PC-u — privremeno isključi Bluetooth na mobitelu.',
                  '. If it stays connected to the Favero mobile app or Garmin, the pedal stops advertising BLE to the PC — temporarily turn off Bluetooth on your phone.'
                )}
              </p>
              <p className="leading-relaxed">
                <strong className="text-zinc-100">{tr('2. Windows Bluetooth postavke:', '2. Windows Bluetooth settings:')}</strong>{' '}
                {tr('Pedala ', 'The pedal ')}
                <strong className="text-rose-300">{tr('ne smije', 'must not')}</strong>
                {tr(' biti uparena izravno u ', ' be paired directly in ')}
                <em>Windows Settings &rarr; Bluetooth &amp; devices</em>
                {tr(' (ako tamo piše ', ' (if it shows ')}
                <em>Paired/Connected</em>
                {tr(', klikni ', ', click ')}
                <em>Remove device</em>
                {tr(' i spajaj isključivo u Chromeu).', ' and pair exclusively inside Chrome).')}
              </p>
              <p className="leading-relaxed">
                <strong className="text-zinc-100">{tr('3. Buđenje pedala:', '3. Wake up pedals:')}</strong>{' '}
                {tr(
                  'Zavrti kurblu 2 kruga da bljesnu narančaste LED diode neposredno prije klika na spajanje.',
                  'Spin the crank 2 revolutions until the orange LEDs flash right before clicking connect.'
                )}
              </p>
            </div>

            {/* Live lista događaja (najnoviji na vrhu) */}
            <div className="flex-1 min-h-[160px] max-h-[280px] overflow-y-auto bg-black/70 border border-zinc-800 rounded-xl p-2.5 font-mono text-[11px] space-y-1">
              {bleLogs.length === 0 ? (
                <div className="text-zinc-500 py-8 text-center">
                  {tr('Još nema zabilježenih BLE događaja na ovom računalu.', 'No BLE events recorded on this computer yet.')}
                </div>
              ) : (
                [...bleLogs].reverse().map((entry, idx) => {
                  const tone =
                    entry.level === 'error'
                      ? 'text-rose-300 border-rose-500/30 bg-rose-950/25'
                      : entry.level === 'warn'
                      ? 'text-amber-300 border-amber-500/25 bg-amber-950/20'
                      : entry.level === 'ok'
                      ? 'text-emerald-300 border-emerald-500/25 bg-emerald-950/20'
                      : 'text-zinc-300 border-zinc-800/80 bg-zinc-900/40';
                  return (
                    <div key={`${entry.ts}-${idx}`} className={`px-2 py-1 rounded border ${tone} break-words`}>
                      <span className="text-zinc-500 mr-1.5">{entry.timeLocal || entry.ts}</span>
                      <span className="font-bold mr-1.5">[{entry.sensor}]</span>
                      <span>{entry.event}</span>
                      {entry.detail && <span className="text-zinc-400"> — {entry.detail}</span>}
                    </div>
                  );
                })
              )}
            </div>

            <div className="text-[10px] font-mono text-zinc-500 flex items-center justify-between shrink-0">
              <span>
                {tr(
                  'Ukupno zapisa: {count} (automatski se sinkronizira u Supabase uz spremljeni trening)',
                  'Total entries: {count} (automatically synced to Supabase with saved workouts)',
                  { count: bleLogs.length }
                )}
              </span>
            </div>
          </div>
        </div>,
        document.body
      )}

      <TrainerModals
        showStopPrompt={showStopPrompt}
        showExtendPrompt={showExtendPrompt}
        extendCountdown={extendCountdown}
        extendCountdownMax={EXTEND_PROMPT_AUTO_FINISH_SEC}
        extendCountdownPaused={extendCountdownPaused}
        extendCooldownPct={extendCooldownPct}
        extendCooldownWatts={extendCooldownWatts}
        elapsedTime={elapsedTime}
        liveMetrics={liveMetrics}
        onExtendAfterFinish={handleExtendAfterFinish}
        onConfirmFinishFromExtend={handleConfirmFinishFromExtend}
        onDiscardWorkout={handleDiscardWorkout}
        onDiscardFinishedWorkout={handleDiscardFinishedWorkout}
        isDiscardingFinished={isDiscardingFinished}
        onSetExtendCountdownPaused={setExtendCountdownPaused}
        isFinished={isFinished}
        confirmStop={confirmStop}
        cancelStop={cancelStop}
        summaryStats={summaryStats}
        workoutFromCalendar={workoutFromCalendar}
        isPmConnected={isPmConnected}
        saveStatus={saveStatus}
        isIntervalsConfigured={Boolean(intervalsId && intervalsKey)}
        intervalsUploadStatus={intervalsUploadStatus}
        intervalsUploadError={intervalsUploadError}
        onRetryIntervalsUpload={handleRetryIntervalsUpload}
        isStravaConfigured={Boolean(stravaConnection?.accessToken || stravaConnection?.refreshToken)}
        stravaUploadStatus={stravaUploadStatus}
        stravaUploadError={stravaUploadError}
        stravaActivityUrl={stravaActivityUrl}
        onUploadToStrava={handleUploadToStrava}
        handleReset={handleCloseWorkout}
        handleExportTcx={() => exportToTCX(workoutHistory, workoutFromCalendar?.title || tr('Slobodna_voznja', 'Free_Ride'), sessionStartTime, profile?.weight || 75)}
        handleExportFit={() => exportToFIT(workoutHistory, workoutFromCalendar?.title || tr('Slobodna_voznja', 'Free_Ride'), sessionStartTime, profile?.weight || 75)}
        athleteProfile={profile}
        liveWorkouts={workouts}
        wellnessData={wellnessData}
        onAddWorkoutToCalendar={onAddWorkoutToCalendar}
        workoutHistory={workoutHistory}
        workoutRecipe={workoutRecipe}
        controlMode={controlMode}
        sessionStartTime={sessionStartTime}
      />

      <TrainerMiniHudPortal pipState={miniHud} {...miniHudProps} />

      {/* GORNJA TRAKA: Pro 2-Zone Cockpit Bar (HD Ready safe — Fullscreen & HUD uvijek vidljivi!) */}
      <div className="carbon-panel rounded-xl px-2 py-1.5 short:py-1 flex flex-wrap xl:flex-nowrap items-center justify-between gap-1.5 xl:gap-2 shrink-0 relative z-30">
        {/* LIJEVA ZONA: Auto-BLE + 3 primarna senzora + konsolidirani Kontroleri & BLE popover */}
        <div className="flex items-center gap-1.5 min-w-0 flex-1 flex-wrap xl:flex-nowrap">
          <button
            type="button"
            onClick={handleAutoBlePrimaryClick}
            title={
              autoBleStatus.active
                ? tr('Auto-BLE čeka poznate senzore — klikni za zaustavljanje', 'Auto-BLE is waiting for known sensors — click to stop')
                : autoBleKnownRoles.length === 0
                ? autoBleEnabled
                  ? tr('Auto-BLE je uključen — spoji senzore jednom ručno da ih ErgVibe zapamti (klikni za postavke)', 'Auto-BLE is ON — pair sensors once manually so ErgVibe remembers them (click for settings)')
                  : tr('Uključi Auto-BLE za automatsko spajanje senzora (klikni za postavke)', 'Enable Auto-BLE for automatic sensor reconnection (click for settings)')
                : autoBleAllConnected
                ? tr('Svi poznati senzori spojeni ({count}/{total}) — klikni za Garaža Auto-BLE postavke', 'All known sensors connected ({count}/{total}) — click for Garage Auto-BLE settings', { count: autoBleConnectedCount, total: autoBleKnownRoles.length })
                : tr('Spoji sve poznate senzore jednim klikom (Auto-BLE)', 'Connect all remembered sensors in one click (Auto-BLE)')
            }
            className={`flex items-center gap-1.5 px-2 py-1.5 short:py-1 rounded-lg border text-xs transition-all shrink-0 ${
              autoBleStatus.active
                ? 'bg-sky-500/20 hover:bg-sky-500/30 text-sky-200 border-sky-400/60 shadow-[0_0_14px_rgba(56,189,248,0.25)] font-semibold'
                : autoBleKnownRoles.length === 0
                ? autoBleEnabled
                  ? 'bg-sky-500/12 hover:bg-sky-500/20 text-sky-300 border-sky-400/40 font-semibold'
                  : !isPlaying
                  ? 'bg-volt-400/15 hover:bg-volt-400/25 text-volt-300 border-volt-400/50 font-semibold'
                  : 'bg-zinc-950/80 hover:bg-zinc-900 text-zinc-300 border-zinc-700/90 font-medium'
                : autoBleAllConnected
                ? 'bg-emerald-500/10 hover:bg-emerald-500/15 text-emerald-300 border-emerald-500/30 font-medium'
                : !isPlaying
                ? 'bg-volt-400 hover:bg-volt-300 text-zinc-950 border-volt-300 shadow-volt-glow font-bold'
                : 'bg-volt-400/15 hover:bg-volt-400/25 text-volt-300 border-volt-400/45 font-semibold'
            }`}
          >
            {autoBleStatus.active ? (
              <>
                <Loader2 className="w-3.5 h-3.5 text-sky-300 animate-spin shrink-0" />
                <span className="whitespace-nowrap">
                  {autoBleStatus.connectingRole ? tr('Spajam…', 'Connecting…') : 'Auto-BLE'}
                </span>
                <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-sky-950/60 text-sky-200">
                  {autoBleConnectedCount}/{autoBleKnownRoles.length}
                </span>
              </>
            ) : autoBleKnownRoles.length === 0 ? (
              <>
                <BluetoothConnected className={`w-3.5 h-3.5 shrink-0 ${autoBleEnabled ? 'text-sky-400' : 'text-volt-400'}`} />
                <span className="whitespace-nowrap">Auto-BLE</span>
                <span className={`px-1 py-0.5 rounded text-[10px] font-mono font-bold ${
                  autoBleEnabled ? 'bg-sky-500/20 text-sky-200' : 'bg-zinc-950/70 text-zinc-400'
                }`}>
                  {autoBleEnabled ? 'ON' : 'OFF'}
                </span>
              </>
            ) : autoBleAllConnected ? (
              <>
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span className="hidden 2xl:inline whitespace-nowrap">Auto-BLE</span>
                <span className="font-mono text-[11px] font-semibold">
                  {autoBleConnectedCount}/{autoBleKnownRoles.length}
                </span>
              </>
            ) : (
              <>
                <BluetoothConnected className="w-3.5 h-3.5 shrink-0" />
                <span className="whitespace-nowrap">Auto-BLE</span>
                <span className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold ${
                  !isPlaying ? 'bg-zinc-950/20 text-zinc-950' : 'bg-volt-400/15 text-volt-200'
                }`}>
                  {autoBleConnectedCount}/{autoBleKnownRoles.length}
                </span>
              </>
            )}
          </button>
          <span className="hidden sm:block w-px h-4 bg-zinc-800/90 shrink-0" aria-hidden="true" />

          <button
            type="button"
            onClick={connectTrainer}
            title={
              trainerDeviceName
                ? tr('Spojen: {name}', 'Connected: {name}', { name: localizeSensorName(trainerDeviceName) })
                : tr('Spoji pametni trenažer (FTMS / Cycling Power)', 'Connect smart trainer (FTMS / Cycling Power)')
            }
            className={`flex items-center gap-1.5 px-2 py-1.5 short:py-1 rounded-lg font-medium transition-colors border text-xs shrink-0 ${
              isPowerConnected
                ? 'bg-zinc-850 text-zinc-100 border-zinc-700/90 hover:border-zinc-600'
                : 'bg-zinc-950/80 hover:bg-zinc-900 text-zinc-400 hover:text-zinc-200 border-zinc-800/90'
            }`}
          >
            <span className={`w-2 h-2 rounded-full shrink-0 ${
              isPowerConnected
                ? (ftmsStatus === 'ready' ? 'bg-volt-400' : 'bg-amber-400')
                : 'bg-zinc-600'
            }`} />
            {bleConnectingType === 'trainer' ? (
              <Loader2 className="w-3.5 h-3.5 text-volt-400 animate-spin shrink-0" />
            ) : (
              <Bluetooth className={`w-3.5 h-3.5 shrink-0 ${isPowerConnected ? 'text-volt-400' : 'text-zinc-500'}`} />
            )}
            <span className="truncate max-w-[96px] 2xl:max-w-[150px] whitespace-nowrap">
              {bleConnectingType === 'trainer'
                ? tr('Spajam...', 'Connecting...')
                : isPowerConnected
                ? `${localizeSensorName(trainerDeviceName) || tr('Trenažer', 'Trainer')}${ftmsStatus === 'ready' ? ' · ERG' : ''}`
                : tr('Trenažer', 'Trainer')}
            </span>
          </button>

          <button
            type="button"
            onClick={connectPowerMeter}
            title={
              pmDeviceName
                ? tr('Spojen: {name}', 'Connected: {name}', { name: pmDeviceName })
                : tr('Spoji vanjski PowerMeter (npr. Favero Assioma)', 'Connect external PowerMeter (e.g. Favero Assioma)')
            }
            className={`flex items-center gap-1.5 px-2 py-1.5 short:py-1 rounded-lg font-medium transition-colors border text-xs shrink-0 ${
              isPmConnected
                ? 'bg-zinc-850 text-zinc-100 border-zinc-700/90 hover:border-zinc-600'
                : 'bg-zinc-950/80 hover:bg-zinc-900 text-zinc-400 hover:text-zinc-200 border-zinc-800/90'
            }`}
          >
            <span className={`w-2 h-2 rounded-full shrink-0 ${isPmConnected ? 'bg-emerald-400' : 'bg-zinc-600'}`} />
            {bleConnectingType === 'pm' ? (
              <Loader2 className="w-3.5 h-3.5 text-emerald-400 animate-spin shrink-0" />
            ) : (
              <Activity className={`w-3.5 h-3.5 shrink-0 ${isPmConnected ? 'text-emerald-400' : 'text-zinc-500'}`} />
            )}
            <span className="truncate max-w-[84px] 2xl:max-w-[130px] whitespace-nowrap">
              {bleConnectingType === 'pm' ? tr('Spajam...', 'Connecting...') : isPmConnected ? (pmDeviceName || 'PM') : 'PowerMeter'}
            </span>
            {isPmConnected && pmBatteryLevel != null && (
              <span className="hidden 2xl:inline-flex items-center gap-0.5 text-[10px] font-mono telemetry-num text-zinc-400">
                <Battery className="w-3 h-3 text-emerald-400/80" />{pmBatteryLevel}%
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={connectHR}
            title={
              isHrReconnecting
                ? tr('Pulsmetar se automatski ponovno spaja — klikni za ručni odabir', 'HR monitor auto-reconnecting — click for manual picker')
                : hrDeviceName
                ? tr('Spojen: {name}', 'Connected: {name}', { name: hrDeviceName })
                : tr('Spoji BLE pulsmetar (Heart Rate)', 'Connect BLE Heart Rate monitor')
            }
            className={`flex items-center gap-1.5 px-2 py-1.5 short:py-1 rounded-lg font-medium transition-colors border text-xs shrink-0 ${
              isHrConnected
                ? 'bg-zinc-850 text-zinc-100 border-zinc-700/90 hover:border-zinc-600'
                : isHrReconnecting
                ? 'bg-amber-950/50 text-amber-200 border-amber-500/45 hover:border-amber-400/70'
                : 'bg-zinc-950/80 hover:bg-zinc-900 text-zinc-400 hover:text-zinc-200 border-zinc-800/90'
            }`}
          >
            <span className={`w-2 h-2 rounded-full shrink-0 ${
              isHrConnected ? 'bg-rose-500' : isHrReconnecting ? 'bg-amber-400 animate-pulse' : 'bg-zinc-600'
            }`} />
            {bleConnectingType === 'hr' || isHrReconnecting ? (
              <Loader2 className={`w-3.5 h-3.5 animate-spin shrink-0 ${isHrReconnecting && bleConnectingType !== 'hr' ? 'text-amber-400' : 'text-rose-400'}`} />
            ) : (
              <Heart className={`w-3.5 h-3.5 shrink-0 ${isHrConnected ? 'text-rose-500' : 'text-zinc-500'}`} />
            )}
            <span className="truncate max-w-[84px] 2xl:max-w-[130px] whitespace-nowrap">
              {bleConnectingType === 'hr'
                ? tr('Spajam...', 'Connecting...')
                : isHrReconnecting
                ? tr('Rekonekt...', 'Reconnecting...')
                : isHrConnected
                ? (hrDeviceName || tr('Puls', 'HR'))
                : tr('Puls', 'HR')}
            </span>
            {isHrConnected && hrBatteryLevel != null && (
              <span className="hidden 2xl:inline-flex items-center gap-0.5 text-[10px] font-mono telemetry-num text-zinc-400">
                <Battery className="w-3 h-3 text-rose-400/80" />{hrBatteryLevel}%
              </span>
            )}
          </button>

          {/* Konsolidirani Kontroleri & BLE Popover (Click, OBC, Power Match, x2 UNO, Auto-BLE, BLE Log) */}
          <div className="relative shrink-0" ref={hardwareDrawerRef}>
            {(() => {
              const activeExtras =
                (zwiftClickState.connected ? 1 : 0) +
                (obcState.connected ? 1 : 0) +
                (isPmConnected && powerMatchEnabled ? 1 : 0);
              return (
                <button
                  type="button"
                  onClick={() => setShowHardwareDrawer((v) => !v)}
                  title={tr('Kontroleri (Zwift Click, OBC), Power Match, Auto-BLE i BLE Log', 'Controllers (Zwift Click, OBC), Power Match, Auto-BLE & BLE Log')}
                  className={`flex items-center gap-1.5 px-2 py-1.5 short:py-1 rounded-lg font-medium transition-colors border text-xs ${
                    showHardwareDrawer
                      ? 'bg-zinc-800 text-zinc-100 border-zinc-600'
                      : hasRecentBleError
                      ? 'bg-rose-500/15 text-rose-300 border-rose-500/35 hover:bg-rose-500/20'
                      : 'bg-zinc-950/80 hover:bg-zinc-900 text-zinc-300 border-zinc-800/90'
                  }`}
                >
                  <Settings2 className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                  <span className="hidden md:inline 2xl:hidden whitespace-nowrap">BLE</span>
                  <span className="hidden 2xl:inline whitespace-nowrap">{tr('BLE & Oprema', 'BLE & Gear')}</span>
                  {activeExtras > 0 && (
                    <span className="font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded bg-volt-400/15 text-volt-300">
                      {activeExtras}
                    </span>
                  )}
                  {hasRecentBleError && <span className="w-1.5 h-1.5 rounded-full bg-rose-400 animate-pulse" />}
                </button>
              );
            })()}

            {showHardwareDrawer && (
              <div className="absolute top-full right-0 sm:right-auto sm:left-0 mt-1.5 w-[310px] sm:w-[350px] rounded-xl bg-zinc-900/95 backdrop-blur-md border border-zinc-800 shadow-2xl p-3 z-50 flex flex-col gap-2.5 animate-in fade-in zoom-in-95 duration-150">
                <div className="flex items-center justify-between pb-1.5 border-b border-zinc-800/80">
                  <span className="text-[11px] font-semibold text-zinc-300 uppercase tracking-wider">
                    {tr('Kontroleri & BLE opcije', 'Controllers & BLE')}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowHardwareDrawer(false)}
                    className="p-1 rounded text-zinc-500 hover:text-zinc-200 hover:bg-zinc-800"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Zwift Click */}
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={connectZwiftClick}
                    className={`flex-1 flex items-center justify-between px-2.5 py-2 rounded-lg border text-xs font-medium transition-colors ${
                      zwiftClickState.connected
                        ? 'bg-zinc-850 text-zinc-100 border-zinc-700'
                        : 'bg-zinc-950 hover:bg-zinc-850 text-zinc-300 border-zinc-800'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span className={`w-2 h-2 rounded-full shrink-0 ${zwiftClickState.connected ? 'bg-sky-400' : 'bg-zinc-600'}`} />
                      {bleConnectingType === 'click' ? (
                        <Loader2 className="w-3.5 h-3.5 text-sky-400 animate-spin shrink-0" />
                      ) : (
                        <Gamepad2 className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                      )}
                      <span className="truncate">
                        {bleConnectingType === 'click'
                          ? tr('Spajam Click...', 'Connecting Click...')
                          : zwiftClickState.connected
                          ? (zwiftClickState.deviceName || 'Zwift Click')
                          : 'Zwift Click'}
                      </span>
                    </span>
                    {zwiftClickState.connected && zwiftClickState.batteryLevel != null && (
                      <span className="text-[10px] font-mono text-zinc-400 flex items-center gap-0.5 shrink-0">
                        <Battery className="w-3 h-3 text-volt-400" /> {zwiftClickState.batteryLevel}%
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowClickSettings((v) => !v);
                      setShowHardwareDrawer(false);
                    }}
                    title={tr('Postavke virtualnog mjenjača i Zwift Click tipki', 'Virtual shifting & Zwift Click settings')}
                    className={`p-2 rounded-lg border transition-colors ${
                      showClickSettings
                        ? 'bg-volt-400 text-zinc-950 border-volt-400'
                        : 'bg-zinc-950 hover:bg-zinc-850 text-zinc-400 hover:text-zinc-200 border-zinc-800'
                    }`}
                  >
                    <Settings2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* OpenBikeControl (OBC) */}
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={connectObc}
                    className={`flex-1 flex items-center justify-between px-2.5 py-2 rounded-lg border text-xs font-medium transition-colors ${
                      obcState.connected
                        ? 'bg-zinc-850 text-zinc-100 border-zinc-700'
                        : 'bg-zinc-950 hover:bg-zinc-850 text-zinc-300 border-zinc-800'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <span className={`w-2 h-2 rounded-full shrink-0 ${obcState.connected ? 'bg-teal-400' : 'bg-zinc-600'}`} />
                      {bleConnectingType === 'obc' ? (
                        <Loader2 className="w-3.5 h-3.5 text-teal-400 animate-spin shrink-0" />
                      ) : (
                        <Radio className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                      )}
                      <span className="truncate">
                        {bleConnectingType === 'obc'
                          ? tr('Spajam OBC...', 'Connecting OBC...')
                          : obcState.connected
                          ? (obcState.deviceName || 'OpenBikeControl')
                          : 'OpenBikeControl (OBC)'}
                      </span>
                    </span>
                    {obcState.connected && obcState.batteryLevel != null && (
                      <span className="text-[10px] font-mono text-zinc-400 flex items-center gap-0.5 shrink-0">
                        <Battery className="w-3 h-3 text-teal-400" /> {obcState.batteryLevel}%
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowObcSettings((v) => !v);
                      setShowHardwareDrawer(false);
                    }}
                    title={tr('Postavke OpenBikeControl protokola i haptike', 'OpenBikeControl protocol & haptics settings')}
                    className={`p-2 rounded-lg border transition-colors ${
                      showObcSettings
                        ? 'bg-teal-400 text-zinc-950 border-teal-400'
                        : 'bg-zinc-950 hover:bg-zinc-850 text-zinc-400 hover:text-zinc-200 border-zinc-800'
                    }`}
                  >
                    <Settings2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* PowerMeter napredne opcije (Power Match + x2 UNO) */}
                {isPmConnected && (
                  <div className="grid grid-cols-2 gap-1.5 pt-1 border-t border-zinc-800/80">
                    <button
                      type="button"
                      onClick={() => { setPowerMatchEnabled(prev => !prev); pidController.reset(); }}
                      className={`px-2.5 py-2 rounded-lg font-mono text-[11px] font-semibold border transition-colors ${
                        powerMatchEnabled
                          ? 'bg-volt-400 text-zinc-950 border-volt-400'
                          : 'bg-zinc-950 text-zinc-300 border-zinc-800 hover:bg-zinc-850'
                      }`}
                    >
                      P.MATCH {powerMatchEnabled ? 'ON' : 'OFF'}
                    </button>
                    <button
                      type="button"
                      onClick={togglePmDoublePower}
                      className={`px-2.5 py-2 rounded-lg font-mono text-[11px] font-semibold border transition-colors ${
                        pmDoublePower
                          ? 'bg-amber-400 text-zinc-950 border-amber-300'
                          : 'bg-zinc-950 text-zinc-300 border-zinc-800 hover:bg-zinc-850'
                      }`}
                    >
                      ×2 UNO {pmDoublePower ? 'ON' : 'OFF'}
                    </button>
                  </div>
                )}

                {/* Auto-BLE + BLE Dijagnostika */}
                <div className="grid grid-cols-2 gap-1.5 pt-1 border-t border-zinc-800/80">
                  <button
                    type="button"
                    onClick={() => {
                      if (!autoBleStatus.active) {
                        setShowHardwareDrawer(false);
                      }
                      handleAutoBlePrimaryClick();
                    }}
                    className={`flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg border text-xs font-medium transition-colors ${
                      autoBleStatus.active
                        ? 'bg-sky-500/15 text-sky-300 border-sky-400/40'
                        : autoBleAllConnected
                        ? 'bg-emerald-500/10 hover:bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                        : autoBleKnownRoles.length > 0
                        ? 'bg-volt-400/15 hover:bg-volt-400/25 text-volt-300 border-volt-400/35'
                        : 'bg-zinc-950 hover:bg-zinc-850 text-zinc-300 border-zinc-800'
                    }`}
                  >
                    {autoBleStatus.active ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                    ) : autoBleAllConnected ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    ) : (
                      <BluetoothConnected className={`w-3.5 h-3.5 shrink-0 ${autoBleEnabled || autoBleKnownRoles.length > 0 ? 'text-volt-400' : 'text-zinc-500'}`} />
                    )}
                    <span className="truncate">
                      {autoBleKnownRoles.length > 0
                        ? `Auto-BLE ${autoBleConnectedCount}/${autoBleKnownRoles.length}`
                        : autoBleEnabled
                        ? 'Auto-BLE'
                        : 'Auto-BLE OFF'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setShowHardwareDrawer(false);
                      openBleDiagnosticModal();
                    }}
                    className={`flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg border text-xs font-medium transition-colors ${
                      hasRecentBleError
                        ? 'bg-rose-500/15 text-rose-300 border-rose-500/35'
                        : 'bg-zinc-950 hover:bg-zinc-850 text-zinc-300 border-zinc-800'
                    }`}
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>BLE Log</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Suptilni naziv sesije samo kad ima dovoljno prostora (2XL+) */}
          <div className="hidden 2xl:flex items-center min-w-0 px-2 border-l border-zinc-800/80 ml-1">
            <span className="text-xs font-medium text-zinc-400 truncate max-w-[180px]" title={workoutFromCalendar ? workoutFromCalendar.title : tr('Slobodna Vožnja', 'Free Ride')}>
              {workoutFromCalendar ? workoutFromCalendar.title : tr('Slobodna Vožnja', 'Free Ride')}
            </span>
          </div>
        </div>

        {/* DESNA ZONA: Uvijek fiksno vidljive ključne kontrole (Intervali, Auto-Pause, Mini-HUD, Fullscreen, Zatvori) */}
        <div className="flex items-center gap-1.5 shrink-0">
          {workoutRecipe.length > 1 && (
            <button
              type="button"
              onClick={() => setShowIntervalList((v) => !v)}
              title={
                showIntervalList
                  ? tr('Sakrij popis intervala', 'Hide intervals list')
                  : tr('Prikaži popis intervala', 'Show intervals list')
              }
              className={`flex items-center gap-1.5 px-2 py-1.5 short:py-1 rounded-lg border text-xs font-medium transition-colors ${
                showIntervalList
                  ? 'bg-volt-400/15 text-volt-300 border-volt-400/35'
                  : 'bg-zinc-950/80 hover:bg-zinc-900 text-zinc-400 hover:text-zinc-200 border-zinc-800/90'
              }`}
            >
              <ListChecks className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden 2xl:inline whitespace-nowrap">{tr('Intervali', 'Intervals')}</span>
            </button>
          )}
          <button
            type="button"
            onClick={toggleAutoPause}
            title={
              autoPauseEnabled
                ? tr('Auto-Pauza uključena (3s bez pedaliranja) — klikni za isključivanje', 'Auto-Pause ON (3s without pedaling) — click to disable')
                : tr('Auto-Pauza isključena — klikni za uključivanje', 'Auto-Pause OFF — click to enable')
            }
            className={`flex items-center gap-1.5 px-2 py-1.5 short:py-1 rounded-lg border text-xs font-medium transition-colors ${
              isAutoPaused && !isPlaying
                ? 'bg-amber-500/20 text-amber-300 border-amber-400/50 animate-pulse'
                : autoPauseEnabled
                ? 'bg-zinc-950/80 hover:bg-zinc-900 text-zinc-200 border-zinc-800/90'
                : 'bg-zinc-950/60 hover:bg-zinc-900 text-zinc-500 border-zinc-800/70'
            }`}
          >
            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${isAutoPaused && !isPlaying ? 'bg-amber-400' : autoPauseEnabled ? 'bg-emerald-400' : 'bg-zinc-600'}`} />
            <span className="font-mono text-[11px]">{autoPauseEnabled ? 'Auto 3s' : 'Auto OFF'}</span>
          </button>

          <button
            type="button"
            onClick={miniHud.toggleMiniHud}
            title={
              miniHud.isPipOpen
                ? tr('Zatvori Mini-HUD i vrati puni Cockpit (tipka P / Esc)', 'Close Mini-HUD and return to full Cockpit (key P / Esc)')
                : isDesktopApp
                ? tr('Prebaci u rub-do-ruba Mini-HUD traku (tipka P)', 'Switch to edge-to-edge Mini-HUD bar (key P)')
                : tr('Otvori lebdeći Mini-HUD (tipka P)', 'Open floating Mini-HUD (key P)')
            }
            className={`flex items-center gap-1.5 px-2 py-1.5 short:py-1 rounded-lg border text-xs font-medium transition-colors ${
              miniHud.isPipOpen
                ? 'bg-volt-400/15 text-volt-300 border-volt-400/35'
                : 'bg-zinc-950/80 hover:bg-zinc-900 text-zinc-300 hover:text-zinc-100 border-zinc-800/90'
            }`}
          >
            <PictureInPicture2 className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden lg:inline whitespace-nowrap">{miniHud.isPipOpen ? 'HUD ON' : 'Mini-HUD'}</span>
          </button>

          <button
            type="button"
            onClick={toggleFullscreen}
            title={isFullscreen ? tr('Izađi iz punog zaslona (tipka F ili Esc)', 'Exit fullscreen (key F or Esc)') : tr('Puni zaslon za TV / garažu (tipka F)', 'TV / garage fullscreen mode (key F)')}
            className={`flex items-center gap-1.5 px-2 py-1.5 short:py-1 rounded-lg border text-xs font-medium transition-colors ${
              isFullscreen
                ? 'bg-volt-400/15 text-volt-300 border-volt-400/35'
                : 'bg-zinc-850 hover:bg-zinc-800 text-zinc-100 border-zinc-700/90'
            }`}
          >
            {isFullscreen ? <Minimize2 className="w-3.5 h-3.5 shrink-0" /> : <Maximize2 className="w-3.5 h-3.5 shrink-0" />}
            <span className="hidden md:inline whitespace-nowrap">{isFullscreen ? tr('Izlaz', 'Exit') : tr('Puni zaslon', 'Fullscreen')}</span>
          </button>

          {onClose && (
            <button
              type="button"
              onClick={() => {
                exitAllFullscreen();
                onClose();
              }}
              title={tr('Zatvori trenažer', 'Close trainer')}
              className="p-1.5 short:p-1 rounded-lg bg-zinc-950/80 hover:bg-zinc-800 text-zinc-400 hover:text-zinc-100 border border-zinc-800/90 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* OBAVIJEST O BLUETOOTH GREŠCI (bez window.alert koji gasi Fullscreen i blokira dretvu) */}
      {bleErrorBanner && !fullscreenBleModal && (
        <div className="bg-rose-950/60 border border-rose-500/45 text-rose-200 rounded-xl px-3 py-2 text-xs font-semibold flex flex-wrap items-center justify-between gap-2 shrink-0 animate-in fade-in">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>{bleErrorBanner}</span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {!isHrConnected && (
              <button
                type="button"
                disabled={Boolean(bleConnectingType)}
                onClick={() => {
                  if (isBrowserFullscreenActive()) {
                    openFullscreenBleHandoff('hr');
                  } else {
                    connectHRDirect(true);
                  }
                }}
                className="px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 border border-rose-400/40 font-mono text-[10px] font-bold uppercase tracking-wider transition-colors"
              >
                {tr('Svi BLE (HR)', 'All BLE (HR)')}
              </button>
            )}
            {!isPmConnected && (
              <button
                type="button"
                disabled={Boolean(bleConnectingType)}
                onClick={() => {
                  if (isBrowserFullscreenActive()) {
                    openFullscreenBleHandoff('pm');
                  } else {
                    connectPowerMeterDirect(true);
                  }
                }}
                className="px-2.5 py-1 rounded-lg bg-violet-500/25 hover:bg-violet-500/35 text-violet-200 border border-violet-400/40 font-mono text-[10px] font-bold uppercase tracking-wider transition-colors"
              >
                {tr('Svi BLE uređaji (Assioma)', 'All BLE Devices (Assioma)')}
              </button>
            )}
            <button
              type="button"
              onClick={openBleDiagnosticModal}
              className="px-2 py-1 rounded-lg bg-zinc-900/80 hover:bg-zinc-800 text-zinc-200 border border-zinc-700 font-mono text-[10px] font-bold uppercase tracking-wider transition-colors"
            >
              BLE Log
            </button>
            <button
              type="button"
              onClick={() => setBleErrorBanner(null)}
              className="p-1 rounded hover:bg-rose-500/20 text-rose-300 shrink-0"
              title={tr('Sakrij obavijest', 'Dismiss notice')}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* PRE-RIDE AUTO-BLE BRZO SPAJANJE (vidljivo samo prije starta dok poznati senzori nisu spojeni ili za prvo postavljanje) */}
      {showPreRideAutoBleBanner && (
        <div
          className={`carbon-panel rounded-xl px-3 py-2 short:py-1.5 flex flex-wrap items-center justify-between gap-2.5 shrink-0 animate-in fade-in ${
            autoBleStatus.active || (autoBleKnownRoles.length === 0 && autoBleEnabled)
              ? 'border-sky-400/45 bg-sky-950/20'
              : 'border-volt-400/40 bg-volt-400/[0.06]'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`p-1.5 rounded-lg border shrink-0 ${
                autoBleStatus.active || (autoBleKnownRoles.length === 0 && autoBleEnabled)
                  ? 'bg-sky-500/15 border-sky-400/35 text-sky-300'
                  : 'bg-volt-400/15 border-volt-400/35 text-volt-300'
              }`}
            >
              {autoBleStatus.active ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <BluetoothConnected className="w-4 h-4" />
              )}
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-zinc-100 leading-tight">
                {autoBleStatus.active
                  ? autoBleStatus.connectingRole
                    ? tr('Auto-BLE spaja {role}…', 'Auto-BLE connecting {role}…', { role: autoBleRoleLabel(autoBleStatus.connectingRole) })
                    : tr('Auto-BLE čeka buđenje senzora…', 'Auto-BLE waiting for sensors to wake…')
                  : autoBleKnownRoles.length === 0
                  ? autoBleEnabled
                    ? tr('Auto-BLE je uključen — čekam prvo uparivanje senzora', 'Auto-BLE is ON — pair your sensors once to remember them')
                    : tr('Auto-BLE — automatsko spajanje senzora u garaži', 'Auto-BLE — automatic garage sensor pairing')
                  : autoBleStatus.reason === 'timeout'
                  ? tr('Auto-BLE čekanje je isteklo ({connected}/{total} spojeno)', 'Auto-BLE wait window timed out ({connected}/{total} connected)', {
                      connected: autoBleConnectedCount,
                      total: autoBleKnownRoles.length
                    })
                  : !autoBleEnabled
                  ? tr('Poznati senzori su spremni ({connected}/{total})', 'Remembered sensors ready ({connected}/{total})', {
                      connected: autoBleConnectedCount,
                      total: autoBleKnownRoles.length
                    })
                  : tr('Brzo spajanje poznatih senzora ({connected}/{total})', 'Quick-connect remembered sensors ({connected}/{total})', {
                      connected: autoBleConnectedCount,
                      total: autoBleKnownRoles.length
                    })}
              </div>
              <div className="text-[11px] text-zinc-400 leading-tight mt-0.5">
                {autoBleStatus.active
                  ? tr('Zavrti pedale ili probudi trenažer/pulsmetar — spajanje kreće automatski.', 'Spin pedals or wake your trainer/HR monitor — pairing starts automatically.')
                  : autoBleKnownRoles.length === 0
                  ? autoBleEnabled
                    ? tr('Spoji trenažer, PowerMeter ili pulsmetar jednom na gornjoj traci — od idućeg puta spajat će se automatski.', 'Connect your trainer, PowerMeter, or HR monitor once in the top bar — next time they will reconnect automatically.')
                    : tr('Uključi Auto-BLE i jednom upari svoje senzore da ih ErgVibe zapamti za spajanje jednim klikom.', 'Enable Auto-BLE and pair your sensors once so ErgVibe remembers them for 1-click reconnection.')
                  : autoBleStatus.reason === 'timeout'
                  ? tr('Probudi senzore (zavrti pedale / pritisni tipku) pa klikni „Spoji sve” za novi pokušaj.', 'Wake your sensors (spin pedals / press button), then click "Connect All" to retry.')
                  : !autoBleEnabled
                  ? tr('Uključi Auto-BLE jednim klikom i automatski spoji spremljene uređaje u garaži.', 'Enable Auto-BLE in one click to connect your saved garage sensors automatically.')
                  : tr('Probudi trenažer / pedale / pulsmetar pa stisni „Spoji sve (Auto-BLE)”.', 'Wake your trainer / pedals / HR monitor, then press "Connect All (Auto-BLE)".')}
              </div>
            </div>
          </div>

          {autoBleKnownRoles.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {autoBleKnownRoles.map((role) => {
                const entry = knownBleDevices[role];
                const connected = Boolean(sensorMetaMap[role]?.connected);
                const isConnectingThis = autoBleStatus.connectingRole === role;
                const isWaitingThis = autoBleStatus.waitingRoles.includes(role);
                const sensorLabel = localizeSensorName(entry?.name) || autoBleRoleLabel(role);
                return (
                  <span
                    key={role}
                    className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[11px] font-mono ${
                      connected
                        ? 'bg-emerald-500/12 border-emerald-500/35 text-emerald-300'
                        : isConnectingThis
                        ? 'bg-sky-500/15 border-sky-400/45 text-sky-200'
                        : isWaitingThis
                        ? 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                        : 'bg-zinc-950/90 border-zinc-800 text-zinc-300'
                    }`}
                    title={`${autoBleRoleLabel(role)}: ${sensorLabel}`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        connected
                          ? 'bg-emerald-400'
                          : isConnectingThis
                          ? 'bg-sky-400 animate-pulse'
                          : isWaitingThis
                          ? 'bg-amber-400 animate-pulse'
                          : 'bg-zinc-600'
                      }`}
                    />
                    <span className="truncate max-w-[120px]">{sensorLabel}</span>
                  </span>
                );
              })}
            </div>
          )}

          <div className="flex items-center gap-1.5 ml-auto shrink-0">
            {autoBleKnownRoles.length === 0 ? (
              !autoBleEnabled ? (
                <button
                  type="button"
                  onClick={handleEnableAutoBleSetup}
                  className="flex items-center gap-1.5 px-3.5 py-1.5 short:py-1 rounded-lg bg-volt-400 hover:bg-volt-300 text-zinc-950 font-display font-bold uppercase tracking-wider text-xs shadow-volt-glow transition-all active:scale-95"
                >
                  <BluetoothConnected className="w-3.5 h-3.5 shrink-0" />
                  <span>{tr('Uključi Auto-BLE', 'Enable Auto-BLE')}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={connectTrainer}
                  className="flex items-center gap-1.5 px-3.5 py-1.5 short:py-1 rounded-lg bg-volt-400 hover:bg-volt-300 text-zinc-950 font-display font-bold uppercase tracking-wider text-xs shadow-volt-glow transition-all active:scale-95"
                >
                  <Bluetooth className="w-3.5 h-3.5 shrink-0" />
                  <span>{tr('Spoji trenažer', 'Connect Trainer')}</span>
                </button>
              )
            ) : autoBleStatus.active ? (
              <button
                type="button"
                onClick={() => stopAutoBleScan('user_stop')}
                className="flex items-center gap-1.5 px-3 py-1.5 short:py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 border border-amber-400/45 font-mono text-xs font-bold uppercase tracking-wider transition-colors"
              >
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                <span>{tr('Zaustavi čekanje', 'Stop waiting')}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleAutoBlePrimaryClick}
                className="flex items-center gap-1.5 px-3.5 py-1.5 short:py-1 rounded-lg bg-volt-400 hover:bg-volt-300 text-zinc-950 font-display font-bold uppercase tracking-wider text-xs shadow-volt-glow transition-all active:scale-95"
              >
                <BluetoothConnected className="w-3.5 h-3.5 shrink-0" />
                <span>{tr('Spoji sve (Auto-BLE)', 'Connect All (Auto-BLE)')}</span>
              </button>
            )}
            <button
              type="button"
              onClick={openBleDiagnosticModal}
              title={tr('Garaža Auto-BLE postavke i BLE Log', 'Garage Auto-BLE settings & BLE Log')}
              className="p-1.5 short:p-1 rounded-lg bg-zinc-950/80 hover:bg-zinc-900 text-zinc-400 hover:text-zinc-100 border border-zinc-800/90 transition-colors"
            >
              <Settings2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setDismissedPreRideAutoBle(true)}
              title={tr('Sakrij do idućeg otvaranja', 'Hide for now')}
              className="p-1.5 short:p-1 rounded-lg bg-zinc-950/80 hover:bg-zinc-900 text-zinc-500 hover:text-zinc-200 border border-zinc-800/90 transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* ZWIFT CLICK POSTAVKE, DIJAGNOSTIKA I KALIBRACIJA TIPKI */}
      {showClickSettings && (
        <div className="carbon-panel border-volt-400/35 rounded-xl p-3 md:p-4 space-y-2.5 shrink-0 animate-in fade-in">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 flex-wrap">
              <Gamepad2 className="w-4 h-4 text-volt-400 shrink-0" />
              <span className="text-xs md:text-sm font-display font-bold uppercase tracking-wider text-zinc-100">
                {tr('Virtualni Mjenjač · Zwift Click / Play / Ride', 'Virtual Shifting · Zwift Click / Play / Ride')}
              </span>
              {zwiftClickState.connected ? (
                <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-volt-400/15 text-volt-300 border border-volt-400/30">
                  {tr('SPOJEN · KLIKOVA: {count}', 'CONNECTED · CLICKS: {count}', { count: zwiftClickState.clickCount })}
                </span>
              ) : (
                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-zinc-900 text-zinc-400 border border-zinc-800">
                  {tr(
                    'Nije spojen — pritisni tipku na Clicku (plava LED pulsira) i klikni "Zwift Click"',
                    'Not connected — press a button on Click (blue LED flashes) and click "Zwift Click"'
                  )}
                </span>
              )}
              {zwiftClickState.connected && zwiftClickState.lastPacketHex && (
                <span className="text-[10px] font-mono text-zinc-400 bg-zinc-950 px-2 py-0.5 rounded border border-zinc-800">
                  BLE: {zwiftClickState.lastPacketHex}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => zwiftClickRef.current?.toggleSwapButtons()}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-lg border text-xs font-bold transition-colors ${
                  zwiftClickState.swapButtons
                    ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                    : 'bg-zinc-950 hover:bg-zinc-900 text-zinc-300 border-zinc-800'
                }`}
                title={tr('Zamijeni ulogu gornje i donje tipke ako je Zwift Click montiran naopako na volanu', 'Swap upper and lower buttons if Zwift Click is mounted upside-down on the handlebar')}
              >
                <ArrowUpDown className="w-3.5 h-3.5" />
                {zwiftClickState.swapButtons ? tr('Tipke: Obrnuto (-/+)', 'Buttons: Swapped (-/+)') : tr('Tipke: Standard (+/-)', 'Buttons: Standard (+/-)')}
              </button>

              <button
                type="button"
                onClick={toggleResPhysicsMode}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-lg border text-xs font-mono font-bold transition-colors ${
                  resPhysicsMode === 'SIM'
                    ? 'bg-sky-500/15 text-sky-300 border-sky-500/35'
                    : 'bg-volt-400/15 text-volt-300 border-volt-400/35'
                }`}
                title={tr('Odaberi šalje li virtualni mjenjač u RES modu linearni otpor kočnice (FTMS 0x04) ili simulirani nagib ceste (FTMS 0x11)', 'Choose whether virtual shifting in RES mode sends linear brake resistance (FTMS 0x04) or simulated road grade (FTMS 0x11)')}
              >
                {resPhysicsMode === 'RES' ? tr('RES: Kočnica (0x04)', 'RES: Resistance (0x04)') : tr('RES: Nagib SIM (0x11)', 'RES: Grade SIM (0x11)')}
              </button>

              {zwiftClickState.connected && zwiftClickState.calibrationStep === 'idle' && (
                <button
                  type="button"
                  onClick={() => zwiftClickRef.current?.startCalibration()}
                  className="px-2.5 py-1 rounded-lg bg-volt-400/15 hover:bg-volt-400/25 text-volt-300 border border-volt-400/35 text-xs font-bold transition-colors"
                  title={tr('Ručno nauči + i - tipku ako tvoj firmware koristi nestandardni kod', 'Manually teach + and - buttons if your firmware uses non-standard codes')}
                >
                  {tr('Kalibriraj +/-', 'Calibrate +/-')}
                </button>
              )}

              {zwiftClickState.hasCustomMap && zwiftClickState.calibrationStep === 'idle' && (
                <button
                  type="button"
                  onClick={() => zwiftClickRef.current?.clearCustomMap()}
                  className="flex items-center gap-1 px-2 py-1 rounded-lg bg-zinc-950 hover:bg-zinc-900 text-zinc-400 border border-zinc-800 text-xs font-bold"
                  title={tr('Vrati na tvorničko dekodiranje protokola', 'Restore factory protocol decoding')}
                >
                  <RotateCcw className="w-3 h-3" /> {tr('Reset mape', 'Reset map')}
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowClickSettings(false)}
                className="p-1 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800"
                title={tr('Sakrij postavke', 'Hide settings')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {zwiftClickState.calibrationStep !== 'idle' && (
            <div className="flex items-center justify-between gap-2 bg-volt-400/10 border border-volt-400/40 rounded-lg px-3 py-2 text-xs font-bold text-volt-300">
              <span>
                {zwiftClickState.calibrationStep === 'wait_plus' && tr('1/2 — Pritisni na Zwift Clicku tipku koju želiš za VIŠU brzinu (+)...', '1/2 — Press the button on Zwift Click you want for SHIFT UP (+)...')}
                {zwiftClickState.calibrationStep === 'wait_release' && tr('Odlično! Pusti tipku...', 'Great! Release the button...')}
                {zwiftClickState.calibrationStep === 'wait_minus' && tr('2/2 — Sada pritisni tipku koju želiš za NIŽU brzinu (-)...', '2/2 — Now press the button you want for SHIFT DOWN (-)...')}
              </span>
              <button
                type="button"
                onClick={() => zwiftClickRef.current?.cancelCalibration()}
                className="px-2.5 py-1 rounded bg-zinc-950 text-zinc-300 border border-zinc-800 text-xs"
              >
                {tr('Odustani', 'Cancel')}
              </button>
            </div>
          )}

          <div className="text-[11px] text-zinc-400 flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/80 pt-2">
            <span>
              <strong className="text-sky-300">{tr('RES mod (Slobodna vožnja):', 'RES Mode (Free Ride):')}</strong>{' '}
              {tr('kratki ', 'short ')}<code className="font-mono text-zinc-200">+/-</code>{' '}
              {tr('= brzine 1–24, držanje = brzi Multi-Shift.', '= gears 1–24, hold = fast Multi-Shift.')}
            </span>
            <span>
              <strong className="text-volt-300">{tr('ERG mod (Trening):', 'ERG Mode (Workout):')}</strong>{' '}
              {tr('kratki ', 'short ')}<code className="font-mono text-zinc-200">+/-</code>{' '}
              {tr('= ±2% intenzitet · dugi ', '= ±2% bias · long ')}<code className="font-mono text-zinc-200">+</code>{' '}
              {tr('= preskoči interval · dugi ', '= skip interval · long ')}<code className="font-mono text-zinc-200">-</code>{' '}
              {tr('= Start/Pauza.', '= Start/Pause.')}
            </span>
          </div>
        </div>
      )}

      {/* OPENBIKECONTROL (OBC) POSTAVKE I DIJAGNOSTIKA */}
      {showObcSettings && (
        <div className="carbon-panel border-teal-400/35 rounded-xl p-3 md:p-4 space-y-2.5 shrink-0 animate-in fade-in">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 flex-wrap">
              <Radio className="w-4 h-4 text-teal-400 shrink-0" />
              <span className="text-xs md:text-sm font-display font-bold uppercase tracking-wider text-zinc-100">
                OpenBikeControl (BLE)
              </span>
              {obcState.connected ? (
                <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-teal-500/15 text-teal-300 border border-teal-500/30">
                  {tr('SPOJEN · AKCIJA: {count}', 'CONNECTED · ACTIONS: {count}', { count: obcState.actionCount })}
                </span>
              ) : (
                <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-zinc-900 text-zinc-400 border border-zinc-800">
                  {tr(
                    'Nije spojen — uključi OBC kontroler ili BikeControl (BLE) i klikni "OBC"',
                    'Not connected — start an OBC controller or BikeControl (BLE) and click "OBC"'
                  )}
                </span>
              )}
              {obcState.connected && obcState.appInfoSent && (
                <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                  App Info OK
                </span>
              )}
              {obcState.connected && obcState.lastPacketHex && (
                <span className="text-[10px] font-mono text-zinc-400 bg-zinc-950 px-2 py-0.5 rounded border border-zinc-800">
                  BLE: {obcState.lastPacketHex}{obcState.lastActionLabel ? ` (${obcState.lastActionLabel})` : ''}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => obcRef.current?.toggleHaptics()}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-lg border text-xs font-bold transition-colors ${
                  obcState.hapticsEnabled
                    ? 'bg-teal-500/15 text-teal-300 border-teal-500/35'
                    : 'bg-zinc-950 hover:bg-zinc-900 text-zinc-400 border-zinc-800'
                }`}
                title={tr('Šalji vibracije (haptiku) natrag na kompatibilni kontroler pri promjeni brzine ili odbrojavanju', 'Send vibration (haptics) back to compatible controllers on shifts and countdowns')}
              >
                {obcState.hapticsEnabled
                  ? (obcState.connected && !obcState.hasHaptics ? tr('Haptika: ON (nije na uređaju)', 'Haptics: ON (N/A on device)') : tr('Haptika: ON', 'Haptics: ON'))
                  : tr('Haptika: OFF', 'Haptics: OFF')}
              </button>

              <button
                type="button"
                onClick={() => obcRef.current?.toggleSwapShiftButtons()}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-lg border text-xs font-bold transition-colors ${
                  obcState.swapShiftButtons
                    ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                    : 'bg-zinc-950 hover:bg-zinc-900 text-zinc-300 border-zinc-800'
                }`}
                title={tr('Zamijeni ulogu Shift Up i Shift Down signala', 'Swap Shift Up and Shift Down button signals')}
              >
                <ArrowUpDown className="w-3.5 h-3.5" />
                {obcState.swapShiftButtons ? tr('Shift: Obrnuto (-/+)', 'Shift: Swapped (-/+)') : tr('Shift: Standard (+/-)', 'Shift: Standard (+/-)')}
              </button>

              <button
                type="button"
                onClick={toggleResPhysicsMode}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-lg border text-xs font-mono font-bold transition-colors ${
                  resPhysicsMode === 'SIM'
                    ? 'bg-sky-500/15 text-sky-300 border-sky-500/35'
                    : 'bg-volt-400/15 text-volt-300 border-volt-400/35'
                }`}
                title={tr('Odaberi šalje li virtualni mjenjač u RES modu linearni otpor kočnice (FTMS 0x04) ili simulirani nagib ceste (FTMS 0x11)', 'Choose whether virtual shifting in RES mode sends linear brake resistance (FTMS 0x04) or simulated road grade (FTMS 0x11)')}
              >
                {resPhysicsMode === 'RES' ? tr('RES: Kočnica (0x04)', 'RES: Resistance (0x04)') : tr('RES: Nagib SIM (0x11)', 'RES: Grade SIM (0x11)')}
              </button>

              {!obcState.connected && (
                <button
                  type="button"
                  disabled={Boolean(bleConnectingType)}
                  onClick={() => connectObcDirect(true)}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-teal-500/15 hover:bg-teal-500/25 text-teal-300 border border-teal-500/35 text-xs font-bold transition-colors disabled:opacity-50"
                  title={tr('Prikaži sve BLE uređaje ako kontroler ne oglašava OBC UUID unaprijed', 'Show all BLE devices if the controller does not advertise the OBC UUID upfront')}
                >
                  <Search className="w-3 h-3" /> {tr('Svi BLE uređaji (OBC)', 'All BLE Devices (OBC)')}
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowObcSettings(false)}
                className="p-1 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800"
                title={tr('Sakrij postavke', 'Hide settings')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="text-[11px] text-zinc-400 flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800/80 pt-2">
            <span>
              <strong className="text-teal-300">{tr('Podržane OBC akcije:', 'Supported OBC actions:')}</strong>{' '}
              <code className="font-mono text-zinc-200">Shift +/-</code> ·{' '}
              <code className="font-mono text-zinc-200">Gear Set</code> ·{' '}
              <code className="font-mono text-zinc-200">ERG +/-</code> ·{' '}
              <code className="font-mono text-zinc-200">Skip / Prev</code> ·{' '}
              <code className="font-mono text-zinc-200">Pause / Resume</code> ·{' '}
              <code className="font-mono text-zinc-200">Mode ERG/RES</code> ·{' '}
              <code className="font-mono text-zinc-200">HUD</code>
            </span>
            <span className="text-zinc-500 font-mono text-[10px]">
              GATT d273f680 · Di2 / AXS / SB200 / BikeControl
            </span>
          </div>
        </div>
      )}

      {/* DIJAGNOSTIČKE OBAVIJESTI ZA BLE / FTMS / ASSIOMA UNO */}
      {isPowerConnected && ftmsStatus === 'unsupported' && (
        <div className="bg-amber-950/50 border border-amber-500/40 text-amber-200 rounded-xl px-3 py-2 text-xs font-semibold flex items-center justify-between gap-2 shrink-0">
          <span>
            {tr(
              '⚠️ Spojeni uređaj ({name}) ne nudi FTMS kontrolu otpora (ERG neće mijenjati otpor). Provjeri jesi li slučajno odabrao pedale umjesto Direta ili drži li druga aplikacija (Zwift / MyETraining / Garmin) aktivnu vezu s trenažerom.',
              '⚠️ Connected device ({name}) does not offer FTMS resistance control (ERG will not adjust resistance). Check if you accidentally picked pedals instead of your trainer, or if another app (Zwift / MyETraining / Garmin) is holding the trainer connection.',
              { name: localizeSensorName(trainerDeviceName) }
            )}
          </span>
        </div>
      )}

      {halfPowerDetected && !pmDoublePower && isPmConnected && isPowerConnected && (
        <div className="bg-amber-950/60 border border-amber-500/50 text-amber-200 rounded-xl px-3 py-2 text-xs font-semibold flex flex-wrap items-center justify-between gap-2 shrink-0">
          <span>
            {tr(
              '⚠️ PowerMeter ({pm} W) šalje ~50% snage trenažera ({tr} W) — jednostrana pedala (Assioma UNO) bez BLE ×2! Power Match korekcija je automatski pauzirana kako ne bi udvostručila otpor.',
              '⚠️ PowerMeter ({pm} W) reads ~50% of trainer power ({tr} W) — single-sided pedal (Assioma UNO) without BLE ×2! Power Match correction has been paused automatically to avoid doubling resistance.',
              { pm: pmPower, tr: currentPower }
            )}
          </span>
          <button
            onClick={togglePmDoublePower}
            className="px-3 py-1 rounded-lg bg-amber-400 hover:bg-amber-300 text-zinc-950 font-black text-xs shrink-0 transition-colors"
          >
            {tr('Uključi ×2 Uno odmah', 'Enable ×2 UNO now')}
          </button>
        </div>
      )}

      {/* BANNER NAKON OPORAVKA SESIJE: Ručni nastavak + brzi BLE reconnect */}
      {awaitingManualResume && !isFinished && !showStopPrompt && (
        <div className="carbon-panel border-amber-400/45 bg-amber-950/25 rounded-xl px-3 py-2 md:px-4 md:py-2.5 flex flex-wrap items-center justify-between gap-2.5 shrink-0 animate-in fade-in">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-1.5 rounded-lg bg-amber-400/15 border border-amber-400/35 text-amber-300 shrink-0">
              <RotateCcw className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="font-mono text-[10px] md:text-[11px] font-bold uppercase tracking-wider text-amber-300">
                {tr('TRENING OPORAVLJEN · PAUZIRANO NA {time}', 'WORKOUT RECOVERED · PAUSED AT {time}', { time: formatTime(elapsedTime) })}
              </div>
              <div className="text-[11px] md:text-xs text-zinc-300">
                {tr(
                  'Sat čeka tvoj ručni klik — mirno spoji senzore (i zavrti pedale za buđenje Assiome) bez automatskog pokretanja.',
                  'Timer is waiting for your manual start — reconnect your sensors (and spin the pedals to wake Assioma) without auto-starting.'
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 ml-auto">
            {recoveredSensors && (['trainer', 'pm', 'hr', 'click', 'obc']).map((sKey) => {
              const savedName = recoveredSensors[sKey];
              if (!savedName) return null;
              const info = sensorMetaMap[sKey];
              const isBusy = bleConnectingType === sKey;
              const displaySavedName = localizeSensorName(savedName);
              const connectFn =
                sKey === 'trainer' ? connectTrainer
                : sKey === 'pm' ? connectPowerMeter
                : sKey === 'hr' ? connectHR
                : sKey === 'obc' ? connectObc
                : connectZwiftClick;

              return (
                <button
                  key={sKey}
                  type="button"
                  disabled={Boolean(bleConnectingType) || info.connected}
                  onClick={() => {
                    if (!info.connected) connectFn();
                  }}
                  className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-mono font-bold transition-colors ${
                    info.connected
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35 cursor-default'
                      : 'bg-zinc-950 hover:bg-zinc-900 text-zinc-200 border-zinc-700 hover:border-amber-400/50'
                  }`}
                  title={
                    info.connected
                      ? tr('{name} je ponovno spojen', '{name} is reconnected', { name: displaySavedName })
                      : tr('Ponovno spoji {name}', 'Reconnect {name}', { name: displaySavedName })
                  }
                >
                  {isBusy ? (
                    <Loader2 className="w-3 h-3 animate-spin text-volt-400" />
                  ) : info.connected ? (
                    <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                  ) : (
                    <Bluetooth className="w-3 h-3 text-sky-400" />
                  )}
                  <span className="max-w-[120px] truncate">{displaySavedName}</span>
                </button>
              );
            })}

            <button
              type="button"
              onClick={handleManualResume}
              className="flex items-center gap-1.5 px-3.5 py-1.5 md:py-2 rounded-lg bg-volt-400 hover:bg-volt-300 text-zinc-950 font-display font-bold uppercase tracking-wider text-xs md:text-sm shadow-volt-glow transition-all active:scale-95 shrink-0"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>{tr('Nastavi trening', 'Resume workout')}</span>
            </button>
          </div>
        </div>
      )}

      {/* GLAVNI TELEMETRIJSKI GRID */}
      <div
        className={`grid gap-2 md:gap-3 short:gap-1.5 flex-[1.15] min-h-0 ${
          workoutRecipe.length > 1 && showIntervalList
            ? 'grid-cols-1 md:short:grid-cols-[235px_minmax(0,1fr)_205px] lg:grid-cols-[248px_minmax(0,1fr)_215px] xl:grid-cols-[276px_minmax(0,1fr)_240px]'
            : 'grid-cols-1 md:grid-cols-2 md:short:grid-cols-3 lg:grid-cols-3'
        }`}
        style={{ minHeight: 0 }}
      >
        {workoutRecipe.length > 1 && showIntervalList && (
          <div className="order-3 md:short:order-1 lg:order-1 min-h-0 max-h-[190px] md:short:max-h-none lg:max-h-none">
            <TrainerIntervalList
              workoutRecipe={workoutRecipe}
              currentStepIndex={currentStepIndex}
              stepElapsed={stepElapsed}
              stepRemaining={stepRemaining}
              ftpValue={ftpValue}
              ergIntensity={ergIntensity}
              stepCompletionMap={stepCompletionMap}
              isPlaying={isPlaying}
              isFinished={isFinished}
              displayStepName={displayStepName}
              onClose={() => setShowIntervalList(false)}
            />
          </div>
        )}

        <div
          className={`${
            workoutRecipe.length > 1 && showIntervalList
              ? 'order-1 md:short:order-2 lg:order-2'
              : 'md:col-span-2 md:short:col-span-2 lg:col-span-2'
          } carbon-panel bg-telemetry-grid rounded-xl p-2.5 md:p-4 short:p-2.5 vshort:p-2 flex flex-col relative overflow-hidden min-h-0`}
        >
          <div className={`absolute top-0 left-0 w-full h-[3px] ${getZoneColorForTrainer(currentStep.power)} transition-colors duration-500`} />

          {/* PLUTAJUĆI HUD ZA PROMJENU VIRTUALNE BRZINE / ZWIFT CLICK */}
          {shiftToast && (
            <div
              key={shiftToast.id}
              className={`absolute top-10 md:top-12 left-1/2 -translate-x-1/2 z-30 pointer-events-none px-4 py-1.5 rounded-lg border shadow-2xl flex items-center gap-2 font-mono animate-in fade-in zoom-in-95 ${
                shiftToast.tone === 'emerald'
                  ? 'bg-zinc-950/95 border-volt-400/60 text-volt-300'
                  : shiftToast.tone === 'amber'
                  ? 'bg-zinc-950/95 border-amber-400/60 text-amber-200'
                  : shiftToast.tone === 'cyan'
                  ? 'bg-zinc-950/95 border-sky-400/60 text-sky-200'
                  : 'bg-zinc-950/95 border-volt-400/50 text-zinc-100'
              }`}
            >
              <span className="text-sm md:text-base font-bold tracking-tight">{shiftToast.text}</span>
              {shiftToast.subtext && (
                <span className="text-[11px] md:text-xs font-medium opacity-80 border-l border-zinc-700 pl-2">
                  {shiftToast.subtext}
                </span>
              )}
            </div>
          )}

          <div className="flex justify-between items-start w-full z-10 shrink-0 gap-2">
            <div className="flex items-center gap-1.5 md:gap-2 mt-0.5 flex-wrap">
              <span className="text-zinc-400 font-medium uppercase tracking-wider text-[11px] short:text-[10px]">
                {usePmAsPrimary
                  ? `${tr('PM Snaga', 'PM Power')}${pmDoublePower ? ' (×2)' : ''}`
                  : (isPowerConnected ? tr('Snaga trenažera', 'Trainer Power') : tr('Snaga', 'Power'))}
              </span>
              <span className="text-[10px] font-mono text-zinc-500 bg-zinc-950/80 border border-zinc-800/80 px-1.5 py-0.5 rounded">
                {effectiveSmoothingSec}s
              </span>
              {powerMatchEnabled && isPmConnected && !(halfPowerDetected && !pmDoublePower) && (
                <span className="inline-flex items-center gap-1 bg-zinc-950/90 text-zinc-300 text-[10px] font-mono font-medium px-1.5 py-0.5 rounded border border-zinc-800">
                  <span className="w-1.5 h-1.5 rounded-full bg-violet-400" /> PID Match
                </span>
              )}
              {!powerMatchEnabled && isPmConnected && isPowerConnected && (
                <span className="inline-flex items-center gap-1 bg-zinc-950/90 text-zinc-400 text-[10px] font-mono font-medium px-1.5 py-0.5 rounded border border-zinc-800">
                  <span className="w-1.5 h-1.5 rounded-full bg-sky-400" /> {tr('Trenažer RAW', 'Trainer RAW')}
                </span>
              )}
              {zwiftClickState.connected && (
                <span className="inline-flex items-center gap-1 bg-zinc-950/90 text-zinc-300 text-[10px] font-mono font-medium px-1.5 py-0.5 rounded border border-zinc-800">
                  <span className="w-1.5 h-1.5 rounded-full bg-sky-400" /> Click
                </span>
              )}
              {obcState.connected && (
                <span className="inline-flex items-center gap-1 bg-zinc-950/90 text-zinc-300 text-[10px] font-mono font-medium px-1.5 py-0.5 rounded border border-zinc-800">
                  <span className="w-1.5 h-1.5 rounded-full bg-teal-400" /> OBC
                </span>
              )}
            </div>

            <div className="flex items-center gap-1 md:gap-1.5 bg-zinc-950/90 p-0.5 rounded-lg border border-zinc-800/90 shrink-0">
              <button
                onClick={toggleMode}
                title={tr('Prebaci između ERG i RES (Virtual Shifting) moda (tipka M)', 'Switch between ERG and RES (Virtual Shifting) mode (key M)')}
                className={`flex items-center gap-1 px-2.5 py-1 md:px-3 md:py-1.5 short:px-2 short:py-0.5 rounded-md text-[10px] md:text-xs font-mono font-semibold uppercase tracking-wider transition-colors active:scale-95 ${
                  controlMode === 'ERG'
                    ? 'bg-volt-400/15 text-volt-300 border border-volt-400/30'
                    : 'bg-sky-500/15 text-sky-300 border border-sky-500/30'
                }`}
              >
                <Settings2 className="w-3 h-3 md:w-3.5 md:h-3.5" />
                <span>{controlMode}</span>
              </button>
              <div className="w-px h-5 md:h-6 short:h-4 bg-zinc-800 mx-0.5" />
              {controlMode === 'ERG' ? (
                <div className="flex items-center gap-0.5 md:gap-1">
                  <button onClick={decreaseErg} title={tr('Smanji ERG intenzitet (-2%)', 'Decrease ERG bias (-2%)')} className="p-1 md:p-1.5 short:p-1 hover:bg-zinc-900 rounded text-zinc-400 hover:text-zinc-100 transition-colors active:scale-95">
                    <Minus className="w-3.5 h-3.5 md:w-4 md:h-4" />
                  </button>
                  <span className="w-11 md:w-14 short:w-11 text-center font-mono font-bold telemetry-num text-zinc-100 text-xs md:text-sm short:text-xs">{ergIntensity}%</span>
                  <button onClick={increaseErg} title={tr('Povećaj ERG intenzitet (+2%)', 'Increase ERG bias (+2%)')} className="p-1 md:p-1.5 short:p-1 hover:bg-zinc-900 rounded text-zinc-400 hover:text-zinc-100 transition-colors active:scale-95">
                    <Plus className="w-3.5 h-3.5 md:w-4 md:h-4" />
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-0.5 md:gap-1">
                  <button onClick={decreaseRes} title={tr('Niža brzina (-)', 'Shift down (-)')} className="p-1 md:p-1.5 short:p-1 hover:bg-zinc-900 rounded text-zinc-400 hover:text-zinc-100 transition-colors active:scale-95">
                    <Minus className="w-3.5 h-3.5 md:w-4 md:h-4" />
                  </button>
                  <div className="min-w-[60px] md:min-w-[78px] short:min-w-[64px] text-center leading-none">
                    <div className="font-mono font-bold telemetry-num text-sky-300 text-xs md:text-sm short:text-xs">G{virtualGear}/{VIRTUAL_GEAR_MAX}</div>
                    <div className="text-[9px] font-mono telemetry-num text-zinc-500 mt-0.5 vshort:hidden">
                      {resPhysicsMode === 'SIM' ? `${simulatedGrade > 0 ? '+' : ''}${simulatedGrade.toFixed(1)}%` : `${resistanceLevel}%`}
                    </div>
                  </div>
                  <button onClick={increaseRes} title={tr('Viša brzina (+)', 'Shift up (+)')} className="p-1 md:p-1.5 short:p-1 hover:bg-zinc-900 rounded text-zinc-400 hover:text-zinc-100 transition-colors active:scale-95">
                    <Plus className="w-3.5 h-3.5 md:w-4 md:h-4" />
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-col flex-1 items-center justify-center min-h-0 w-full z-10 py-1 short:py-0.5">
            <div className="flex items-baseline gap-2 md:gap-3 shrink-1 min-h-0">
              <div className={`text-[clamp(48px,11.5vh,152px)] short:text-[clamp(42px,9.8vh,98px)] vshort:text-[clamp(36px,8.6vh,72px)] font-display font-bold telemetry-num leading-[0.9] tracking-tight transition-colors ${controlMode === 'RES' && isPlaying ? 'text-sky-400' : getPowerColor()}`}>
                {displayPower}
              </div>
              <div className="flex flex-col items-start pb-1">
                <span className="text-lg md:text-2xl lg:text-3xl short:text-xl font-mono font-semibold text-zinc-500 leading-none">W</span>
                {profile?.weight > 0 && (
                  <span className="text-[10px] md:text-xs short:text-[10px] font-mono telemetry-num text-zinc-400 mt-1 bg-zinc-950/80 px-1.5 py-0.5 rounded border border-zinc-800/80">
                    {(displayPower / profile.weight).toFixed(2)} W/kg
                  </span>
                )}
              </div>
            </div>

            {isPmConnected && isPowerConnected && (
              <div className="text-[11px] short:text-[10px] font-mono telemetry-num text-zinc-400 mb-0.5 flex items-center gap-2 flex-wrap justify-center">
                <span>{tr('Trenažer:', 'Trainer:')} <strong className="text-zinc-200">{currentPower}W</strong></span>
                <span className="text-zinc-700">·</span>
                <span>{tr('Pedale', 'Pedals')}{pmDoublePower ? '(×2)' : ''}: <strong className="text-violet-300">{effectivePmPower}W</strong></span>
                <span className="text-zinc-700">·</span>
                <span>
                  Δ{' '}
                  <strong className={Math.abs(effectivePmPower - currentPower) > 15 ? 'text-amber-400' : 'text-volt-400'}>
                    {effectivePmPower - currentPower > 0 ? '+' : ''}{effectivePmPower - currentPower}W
                  </strong>
                </span>
              </div>
            )}

            <div className="w-full max-w-lg mt-1 md:mt-2 short:mt-1 bg-zinc-950/75 px-3.5 md:px-5 short:px-3 py-2 md:py-2.5 short:py-1.5 vshort:py-1 rounded-lg border border-zinc-800/80 shrink-0">
              {controlMode === 'ERG' ? (
                !hasValidFtp ? (
                  <span className="text-rose-400 font-mono font-bold text-xs md:text-sm flex items-center justify-center gap-2">
                    ⚠️ <span className="hidden sm:inline">{tr('Nije unesen FTP — koristi se zadanih 200 W.', 'No FTP set — using default 200 W.')}</span><span className="sm:hidden">{tr('Unesi FTP!', 'Set FTP!')}</span>
                  </span>
                ) : (() => {
                  let powerDelta = 0;
                  let isLocked = false;
                  if (isStepRange) {
                    if (displayPower >= minTargetWatts && displayPower <= maxTargetWatts) {
                      isLocked = true;
                      powerDelta = 0;
                    } else if (displayPower < minTargetWatts) {
                      powerDelta = displayPower - minTargetWatts;
                    } else {
                      powerDelta = displayPower - maxTargetWatts;
                    }
                  } else {
                    powerDelta = displayPower - activeTargetPower;
                    isLocked = Math.abs(powerDelta) <= 8;
                  }

                  const absDelta = Math.abs(powerDelta);
                  const clampedDelta = Math.max(-35, Math.min(35, powerDelta));
                  const needlePct = (isPlaying || displayPower > 0) ? ((clampedDelta + 35) / 70) * 100 : 50;

                  const nextStep = currentStepIndex < workoutRecipe.length - 1 ? workoutRecipe[currentStepIndex + 1] : null;
                  const nextWattsStr = nextStep
                    ? (nextStep.isRange && nextStep.powerMin !== nextStep.powerMax
                        ? `${Math.round((nextStep.powerMin / 100) * ftpValue * (ergIntensity / 100))}–${Math.round((nextStep.powerMax / 100) * ftpValue * (ergIntensity / 100))} W`
                        : `${Math.round((nextStep.power / 100) * ftpValue * (ergIntensity / 100))} W`)
                    : null;

                  return (
                    <div className="flex flex-col gap-1.5 short:gap-1">
                      <div className="flex items-center justify-between gap-2 text-xs md:text-sm short:text-xs font-mono telemetry-num">
                        <div className="flex items-center gap-1.5">
                          <span className="text-zinc-500 text-[10px] md:text-xs short:text-[10px] uppercase">{tr('Cilj', 'Target')}</span>
                          <span className="text-zinc-100 font-bold text-sm md:text-base short:text-sm">
                            {isStepRange ? `${minTargetWatts}–${maxTargetWatts} W` : `${activeTargetPower} W`}
                          </span>
                          {powerMatchEnabled && isPmConnected && !(halfPowerDetected && !pmDoublePower) && (
                            <span className="text-violet-400 text-[10px] font-bold">⟳PM</span>
                          )}
                        </div>

                        <span className={`text-[10px] md:text-xs short:text-[10px] font-semibold px-2 py-0.5 rounded border ${
                          !isPlaying && displayPower === 0
                            ? 'text-zinc-500 border-zinc-800 bg-zinc-900'
                            : isLocked
                            ? 'text-volt-400 border-volt-400/30 bg-volt-400/10'
                            : absDelta <= 22
                            ? 'text-amber-300 border-amber-500/30 bg-amber-500/10'
                            : 'text-rose-400 border-rose-500/30 bg-rose-500/10'
                        }`}>
                          {!isPlaying && displayPower === 0
                            ? 'READY'
                            : isLocked
                            ? (isStepRange ? tr('LOCKED (U RASPONU)', 'LOCKED (IN RANGE)') : `LOCKED (${powerDelta > 0 ? '+' : ''}${powerDelta}W)`)
                            : `Δ ${powerDelta > 0 ? '+' : ''}${powerDelta}W`}
                        </span>

                        <div className="flex items-center gap-1 text-right">
                          <span className="text-zinc-500 text-[10px] md:text-xs short:text-[10px] uppercase">{tr('Sljedeći', 'Next')}</span>
                          <span className="text-zinc-300 font-bold text-xs md:text-sm short:text-xs">
                            {nextWattsStr !== null ? nextWattsStr : tr('Kraj', 'End')}
                          </span>
                        </div>
                      </div>

                      {/* Horizontalni Target Lock indikator (±35 W raspon) */}
                      <div className="relative h-2 short:h-1.5 w-full rounded-full bg-zinc-900 border border-zinc-800/80 overflow-hidden">
                        <div className="absolute inset-y-0 left-[38.5%] right-[38.5%] bg-volt-400/15 border-x border-volt-400/25" />
                        <div className="absolute inset-y-0 left-1/2 w-px bg-zinc-500/60 -translate-x-1/2" />
                        <div
                          className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3 short:w-2.5 short:h-2.5 rounded-full transition-all duration-300 ${
                            !isPlaying && displayPower === 0
                              ? 'bg-zinc-600'
                              : absDelta <= 8
                              ? 'bg-volt-400'
                              : absDelta <= 22
                              ? 'bg-amber-400'
                              : 'bg-rose-500'
                          }`}
                          style={{ left: `${needlePct}%` }}
                        />
                      </div>
                    </div>
                  );
                })()
              ) : (
                <div className="flex flex-col items-center gap-1.5 short:gap-1 py-0.5">
                  <div className="flex items-center gap-2.5 flex-wrap justify-center leading-tight font-mono telemetry-num">
                    <span className="text-zinc-200 font-bold text-xs md:text-sm short:text-xs">
                      {tr('Brzina', 'Gear')} <span className="text-volt-400 text-sm md:text-base short:text-sm">{virtualGear}</span>
                      <span className="text-zinc-500 text-xs">/{VIRTUAL_GEAR_MAX}</span>
                    </span>
                    <span className="text-zinc-700">·</span>
                    <span className="text-sky-300 text-xs md:text-sm short:text-xs font-semibold">
                      {resPhysicsMode === 'SIM'
                        ? `${tr('Nagib', 'Grade')} ${simulatedGrade > 0 ? '+' : ''}${simulatedGrade.toFixed(1)}%`
                        : `${tr('Otpor', 'Resistance')} ${resistanceLevel}%`}
                    </span>
                    <button
                      type="button"
                      onClick={toggleResPhysicsMode}
                      title={tr('Prebaci način otpora između linearne kočnice (0x04) i simulacije nagiba (0x11)', 'Switch resistance mode between linear brake (0x04) and grade simulation (0x11)')}
                      className="text-[10px] font-mono font-semibold uppercase tracking-wider px-2 py-0.5 rounded bg-zinc-900 hover:bg-zinc-800 text-zinc-300 border border-zinc-700 transition-colors"
                    >
                      {resPhysicsMode === 'SIM' ? 'SIM 0x11' : 'RES 0x04'}
                    </button>
                  </div>
                  <div className="flex items-center gap-0.5 w-full justify-center" aria-hidden="true">
                    {Array.from({ length: VIRTUAL_GEAR_MAX }, (_, idx) => {
                      const g = idx + 1;
                      const active = g <= virtualGear;
                      const isCurrent = g === virtualGear;
                      return (
                        <span
                          key={g}
                          className={`h-1.5 short:h-1 rounded-sm transition-all ${
                            isCurrent
                              ? 'w-3 bg-volt-400'
                              : active
                              ? 'w-1.5 bg-sky-400/70'
                              : 'w-1 bg-zinc-800'
                          }`}
                        />
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className={`flex sm:flex-col md:flex-row md:short:flex-col lg:flex-col gap-2 md:gap-3 short:gap-1.5 shrink-1 min-h-0 ${workoutRecipe.length > 1 && showIntervalList ? 'order-2 md:short:order-3 lg:order-3' : ''}`}>
          <div className="carbon-panel rounded-xl p-2.5 md:p-3.5 short:p-2 vshort:py-1.5 vshort:px-2.5 flex-1 flex flex-col justify-between relative group hover:border-zinc-700 transition-colors min-h-0">
            <div className="flex items-center justify-between w-full">
              <span className="text-zinc-400 font-medium uppercase tracking-wider text-[11px] short:text-[10px] flex items-center gap-1.5">
                <Heart className="w-3.5 h-3.5 text-rose-500" /> {tr('Puls', 'Heart Rate')}
              </span>
              {isHrConnected && profile?.maxHr > 0 && displayHR > 0 && (
                <span className="text-[10px] font-mono telemetry-num text-rose-300 bg-rose-500/10 border border-rose-500/20 px-1.5 py-0.5 rounded">
                  {Math.round((displayHR / profile.maxHr) * 100)}% MAX
                </span>
              )}
            </div>
            <div className="flex items-baseline justify-center gap-1.5 my-auto shrink-1 min-h-0">
              <div className={`text-[clamp(34px,7.5vh,90px)] short:text-[clamp(28px,6.2vh,60px)] vshort:text-[clamp(26px,5.5vh,48px)] font-display font-bold telemetry-num leading-none ${isHrConnected ? 'text-zinc-100' : 'text-zinc-700'}`}>
                {displayHR}
              </div>
              <span className="text-xs md:text-sm short:text-xs font-mono font-semibold text-zinc-500 pb-0.5">BPM</span>
            </div>
          </div>

          <div className="carbon-panel rounded-xl p-2.5 md:p-3.5 short:p-2 vshort:py-1.5 vshort:px-2.5 flex-1 flex flex-col justify-between relative group hover:border-zinc-700 transition-colors min-h-0">
            <div className="flex items-center justify-between w-full">
              <span className="text-zinc-400 font-medium uppercase tracking-wider text-[11px] short:text-[10px] flex items-center gap-1.5">
                <Zap className="w-3.5 h-3.5 text-volt-400" /> {tr('Kadenca', 'Cadence')}
              </span>
              {(isPmConnected || isPowerConnected) && displayCadence > 0 && (
                <span className="text-[10px] font-mono telemetry-num text-zinc-400 bg-zinc-950/90 border border-zinc-800 px-1.5 py-0.5 rounded">
                  {displayCadence >= 85 && displayCadence <= 98 ? 'OPTIMAL' : displayCadence < 85 ? 'GRIND' : 'SPIN'}
                </span>
              )}
            </div>
            <div className="flex items-baseline justify-center gap-1.5 my-auto shrink-1 min-h-0">
              <div className={`text-[clamp(34px,7.5vh,90px)] short:text-[clamp(28px,6.2vh,60px)] vshort:text-[clamp(26px,5.5vh,48px)] font-display font-bold telemetry-num leading-none ${(isPmConnected || isPowerConnected) ? 'text-zinc-100' : 'text-zinc-700'}`}>
                {displayCadence}
              </div>
              <span className="text-xs md:text-sm short:text-xs font-mono font-semibold text-zinc-500 pb-0.5">RPM</span>
            </div>
          </div>
        </div>
      </div>

      {/* COGGAN TELEMETRIJSKA TRAKA */}
      <div className="carbon-panel rounded-xl px-2 md:px-4 py-1.5 md:py-2 short:py-1 shrink-0 overflow-x-auto hide-scrollbar">
        <div className={`grid grid-cols-4 divide-x divide-zinc-800/80 min-w-[300px] text-center font-mono telemetry-num ${getZoneTextColor(currentStep.power)}`}>
          <div className="px-2 flex flex-col sm:flex-row items-center justify-center sm:gap-2">
            <span className="text-[10px] text-zinc-500 font-medium tracking-wider uppercase">NP</span>
            <span className="text-xs md:text-base short:text-sm font-bold">{liveMetrics.np} W</span>
          </div>
          <div className="px-2 flex flex-col sm:flex-row items-center justify-center sm:gap-2">
            <span className="text-[10px] text-zinc-500 font-medium tracking-wider uppercase">IF</span>
            <span className="text-xs md:text-base short:text-sm font-bold">{liveMetrics.ifFactor}</span>
          </div>
          <div className="px-2 flex flex-col sm:flex-row items-center justify-center sm:gap-2">
            <span className="text-[10px] text-zinc-500 font-medium tracking-wider uppercase">TSS</span>
            <span className="text-xs md:text-base short:text-sm font-bold">{liveMetrics.tss}</span>
          </div>
          <div className="px-2 flex flex-col sm:flex-row items-center justify-center sm:gap-2">
            <span className="text-[10px] text-zinc-500 font-medium tracking-wider uppercase">WORK</span>
            <span className="text-xs md:text-base short:text-sm font-bold">{liveMetrics.workKj} kJ</span>
          </div>
        </div>
      </div>

      {/* DONJI PANEL: Trening grafikon i transport kontrole */}
      <div className="carbon-panel rounded-xl p-2 md:p-3 short:p-2 vshort:p-1.5 flex flex-col flex-1 min-h-[155px] short:min-h-[138px] vshort:min-h-[124px]">
        <div className="flex flex-col md:flex-row md:items-center justify-between px-1 mb-1.5 md:mb-2 short:mb-1 gap-1.5 md:gap-2 shrink-0">
          <div className="flex flex-col sm:flex-row items-center sm:items-start md:items-center gap-2 md:gap-3 short:gap-2">
            <div className="flex items-center bg-zinc-950/90 rounded-xl p-1 short:p-0.5 border border-zinc-800/90 mx-auto sm:mx-0 gap-1">
              <button
                onClick={handleStopClick}
                className="w-8 h-8 md:w-10 md:h-10 short:w-8 short:h-8 rounded-lg flex items-center justify-center transition-colors hover:bg-rose-500/15 text-zinc-400 hover:text-rose-400"
                title={tr('Prekini trening', 'End workout')}
              >
                <Square className="w-3.5 h-3.5 md:w-4 md:h-4 short:w-3.5 short:h-3.5" fill="currentColor" />
              </button>
              <button
                onClick={togglePlayPause}
                className={`w-10 h-10 md:w-12 md:h-11 short:w-10 short:h-8 rounded-lg flex items-center justify-center transition-all shrink-0 ${
                  isPlaying
                    ? 'bg-zinc-800 border border-zinc-700 hover:bg-zinc-700 text-volt-400'
                    : isAutoPaused
                    ? 'bg-amber-400 hover:bg-amber-300 text-zinc-950 ring-2 ring-amber-400/50'
                    : 'bg-volt-400 hover:bg-volt-300 text-zinc-950 shadow-volt-glow'
                }`}
                title={
                  awaitingManualResume
                    ? tr('Nastavi oporavljeni trening (Space)', 'Resume recovered workout (Space)')
                    : isAutoPaused
                    ? tr('Auto-Pauza aktivna — zavrti pedale ili klikni za nastavak (Space)', 'Auto-Paused — resume pedaling or click to continue (Space)')
                    : tr('Pokreni / Pauziraj (Space)', 'Start / Pause (Space)')
                }
              >
                {isPlaying ? <Pause className="w-4 h-4 md:w-5 md:h-5 short:w-4 short:h-4" fill="currentColor" /> : <Play className="w-4 h-4 md:w-5 md:h-5 short:w-4 short:h-4 ml-0.5" fill="currentColor" />}
              </button>
              <button
                onClick={handleSkip}
                className="w-8 h-8 md:w-10 md:h-10 short:w-8 short:h-8 rounded-lg flex items-center justify-center transition-colors hover:bg-zinc-900 text-zinc-400 hover:text-zinc-100"
                title={tr('Preskoči na idući interval (S)', 'Skip to next interval (S)')}
              >
                <FastForward className="w-3.5 h-3.5 md:w-4 md:h-4 short:w-3.5 short:h-3.5" fill="currentColor" />
              </button>
            </div>
            <div className="text-center sm:text-left">
              <div className="text-[10px] short:text-[9px] font-medium text-zinc-500 uppercase tracking-wider mb-0.5 short:mb-0 flex flex-wrap items-center justify-center sm:justify-start gap-2">
                <span>{tr('Aktivni blok', 'Active Block')} · <span className="font-mono">{currentStepIndex + 1}/{workoutRecipe.length}</span></span>
                {isAutoPaused && !isPlaying && (
                  <span className="inline-flex items-center gap-1 text-amber-300 bg-amber-500/15 border border-amber-400/40 px-1.5 py-0.5 rounded font-mono text-[9px] font-semibold animate-pulse">
                    <Pause className="w-2.5 h-2.5" fill="currentColor" />
                    {tr('Auto-pauza · zavrti pedale', 'Auto-paused · pedal to resume')}
                  </span>
                )}
              </div>
              <div className="text-sm md:text-base lg:text-lg short:text-sm font-sans font-semibold text-zinc-100 flex flex-wrap items-center justify-center sm:justify-start gap-1.5 md:gap-2 leading-tight">
                <span>{displayStepName(currentStep.name)}</span>
                <span className="text-volt-400 font-mono text-xs md:text-sm short:text-xs font-semibold">
                  {isStepRange
                    ? `@${Math.round(currentStep.powerMin * (ergIntensity / 100))}–${Math.round(currentStep.powerMax * (ergIntensity / 100))}% FTP`
                    : `@${Math.round(currentStep.power * (ergIntensity / 100))}% FTP`}
                </span>
                <button
                  onClick={handleExtend}
                  title={tr('Produži trenutni blok za 5 min', 'Extend current block by 5 min')}
                  className="bg-zinc-950 text-zinc-300 hover:text-volt-300 hover:border-volt-400/40 border border-zinc-800 text-[10px] font-mono font-semibold px-2 py-0.5 rounded-md transition-colors flex items-center gap-0.5 shrink-0"
                >
                  <Plus className="w-2.5 h-2.5" /> 5m
                </button>
              </div>
            </div>
          </div>
          <div className="text-center md:text-right border-t border-zinc-800/60 md:border-t-0 pt-1 md:pt-0 shrink-0 flex md:flex-col items-center md:items-end justify-between md:justify-end gap-2 md:gap-0">
            <div className="text-[10px] short:text-[9px] font-medium text-zinc-500 uppercase tracking-wider md:mb-0.5 short:mb-0">
              {tr('Preostalo u bloku', 'Interval Remaining')}
            </div>
            <div className={`text-xl md:text-3xl lg:text-4xl short:text-2xl vshort:text-xl font-display font-bold telemetry-num tracking-tight leading-none ${isPlaying ? 'text-volt-400' : 'text-zinc-500'}`}>
              {formatTime(stepRemaining)}
            </div>
          </div>
        </div>

        <div className="relative flex-1 flex flex-col min-h-0">
          <TrainerGraph
            workoutRecipe={workoutRecipe}
            workoutHistory={workoutHistory}
            totalDuration={totalDuration}
            progressPercent={progressPercent}
            profile={profile}
            ergIntensity={ergIntensity}
            currentStepIndex={currentStepIndex}
          />

          {/* PLUTAJUĆI SAŽETAK ODRAĐENOG INTERVALA (TrainerRoad stil) */}
          {intervalSummary && !isFinished && !showExtendPrompt && !showStopPrompt && (
            <div className="absolute inset-x-2 md:inset-x-4 top-1/2 -translate-y-1/2 z-30 flex justify-center pointer-events-none">
              <div
                key={intervalSummary.id}
                className={`pointer-events-auto relative overflow-hidden w-full max-w-xl rounded-xl bg-zinc-950/92 backdrop-blur-md border shadow-[0_14px_42px_rgba(0,0,0,0.78)] px-3.5 py-2.5 md:px-4 md:py-3 short:py-2 animate-in fade-in slide-in-from-bottom-2 duration-300 ${
                  intervalSummary.accuracyTone === 'volt'
                    ? 'border-volt-400/45 shadow-[0_0_24px_rgba(var(--accent-400),0.16)]'
                    : intervalSummary.accuracyTone === 'amber'
                    ? 'border-amber-400/45 shadow-[0_0_24px_rgba(245,158,11,0.16)]'
                    : 'border-rose-500/45 shadow-[0_0_24px_rgba(244,63,94,0.16)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-1.5 short:mb-1">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        intervalSummary.accuracyTone === 'volt'
                          ? 'bg-volt-400 shadow-[0_0_8px_rgba(var(--accent-400),0.9)]'
                          : intervalSummary.accuracyTone === 'amber'
                          ? 'bg-amber-400'
                          : 'bg-rose-400'
                      }`}
                    />
                    <span className="text-[10px] font-mono font-bold uppercase tracking-[0.16em] text-zinc-400 shrink-0">
                      {tr('ODRAĐEN BLOK', 'INTERVAL COMPLETE')} #{intervalSummary.stepNumber}
                    </span>
                    <span className="text-xs md:text-sm font-display font-bold uppercase tracking-wide text-zinc-100 truncate">
                      {displayStepName(intervalSummary.name)}
                    </span>
                    <span className="hidden sm:inline text-[10px] font-mono telemetry-num text-zinc-400 bg-zinc-900 border border-zinc-800 px-1.5 py-0.5 rounded shrink-0">
                      {formatTime(intervalSummary.durationSec)}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <span
                      className={`text-[10px] font-mono font-bold telemetry-num px-1.5 py-0.5 rounded border ${
                        intervalSummary.accuracyTone === 'volt'
                          ? 'bg-volt-400/15 text-volt-300 border-volt-400/35'
                          : intervalSummary.accuracyTone === 'amber'
                          ? 'bg-amber-500/15 text-amber-300 border-amber-400/35'
                          : 'bg-rose-500/15 text-rose-300 border-rose-500/35'
                      }`}
                    >
                      {intervalSummary.compliancePct}% · {intervalSummary.deltaWatts > 0 ? `+${intervalSummary.deltaWatts}W` : `${intervalSummary.deltaWatts}W`}
                    </span>
                    <button
                      type="button"
                      onClick={dismissIntervalSummary}
                      title={tr('Zatvori sažetak', 'Dismiss summary')}
                      className="p-0.5 rounded text-zinc-500 hover:text-zinc-200 hover:bg-zinc-800 transition-colors"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3 md:gap-5 font-mono telemetry-num">
                  <div className="flex items-baseline gap-2 min-w-0">
                    <span className="text-[10px] uppercase tracking-widest text-zinc-500">{tr('SNAGA', 'POWER')}</span>
                    <span
                      className={`text-xl md:text-2xl short:text-lg font-display font-bold leading-none ${
                        intervalSummary.accuracyTone === 'volt'
                          ? 'text-volt-400'
                          : intervalSummary.accuracyTone === 'amber'
                          ? 'text-amber-300'
                          : 'text-rose-400'
                      }`}
                    >
                      {intervalSummary.avgPower}
                      <span className="text-xs font-mono text-zinc-400 ml-0.5">W</span>
                    </span>
                    <span className="text-[11px] text-zinc-500 truncate">
                      / {tr('cilj', 'tgt')} {intervalSummary.targetLabel}
                    </span>
                  </div>

                  <div className="flex items-center gap-3 md:gap-4 shrink-0">
                    {intervalSummary.avgHr > 0 && (
                      <div className="flex items-baseline gap-1.5">
                        <Heart className="w-3 h-3 text-rose-400 self-center shrink-0" />
                        <span className="text-lg md:text-xl short:text-base font-display font-bold text-rose-300 leading-none">
                          {intervalSummary.avgHr}
                        </span>
                        <span className="text-[10px] text-zinc-500">BPM</span>
                      </div>
                    )}
                    {intervalSummary.avgCadence > 0 && (
                      <div className="flex items-baseline gap-1.5">
                        <Zap className="w-3 h-3 text-volt-400 self-center shrink-0" />
                        <span className="text-lg md:text-xl short:text-base font-display font-bold text-zinc-100 leading-none">
                          {intervalSummary.avgCadence}
                        </span>
                        <span className="text-[10px] text-zinc-500">RPM</span>
                      </div>
                    )}
                  </div>
                </div>

                <div
                  className={`absolute bottom-0 left-0 right-0 h-0.5 origin-left ${
                    intervalSummary.accuracyTone === 'volt'
                      ? 'bg-volt-400/80'
                      : intervalSummary.accuracyTone === 'amber'
                      ? 'bg-amber-400/80'
                      : 'bg-rose-400/80'
                  }`}
                  style={{
                    animation: `interval-summary-drain ${intervalSummary.displayMs}ms linear forwards`
                  }}
                />
              </div>
            </div>
          )}
        </div>

        <div className="flex justify-between items-center px-3 md:px-4 py-1.5 md:py-2 short:py-1 bg-zinc-950 rounded-b-lg border-x border-b border-zinc-800 shrink-0">
          <div className="text-[10px] md:text-xs short:text-[10px] font-mono font-bold uppercase tracking-widest text-zinc-500 flex items-baseline gap-2">
            <span>{tr('PROTEKLO:', 'ELAPSED:')}</span>
            <span className="text-zinc-100 text-sm md:text-lg lg:text-xl short:text-base font-display font-bold telemetry-num tracking-tight leading-none">{formatTime(elapsedTime)}</span>
          </div>

          <div className="hidden sm:flex items-center gap-3 font-mono telemetry-num text-[10px] text-zinc-500">
            <div className="flex items-center gap-2">
              <span>{tr('NAPREDAK', 'PROGRESS')}</span>
              <span className="text-zinc-300 font-bold">{Math.min(100, Math.round(progressPercent))}%</span>
            </div>
            {hasActiveRecoverableSession && lastAutosaveTime && (
              <span
                className="inline-flex items-center gap-1 text-emerald-400/80 bg-emerald-500/10 border border-emerald-500/20 px-1.5 py-0.5 rounded"
                title={tr('Lokalni autosave aktivan (zadnji zapis: {time})', 'Local autosave active (last save: {time})', {
                  time: lastAutosaveTime.toLocaleTimeString(locale)
                })}
              >
                <ShieldCheck className="w-3 h-3" />
                <span>AUTOSAVE</span>
              </span>
            )}
          </div>

          <div className="text-[10px] md:text-xs short:text-[10px] font-mono font-bold uppercase tracking-widest text-zinc-400 flex items-baseline gap-2 text-right">
            <span>{tr('PREOSTALO UKUPNO:', 'TOTAL REMAINING:')}</span>
            <span className="text-volt-400 text-sm md:text-lg lg:text-xl short:text-base font-display font-bold telemetry-num tracking-tight leading-none">{formatTime(Math.max(0, totalDuration - elapsedTime))}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
