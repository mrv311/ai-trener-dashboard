import React, { useState, useEffect } from 'react';
import {
  Download,
  Monitor,
  BluetoothConnected,
  Maximize2,
  ShieldCheck,
  ExternalLink,
  X,
  Loader2,
  Package,
  HardDrive,
  Info
} from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';

const GITHUB_OWNER = 'mrv311';
const GITHUB_REPO = 'ai-trener-dashboard';
export const GITHUB_RELEASES_URL = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases`;
const GITHUB_LATEST_API_URL = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`;

let cachedReleaseInfo = null;

function formatSizeMB(bytes) {
  if (!bytes || !Number.isFinite(bytes)) return '';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function parseReleasePayload(data) {
  const assets = Array.isArray(data?.assets) ? data.assets : [];
  const installer = assets.find((a) => /setup.*\.exe$/i.test(a.name || '')) || null;
  const portable = assets.find((a) => /portable.*\.exe$/i.test(a.name || '')) || null;
  const anyExe = !installer && !portable ? assets.find((a) => /\.exe$/i.test(a.name || '')) : null;

  return {
    tagName: data?.tag_name || '',
    name: data?.name || '',
    publishedAt: data?.published_at || '',
    htmlUrl: data?.html_url || GITHUB_RELEASES_URL,
    installer: installer
      ? { name: installer.name, url: installer.browser_download_url, size: formatSizeMB(installer.size) }
      : anyExe
      ? { name: anyExe.name, url: anyExe.browser_download_url, size: formatSizeMB(anyExe.size) }
      : null,
    portable: portable
      ? { name: portable.name, url: portable.browser_download_url, size: formatSizeMB(portable.size) }
      : null
  };
}

export default function DesktopDownloadModal({ isOpen, onClose }) {
  const { tr } = useI18n();
  const [release, setRelease] = useState(() => cachedReleaseInfo);
  const [loading, setLoading] = useState(() => !cachedReleaseInfo);
  const [notPublishedYet, setNotPublishedYet] = useState(false);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) return undefined;
    if (cachedReleaseInfo) {
      setRelease(cachedReleaseInfo);
      setLoading(false);
      setNotPublishedYet(false);
      return undefined;
    }

    let cancelled = false;
    setLoading(true);
    setNotPublishedYet(false);

    fetch(GITHUB_LATEST_API_URL, {
      headers: { Accept: 'application/vnd.github+json' }
    })
      .then(async (res) => {
        if (!res.ok) {
          if (res.status === 404) {
            if (!cancelled) setNotPublishedYet(true);
            return;
          }
          throw new Error(`HTTP ${res.status}`);
        }
        const data = await res.json();
        const parsed = parseReleasePayload(data);
        if (parsed.installer || parsed.portable) {
          cachedReleaseInfo = parsed;
        }
        if (!cancelled) {
          setRelease(parsed);
          if (!parsed.installer && !parsed.portable) {
            setNotPublishedYet(true);
          }
        }
      })
      .catch(() => {
        if (!cancelled) setNotPublishedYet(true);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const hasDirectDownloads = Boolean(release?.installer || release?.portable);

  return (
    <div
      className="fixed inset-0 z-[125] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-150"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="carbon-panel border-sky-400/40 rounded-2xl p-5 md:p-6 max-w-lg w-full shadow-2xl space-y-4">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-sky-500/15 border border-sky-400/35 text-sky-300 shrink-0">
              <Monitor className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-mono text-[10px] font-bold uppercase tracking-[0.2em] text-sky-300">
                  ERGVIBE DESKTOP // WINDOWS
                </span>
                {release?.tagName && (
                  <span className="font-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-volt-400/15 text-volt-400 border border-volt-400/30">
                    {release.tagName}
                  </span>
                )}
              </div>
              <h3 className="font-display font-bold text-lg md:text-xl uppercase tracking-wide text-zinc-100 mt-0.5">
                {tr('ErgVibe Desktop Aplikacija', 'ErgVibe Desktop App')}
              </h3>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-400 hover:text-zinc-100 border border-zinc-800"
            title={tr('Zatvori (Esc)', 'Close (Esc)')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Highlights */}
        <div className="bg-zinc-950/90 border border-zinc-800 rounded-xl p-3.5 space-y-2 text-xs text-zinc-300">
          <div className="flex items-start gap-2.5">
            <BluetoothConnected className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
            <span>
              <strong className="text-zinc-100">{tr('Automatsko spajanje senzora:', 'Automatic sensor reconnection:')}</strong>{' '}
              {tr(
                'jednom upari trenažer, power meter, HR i kontrolere i aplikacija ih automatski spaja čim se probude.',
                'pair your trainer, power meter, HR, and controllers once and the app reconnects them automatically.'
              )}
            </span>
          </div>
          <div className="flex items-start gap-2.5">
            <Maximize2 className="w-4 h-4 text-volt-400 shrink-0 mt-0.5" />
            <span>
              <strong className="text-zinc-100">{tr('Minimalni Mini-HUD preko ekrana:', 'Edge-to-edge Mini-HUD mode:')}</strong>{' '}
              {tr(
                'prebaci trening u tanku traku uz rub ekrana iznad preglednika, YouTubea ili Netflixa.',
                'dock your workout as a resizable always-on-top bar while watching browser, YouTube, or Netflix.'
              )}
            </span>
          </div>
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <span>
              <strong className="text-zinc-100">{tr('Namijenjeno za trening bez prekida:', 'Built for uninterrupted workouts:')}</strong>{' '}
              {tr(
                'sprječava gašenje ekrana tijekom vožnje, radi bez admin prava i uvijek ostaje ažurna.',
                'prevents display sleep during rides, requires no admin rights, and stays automatically up to date.'
              )}
            </span>
          </div>
        </div>

        {/* Download options */}
        {loading ? (
          <div className="py-6 flex items-center justify-center gap-2 text-xs font-mono text-zinc-400">
            <Loader2 className="w-4 h-4 text-sky-400 animate-spin" />
            <span>{tr('Provjeravam najnovije izdanje...', 'Checking latest release...')}</span>
          </div>
        ) : hasDirectDownloads ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {release.installer && (
              <a
                href={release.installer.url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex flex-col justify-between gap-2.5 p-3.5 rounded-xl bg-volt-400 hover:bg-volt-300 text-zinc-950 transition-all shadow-lg group"
              >
                <div className="flex items-start justify-between gap-2">
                  <Package className="w-5 h-5 shrink-0" />
                  <span className="font-mono text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-zinc-950/15">
                    {tr('Preporučeno', 'Recommended')}
                  </span>
                </div>
                <div>
                  <div className="font-display font-bold text-sm uppercase tracking-wide">
                    {tr('Windows Installer', 'Windows Installer')}
                  </div>
                  <div className="text-[11px] font-medium opacity-80 mt-0.5">
                    {tr('Ikona na Desktopu i Start izborniku', 'Desktop & Start Menu shortcuts')}
                  </div>
                </div>
                <div className="flex items-center justify-between pt-1 border-t border-zinc-950/15 font-mono text-[11px] font-bold">
                  <span className="inline-flex items-center gap-1">
                    <Download className="w-3.5 h-3.5" /> Setup.exe
                  </span>
                  <span>{release.installer.size}</span>
                </div>
              </a>
            )}

            {release.portable && (
              <a
                href={release.portable.url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex flex-col justify-between gap-2.5 p-3.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-zinc-100 border border-zinc-700 hover:border-sky-400/50 transition-all"
              >
                <div className="flex items-start justify-between gap-2">
                  <HardDrive className="w-5 h-5 text-sky-400 shrink-0" />
                  <span className="font-mono text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/30">
                    Portable
                  </span>
                </div>
                <div>
                  <div className="font-display font-bold text-sm uppercase tracking-wide">
                    {tr('Bez instalacije', 'No Installation')}
                  </div>
                  <div className="text-[11px] text-zinc-400 mt-0.5">
                    {tr('Kopiraj na USB ili garažni PC i pokreni', 'Copy to USB or garage PC and run')}
                  </div>
                </div>
                <div className="flex items-center justify-between pt-1 border-t border-zinc-800 font-mono text-[11px] font-bold text-sky-300">
                  <span className="inline-flex items-center gap-1">
                    <Download className="w-3.5 h-3.5" /> Portable.exe
                  </span>
                  <span className="text-zinc-400">{release.portable.size}</span>
                </div>
              </a>
            )}
          </div>
        ) : (
          <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-4 text-center space-y-3">
            <p className="text-xs text-zinc-300">
              {notPublishedYet
                ? tr(
                    'Preuzmi najnoviju Windows verziju (Installer ili Portable) izravno sa stranice GitHub izdanja.',
                    'Download the latest Windows build (Installer or Portable) directly from the GitHub Releases page.'
                  )
                : tr('Otvori stranicu izdanja za preuzimanje.', 'Open the releases page to download.')}
            </p>
            <a
              href={release?.htmlUrl || GITHUB_RELEASES_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-volt-400 hover:bg-volt-300 text-zinc-950 font-mono text-xs font-bold uppercase tracking-wider transition-colors"
            >
              <Download className="w-4 h-4" />
              <span>{tr('Otvori GitHub Releases', 'Open GitHub Releases')}</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        )}

        {/* SmartScreen note + Releases link */}
        <div className="flex flex-col gap-2 pt-1">
          <div className="flex items-start gap-2 text-[11px] text-zinc-400 bg-zinc-950/70 border border-zinc-800/80 rounded-lg px-3 py-2">
            <Info className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
            <span>
              {tr(
                'Windows SmartScreen napomena: pri prvom pokretanju klikni „More info” → „Run anyway” (aplikacija je open-source bez plaćenog certifikata).',
                'Windows SmartScreen note: on first launch click “More info” → “Run anyway” (open-source build without a paid code-signing certificate).'
              )}
            </span>
          </div>

          <div className="flex items-center justify-between text-[11px] font-mono text-zinc-500">
            <span>Windows 10 / 11 (x64)</span>
            <a
              href={release?.htmlUrl || GITHUB_RELEASES_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-zinc-400 hover:text-sky-300 transition-colors"
            >
              <span>{tr('Sva izdanja na GitHubu', 'All GitHub releases')}</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
