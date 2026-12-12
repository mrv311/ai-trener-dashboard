import React, { useState } from 'react';
import {
  Settings,
  Bluetooth,
  BluetoothConnected,
  User,
  Link as LinkIcon,
  SlidersHorizontal,
  HelpCircle,
  Activity,
  Heart,
  Gamepad2,
  Radio,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Battery,
  X,
  FileText,
  Copy,
  Volume2,
  Palette,
  Download,
  BookOpen,
  Monitor,
  Keyboard,
  Search,
  ChevronRight,
  Zap,
  ShieldCheck,
} from 'lucide-react';
import ProfileTab from './ProfileTab';
import ConnectionsTab from './ConnectionsTab';
import { BLE_SENSOR_ROLES } from '../services/bleAutoConnectService';
import { UI_THEMES } from '../utils/themeConfig';
import { useI18n } from '../i18n/I18nContext';
import LanguageSwitcher from '../i18n/LanguageSwitcher';

const POWER_SMOOTHING_OPTIONS = [1, 3, 5, 10];

export default function SettingsTab({
  activeSection = 'devices',
  onSectionChange,
  bleStatus = null,
  bleControllerRef = null,
  powerSmoothingSec = 3,
  setPowerSmoothingSec,
  intervalBeepsEnabled = true,
  setIntervalBeepsEnabled,
  uiTheme = 'titanium',
  setUiTheme,
  uiQuietGlow = false,
  setUiQuietGlow,
  isDesktopApp = false,
  onOpenDesktopModal,
  onOpenLandingGuide,
  onOpenTrainer,
  // ProfileTab props
  profile,
  setProfile,
  workouts = [],
  userId,
  userEmail,
  intervalsId,
  intervalsKey,
  intervalsConnected,
  athleteInfo,
  onOpenAuthModal,
  onOpenOnboarding,
  onNavigateToCalendar,
  // ConnectionsTab props
  connectionStatus,
  connectionError,
  setId,
  setKey,
  onSaveIntervals,
  onDisconnectIntervals,
  stravaConnection,
  onUpdateStravaConnection,
  onDisconnectStrava,
}) {
  const { tr, isEn } = useI18n();
  const [bleFlagCopied, setBleFlagCopied] = useState(false);

  const ctrl = bleControllerRef?.current;
  const isDesktop = Boolean(bleStatus?.isDesktopApp ?? isDesktopApp);
  const isPowerConnected = Boolean(bleStatus?.isPowerConnected);
  const isPmConnected = Boolean(bleStatus?.isPmConnected);
  const isHrConnected = Boolean(bleStatus?.isHrConnected);
  const isHrReconnecting = Boolean(bleStatus?.isHrReconnecting);
  const hrDeviceName = bleStatus?.hrDeviceName || '';
  const hrBatteryLevel = bleStatus?.hrBatteryLevel ?? null;
  const zwiftClickState = bleStatus?.zwiftClickState || { connected: false };
  const obcState = bleStatus?.obcState || { connected: false };
  const knownBleDevices = bleStatus?.knownBleDevices || {};
  const knownRoles = BLE_SENSOR_ROLES.filter((r) => Boolean(knownBleDevices[r]));
  const autoBleEnabled = Boolean(bleStatus?.autoBleEnabled);
  const autoBleStatus = bleStatus?.autoBleStatus || {
    active: false,
    waitingRoles: [],
    connectingRole: null,
    reason: null,
    flagNeeded: false,
  };
  const autoBleCaps = bleStatus?.autoBleCaps || {
    hasBluetooth: true,
    hasGetDevices: true,
    hasWatchAdvertisements: true,
    hasNativeDesktopAutoBle: false,
  };
  const bleConnectingType = bleStatus?.bleConnectingType || null;
  const autoPauseEnabled = bleStatus?.autoPauseEnabled !== false;
  const resPhysicsMode = bleStatus?.resPhysicsMode === 'SIM' ? 'SIM' : 'RES';
  const connectedCount = Number(bleStatus?.connectedCount || 0);
  const isStravaConnected = Boolean(stravaConnection?.accessToken || stravaConnection?.refreshToken);
  const hasAnyIntegration = Boolean(intervalsConnected || isStravaConnected);

  const roleConnected = (r) => (
    r === 'trainer' ? isPowerConnected
      : r === 'pm' ? isPmConnected
      : r === 'hr' ? isHrConnected
      : r === 'click' ? Boolean(zwiftClickState.connected)
      : Boolean(obcState.connected)
  );
  const roleLabel = (r) => (
    r === 'trainer' ? tr('Trenažer', 'Trainer')
      : r === 'pm' ? 'PowerMeter'
      : r === 'hr' ? tr('Pulsmetar', 'HR')
      : r === 'click' ? 'Zwift Click'
      : 'OBC'
  );
  const connectedKnown = knownRoles.filter((r) => roleConnected(r)).length;
  const allKnownConnected = knownRoles.length > 0 && connectedKnown === knownRoles.length;

  const showFlagHint = !isDesktop && autoBleEnabled && (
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
          'Isteklo vrijeme čekanja — probudi senzore i klikni „Spoji sve (Auto-BLE)”.',
          'Waiting window expired — wake sensors and click "Connect All (Auto-BLE)".'
        )
      : null
    : null;

  const handleCopyFlagUrl = async () => {
    const url = bleStatus?.browserBleFlagUrl || 'chrome://flags/#enable-web-bluetooth-new-permissions-backend';
    try {
      await navigator.clipboard.writeText(url);
      setBleFlagCopied(true);
      setTimeout(() => setBleFlagCopied(false), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  const sections = [
    {
      id: 'devices',
      label: tr('Uređaji', 'Devices'),
      icon: Bluetooth,
      badge: autoBleStatus.active
        ? 'scan'
        : connectedCount > 0
        ? String(connectedCount)
        : null,
    },
    {
      id: 'profile',
      label: tr('Profil i zone', 'Profile & Zones'),
      icon: User,
      badge: null,
    },
    {
      id: 'connections',
      label: tr('Integracije', 'Connections'),
      icon: LinkIcon,
      dot: hasAnyIntegration,
    },
    {
      id: 'display',
      label: tr('Prikaz i trening', 'Display & Ride'),
      icon: SlidersHorizontal,
      badge: null,
    },
    {
      id: 'help',
      label: tr('Pomoć i prečaci', 'Help & Shortcuts'),
      icon: HelpCircle,
      badge: null,
    },
  ];

  const shortcuts = [
    { keys: 'Space', desc: tr('Pokreni / Pauziraj trening', 'Start / Pause workout') },
    { keys: '↑ / +', desc: tr('ERG +2% ili viša brzina u RES modu', 'ERG +2% bias or shift up in RES mode') },
    { keys: '↓ / -', desc: tr('ERG -2% ili niža brzina u RES modu', 'ERG -2% bias or shift down in RES mode') },
    { keys: 'M', desc: tr('Prebaci ERG ↔ RES (Virtual Shifting)', 'Switch ERG ↔ RES (Virtual Shifting)') },
    { keys: 'S', desc: tr('Preskoči na sljedeći interval', 'Skip to next interval') },
    { keys: 'P', desc: tr('Otvori / zatvori lebdeći Mini-HUD', 'Toggle floating Mini-HUD') },
    { keys: 'F', desc: tr('Puni zaslon za TV / garažu', 'TV / garage fullscreen mode') },
    { keys: 'Esc', desc: tr('Zatvori modal ili izađi iz Mini-HUD-a', 'Close modal or exit Mini-HUD') },
  ];

  return (
    <div className="max-w-5xl mx-auto flex flex-col gap-5 pb-12 animate-in fade-in">
      {/* ZAGLAVLJE POSTAVKI */}
      <div className="carbon-panel rounded-xl p-5 md:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5 min-w-0">
          <div className="p-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-volt-400 shrink-0">
            <Settings className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-xl font-sans font-semibold tracking-tight text-zinc-100">
              {tr('Postavke i uređaji', 'Settings & Devices')}
            </h2>
            <p className="text-xs md:text-sm text-zinc-400 mt-1 leading-relaxed">
              {tr(
                'Spoji senzore prije vožnje, uredi FTP i zone, poveži Stravu ili Intervals.icu te prilagodi prikaz kokpita.',
                'Pair sensors before riding, configure FTP and zones, connect Strava or Intervals.icu, and customize your ride screen.'
              )}
            </p>
          </div>
        </div>

        {onOpenTrainer && (
          <button
            type="button"
            onClick={onOpenTrainer}
            className="shrink-0 flex items-center gap-2 px-4 py-2.5 rounded-xl bg-volt-400 hover:bg-volt-300 text-zinc-950 font-display font-bold uppercase tracking-wider text-xs shadow-volt-glow transition-all active:scale-95"
          >
            <Monitor className="w-4 h-4 shrink-0" />
            <span>{tr('Trenažer · Cockpit', 'Trainer · Cockpit')}</span>
          </button>
        )}
      </div>

      {/* KARTIČNI TABOVI (PILULE) */}
      <div className="flex items-center gap-2 overflow-x-auto hide-scrollbar pb-1" role="tablist" aria-label={tr('Sekcije postavki', 'Settings sections')}>
        {sections.map((sec) => {
          const Icon = sec.icon;
          const isActive = activeSection === sec.id;
          return (
            <button
              key={sec.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => onSectionChange?.(sec.id)}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-full border text-xs font-semibold whitespace-nowrap transition-all shrink-0 ${
                isActive
                  ? 'bg-volt-400 text-zinc-950 border-volt-300 shadow-volt-glow'
                  : 'bg-zinc-900/90 hover:bg-zinc-850 text-zinc-300 hover:text-zinc-100 border-zinc-800 hover:border-zinc-700'
              }`}
            >
              {sec.badge === 'scan' ? (
                <Loader2 className={`w-3.5 h-3.5 animate-spin shrink-0 ${isActive ? 'text-zinc-950' : 'text-sky-400'}`} />
              ) : (
                <Icon className={`w-3.5 h-3.5 shrink-0 ${isActive ? 'text-zinc-950' : 'text-zinc-400'}`} />
              )}
              <span>{sec.label}</span>
              {sec.badge && sec.badge !== 'scan' && (
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold leading-none ${
                    isActive
                      ? 'bg-zinc-950/20 text-zinc-950'
                      : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                  }`}
                >
                  {sec.badge}
                </span>
              )}
              {sec.dot && (
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    isActive ? 'bg-zinc-950' : 'bg-emerald-400'
                  }`}
                />
              )}
            </button>
          );
        })}
      </div>

      {/* SEKCIJA 1: UREĐAJI (BLE) */}
      {activeSection === 'devices' && (
        <div className="flex flex-col gap-5 animate-in fade-in">
          {/* Upozorenje ako preglednik nema Web Bluetooth */}
          {!isDesktop && bleStatus?.autoBleCaps && !autoBleCaps.hasBluetooth && (
            <div className="bg-amber-950/45 border border-amber-500/40 text-amber-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2.5 min-w-0">
                <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
                <span>
                  {tr(
                    'Ovaj preglednik ne podržava Web Bluetooth. Za spajanje senzora koristi Google Chrome, Microsoft Edge ili ErgVibe Desktop aplikaciju.',
                    'This browser does not support Web Bluetooth. Use Google Chrome, Microsoft Edge, or the ErgVibe Desktop app to pair sensors.'
                  )}
                </span>
              </div>
              {onOpenDesktopModal && (
                <button
                  type="button"
                  onClick={onOpenDesktopModal}
                  className="px-3 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-zinc-950 font-bold text-xs shrink-0 transition-colors"
                >
                  {tr('Preuzmi Desktop', 'Get Desktop App')}
                </button>
              )}
            </div>
          )}

          {/* Aktivna BLE greška (sinkronizirana iz TrainerTab-a) */}
          {bleStatus?.bleErrorBanner && (
            <div className="bg-rose-950/55 border border-rose-500/45 text-rose-200 rounded-xl px-4 py-3 text-xs font-semibold flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                <span>{bleStatus.bleErrorBanner}</span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {!isHrConnected && (
                  <button
                    type="button"
                    disabled={Boolean(bleConnectingType)}
                    onClick={() => ctrl?.connectHRAll?.()}
                    className="px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 border border-rose-400/40 font-mono text-[10px] font-bold uppercase tracking-wider transition-colors"
                  >
                    {tr('Svi BLE (HR)', 'All BLE (HR)')}
                  </button>
                )}
                {!isPmConnected && (
                  <button
                    type="button"
                    disabled={Boolean(bleConnectingType)}
                    onClick={() => ctrl?.connectPowerMeterAll?.()}
                    className="px-2.5 py-1 rounded-lg bg-violet-500/25 hover:bg-violet-500/35 text-violet-200 border border-violet-400/40 font-mono text-[10px] font-bold uppercase tracking-wider transition-colors"
                  >
                    {tr('Svi BLE (Assioma)', 'All BLE (Assioma)')}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => ctrl?.openBleDiagnosticModal?.()}
                  className="px-2.5 py-1 rounded-lg bg-zinc-900/90 hover:bg-zinc-800 text-zinc-200 border border-zinc-700 font-mono text-[10px] font-bold uppercase tracking-wider transition-colors"
                >
                  BLE Log
                </button>
                <button
                  type="button"
                  onClick={() => ctrl?.dismissBleError?.()}
                  className="p-1 rounded hover:bg-rose-500/20 text-rose-300"
                  title={tr('Sakrij obavijest', 'Dismiss notice')}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* KARTICA 1: GARAŽA AUTO-BLE */}
          <div className="carbon-panel rounded-xl p-5 md:p-6 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <div
                  className={`p-2.5 rounded-xl border shrink-0 ${
                    autoBleStatus.active
                      ? 'bg-sky-500/15 border-sky-400/40 text-sky-300'
                      : autoBleEnabled
                      ? 'bg-volt-400/15 border-volt-400/35 text-volt-400'
                      : 'bg-zinc-950 border-zinc-800 text-zinc-400'
                  }`}
                >
                  {autoBleStatus.active ? (
                    <Loader2 className="w-5 h-5 animate-spin" />
                  ) : (
                    <BluetoothConnected className="w-5 h-5" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="font-sans font-semibold text-base text-zinc-100">
                      {tr('Garaža Auto-BLE (automatsko spajanje)', 'Garage Auto-BLE (auto-reconnect)')}
                    </h3>
                    {knownRoles.length > 0 && (
                      <span
                        className={`font-mono text-[10px] font-bold px-2 py-0.5 rounded border ${
                          allKnownConnected
                            ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                            : 'bg-zinc-950 text-zinc-300 border-zinc-800'
                        }`}
                      >
                        {connectedKnown}/{knownRoles.length} {tr('spojeno', 'connected')}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-zinc-400 mt-1 leading-relaxed">
                    {tr(
                      'Automatski spaja jednom uparene senzore čim zavrtiš pedale ili upališ trenažer — bez ručnog klikanja po izborniku.',
                      'Automatically reconnects previously paired sensors as soon as you spin the pedals or wake your trainer.'
                    )}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => ctrl?.toggleAutoBleEnabled?.()}
                className={`px-3.5 py-2 rounded-lg font-mono text-xs font-bold uppercase tracking-wider border transition-all shrink-0 ${
                  autoBleEnabled
                    ? 'bg-sky-400 text-zinc-950 border-sky-300 shadow-[0_0_12px_rgba(56,189,248,0.28)]'
                    : 'bg-zinc-900 hover:bg-zinc-850 text-zinc-300 border-zinc-700'
                }`}
              >
                {autoBleEnabled ? 'Auto-BLE ON' : 'Auto-BLE OFF'}
              </button>
            </div>

            {knownRoles.length === 0 ? (
              <div className="rounded-xl bg-zinc-950/75 border border-zinc-800/90 px-4 py-3 text-xs text-zinc-400 flex flex-wrap items-center justify-between gap-2">
                <span>
                  {tr(
                    'Još nema zapamćenih senzora na ovom uređaju — spoji ih jednom ručno na popisu ispod pa će ih ErgVibe zapamtiti.',
                    'No remembered sensors on this device yet — pair each sensor once below so ErgVibe remembers them.'
                  )}
                </span>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-1.5">
                {knownRoles.map((role) => {
                  const entry = knownBleDevices[role];
                  const connected = roleConnected(role);
                  const isConnectingThis = autoBleStatus.connectingRole === role;
                  const isWaitingThis = autoBleStatus.waitingRoles.includes(role);
                  return (
                    <span
                      key={role}
                      className={`inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded-lg border text-xs font-mono ${
                        connected
                          ? 'bg-emerald-500/12 border-emerald-500/35 text-emerald-300'
                          : isConnectingThis
                          ? 'bg-sky-500/15 border-sky-400/45 text-sky-200'
                          : isWaitingThis
                          ? 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                          : 'bg-zinc-950 border-zinc-800 text-zinc-300'
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          connected
                            ? 'bg-emerald-400'
                            : isConnectingThis || isWaitingThis
                            ? 'bg-sky-400 animate-pulse'
                            : 'bg-zinc-600'
                        }`}
                      />
                      <span className="font-bold">{roleLabel(role)}:</span>
                      <span className="truncate max-w-[150px]">{entry.name || tr('uređaj', 'device')}</span>
                      <button
                        type="button"
                        onClick={() => ctrl?.forgetKnownDevice?.(role)}
                        title={tr('Zaboravi ovaj uređaj', 'Forget this device')}
                        className="p-0.5 rounded hover:bg-zinc-800 text-zinc-500 hover:text-rose-300 transition-colors"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  );
                })}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              {knownRoles.length > 0 ? (
                <>
                  {autoBleStatus.active ? (
                    <button
                      type="button"
                      onClick={() => ctrl?.stopAutoBle?.()}
                      className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 border border-amber-400/45 font-mono text-xs font-bold uppercase tracking-wider transition-colors"
                    >
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                      <span>{tr('Zaustavi čekanje', 'Stop waiting')}</span>
                    </button>
                  ) : !allKnownConnected ? (
                    <button
                      type="button"
                      onClick={() => ctrl?.triggerAutoBle?.()}
                      className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-volt-400 hover:bg-volt-300 text-zinc-950 font-display font-bold uppercase tracking-wider text-xs shadow-volt-glow transition-all active:scale-95"
                    >
                      <BluetoothConnected className="w-3.5 h-3.5 shrink-0" />
                      <span>{tr('Spoji sve (Auto-BLE)', 'Connect All (Auto-BLE)')}</span>
                    </button>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-500/12 border border-emerald-500/30 text-emerald-300 text-xs font-semibold">
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                      <span>{tr('Svi zapamćeni senzori su spojeni', 'All remembered sensors connected')}</span>
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => ctrl?.clearKnownDevices?.()}
                    className="px-3 py-2 rounded-lg bg-zinc-950 hover:bg-zinc-900 text-zinc-400 hover:text-rose-300 border border-zinc-800 font-mono text-xs transition-colors"
                  >
                    {tr('Zaboravi sve', 'Forget all')}
                  </button>
                </>
              ) : (
                !autoBleEnabled && (
                  <button
                    type="button"
                    onClick={() => ctrl?.enableAutoBleSetup?.()}
                    className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-volt-400 hover:bg-volt-300 text-zinc-950 font-display font-bold uppercase tracking-wider text-xs shadow-volt-glow transition-all active:scale-95"
                  >
                    <BluetoothConnected className="w-3.5 h-3.5 shrink-0" />
                    <span>{tr('Uključi Auto-BLE', 'Enable Auto-BLE')}</span>
                  </button>
                )
              )}

              <button
                type="button"
                onClick={() => ctrl?.openBleDiagnosticModal?.()}
                className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-zinc-950 hover:bg-zinc-900 text-zinc-300 hover:text-zinc-100 border border-zinc-800 font-mono text-xs transition-colors ml-auto"
              >
                <FileText className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                <span>BLE Log</span>
                {Number(bleStatus?.bleLogCount || 0) > 0 && (
                  <span className="px-1.5 py-0.5 rounded bg-zinc-900 text-zinc-400 text-[10px]">
                    {bleStatus.bleLogCount}
                  </span>
                )}
              </button>
            </div>

            {autoBleStatus.active && (
              <div className="text-xs text-sky-300 font-mono">
                {autoBleStatus.connectingRole
                  ? tr('Spajam {role}...', 'Connecting {role}...', { role: roleLabel(autoBleStatus.connectingRole) })
                  : tr('Čekam buđenje senzora (zavrti pedale / pritisni tipku)...', 'Waiting for sensors to wake (spin pedals / press button)...')}
              </div>
            )}

            {inactiveReasonMessage && (
              <div className="text-xs text-amber-300/95 font-mono leading-relaxed">
                {inactiveReasonMessage}
              </div>
            )}

            {isDesktop && (
              autoBleCaps.hasNativeDesktopAutoBle ? (
                <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-lg px-3 py-2 text-xs text-emerald-300 font-mono flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>
                    {tr(
                      'ErgVibe Desktop — nativno automatsko spajanje poznatih senzora je aktivno (bez Chrome flagova).',
                      'ErgVibe Desktop — native automatic reconnection for known sensors is active (no browser flags needed).'
                    )}
                  </span>
                </div>
              ) : (
                <div className="bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-2 text-xs text-amber-200 font-mono flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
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
              <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl p-3 text-xs text-amber-200/95 space-y-2">
                <p className="leading-relaxed">
                  {tr(
                    '1) Uključi ovaj Chrome/Edge flag (Enabled) i restartaj preglednik — on omogućuje trajno pamćenje BLE senzora i automatsko spajanje:',
                    '1) Enable this Chrome/Edge flag and restart your browser — it enables persistent BLE permissions and automatic reconnection:'
                  )}
                </p>
                <div className="flex items-center gap-2">
                  <code className="flex-1 bg-black/50 border border-amber-500/25 rounded px-2.5 py-1.5 text-[11px] font-mono text-amber-100 select-all truncate">
                    {bleStatus?.browserBleFlagUrl || 'chrome://flags/#enable-web-bluetooth-new-permissions-backend'}
                  </code>
                  <button
                    type="button"
                    onClick={handleCopyFlagUrl}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded bg-amber-400/20 hover:bg-amber-400/30 text-amber-100 border border-amber-400/35 font-mono text-[11px] font-bold uppercase shrink-0"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>{bleFlagCopied ? tr('Kopirano!', 'Copied!') : tr('Kopiraj', 'Copy')}</span>
                  </button>
                </div>
                <p className="leading-relaxed text-[11px] text-amber-200/80">
                  {tr(
                    '2) Nakon restarta preglednika, jednom ručno spoji svaki senzor ispod. Od idućeg ulaza spajat će se automatski.',
                    '2) After restarting the browser, manually pair each sensor once below. On your next visit it will reconnect automatically.'
                  )}
                </p>
              </div>
            )}
          </div>

          {/* KARTICA 2: POJEDINAČNI BLUETOOTH UREĐAJI (SUFFER-STYLE STANDARDIZIRANI REDOVI) */}
          <div className="carbon-panel rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-zinc-800/80 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-lg bg-zinc-950 border border-zinc-800 text-volt-400 shrink-0">
                  <Bluetooth className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-sans font-semibold text-base text-zinc-100">
                    {tr('Bluetooth uređaji i senzori', 'Bluetooth Devices & Sensors')}
                  </h3>
                  <p className="text-xs text-zinc-400">
                    {tr('Veze ostaju aktivne dok pregledavaš kalendar ili knjižnicu.', 'Connections stay live while you browse your calendar or library.')}
                  </p>
                </div>
              </div>
              {connectedCount > 0 && (
                <span className="font-mono text-[11px] font-semibold px-2.5 py-1 rounded-full bg-emerald-500/12 text-emerald-300 border border-emerald-500/30 shrink-0">
                  {connectedCount} {tr('aktivno', 'active')}
                </span>
              )}
            </div>

            <div className="divide-y divide-zinc-800/80">
              {/* 1. PAMETNI TRENAŽER */}
              <div className="p-4 md:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-3.5 min-w-0">
                  <div className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
                    isPowerConnected
                      ? 'bg-volt-400/15 border-volt-400/40 text-volt-400'
                      : 'bg-zinc-950 border-zinc-800 text-zinc-400'
                  }`}>
                    <Bluetooth className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-sm text-zinc-100">
                        {tr('Pametni trenažer', 'Smart trainer')}
                      </span>
                      {isPowerConnected && (
                        <>
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/12 border border-emerald-500/30 text-emerald-300 font-mono text-[11px]">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                            {bleStatus?.trainerDeviceName || tr('FTMS Trenažer', 'FTMS Trainer')}
                          </span>
                          <span className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-bold border ${
                            bleStatus?.ftmsStatus === 'ready'
                              ? 'bg-volt-400/15 text-volt-300 border-volt-400/35'
                              : 'bg-amber-500/15 text-amber-300 border-amber-500/35'
                          }`}>
                            {bleStatus?.ftmsStatus === 'ready' ? 'FTMS · ERG' : 'NO-ERG'}
                          </span>
                          {Number(bleStatus?.livePower || 0) > 0 && (
                            <span className="font-mono text-xs font-bold text-volt-400 telemetry-num">
                              {bleStatus.livePower} W{Number(bleStatus?.liveCadence || 0) > 0 ? ` · ${bleStatus.liveCadence} RPM` : ''}
                            </span>
                          )}
                        </>
                      )}
                    </div>
                    <p className="text-xs text-zinc-400 mt-0.5">
                      {tr(
                        'Zavrti pedale da ga probudiš prije spajanja (FTMS / Cycling Power).',
                        'Pedal to wake it before pairing (FTMS / Cycling Power).'
                      )}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0 sm:ml-auto">
                  <button
                    type="button"
                    disabled={bleConnectingType === 'trainer'}
                    onClick={() => ctrl?.connectTrainer?.()}
                    className={`px-4 py-2 rounded-lg text-xs font-semibold border transition-colors flex items-center gap-1.5 ${
                      isPowerConnected
                        ? 'bg-zinc-950 hover:bg-rose-500/15 text-zinc-200 hover:text-rose-300 border-zinc-700 hover:border-rose-500/40'
                        : 'bg-zinc-900 hover:bg-zinc-800 text-zinc-100 border-zinc-700 hover:border-volt-400/50'
                    }`}
                  >
                    {bleConnectingType === 'trainer' && <Loader2 className="w-3.5 h-3.5 animate-spin text-volt-400" />}
                    <span>
                      {bleConnectingType === 'trainer'
                        ? tr('Spajam…', 'Connecting…')
                        : isPowerConnected
                        ? tr('Odspoji', 'Disconnect')
                        : tr('Spoji', 'Pair')}
                    </span>
                  </button>
                </div>
              </div>

              {/* 2. POWER METER */}
              <div className="p-4 md:px-5 flex flex-col gap-2.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-3.5 min-w-0">
                    <div className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
                      isPmConnected
                        ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-400'
                        : 'bg-zinc-950 border-zinc-800 text-zinc-400'
                    }`}>
                      <Activity className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-sm text-zinc-100">
                          PowerMeter
                        </span>
                        {isPmConnected && (
                          <>
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/12 border border-emerald-500/30 text-emerald-300 font-mono text-[11px]">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                              {bleStatus?.pmDeviceName || 'PowerMeter'}
                            </span>
                            {bleStatus?.pmBatteryLevel != null && (
                              <span className="inline-flex items-center gap-0.5 text-[11px] font-mono text-zinc-400">
                                <Battery className="w-3.5 h-3.5 text-emerald-400" /> {bleStatus.pmBatteryLevel}%
                              </span>
                            )}
                            {Number(bleStatus?.livePower || 0) > 0 && (
                              <span className="font-mono text-xs font-bold text-emerald-400 telemetry-num">
                                {bleStatus.livePower} W
                              </span>
                            )}
                          </>
                        )}
                      </div>
                      <p className="text-xs text-zinc-400 mt-0.5">
                        {tr(
                          'Pedale, pogon ili spider — treniraj na vatima koje voziš vani (npr. Favero Assioma).',
                          'Pedals, crank or spider — train on the watts you ride outside (e.g. Favero Assioma).'
                        )}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap shrink-0 sm:ml-auto">
                    {isPmConnected && (
                      <>
                        <button
                          type="button"
                          onClick={() => ctrl?.togglePowerMatch?.()}
                          className={`px-2.5 py-2 rounded-lg font-mono text-[11px] font-semibold border transition-colors ${
                            bleStatus?.powerMatchEnabled
                              ? 'bg-volt-400 text-zinc-950 border-volt-400'
                              : 'bg-zinc-950 text-zinc-300 border-zinc-800 hover:bg-zinc-850'
                          }`}
                          title={tr('Uskladi otpor trenažera prema očitanju PowerMetra', 'Match trainer resistance to PowerMeter reading')}
                        >
                          P.MATCH {bleStatus?.powerMatchEnabled ? 'ON' : 'OFF'}
                        </button>
                        <button
                          type="button"
                          onClick={() => ctrl?.togglePmDoublePower?.()}
                          className={`px-2.5 py-2 rounded-lg font-mono text-[11px] font-semibold border transition-colors ${
                            bleStatus?.pmDoublePower
                              ? 'bg-amber-400 text-zinc-950 border-amber-300'
                              : 'bg-zinc-950 text-zinc-300 border-zinc-800 hover:bg-zinc-850'
                          }`}
                          title={tr('Udvostruči snagu jednostrane pedale (Assioma UNO)', 'Double single-sided pedal power (Assioma UNO)')}
                        >
                          ×2 UNO {bleStatus?.pmDoublePower ? 'ON' : 'OFF'}
                        </button>
                      </>
                    )}
                    {!isPmConnected && (
                      <button
                        type="button"
                        disabled={Boolean(bleConnectingType)}
                        onClick={() => ctrl?.connectPowerMeterAll?.()}
                        className="px-3 py-2 rounded-lg bg-zinc-950 hover:bg-zinc-900 text-zinc-300 border border-zinc-800 text-xs font-medium transition-colors flex items-center gap-1.5"
                        title={tr('Prikaži sve BLE uređaje ako se Assioma ne vidi u filtru', 'Show all BLE devices if Assioma does not appear in filtered picker')}
                      >
                        <Search className="w-3.5 h-3.5 text-violet-400" />
                        <span>{tr('Svi BLE (Assioma)', 'All BLE (Assioma)')}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={bleConnectingType === 'pm'}
                      onClick={() => ctrl?.connectPowerMeter?.()}
                      className={`px-4 py-2 rounded-lg text-xs font-semibold border transition-colors flex items-center gap-1.5 ${
                        isPmConnected
                          ? 'bg-zinc-950 hover:bg-rose-500/15 text-zinc-200 hover:text-rose-300 border-zinc-700 hover:border-rose-500/40'
                          : 'bg-zinc-900 hover:bg-zinc-800 text-zinc-100 border-zinc-700 hover:border-emerald-400/50'
                      }`}
                    >
                      {bleConnectingType === 'pm' && <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />}
                      <span>
                        {bleConnectingType === 'pm'
                          ? tr('Spajam…', 'Connecting…')
                          : isPmConnected
                          ? tr('Odspoji', 'Disconnect')
                          : tr('Spoji', 'Pair')}
                      </span>
                    </button>
                  </div>
                </div>
                {bleStatus?.halfPowerDetected && !bleStatus?.pmDoublePower && isPmConnected && isPowerConnected && (
                  <div className="bg-amber-950/50 border border-amber-500/40 text-amber-200 rounded-lg px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
                    <span>
                      {tr(
                        'PowerMeter šalje ~50% snage trenažera (jednostrana pedala bez ×2).',
                        'PowerMeter reads ~50% of trainer power (single-sided pedal without ×2).'
                      )}
                    </span>
                    <button
                      type="button"
                      onClick={() => ctrl?.togglePmDoublePower?.()}
                      className="px-2.5 py-1 rounded bg-amber-400 hover:bg-amber-300 text-zinc-950 font-bold text-xs shrink-0"
                    >
                      {tr('Uključi ×2 UNO', 'Enable ×2 UNO')}
                    </button>
                  </div>
                )}
              </div>

              {/* 3. PULSMETAR */}
              <div className="p-4 md:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-3.5 min-w-0">
                  <div className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
                    isHrConnected
                      ? 'bg-rose-500/15 border-rose-500/35 text-rose-400'
                      : isHrReconnecting
                      ? 'bg-amber-500/15 border-amber-500/35 text-amber-300'
                      : 'bg-zinc-950 border-zinc-800 text-zinc-400'
                  }`}>
                    <Heart className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-sm text-zinc-100">
                        {tr('Pulsmetar', 'Heart rate')}
                      </span>
                      {isHrConnected ? (
                        <>
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/12 border border-emerald-500/30 text-emerald-300 font-mono text-[11px]">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                            {hrDeviceName || tr('Spojen', 'Connected')}
                          </span>
                          {hrBatteryLevel != null && (
                            <span className="inline-flex items-center gap-0.5 text-[11px] font-mono text-zinc-400">
                              <Battery className="w-3.5 h-3.5 text-rose-400" /> {hrBatteryLevel}%
                            </span>
                          )}
                          {Number(bleStatus?.liveHr || 0) > 0 && (
                            <span className="font-mono text-xs font-bold text-rose-400 telemetry-num">
                              {bleStatus.liveHr} BPM
                            </span>
                          )}
                        </>
                      ) : isHrReconnecting ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/12 border border-amber-500/35 text-amber-300 font-mono text-[11px]">
                          <Loader2 className="w-3 h-3 animate-spin text-amber-400" />
                          {tr('Rekonektiram…', 'Reconnecting…')}
                        </span>
                      ) : null}
                    </div>
                    <p className="text-xs text-zinc-400 mt-0.5">
                      {tr(
                        'Bluetooth traka za prsa ili sportski sat koji emitira puls.',
                        'A Bluetooth chest strap, or a watch broadcasting heart rate.'
                      )}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 flex-wrap shrink-0 sm:ml-auto">
                  {!isHrConnected && (
                    <button
                      type="button"
                      disabled={Boolean(bleConnectingType)}
                      onClick={() => ctrl?.connectHRAll?.()}
                      className="px-3 py-2 rounded-lg bg-zinc-950 hover:bg-zinc-900 text-zinc-300 border border-zinc-800 text-xs font-medium transition-colors flex items-center gap-1.5"
                      title={tr('Prikaži sve BLE uređaje ako se pulsmetar ne vidi u filtru', 'Show all BLE devices if HR monitor does not appear in filtered picker')}
                    >
                      <Search className="w-3.5 h-3.5 text-rose-400" />
                      <span>{tr('Svi BLE (HR)', 'All BLE (HR)')}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={bleConnectingType === 'hr'}
                    onClick={() => ctrl?.connectHR?.()}
                    className={`px-4 py-2 rounded-lg text-xs font-semibold border transition-colors flex items-center gap-1.5 ${
                      isHrConnected
                        ? 'bg-zinc-950 hover:bg-rose-500/15 text-zinc-200 hover:text-rose-300 border-zinc-700 hover:border-rose-500/40'
                        : isHrReconnecting
                        ? 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 border-amber-500/45'
                        : 'bg-zinc-900 hover:bg-zinc-800 text-zinc-100 border-zinc-700 hover:border-rose-400/50'
                    }`}
                  >
                    {bleConnectingType === 'hr' && <Loader2 className="w-3.5 h-3.5 animate-spin text-rose-400" />}
                    <span>
                      {bleConnectingType === 'hr'
                        ? tr('Spajam…', 'Connecting…')
                        : isHrConnected
                        ? tr('Odspoji', 'Disconnect')
                        : isHrReconnecting
                        ? tr('Ručno spoji', 'Pair manually')
                        : tr('Spoji', 'Pair')}
                    </span>
                  </button>
                </div>
              </div>

              {/* 4. ZWIFT CLICK / PLAY / RIDE */}
              <div className="p-4 md:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-3.5 min-w-0">
                  <div className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
                    zwiftClickState.connected
                      ? 'bg-sky-500/15 border-sky-400/35 text-sky-300'
                      : 'bg-zinc-950 border-zinc-800 text-zinc-400'
                  }`}>
                    <Gamepad2 className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-sm text-zinc-100">
                        Zwift Click / Play / Ride
                      </span>
                      {zwiftClickState.connected && (
                        <>
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-sky-500/15 border border-sky-400/35 text-sky-300 font-mono text-[11px]">
                            <span className="w-1.5 h-1.5 rounded-full bg-sky-400" />
                            {zwiftClickState.deviceName || 'Zwift Click'}
                          </span>
                          {zwiftClickState.batteryLevel != null && (
                            <span className="inline-flex items-center gap-0.5 text-[11px] font-mono text-zinc-400">
                              <Battery className="w-3.5 h-3.5 text-volt-400" /> {zwiftClickState.batteryLevel}%
                            </span>
                          )}
                        </>
                      )}
                    </div>
                    <p className="text-xs text-zinc-400 mt-0.5">
                      {tr(
                        'Virtualne brzine i ERG kontrola s volana bez diranja ekrana.',
                        'Virtual shifting and ERG workout control straight from your handlebars.'
                      )}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 flex-wrap shrink-0 sm:ml-auto">
                  {zwiftClickState.connected && (
                    <>
                      <button
                        type="button"
                        onClick={() => ctrl?.toggleResPhysicsMode?.()}
                        className="px-2.5 py-2 rounded-lg bg-zinc-950 hover:bg-zinc-900 text-zinc-200 border border-zinc-800 font-mono text-[11px] font-semibold transition-colors"
                      >
                        {resPhysicsMode === 'SIM' ? 'SIM (0x11)' : 'RES (0x04)'}
                      </button>
                      <button
                        type="button"
                        onClick={() => ctrl?.toggleClickSwap?.()}
                        className={`px-2.5 py-2 rounded-lg font-mono text-[11px] font-semibold border transition-colors ${
                          zwiftClickState.swapButtons
                            ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                            : 'bg-zinc-950 text-zinc-300 border-zinc-800 hover:bg-zinc-900'
                        }`}
                      >
                        {zwiftClickState.swapButtons ? tr('Tipke: Obrnuto', 'Buttons: Swapped') : tr('Obrni tipke', 'Swap buttons')}
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    disabled={bleConnectingType === 'click'}
                    onClick={() => ctrl?.connectZwiftClick?.()}
                    className={`px-4 py-2 rounded-lg text-xs font-semibold border transition-colors flex items-center gap-1.5 ${
                      zwiftClickState.connected
                        ? 'bg-zinc-950 hover:bg-rose-500/15 text-zinc-200 hover:text-rose-300 border-zinc-700 hover:border-rose-500/40'
                        : 'bg-zinc-900 hover:bg-zinc-800 text-zinc-100 border-zinc-700 hover:border-sky-400/50'
                    }`}
                  >
                    {bleConnectingType === 'click' && <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400" />}
                    <span>
                      {bleConnectingType === 'click'
                        ? tr('Spajam…', 'Connecting…')
                        : zwiftClickState.connected
                        ? tr('Odspoji', 'Disconnect')
                        : tr('Spoji', 'Pair')}
                    </span>
                  </button>
                </div>
              </div>

              {/* 5. OPENBIKECONTROL (OBC) */}
              <div className="p-4 md:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-3.5 min-w-0">
                  <div className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
                    obcState.connected
                      ? 'bg-teal-500/15 border-teal-400/35 text-teal-300'
                      : 'bg-zinc-950 border-zinc-800 text-zinc-400'
                  }`}>
                    <Radio className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-sm text-zinc-100">
                        OpenBikeControl (OBC)
                      </span>
                      {obcState.connected && (
                        <>
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-teal-500/15 border border-teal-400/35 text-teal-300 font-mono text-[11px]">
                            <span className="w-1.5 h-1.5 rounded-full bg-teal-400" />
                            {obcState.deviceName || 'OpenBikeControl'}
                          </span>
                          {obcState.batteryLevel != null && (
                            <span className="inline-flex items-center gap-0.5 text-[11px] font-mono text-zinc-400">
                              <Battery className="w-3.5 h-3.5 text-teal-400" /> {obcState.batteryLevel}%
                            </span>
                          )}
                        </>
                      )}
                    </div>
                    <p className="text-xs text-zinc-400 mt-0.5">
                      {tr(
                        'Otvoreni BLE protokol za Di2, AXS, BikeControl aplikaciju i pametne kontrole.',
                        'Open BLE protocol for Shimano Di2, SRAM AXS, BikeControl app, and smart bike controllers.'
                      )}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 flex-wrap shrink-0 sm:ml-auto">
                  {obcState.connected && (
                    <>
                      <button
                        type="button"
                        onClick={() => ctrl?.toggleObcHaptics?.()}
                        className={`px-2.5 py-2 rounded-lg font-mono text-[11px] font-semibold border transition-colors ${
                          obcState.hapticsEnabled
                            ? 'bg-teal-500/15 text-teal-300 border-teal-500/35'
                            : 'bg-zinc-950 text-zinc-400 border-zinc-800'
                        }`}
                      >
                        {obcState.hapticsEnabled ? tr('Haptika ON', 'Haptics ON') : tr('Haptika OFF', 'Haptics OFF')}
                      </button>
                      <button
                        type="button"
                        onClick={() => ctrl?.toggleObcSwap?.()}
                        className={`px-2.5 py-2 rounded-lg font-mono text-[11px] font-semibold border transition-colors ${
                          obcState.swapShiftButtons
                            ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                            : 'bg-zinc-950 text-zinc-300 border-zinc-800 hover:bg-zinc-900'
                        }`}
                      >
                        {obcState.swapShiftButtons ? tr('Obrnuto (-/+)', 'Swapped (-/+)') : tr('Obrni +/-', 'Swap +/-')}
                      </button>
                    </>
                  )}
                  {!obcState.connected && (
                    <button
                      type="button"
                      disabled={Boolean(bleConnectingType)}
                      onClick={() => ctrl?.connectObcAll?.()}
                      className="px-3 py-2 rounded-lg bg-zinc-950 hover:bg-zinc-900 text-zinc-300 border border-zinc-800 text-xs font-medium transition-colors flex items-center gap-1.5"
                      title={tr('Prikaži sve BLE uređaje ako kontroler ne oglašava OBC UUID unaprijed', 'Show all BLE devices if controller does not advertise OBC UUID')}
                    >
                      <Search className="w-3.5 h-3.5 text-teal-400" />
                      <span>{tr('Svi BLE', 'All BLE')}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={bleConnectingType === 'obc'}
                    onClick={() => ctrl?.connectObc?.()}
                    className={`px-4 py-2 rounded-lg text-xs font-semibold border transition-colors flex items-center gap-1.5 ${
                      obcState.connected
                        ? 'bg-zinc-950 hover:bg-rose-500/15 text-zinc-200 hover:text-rose-300 border-zinc-700 hover:border-rose-500/40'
                        : 'bg-zinc-900 hover:bg-zinc-800 text-zinc-100 border-zinc-700 hover:border-teal-400/50'
                    }`}
                  >
                    {bleConnectingType === 'obc' && <Loader2 className="w-3.5 h-3.5 animate-spin text-teal-400" />}
                    <span>
                      {bleConnectingType === 'obc'
                        ? tr('Spajam…', 'Connecting…')
                        : obcState.connected
                        ? tr('Odspoji', 'Disconnect')
                        : tr('Spoji', 'Pair')}
                    </span>
                  </button>
                </div>
              </div>
            </div>

            <div className="px-5 py-3.5 bg-zinc-950/70 border-t border-zinc-800/80 flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => ctrl?.openBleDiagnosticModal?.()}
                className="flex items-center gap-2 text-xs font-medium text-zinc-300 hover:text-volt-300 transition-colors"
              >
                <FileText className="w-3.5 h-3.5 text-violet-400" />
                <span>{tr('Otvori BLE Crnu kutiju (Dijagnostika & Log)', 'Open BLE Black Box (Diagnostics & Log)')}</span>
              </button>
              {onOpenTrainer && (
                <button
                  type="button"
                  onClick={onOpenTrainer}
                  className="flex items-center gap-1.5 text-xs font-semibold text-volt-400 hover:text-volt-300 transition-colors"
                >
                  <span>{tr('Idi u Trenažer · Cockpit', 'Go to Trainer · Cockpit')}</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* SEKCIJA 2: PROFIL I ZONE */}
      {activeSection === 'profile' && (
        <div className="animate-in fade-in">
          <ProfileTab
            profile={profile}
            setProfile={setProfile}
            workouts={workouts}
            userId={userId}
            userEmail={userEmail}
            intervalsId={intervalsId}
            intervalsKey={intervalsKey}
            intervalsConnected={intervalsConnected}
            athleteInfo={athleteInfo}
            uiTheme={uiTheme}
            setUiTheme={setUiTheme}
            uiQuietGlow={uiQuietGlow}
            setUiQuietGlow={setUiQuietGlow}
            onOpenAuthModal={onOpenAuthModal}
            onOpenOnboarding={onOpenOnboarding}
            onNavigateToCalendar={onNavigateToCalendar}
            hideThemeSection
            embeddedInSettings
          />
        </div>
      )}

      {/* SEKCIJA 3: INTEGRACIJE */}
      {activeSection === 'connections' && (
        <div className="animate-in fade-in">
          <ConnectionsTab
            connectionStatus={connectionStatus}
            connectionError={connectionError}
            intervalsId={intervalsId}
            setId={setId}
            intervalsKey={intervalsKey}
            setKey={setKey}
            onSave={onSaveIntervals}
            onDisconnect={onDisconnectIntervals}
            stravaConnection={stravaConnection}
            onUpdateStravaConnection={onUpdateStravaConnection}
            onDisconnectStrava={onDisconnectStrava}
            athleteInfo={athleteInfo}
            embeddedInSettings
          />
        </div>
      )}

      {/* SEKCIJA 4: PRIKAZ I TRENING */}
      {activeSection === 'display' && (
        <div className="flex flex-col gap-5 animate-in fade-in">
          {/* KARTICA 1: EKRAN TRENINGA I ZVUK */}
          <div className="carbon-panel rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-zinc-800/80 flex items-center gap-2.5">
              <div className="p-2 rounded-lg bg-zinc-950 border border-zinc-800 text-volt-400 shrink-0">
                <SlidersHorizontal className="w-4 h-4" />
              </div>
              <div>
                <h3 className="font-sans font-semibold text-base text-zinc-100">
                  {tr('Ekran treninga i zvuk', 'Workout Screen & Audio')}
                </h3>
                <p className="text-xs text-zinc-400">
                  {tr('Prilagodi odziv prikaza snage, zvučne signale i ponašanje trenažera tijekom vožnje.', 'Customize live power smoothing, audio cues, and trainer behavior during rides.')}
                </p>
              </div>
            </div>

            <div className="divide-y divide-zinc-800/80">
              {/* Zaglađivanje snage */}
              <div className="p-4 md:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-semibold text-sm text-zinc-100 flex items-center gap-2">
                    <Zap className="w-4 h-4 text-volt-400 shrink-0" />
                    <span>{tr('Zaglađivanje prikaza snage', 'Power smoothing')}</span>
                  </div>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    {tr(
                      'Broj sekundi za prosjek velikog broja vata u kokpitu. Dulje čita mirnije; 1 s reagira trenutno na sprint.',
                      'Seconds averaged for the big wattage readout in the cockpit. Longer reads steadier; 1 s reacts instantly to surges.'
                    )}
                  </p>
                </div>
                <div className="inline-flex items-center bg-zinc-950 p-1 rounded-xl border border-zinc-800 shrink-0">
                  {POWER_SMOOTHING_OPTIONS.map((sec) => {
                    const active = Number(powerSmoothingSec) === sec;
                    return (
                      <button
                        key={sec}
                        type="button"
                        onClick={() => setPowerSmoothingSec?.(sec)}
                        className={`px-3 py-1.5 rounded-lg font-mono text-xs font-bold transition-all ${
                          active
                            ? 'bg-volt-400 text-zinc-950 shadow-volt-glow'
                            : 'text-zinc-400 hover:text-zinc-100'
                        }`}
                      >
                        {sec} s
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Zvučni signali treninga */}
              <div className="p-4 md:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-semibold text-sm text-zinc-100 flex items-center gap-2">
                    <Volume2 className="w-4 h-4 text-sky-400 shrink-0" />
                    <span>{tr('Zvučni signali treninga', 'Workout audio cues')}</span>
                  </div>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    {tr(
                      'Odbrojavanje 3-2-1 pred novi interval, promjene bloka, Auto-Pauza i klik virtualnog mjenjača.',
                      '3-2-1 countdown beeps before new intervals, block transitions, Auto-Pause alerts, and virtual shift clicks.'
                    )}
                  </p>
                </div>
                <div className="flex items-center gap-2.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => ctrl?.testBeep?.()}
                    className="px-2.5 py-1.5 rounded-lg bg-zinc-950 hover:bg-zinc-900 text-zinc-300 border border-zinc-800 font-mono text-[11px] font-semibold transition-colors"
                  >
                    {tr('Testiraj', 'Test')}
                  </button>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={intervalBeepsEnabled !== false}
                    onClick={() => setIntervalBeepsEnabled?.((prev) => prev === false)}
                    className={`relative inline-flex items-center w-11 h-6 rounded-full transition-colors border shrink-0 ${
                      intervalBeepsEnabled !== false
                        ? 'bg-volt-400 border-volt-300'
                        : 'bg-zinc-800 border-zinc-700'
                    }`}
                  >
                    <span
                      className={`block w-4 h-4 rounded-full transition-transform ${
                        intervalBeepsEnabled !== false ? 'translate-x-6 bg-zinc-950' : 'translate-x-1 bg-zinc-300'
                      }`}
                    />
                  </button>
                </div>
              </div>

              {/* Auto-Pauza (3s) */}
              <div className="p-4 md:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-semibold text-sm text-zinc-100 flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span>{tr('Auto-Pauza nakon 3 s bez pedaliranja', 'Auto-Pause after 3 s without pedaling')}</span>
                  </div>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    {tr(
                      'Automatski pauzira sat kad staneš i nastavlja čim ponovno zavrtiš pedale.',
                      'Automatically pauses the timer when you stop pedaling and resumes as soon as you pedal again.'
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={autoPauseEnabled}
                  onClick={() => ctrl?.toggleAutoPause?.()}
                  className={`relative inline-flex items-center w-11 h-6 rounded-full transition-colors border shrink-0 ${
                    autoPauseEnabled
                      ? 'bg-emerald-500 border-emerald-400'
                      : 'bg-zinc-800 border-zinc-700'
                  }`}
                >
                  <span
                    className={`block w-4 h-4 rounded-full transition-transform ${
                      autoPauseEnabled ? 'translate-x-6 bg-zinc-950' : 'translate-x-1 bg-zinc-300'
                    }`}
                  />
                </button>
              </div>

              {/* Fizika virtualnog mjenjača u RES modu */}
              <div className="p-4 md:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-semibold text-sm text-zinc-100 flex items-center gap-2">
                    <Gamepad2 className="w-4 h-4 text-teal-400 shrink-0" />
                    <span>{tr('Fizika virtualnog mjenjača (RES mod)', 'Virtual shifting physics (RES mode)')}</span>
                  </div>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    {tr(
                      'Odaberi šalje li virtualni mjenjač linearni otpor kočnice (FTMS 0x04) ili simulirani nagib ceste (FTMS 0x11).',
                      'Choose whether virtual shifting sends linear brake resistance (FTMS 0x04) or simulated road grade (FTMS 0x11).'
                    )}
                  </p>
                </div>
                <div className="inline-flex items-center bg-zinc-950 p-1 rounded-xl border border-zinc-800 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      if (resPhysicsMode !== 'RES') ctrl?.toggleResPhysicsMode?.();
                    }}
                    className={`px-3 py-1.5 rounded-lg font-mono text-xs font-bold transition-all ${
                      resPhysicsMode === 'RES'
                        ? 'bg-volt-400 text-zinc-950 shadow-volt-glow'
                        : 'text-zinc-400 hover:text-zinc-100'
                    }`}
                  >
                    {tr('Kočnica (0x04)', 'Resistance (0x04)')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (resPhysicsMode !== 'SIM') ctrl?.toggleResPhysicsMode?.();
                    }}
                    className={`px-3 py-1.5 rounded-lg font-mono text-xs font-bold transition-all ${
                      resPhysicsMode === 'SIM'
                        ? 'bg-sky-400 text-zinc-950'
                        : 'text-zinc-400 hover:text-zinc-100'
                    }`}
                  >
                    {tr('Nagib SIM (0x11)', 'Grade SIM (0x11)')}
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* KARTICA 2: JEZIK SUČELJA */}
          <div className="carbon-panel rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="font-sans font-semibold text-sm text-zinc-100">
                {tr('Jezik sučelja', 'Interface Language')}
              </h3>
              <p className="text-xs text-zinc-400 mt-0.5">
                {tr('Odaberi hrvatski ili engleski jezik za cijelu aplikaciju i kokpit.', 'Choose Croatian or English across the entire app and cockpit.')}
              </p>
            </div>
            <LanguageSwitcher />
          </div>

          {/* KARTICA 3: BOJA TELEMETRIJE / VIZUALNI IDENTITET */}
          {setUiTheme && (
            <div className="carbon-panel rounded-xl p-6 flex flex-col gap-4">
              <div className="flex items-center justify-between border-b border-zinc-800/80 pb-3 flex-wrap gap-2">
                <div className="flex items-center gap-2 text-zinc-100 font-display font-bold uppercase tracking-wide">
                  <Palette className="w-5 h-5 text-volt-400" />
                  <span>{tr('Boja Telemetrije (Vizualni Identitet)', 'Telemetry Accent Theme')}</span>
                </div>
                <span className="font-mono text-[10px] font-bold uppercase tracking-wider px-2.5 py-1 rounded bg-zinc-950 text-zinc-400 border border-zinc-800">
                  {tr('AKTIVNO:', 'ACTIVE:')} {UI_THEMES.find((t) => t.id === uiTheme)?.name || 'Titanium Champagne'}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
                {UI_THEMES.map((themeItem) => {
                  const active = uiTheme === themeItem.id;
                  return (
                    <button
                      key={themeItem.id}
                      type="button"
                      onClick={() => setUiTheme(themeItem.id)}
                      className={`text-left p-3.5 rounded-lg border transition-all flex flex-col gap-2 ${
                        active
                          ? 'bg-zinc-950 border-volt-400 shadow-volt-glow'
                          : 'bg-zinc-950/60 border-zinc-800 hover:border-zinc-700 hover:bg-zinc-900/70'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className="w-4 h-4 rounded-sm border border-white/20 shrink-0"
                            style={{
                              backgroundColor: themeItem.swatch,
                              boxShadow: uiQuietGlow ? 'none' : `0 0 10px ${themeItem.swatch}66`,
                            }}
                          />
                          <span className="font-display font-bold uppercase tracking-wide text-sm text-zinc-100 truncate">
                            {themeItem.name}
                          </span>
                        </div>
                        <span
                          className={`font-mono text-[9px] font-bold uppercase px-1.5 py-0.5 rounded border shrink-0 ${
                            active
                              ? 'bg-volt-400/15 text-volt-400 border-volt-400/40'
                              : 'bg-zinc-900 text-zinc-500 border-zinc-800'
                          }`}
                        >
                          {active ? tr('AKTIVNA', 'ACTIVE') : (isEn ? themeItem.tagEn : themeItem.tag)}
                        </span>
                      </div>
                      <p className="text-xs text-zinc-400 leading-relaxed">
                        {isEn ? themeItem.descEn : themeItem.desc}
                      </p>
                    </button>
                  );
                })}
              </div>

              {setUiQuietGlow && (
                <div className="pt-2 border-t border-zinc-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={uiQuietGlow}
                    onClick={() => setUiQuietGlow((prev) => !prev)}
                    className="flex items-center gap-3 text-left cursor-pointer select-none group"
                  >
                    <span
                      className={`relative inline-flex items-center w-10 h-5 rounded-full transition-colors border shrink-0 ${
                        uiQuietGlow
                          ? 'bg-volt-400 border-volt-400'
                          : 'bg-zinc-800 border-zinc-700 group-hover:border-zinc-600'
                      }`}
                    >
                      <span
                        className={`block w-3.5 h-3.5 rounded-full transition-transform ${
                          uiQuietGlow ? 'translate-x-5 bg-zinc-950' : 'translate-x-0.5 bg-zinc-300'
                        }`}
                      />
                    </span>
                    <div>
                      <div className="text-xs font-bold text-zinc-200">
                        {tr('Mat način rada (bez neonskog sjaja)', 'Matte Mode (No Neon Glow)')}
                      </div>
                      <div className="text-[11px] text-zinc-400">
                        {tr(
                          'Uklanja glow odsjaje oko aktivnih gumbi i kartica za mirniji cjelodnevni pregled.',
                          'Removes accent glow around buttons and cards for a calmer all-day display.'
                        )}
                      </div>
                    </div>
                  </button>

                  <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-800 shrink-0">
                    <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-500">{tr('Pregled:', 'Preview:')}</span>
                    <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-volt-400 text-zinc-950 shadow-volt-glow">
                      {tr('CTA GUMB', 'CTA BTN')}
                    </span>
                    <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-volt-400/15 text-volt-400 border border-volt-400/35">
                      {tr('OZNAKA', 'BADGE')}
                    </span>
                    <span className="text-xs font-mono telemetry-num font-bold text-volt-400">
                      {profile?.ftp || 250} W
                    </span>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* SEKCIJA 5: POMOĆ I PREČACI */}
      {activeSection === 'help' && (
        <div className="flex flex-col gap-5 animate-in fade-in">
          {/* KARTICA 1: TIPKOVNIČKI PREČACI */}
          <div className="carbon-panel rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-zinc-800/80 flex items-center gap-2.5">
              <div className="p-2 rounded-lg bg-zinc-950 border border-zinc-800 text-volt-400 shrink-0">
                <Keyboard className="w-4 h-4" />
              </div>
              <div>
                <h3 className="font-sans font-semibold text-base text-zinc-100">
                  {tr('Tipkovnički prečaci u kokpitu', 'Cockpit Keyboard Shortcuts')}
                </h3>
                <p className="text-xs text-zinc-400">
                  {tr('Brzo upravljanje treningom dok si na trenažeru.', 'Fast workout control while riding on the trainer.')}
                </p>
              </div>
            </div>

            <div className="p-4 md:p-5 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {shortcuts.map((item) => (
                <div
                  key={item.keys}
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-zinc-950/80 border border-zinc-800/90"
                >
                  <span className="text-xs text-zinc-300">{item.desc}</span>
                  <kbd className="px-2.5 py-1 rounded-md bg-zinc-900 border border-zinc-700 font-mono text-[11px] font-bold text-volt-300 shrink-0">
                    {item.keys}
                  </kbd>
                </div>
              ))}
            </div>
          </div>

          {/* KARTICA 2: DIJAGNOSTIKA, VODIČI I DESKTOP APLIKACIJA */}
          <div className="carbon-panel rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-zinc-800/80 flex items-center gap-2.5">
              <div className="p-2 rounded-lg bg-zinc-950 border border-zinc-800 text-volt-400 shrink-0">
                <HelpCircle className="w-4 h-4" />
              </div>
              <div>
                <h3 className="font-sans font-semibold text-base text-zinc-100">
                  {tr('Dijagnostika, vodiči i Desktop aplikacija', 'Diagnostics, Guides & Desktop App')}
                </h3>
              </div>
            </div>

            <div className="divide-y divide-zinc-800/80">
              <div className="p-4 md:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <div className="font-semibold text-sm text-zinc-100">
                    {tr('BLE Crna kutija (Dijagnostika & Log)', 'BLE Black Box (Diagnostics & Log)')}
                  </div>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    {tr(
                      'Detaljan zapis Bluetooth događaja, Auto-BLE upute i fallback skener za Assioma pedale.',
                      'Detailed Bluetooth event log, Auto-BLE guide, and all-device fallback scanner for Assioma pedals.'
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => ctrl?.openBleDiagnosticModal?.()}
                  className="px-4 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-100 border border-zinc-700 text-xs font-semibold flex items-center gap-1.5 shrink-0 transition-colors"
                >
                  <FileText className="w-3.5 h-3.5 text-violet-400" />
                  <span>{tr('Otvori BLE Log', 'Open BLE Log')}</span>
                </button>
              </div>

              {onOpenOnboarding && (
                <div className="p-4 md:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold text-sm text-zinc-100">
                      {tr('Vodič za početnike (Onboarding)', 'Quick Setup Guide (Onboarding)')}
                    </div>
                    <p className="text-xs text-zinc-400 mt-0.5">
                      {tr('Brzi pregled prvog postavljanja FTP-a, zona i povezivanja trenažera.', 'Quick walkthrough of FTP, zones, and trainer setup.')}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenOnboarding}
                    className="px-4 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-100 border border-zinc-700 text-xs font-semibold flex items-center gap-1.5 shrink-0 transition-colors"
                  >
                    <HelpCircle className="w-3.5 h-3.5 text-volt-400" />
                    <span>{tr('Pokreni vodič', 'Replay guide')}</span>
                  </button>
                </div>
              )}

              {onOpenLandingGuide && (
                <div className="p-4 md:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold text-sm text-zinc-100">
                      {tr('Početna stranica & Vodič aplikacije', 'Home Overview & User Guide')}
                    </div>
                    <p className="text-xs text-zinc-400 mt-0.5">
                      {tr('Pregled svih mogućnosti ErgVibe sustava bez odjave.', 'Explore all ErgVibe capabilities without signing out.')}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenLandingGuide}
                    className="px-4 py-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-100 border border-zinc-700 text-xs font-semibold flex items-center gap-1.5 shrink-0 transition-colors"
                  >
                    <BookOpen className="w-3.5 h-3.5 text-volt-400" />
                    <span>{tr('Otvori pregled', 'Open overview')}</span>
                  </button>
                </div>
              )}

              {!isDesktop && onOpenDesktopModal && (
                <div className="p-4 md:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold text-sm text-zinc-100">
                      {tr('ErgVibe Desktop aplikacija (Windows)', 'ErgVibe Desktop App (Windows)')}
                    </div>
                    <p className="text-xs text-zinc-400 mt-0.5">
                      {tr(
                        'Mini-HUD rub-do-ruba iznad YouTubea/Netflixa i nativni Auto-BLE bez Chrome flagova.',
                        'Edge-to-edge Mini-HUD floating over YouTube/Netflix plus native Auto-BLE with zero Chrome flags.'
                      )}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenDesktopModal}
                    className="px-4 py-2 rounded-lg bg-volt-400 hover:bg-volt-300 text-zinc-950 font-display font-bold uppercase tracking-wider text-xs flex items-center gap-1.5 shrink-0 shadow-volt-glow transition-all"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{tr('Preuzmi Desktop', 'Download Desktop')}</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
