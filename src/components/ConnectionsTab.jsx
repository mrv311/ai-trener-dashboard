import React, { useState, useEffect } from 'react';
import { CheckCircle, XCircle, Clock, Link as LinkIcon, Unlink, HardDriveDownload, ShieldCheck, Check, Eye, EyeOff, Sparkles, ChevronDown, ChevronUp, AlertCircle } from 'lucide-react';
import { getGeminiConfigStatus, setCustomGeminiApiKey } from '../services/geminiService';
import { startIntervalsOAuth } from '../services/intervalsOAuth';
import { getStravaServerConfig, startStravaOAuth } from '../services/stravaService';
import { useI18n } from '../i18n/I18nContext';

function StravaMark({ className = 'w-5 h-5' }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M15.387 17.944l-2.089-4.116h-3.065L15.387 24l5.15-10.172h-3.066m-7.008-5.599l2.836 5.598h4.172L10.463 0l-7 13.828h4.169" />
    </svg>
  );
}

export default function ConnectionsTab({
  connectionStatus,
  connectionError,
  intervalsId,
  setId,
  intervalsKey,
  setKey,
  onSave,
  onDisconnect,
  stravaConnection,
  onUpdateStravaConnection,
  onDisconnectStrava,
  athleteInfo
}) {
  const { tr } = useI18n();
  const [draftId, setDraftId] = useState(() => String(intervalsId ?? ''));
  const [draftKey, setDraftKey] = useState(() => String(intervalsKey ?? ''));
  const [showKey, setShowKey] = useState(false);
  const [showManualForm, setShowManualForm] = useState(false);
  const [isRedirecting, setIsRedirecting] = useState(false);
  const [isStravaRedirecting, setIsStravaRedirecting] = useState(false);
  const [stravaServerConfig, setStravaServerConfig] = useState({ checked: false, configured: false });
  const [stravaError, setStravaError] = useState(null);
  const [geminiStatus, setGeminiStatus] = useState(() => getGeminiConfigStatus());
  const [customGeminiDraft, setCustomGeminiDraft] = useState('');
  const [showGeminiKey, setShowGeminiKey] = useState(false);

  useEffect(() => {
    let active = true;
    getStravaServerConfig().then((cfg) => {
      if (active) {
        setStravaServerConfig({ checked: true, configured: Boolean(cfg?.configured) });
      }
    });
    return () => { active = false; };
  }, []);

  const isStravaConnected = Boolean(stravaConnection?.accessToken || stravaConnection?.refreshToken);
  const stravaAutoSync = stravaConnection?.autoSync !== false;

  const handleConnectStrava = async () => {
    setStravaError(null);
    setIsStravaRedirecting(true);
    try {
      await startStravaOAuth();
    } catch (err) {
      setIsStravaRedirecting(false);
      setStravaError(err.message || tr('Greška pri pokretanju Strava autorizacije.', 'Failed to start Strava authorization.'));
    }
  };

  const handleToggleStravaAutoSync = () => {
    if (!stravaConnection || !onUpdateStravaConnection) return;
    onUpdateStravaConnection({
      ...stravaConnection,
      autoSync: !stravaAutoSync
    });
  };

  useEffect(() => {
    setDraftId(String(intervalsId ?? ''));
  }, [intervalsId]);

  useEffect(() => {
    setDraftKey(String(intervalsKey ?? ''));
  }, [intervalsKey]);

  const isConfigured = Boolean(String(intervalsId ?? '').trim() && String(intervalsKey ?? '').trim());
  const isOAuth = String(intervalsKey ?? '').toLowerCase().startsWith('bearer ');

  const saveSettings = (e) => {
    if (e) e.preventDefault();
    const cleanId = String(draftId ?? '').trim();
    const cleanKey = String(draftKey ?? '').trim();

    const unchanged = cleanId === String(intervalsId ?? '').trim() && cleanKey === String(intervalsKey ?? '').trim();
    setId(cleanId);
    setKey(cleanKey);

    if (unchanged && onSave) {
      onSave();
    }
  };

  const handleDisconnect = () => {
    setDraftId('');
    setDraftKey('');
    setId('');
    setKey('');
    if (onDisconnect) {
      onDisconnect();
    }
  };

  return (
    <div className="max-w-5xl mx-auto carbon-panel rounded-xl animate-in fade-in flex flex-col p-6 md:p-8 mb-8 relative overflow-hidden">

      <div className="mb-8 border-b border-zinc-800/80 pb-6 relative z-10">
        <h2 className="text-xl md:text-2xl font-display font-bold uppercase tracking-wide text-zinc-100 flex items-center gap-2.5">
          {tr('Način rada i vanjske veze', 'Operating Mode & External Connections')}
        </h2>
        <p className="text-zinc-400 text-sm mt-2 leading-relaxed max-w-2xl">
          {tr(
            'ErgVibe radi potpuno samostalno bez obaveznih vanjskih računa. Povezivanje sa Stravom (jednosmjerni upload) i platformom Intervals.icu je opcionalno.',
            'ErgVibe works completely standalone with no required third-party accounts. Connecting Strava (one-way upload) or Intervals.icu is optional.'
          )}
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 relative z-10 items-start">

        {/* 1. Samostalni način rada & .FIT Izvoz */}
        <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-6 flex flex-col gap-4 relative overflow-hidden">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-lg bg-volt-400/10 border border-volt-400/25 text-volt-400">
                <HardDriveDownload className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-display font-bold uppercase tracking-wide text-zinc-100 text-base">
                  {tr('Samostalan način rada', 'Standalone Mode')}
                </h3>
                <span className="text-[11px] text-zinc-500">{tr('Direktan izvoz treninga', 'Direct workout export')}</span>
              </div>
            </div>
            <span className="px-2.5 py-1 rounded font-mono text-[10px] font-bold uppercase tracking-wider bg-emerald-500/10 text-emerald-400 border border-emerald-500/25 flex items-center gap-1 shrink-0">
              <ShieldCheck className="w-3 h-3" /> {tr('UVIJEK AKTIVAN', 'ALWAYS ACTIVE')}
            </span>
          </div>

          <p className="text-xs text-zinc-400 leading-relaxed">
            {tr(
              'Svaki odrađeni trening automatski se sprema u memoriju aplikacije. Po završetku vožnje u tabu Trenažer jednim klikom preuzimaš industrijski standardnu .FIT datoteku kompatibilnu s:',
              'Every completed workout is saved automatically. After finishing a ride in the Trainer tab, download an industry-standard .FIT file in one click — compatible with:'
            )}
          </p>

          <div className="grid grid-cols-2 gap-2 text-xs font-semibold text-zinc-300">
            <div className="bg-zinc-900 border border-zinc-800 p-2.5 rounded-lg flex items-center gap-2">
              <Check className="w-3.5 h-3.5 text-volt-400 shrink-0" /> Garmin Connect
            </div>
            <div className="bg-zinc-900 border border-zinc-800 p-2.5 rounded-lg flex items-center gap-2">
              <Check className="w-3.5 h-3.5 text-volt-400 shrink-0" /> Strava
            </div>
            <div className="bg-zinc-900 border border-zinc-800 p-2.5 rounded-lg flex items-center gap-2">
              <Check className="w-3.5 h-3.5 text-volt-400 shrink-0" /> TrainingPeaks
            </div>
            <div className="bg-zinc-900 border border-zinc-800 p-2.5 rounded-lg flex items-center gap-2">
              <Check className="w-3.5 h-3.5 text-volt-400 shrink-0" /> {tr('Bilo koji analizator', 'Any analytics platform')}
            </div>
          </div>
        </div>

        {/* 2. Intervals.icu sinkronizacija */}
        <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-6 flex flex-col gap-4 relative overflow-hidden">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/25 text-amber-400">
                <LinkIcon className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-display font-bold uppercase tracking-wide text-zinc-100 text-base">Intervals.icu</h3>
                <span className="text-[11px] text-zinc-500">
                  {tr('Automatski kalendar i upload vožnji', 'Auto calendar sync & ride uploads')}
                </span>
              </div>
            </div>

            {connectionStatus === 'connected' && (
              <span className="px-2.5 py-1 rounded font-mono text-[10px] font-bold uppercase tracking-wider bg-emerald-500/10 text-emerald-400 border border-emerald-500/25 flex items-center gap-1 shrink-0">
                <CheckCircle className="w-3 h-3" /> {tr('POVEZANO', 'CONNECTED')}
              </span>
            )}
            {connectionStatus === 'connecting' && (
              <span className="px-2.5 py-1 rounded font-mono text-[10px] font-bold uppercase tracking-wider bg-amber-500/10 text-amber-400 border border-amber-500/25 flex items-center gap-1 shrink-0">
                <Clock className="w-3 h-3 animate-spin" /> {tr('SPAJANJE...', 'CONNECTING...')}
              </span>
            )}
            {connectionStatus === 'error' && (
              <span className="px-2.5 py-1 rounded font-mono text-[10px] font-bold uppercase tracking-wider bg-rose-500/10 text-rose-400 border border-rose-500/25 flex items-center gap-1 shrink-0" title={connectionError}>
                <XCircle className="w-3 h-3" /> {tr('GREŠKA', 'ERROR')}
              </span>
            )}
            {connectionStatus === 'idle' && (
              <span className="px-2.5 py-1 rounded font-mono text-[10px] font-bold uppercase tracking-wider bg-zinc-900 text-zinc-400 border border-zinc-800 shrink-0">
                {tr('NIJE SPOJENO', 'NOT CONNECTED')}
              </span>
            )}
          </div>

          {/* Ako je račun povezan */}
          {isConfigured ? (
            <div className="flex flex-col gap-3">
              <div className="bg-zinc-900/90 border border-zinc-800 rounded-lg p-3.5 flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-zinc-300">
                    {tr('Povezani sportaš:', 'Connected athlete:')}{' '}
                    <strong className="text-zinc-100">{athleteInfo?.name || intervalsId}</strong>
                  </span>
                  <span className="font-mono text-[10px] uppercase px-2 py-0.5 rounded bg-zinc-800 text-zinc-400 border border-zinc-700">
                    {isOAuth ? tr('OAuth 2.0 (Sigurno)', 'OAuth 2.0 (Secure)') : tr('Ručni API ključ', 'Manual API Key')}
                  </span>
                </div>
                {intervalsId && intervalsId !== '0' && (
                  <div className="text-[11px] font-mono text-zinc-500 flex items-center justify-between">
                    <div>Athlete ID: <span className="text-zinc-300">{intervalsId}</span></div>
                    {athleteInfo?.ftp && (
                      <div className="text-zinc-400">
                        FTP: <strong className="text-volt-400">{athleteInfo.ftp}W</strong>
                        {athleteInfo.weight && <span className="ml-2 text-zinc-300">({athleteInfo.weight} kg)</span>}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleDisconnect}
                  className="flex-1 px-4 py-2.5 rounded-lg font-bold text-xs uppercase tracking-wider bg-zinc-900 hover:bg-rose-500/15 text-zinc-300 hover:text-rose-400 border border-zinc-800 hover:border-rose-500/30 transition-all flex items-center justify-center gap-2"
                >
                  <Unlink className="w-4 h-4" /> {tr('Odspoji Intervals.icu', 'Disconnect Intervals.icu')}
                </button>
                {!isOAuth && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsRedirecting(true);
                      startIntervalsOAuth();
                    }}
                    disabled={isRedirecting}
                    className="px-4 py-2.5 rounded-lg font-bold text-xs uppercase tracking-wider bg-volt-400 hover:bg-volt-300 text-zinc-950 shadow-volt-glow transition-all flex items-center justify-center gap-2"
                  >
                    <LinkIcon className="w-4 h-4" /> {tr('Prebaci na 1-klik OAuth', 'Switch to 1-Click OAuth')}
                  </button>
                )}
              </div>
            </div>
          ) : (
            /* Ako NIJE povezano */
            <div className="flex flex-col gap-4">
              <p className="text-xs text-zinc-400 leading-relaxed">
                {tr(
                  'Poveži svoj Intervals.icu račun za automatsko povlačenje treninga u kalendar i automatski upload po završetku svake vožnje:',
                  'Connect your Intervals.icu account to pull planned workouts into your calendar and auto-upload every completed ride:'
                )}
              </p>

              {/* GLAVNI GUMB: 1-KLIK OAUTH */}
              <button
                type="button"
                onClick={() => {
                  setIsRedirecting(true);
                  startIntervalsOAuth();
                }}
                disabled={isRedirecting}
                className="w-full bg-volt-400 hover:bg-volt-300 disabled:opacity-50 text-zinc-950 py-3.5 px-4 rounded-xl font-display font-bold shadow-volt-glow transition-all text-xs uppercase tracking-wider flex items-center justify-center gap-2.5 group cursor-pointer"
              >
                {isRedirecting ? (
                  <Clock className="w-4 h-4 animate-spin text-zinc-950" />
                ) : (
                  <LinkIcon className="w-4 h-4 group-hover:scale-110 transition-transform" />
                )}
                <span>
                  {isRedirecting
                    ? tr('Preusmjeravanje...', 'Redirecting...')
                    : tr('Poveži s Intervals.icu (1-klik)', 'Connect Intervals.icu (1-Click)')}
                </span>
              </button>

              <p className="text-[11px] text-zinc-500 text-center -mt-2 font-mono">
                {tr(
                  '✓ Službena autorizacija · Nema ručnog prepisivanja ključeva',
                  '✓ Official OAuth · No manual API key copy-paste'
                )}
              </p>

              {/* PREKIDAČ ZA RUČNI UNOS */}
              <div className="border-t border-zinc-800/80 pt-3">
                <button
                  type="button"
                  onClick={() => setShowManualForm(!showManualForm)}
                  className="text-[11px] font-mono text-zinc-400 hover:text-zinc-200 transition-colors flex items-center justify-between w-full"
                >
                  <span>
                    {tr(
                      'Ili se poveži ručno putem API ključa (napredno)',
                      'Or connect manually with an API key (advanced)'
                    )}
                  </span>
                  {showManualForm ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </button>

                {showManualForm && (
                  <form onSubmit={saveSettings} className="space-y-3 mt-3 animate-in fade-in duration-200">
                    <div>
                      <label className="block font-mono text-[10px] font-bold uppercase tracking-wider text-zinc-400 mb-1.5">
                        {tr('Korisnički ID (Athlete ID)', 'Athlete ID')}
                      </label>
                      <input
                        type="text"
                        value={draftId}
                        onChange={(e) => setDraftId(e.target.value)}
                        placeholder={tr('npr. i12345 ili brojčani ID', 'e.g. i12345 or numeric ID')}
                        className="w-full bg-zinc-900 border border-zinc-800 rounded-lg px-3.5 py-2.5 text-zinc-100 font-mono text-xs focus:border-volt-400 focus:outline-none transition-all placeholder:text-zinc-600"
                      />
                    </div>

                    <div>
                      <label className="block font-mono text-[10px] font-bold uppercase tracking-wider text-zinc-400 mb-1.5">
                        {tr('API Ključ (Settings > Developer > API Keys)', 'API Key (Settings > Developer > API Keys)')}
                      </label>
                      <div className="relative">
                        <input
                          type={showKey ? 'text' : 'password'}
                          value={draftKey}
                          onChange={(e) => setDraftKey(e.target.value)}
                          placeholder={tr('Unesi svoj privatni API ključ', 'Enter your personal API key')}
                          className="w-full bg-zinc-900 border border-zinc-800 rounded-lg px-3.5 py-2.5 pr-10 text-zinc-100 font-mono text-xs focus:border-volt-400 focus:outline-none transition-all placeholder:text-zinc-600"
                        />
                        <button
                          type="button"
                          onClick={() => setShowKey(!showKey)}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-300 transition-colors"
                          title={showKey ? tr('Sakrij ključ', 'Hide key') : tr('Prikaži ključ', 'Show key')}
                        >
                          {showKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={!String(draftId ?? '').trim() || !String(draftKey ?? '').trim()}
                      className="w-full bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 disabled:cursor-not-allowed text-zinc-200 py-2.5 px-4 rounded-lg font-mono font-bold transition-all text-xs uppercase tracking-wider flex items-center justify-center gap-2"
                    >
                      <Check className="w-4 h-4" /> {tr('Spremi ručni ključ', 'Save Manual Key')}
                    </button>
                  </form>
                )}
              </div>
            </div>
          )}

          {connectionError && (
            <p className="text-[11px] text-rose-400 bg-rose-500/10 border border-rose-500/20 rounded-lg p-2.5 font-medium mt-1">
              {connectionError}
            </p>
          )}
        </div>

        {/* 3. Strava jednosmjerni upload (ErgVibe -> Strava) */}
        <div className="lg:col-span-2 bg-zinc-950 border border-[#FC4C02]/30 rounded-xl p-6 flex flex-col gap-4 relative overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-lg bg-[#FC4C02]/15 border border-[#FC4C02]/35 text-[#FC4C02]">
                <StravaMark className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-display font-bold uppercase tracking-wide text-zinc-100 text-base flex items-center gap-2">
                  Strava
                  <span className="font-mono text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-[#FC4C02]/10 text-[#FC4C02] border border-[#FC4C02]/25">
                    ErgVibe → Strava
                  </span>
                </h3>
                <span className="text-[11px] text-zinc-500">
                  {tr(
                    'Jednosmjerno slanje završenih .FIT treninga na Strava feed',
                    'One-way upload of completed .FIT rides to your Strava feed'
                  )}
                </span>
              </div>
            </div>

            {isStravaConnected ? (
              <span className="px-2.5 py-1 rounded font-mono text-[10px] font-bold uppercase tracking-wider bg-emerald-500/10 text-emerald-400 border border-emerald-500/25 flex items-center gap-1 shrink-0">
                <CheckCircle className="w-3 h-3" /> {tr('POVEZANO · SAMO UPLOAD', 'CONNECTED · UPLOAD ONLY')}
              </span>
            ) : (
              <span className="px-2.5 py-1 rounded font-mono text-[10px] font-bold uppercase tracking-wider bg-zinc-900 text-zinc-400 border border-zinc-800 shrink-0">
                {tr('NIJE SPOJENO', 'NOT CONNECTED')}
              </span>
            )}
          </div>

          {isStravaConnected ? (
            <div className="flex flex-col gap-3">
              <div className="bg-zinc-900/90 border border-zinc-800 rounded-lg p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex flex-col gap-1">
                  <span className="text-xs text-zinc-300">
                    {tr('Povezani Strava račun:', 'Connected Strava account:')}{' '}
                    <strong className="text-zinc-100">{stravaConnection.athleteName || tr('Strava Sportaš', 'Strava Athlete')}</strong>
                  </span>
                  <span className="text-[11px] font-mono text-zinc-500">
                    {tr('Dozvola:', 'Scope:')} <span className="text-zinc-300">activity:write</span> ·{' '}
                    {tr('Bez čitanja Strava podataka', 'No Strava data read')}
                  </span>
                </div>

                <label className="flex items-center gap-2.5 cursor-pointer select-none bg-zinc-950 border border-zinc-800 px-3 py-2 rounded-lg">
                  <input
                    type="checkbox"
                    checked={stravaAutoSync}
                    onChange={handleToggleStravaAutoSync}
                    className="w-4 h-4 accent-[#FC4C02] rounded cursor-pointer"
                  />
                  <span className="text-xs font-semibold text-zinc-200">
                    {tr('Automatski šalji na kraju treninga', 'Auto-upload when ride finishes')}
                  </span>
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <p className="text-[11px] text-zinc-500">
                  {stravaAutoSync
                    ? tr(
                        'Svaki završeni trening u Trenažeru šalje se automatski kao .FIT datoteka. Ranije treninge možeš poslati i ručno iz Kalendara.',
                        'Every completed Trainer ride uploads automatically as a .FIT file. Past rides can also be sent manually from the Calendar.'
                      )
                    : tr(
                        'Automatsko slanje je isključeno — treninge možeš poslati jednim klikom na kraju vožnje ili iz detalja aktivnosti u Kalendaru.',
                        'Auto-upload is off — send rides in one click at the end of a workout or from Activity Details in the Calendar.'
                      )}
                </p>
                <button
                  type="button"
                  onClick={() => onDisconnectStrava && onDisconnectStrava()}
                  className="px-4 py-2.5 rounded-lg font-bold text-xs uppercase tracking-wider bg-zinc-900 hover:bg-rose-500/15 text-zinc-300 hover:text-rose-400 border border-zinc-800 hover:border-rose-500/30 transition-all flex items-center justify-center gap-2 shrink-0"
                >
                  <Unlink className="w-4 h-4" /> {tr('Odspoji Stravu', 'Disconnect Strava')}
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex flex-col gap-1.5 max-w-xl">
                <p className="text-xs text-zinc-400 leading-relaxed">
                  {tr(
                    'Poveži svoj Strava račun za direktno slanje odrađenih ErgVibe treninga (snaga, puls, kadenca i virtualna brzina/udaljenost u .FIT formatu). Integracija je isključivo jednosmjerna — ErgVibe ne čita tvoje Strava aktivnosti niti ih šalje u AI trenera.',
                    'Connect your Strava account to upload completed ErgVibe rides (power, HR, cadence, and virtual speed/distance in .FIT format). Sync is strictly one-way — ErgVibe never reads your Strava activities or sends them to the AI coach.'
                  )}
                </p>
                {stravaServerConfig.checked && !stravaServerConfig.configured && (
                  <p className="text-[11px] text-amber-400/90 bg-amber-500/10 border border-amber-500/20 rounded-lg px-3 py-2 flex items-start gap-2 mt-1">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>
                      {tr(
                        'Za aktivaciju dodaj STRAVA_CLIENT_ID i STRAVA_CLIENT_SECRET u lokalni .env ili Vercel Environment Variables.',
                        'To enable, add STRAVA_CLIENT_ID and STRAVA_CLIENT_SECRET to your local .env or Vercel Environment Variables.'
                      )}
                    </span>
                  </p>
                )}
              </div>

              <button
                type="button"
                onClick={handleConnectStrava}
                disabled={isStravaRedirecting || (stravaServerConfig.checked && !stravaServerConfig.configured)}
                className="bg-[#FC4C02] hover:bg-[#e34402] disabled:opacity-45 disabled:cursor-not-allowed text-white py-3 px-5 rounded-xl font-display font-bold transition-all text-xs uppercase tracking-wider flex items-center justify-center gap-2.5 shrink-0 shadow-lg shadow-[#FC4C02]/20 cursor-pointer"
              >
                {isStravaRedirecting ? (
                  <Clock className="w-4 h-4 animate-spin" />
                ) : (
                  <StravaMark className="w-4 h-4" />
                )}
                <span>{isStravaRedirecting ? tr('Preusmjeravanje...', 'Redirecting...') : 'Connect with Strava'}</span>
              </button>
            </div>
          )}

          {stravaError && (
            <p className="text-[11px] text-rose-400 bg-rose-500/10 border border-rose-500/20 rounded-lg p-2.5 font-medium">
              {stravaError}
            </p>
          )}
        </div>

        {/* 4. Google Gemini AI Trener integracija */}
        <div className="lg:col-span-2 bg-zinc-950 border border-volt-400/25 rounded-xl p-6 flex flex-col gap-4 relative overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-lg bg-volt-400/10 border border-volt-400/30 text-volt-400">
                <Sparkles className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-display font-bold uppercase tracking-wide text-zinc-100 text-base">
                  {tr('Google Gemini AI Trener', 'Google Gemini AI Coach')}
                </h3>
                <span className="text-[11px] text-zinc-500">
                  {tr(
                    'Post-workout analiza, povijest treninga i generator planova',
                    'Post-ride analysis, training history insights & plan generator'
                  )}
                </span>
              </div>
            </div>

            {geminiStatus.configured ? (
              <span className="px-2.5 py-1 rounded font-mono text-[10px] font-bold uppercase tracking-wider bg-emerald-500/10 text-emerald-400 border border-emerald-500/25 flex items-center gap-1">
                <CheckCircle className="w-3 h-3" />{' '}
                {geminiStatus.source === 'custom'
                  ? tr('AKTIVAN · VLASTITI KLJUČ', 'ACTIVE · CUSTOM KEY')
                  : tr('AKTIVAN · SIGURNI VERCEL PROXY', 'ACTIVE · SECURE SERVER PROXY')}
              </span>
            ) : (
              <span className="px-2.5 py-1 rounded font-mono text-[10px] font-bold uppercase tracking-wider bg-amber-500/10 text-amber-400 border border-amber-500/25">
                {tr('KLJUČ NIJE UNESEN', 'KEY NOT SET')}
              </span>
            )}
          </div>

          <p className="text-xs text-zinc-400 leading-relaxed">
            {tr(
              'Aplikacija koristi sigurni backend proxy (/api/gemini). Serverski Gemini API ključ fizički se ne šalje u preglednik. Po želji ovdje možeš postaviti i vlastiti API ključ za neograničeno korištenje:',
              'ErgVibe uses a secure backend proxy (/api/gemini) so server API keys are never exposed in the browser. Optionally, you can enter your own Gemini API key below for personal quota:'
            )}
          </p>

          <div className="flex flex-col sm:flex-row gap-2.5">
            <div className="relative flex-1">
              <input
                type={showGeminiKey ? 'text' : 'password'}
                value={customGeminiDraft}
                onChange={(e) => setCustomGeminiDraft(e.target.value)}
                placeholder={
                  geminiStatus.source === 'custom'
                    ? tr('Unesi Gemini API ključ (AIzaSy...)', 'Enter Gemini API key (AIzaSy...)')
                    : tr(
                        'Koristi se sigurni Vercel proxy (opcionalna zamjena vlastitim ključem)',
                        'Using secure server proxy (optional custom key override)'
                      )
                }
                className="w-full bg-zinc-900 border border-zinc-800 rounded-lg px-3.5 py-2.5 pr-10 text-zinc-100 font-mono text-xs focus:border-volt-400 focus:outline-none transition-all placeholder:text-zinc-500"
              />
              <button
                type="button"
                onClick={() => setShowGeminiKey(!showGeminiKey)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-zinc-300 transition-colors"
              >
                {showGeminiKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <button
              type="button"
              disabled={!customGeminiDraft.trim()}
              onClick={() => {
                setCustomGeminiApiKey(customGeminiDraft);
                setCustomGeminiDraft('');
                setGeminiStatus(getGeminiConfigStatus());
              }}
              className="px-5 py-2.5 rounded-lg bg-volt-400 hover:bg-volt-300 disabled:opacity-40 text-zinc-950 font-display font-bold text-xs uppercase tracking-wider transition-all shrink-0 shadow-volt-glow"
            >
              {tr('Spremi ključ', 'Save Key')}
            </button>
            {geminiStatus.source === 'custom' && (
              <button
                type="button"
                onClick={() => {
                  setCustomGeminiApiKey('');
                  setGeminiStatus(getGeminiConfigStatus());
                }}
                className="px-4 py-2.5 rounded-lg bg-zinc-900 hover:bg-rose-500/15 text-zinc-300 hover:text-rose-400 border border-zinc-800 text-xs font-bold transition-all shrink-0"
              >
                {tr('Vrati na zadani proxy', 'Reset to Default Proxy')}
              </button>
            )}
          </div>
        </div>

      </div>
    </div>
  );
}
