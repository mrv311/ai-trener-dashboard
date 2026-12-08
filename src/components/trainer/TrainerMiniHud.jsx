import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Play,
  Pause,
  FastForward,
  Rewind,
  Plus,
  Minus,
  Heart,
  Zap,
  Rows2,
  LayoutPanelTop,
  Minimize2,
  Maximize2,
  Award,
  ExternalLink,
  ArrowUpToLine,
  ArrowDownToLine
} from 'lucide-react';
import { getZoneColorForTrainer } from '../../utils/performanceMetrics';
import { VIRTUAL_GEAR_MAX } from '../../services/zwiftClickService';
import { useI18n } from '../../i18n/I18nContext';

const PIP_COMPACT_STORAGE_KEY = 'ergvibe_pip_compact';
const DESKTOP_HUD_PREF_KEY = 'ergvibe_desktop_minihud_pref_v1';
const STANDARD_PIP_SIZE = { width: 420, height: 232 };
const COMPACT_PIP_SIZE = { width: 520, height: 112 };

function hasDesktopMiniHudBridge() {
  return typeof window !== 'undefined' && Boolean(window.ergvibeDesktop?.enterMiniHud);
}

function loadDesktopHudPrefs() {
  if (typeof window === 'undefined') return { dock: 'bottom', preset: 'standard' };
  try {
    const raw = window.localStorage.getItem(DESKTOP_HUD_PREF_KEY);
    if (!raw) return { dock: 'bottom', preset: 'standard' };
    const parsed = JSON.parse(raw);
    return {
      dock: parsed?.dock === 'top' ? 'top' : 'bottom',
      preset: ['slim', 'standard', 'tall'].includes(parsed?.preset) ? parsed.preset : 'standard'
    };
  } catch {
    return { dock: 'bottom', preset: 'standard' };
  }
}

function saveDesktopHudPrefs(prefs) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DESKTOP_HUD_PREF_KEY, JSON.stringify(prefs));
  } catch {
    // ignore
  }
}

const ZONE_HEX_MAP = {
  'bg-zinc-500': '#71717a',
  'bg-sky-500': '#0ea5e9',
  'bg-emerald-500': '#10b981',
  'bg-volt-400': '#a3e635',
  'bg-amber-500': '#f59e0b',
  'bg-rose-500': '#f43f5e',
  'bg-purple-500': '#a855f7'
};

function getAccentHex() {
  try {
    const val = getComputedStyle(document.documentElement).getPropertyValue('--accent-hex').trim();
    if (val) return val;
  } catch {
    // ignore
  }
  return '#a3e635';
}

function getZoneHex(powerPct) {
  const cls = getZoneColorForTrainer(powerPct);
  if (cls === 'bg-volt-400') return getAccentHex();
  return ZONE_HEX_MAP[cls] || '#a3e635';
}

function formatClock(secs) {
  const safe = Math.max(0, Math.floor(secs || 0));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function getTargetTelemetry(props) {
  const {
    displayPower = 0,
    isPlaying = false,
    isStepRange = false,
    minTargetWatts = 0,
    maxTargetWatts = 0,
    activeTargetPower = 0,
    controlMode = 'ERG'
  } = props;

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

  let powerTextClass = 'text-zinc-500';
  let powerHex = '#a1a1aa';

  if (controlMode === 'RES' && isPlaying) {
    powerTextClass = 'text-sky-400';
    powerHex = '#38bdf8';
  } else if (isPlaying || displayPower > 0) {
    if (isLocked) {
      powerTextClass = 'text-volt-400';
      powerHex = getAccentHex();
    } else if (absDelta <= 22) {
      powerTextClass = 'text-amber-400';
      powerHex = '#fbbf24';
    } else {
      powerTextClass = 'text-rose-500';
      powerHex = '#f43f5e';
    }
  }

  return {
    powerDelta,
    absDelta,
    isLocked,
    needlePct,
    powerTextClass,
    powerHex
  };
}

function syncRootAttributes(sourceDoc, targetDoc) {
  if (!sourceDoc?.documentElement || !targetDoc?.documentElement) return;
  const srcRoot = sourceDoc.documentElement;
  const dstRoot = targetDoc.documentElement;

  const attrs = ['data-theme', 'data-glow', 'lang', 'class'];
  attrs.forEach((attr) => {
    const val = srcRoot.getAttribute(attr);
    if (val !== null) dstRoot.setAttribute(attr, val);
    else dstRoot.removeAttribute(attr);
  });
}

function syncHeadStyles(sourceDoc, targetDoc, clonedNodesMap) {
  if (!sourceDoc?.head || !targetDoc?.head) return;

  const headNodes = Array.from(sourceDoc.head.children);
  headNodes.forEach((node) => {
    if (clonedNodesMap.has(node)) return;

    const tag = node.tagName;
    if (tag === 'STYLE') {
      const styleClone = targetDoc.createElement('style');
      styleClone.textContent = node.textContent;
      targetDoc.head.appendChild(styleClone);
      clonedNodesMap.set(node, styleClone);
    } else if (tag === 'LINK') {
      const rel = (node.getAttribute('rel') || '').toLowerCase();
      if (rel === 'stylesheet' || rel === 'preconnect') {
        const linkClone = targetDoc.createElement('link');
        linkClone.rel = rel;
        if (node.href) linkClone.href = node.href;
        if (node.crossOrigin) linkClone.crossOrigin = node.crossOrigin;
        if (node.media) linkClone.media = node.media;
        targetDoc.head.appendChild(linkClone);
        clonedNodesMap.set(node, linkClone);
      }
    }
  });
}

function drawCanvasHudFrame(ctx, props) {
  if (!ctx) return;
  const W = 840;
  const H = 440;
  const accentHex = getAccentHex();
  const zoneHex = getZoneHex(props.currentStep?.power || 55);
  const targetMeta = getTargetTelemetry(props);

  // Background
  ctx.fillStyle = '#09090b';
  ctx.fillRect(0, 0, W, H);

  // Subtle grid
  ctx.strokeStyle = 'rgba(255,255,255,0.03)';
  ctx.lineWidth = 1;
  for (let x = 0; x < W; x += 28) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, H);
    ctx.stroke();
  }
  for (let y = 0; y < H; y += 28) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
  }

  // Top 6px zone bar
  ctx.fillStyle = zoneHex;
  ctx.fillRect(0, 0, W, 6);

  // Header
  ctx.fillStyle = '#a1a1aa';
  ctx.font = '700 22px "JetBrains Mono", monospace';
  const stepLabel = `${(props.currentStepIndex || 0) + 1}/${props.workoutRecipe?.length || 1} · ${String(props.stepName || '').toUpperCase()}`;
  ctx.fillText(stepLabel.slice(0, 36), 28, 48);

  const modeBadge =
    props.controlMode === 'ERG'
      ? `ERG ${props.ergIntensity || 100}%`
      : `RES G${props.virtualGear || 12}/${VIRTUAL_GEAR_MAX}`;
  ctx.fillStyle = props.controlMode === 'ERG' ? accentHex : '#38bdf8';
  ctx.textAlign = 'right';
  ctx.fillText(modeBadge, W - 28, 48);
  ctx.textAlign = 'left';

  // Main Power
  ctx.fillStyle = targetMeta.powerHex;
  ctx.font = '700 132px "Chakra Petch", sans-serif';
  const powerStr = String(props.displayPower || 0);
  ctx.fillText(powerStr, 28, 200);

  const powerWidth = ctx.measureText(powerStr).width;
  ctx.fillStyle = '#71717a';
  ctx.font = '700 32px "JetBrains Mono", monospace';
  ctx.fillText('W', 36 + powerWidth, 200);

  // Target / Gear Pill
  ctx.font = '700 24px "JetBrains Mono", monospace';
  if (props.controlMode === 'ERG') {
    const targetTxt = props.isStepRange
      ? `${props.minTargetWatts}-${props.maxTargetWatts}W`
      : `${props.activeTargetPower}W`;
    const deltaSign = targetMeta.powerDelta > 0 ? '+' : '';
    const deltaTxt = targetMeta.isLocked ? 'LOCKED' : `Δ ${deltaSign}${targetMeta.powerDelta}W`;
    ctx.fillStyle = '#d4d4d8';
    ctx.fillText(`TARGET ${targetTxt} · ${deltaTxt}`, 30, 248);
  } else {
    const resTxt =
      props.resPhysicsMode === 'SIM'
        ? `G${props.virtualGear} · ${props.simulatedGrade > 0 ? '+' : ''}${Number(props.simulatedGrade || 0).toFixed(1)}%`
        : `G${props.virtualGear} · ${props.resistanceLevel}%`;
    ctx.fillStyle = '#7dd3fc';
    ctx.fillText(resTxt, 30, 248);
  }

  // Center Interval Countdown
  ctx.textAlign = 'center';
  ctx.fillStyle = props.isPlaying ? accentHex : '#71717a';
  ctx.font = '700 76px "Chakra Petch", sans-serif';
  ctx.fillText(formatClock(props.stepRemaining), W / 2 + 80, 174);

  ctx.fillStyle = '#a1a1aa';
  ctx.font = '700 22px "JetBrains Mono", monospace';
  ctx.fillText(`NEXT: ${props.nextStepWattsLabel || 'END'}`, W / 2 + 80, 218);

  // Right Stack: HR & Cadence
  ctx.textAlign = 'right';
  ctx.fillStyle = '#fb7185';
  ctx.font = '700 22px "JetBrains Mono", monospace';
  ctx.fillText(`HR  ${props.displayHR > 0 ? props.displayHR : '--'}`, W - 28, 148);

  ctx.fillStyle = accentHex;
  ctx.fillText(`CAD ${props.displayCadence > 0 ? props.displayCadence : '--'}`, W - 28, 198);

  ctx.textAlign = 'left';

  // Mini workout recipe bars at bottom
  const recipe = Array.isArray(props.workoutRecipe) ? props.workoutRecipe : [];
  const totalDur = Math.max(1, props.totalDuration || 1);
  const barX = 28;
  const barY = 300;
  const barW = W - 56;
  const barH = 84;

  ctx.fillStyle = '#18181b';
  ctx.fillRect(barX, barY, barW, barH);

  let accumX = barX;
  const intensityScale = (props.ergIntensity || 100) / 100;
  recipe.forEach((step) => {
    const sw = (step.duration / totalDur) * barW;
    const scaledPower = (step.power || 50) * intensityScale;
    const pct = Math.min(Math.max(scaledPower / 135, 0.18), 1);
    const sh = Math.round(barH * pct);
    ctx.fillStyle = getZoneHex(scaledPower);
    ctx.globalAlpha = 0.72;
    ctx.fillRect(accumX, barY + barH - sh, Math.max(1, sw - 1), sh);
    ctx.globalAlpha = 1;
    accumX += sw;
  });

  // Progress overlay & playhead
  const progRatio = Math.min(1, Math.max(0, (props.progressPercent || 0) / 100));
  const playX = barX + progRatio * barW;
  ctx.fillStyle = 'rgba(0,0,0,0.52)';
  ctx.fillRect(barX, barY, progRatio * barW, barH);
  ctx.fillStyle = accentHex;
  ctx.fillRect(Math.max(barX, playX - 2), barY, 4, barH);

  // Total remaining
  ctx.fillStyle = '#a1a1aa';
  ctx.font = '700 20px "JetBrains Mono", monospace';
  const remTxt = `-${formatClock(Math.max(0, totalDur - (props.elapsedTime || 0)))}`;
  ctx.textAlign = 'right';
  ctx.fillText(remTxt, W - 28, 418);
  ctx.textAlign = 'left';

  ctx.fillStyle = props.isPlaying ? '#e4e4e7' : '#f59e0b';
  ctx.fillText(
    props.isFinished ? 'SESSION COMPLETE' : props.isPlaying ? 'LIVE TELEMETRY' : props.isAutoPaused ? 'AUTO-PAUSED' : 'PAUSED',
    28,
    418
  );
}

export function useTrainerMiniHud(hudProps) {
  const { tr } = useI18n();
  const [pipMode, setPipMode] = useState(null); // null | 'doc' | 'video' | 'desktop'
  const [pipMountNode, setPipMountNode] = useState(null);
  const [desktopHudPrefs, setDesktopHudPrefs] = useState(() => loadDesktopHudPrefs());
  const desktopHudPrefsRef = useRef(desktopHudPrefs);
  desktopHudPrefsRef.current = desktopHudPrefs;
  const [isCompactStrip, setIsCompactStrip] = useState(() => {
    try {
      return localStorage.getItem(PIP_COMPACT_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [isAutoShort, setIsAutoShort] = useState(false);

  const pipWindowRef = useRef(null);
  const observersRef = useRef([]);
  const clonedHeadNodesRef = useRef(new WeakMap());
  const videoElRef = useRef(null);
  const canvasElRef = useRef(null);
  const streamRef = useRef(null);
  const latestPropsRef = useRef(hudProps);
  latestPropsRef.current = hudProps;

  const isCompactStripRef = useRef(isCompactStrip);
  isCompactStripRef.current = isCompactStrip;

  const isAutoShortRef = useRef(isAutoShort);
  isAutoShortRef.current = isAutoShort;
  const resizeCheckTimerRef = useRef(null);

  const cleanupVideoPip = useCallback(() => {
    try {
      if (document.pictureInPictureElement && document.pictureInPictureElement === videoElRef.current) {
        document.exitPictureInPicture().catch(() => {});
      }
    } catch {
      // ignore
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // ignore
        }
      });
      streamRef.current = null;
    }
    if (videoElRef.current) {
      try {
        videoElRef.current.pause();
        videoElRef.current.srcObject = null;
        videoElRef.current.remove();
      } catch {
        // ignore
      }
      videoElRef.current = null;
    }
    canvasElRef.current = null;

    if (typeof navigator !== 'undefined' && 'mediaSession' in navigator) {
      try {
        navigator.mediaSession.setActionHandler('play', null);
        navigator.mediaSession.setActionHandler('pause', null);
        navigator.mediaSession.setActionHandler('nexttrack', null);
      } catch {
        // ignore
      }
    }
  }, []);

  const cleanupDocPip = useCallback(() => {
    observersRef.current.forEach((obs) => {
      try {
        obs.disconnect();
      } catch {
        // ignore
      }
    });
    observersRef.current = [];
    clonedHeadNodesRef.current = new WeakMap();

    if (resizeCheckTimerRef.current) {
      clearTimeout(resizeCheckTimerRef.current);
      resizeCheckTimerRef.current = null;
    }

    const win = pipWindowRef.current;
    pipWindowRef.current = null;
    if (win && !win.closed) {
      try {
        win.close();
      } catch {
        // ignore
      }
    }
    setIsAutoShort(false);
    setPipMountNode(null);
  }, []);

  const closeMiniHud = useCallback(() => {
    cleanupDocPip();
    cleanupVideoPip();
    if (hasDesktopMiniHudBridge()) {
      window.ergvibeDesktop.exitMiniHud?.().catch(() => {});
    }
    setPipMode(null);
  }, [cleanupDocPip, cleanupVideoPip]);

  const setDesktopHudLayout = useCallback(({ dock, preset } = {}) => {
    const next = {
      dock: dock || desktopHudPrefsRef.current.dock || 'bottom',
      preset: preset || desktopHudPrefsRef.current.preset || 'standard'
    };
    desktopHudPrefsRef.current = next;
    setDesktopHudPrefs(next);
    saveDesktopHudPrefs(next);
    if (hasDesktopMiniHudBridge()) {
      window.ergvibeDesktop.updateMiniHud?.(next).catch(() => {});
    }
  }, []);

  const openDesktopMiniHud = useCallback(async () => {
    cleanupDocPip();
    cleanupVideoPip();
    const prefs = desktopHudPrefsRef.current;
    try {
      await window.ergvibeDesktop.enterMiniHud(prefs);
      setPipMode('desktop');
    } catch (err) {
      console.warn('[MiniHUD] Desktop Mini-HUD error:', err);
    }
  }, [cleanupDocPip, cleanupVideoPip]);

  // Sync if Electron main process exits Mini-HUD (e.g. via F11 fullscreen toggle)
  useEffect(() => {
    if (!hasDesktopMiniHudBridge() || !window.ergvibeDesktop?.onMiniHudState) return undefined;
    return window.ergvibeDesktop.onMiniHudState((state) => {
      if (!state) return;
      if (!state.active) {
        setPipMode((prev) => (prev === 'desktop' ? null : prev));
      } else {
        setPipMode('desktop');
        const synced = {
          dock: state.dock === 'top' ? 'top' : 'bottom',
          preset: ['slim', 'standard', 'tall'].includes(state.preset) ? state.preset : 'standard'
        };
        desktopHudPrefsRef.current = synced;
        setDesktopHudPrefs(synced);
      }
    });
  }, []);

  const toggleCompactStrip = useCallback(() => {
    const currentlyCompact = isCompactStripRef.current || isAutoShortRef.current;
    const next = !currentlyCompact;

    isCompactStripRef.current = next;
    setIsCompactStrip(next);

    try {
      localStorage.setItem(PIP_COMPACT_STORAGE_KEY, String(next));
    } catch {
      // ignore
    }

    const win = pipWindowRef.current;
    if (win && !win.closed) {
      const size = next ? COMPACT_PIP_SIZE : STANDARD_PIP_SIZE;
      try {
        // Call resizeTo synchronously inside user gesture handler
        win.resizeTo(size.width, size.height);
      } catch {
        // resizeTo may be restricted in some environments
      }

      if (!next) {
        setIsAutoShort(false);
        if (resizeCheckTimerRef.current) clearTimeout(resizeCheckTimerRef.current);
        resizeCheckTimerRef.current = setTimeout(() => {
          resizeCheckTimerRef.current = null;
          const activeWin = pipWindowRef.current;
          if (activeWin && !activeWin.closed && activeWin.innerHeight < 148) {
            setIsAutoShort(true);
          }
        }, 180);
      }
    } else if (!next) {
      setIsAutoShort(false);
    }
  }, []);

  const openVideoCanvasPip = useCallback(async () => {
    if (!document.pictureInPictureEnabled || typeof HTMLCanvasElement === 'undefined') {
      latestPropsRef.current.showHudToast?.(
        tr('Preglednik ne podržava Mini-HUD (PiP)', 'Browser does not support Mini-HUD (PiP)'),
        '',
        'amber'
      );
      return;
    }

    cleanupDocPip();
    cleanupVideoPip();

    try {
      const canvas = document.createElement('canvas');
      canvas.width = 840;
      canvas.height = 440;
      if (typeof canvas.captureStream !== 'function') {
        throw new Error('Canvas captureStream unsupported');
      }

      const ctx = canvas.getContext('2d');
      drawCanvasHudFrame(ctx, latestPropsRef.current);

      const stream = canvas.captureStream(10);
      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.srcObject = stream;
      video.style.position = 'fixed';
      video.style.width = '1px';
      video.style.height = '1px';
      video.style.opacity = '0';
      video.style.pointerEvents = 'none';
      document.body.appendChild(video);

      canvasElRef.current = canvas;
      videoElRef.current = video;
      streamRef.current = stream;

      const onLeavePip = () => {
        cleanupVideoPip();
        setPipMode(null);
      };
      video.addEventListener('leavepictureinpicture', onLeavePip, { once: true });

      await video.play();
      await video.requestPictureInPicture();

      if ('mediaSession' in navigator) {
        try {
          navigator.mediaSession.setActionHandler('play', () => {
            videoElRef.current?.play().catch(() => {});
            latestPropsRef.current.onTogglePlayPause?.();
          });
          navigator.mediaSession.setActionHandler('pause', () => {
            videoElRef.current?.play().catch(() => {});
            latestPropsRef.current.onTogglePlayPause?.();
          });
          navigator.mediaSession.setActionHandler('nexttrack', () => latestPropsRef.current.onSkip?.());
        } catch {
          // ignore unsupported mediaSession actions
        }
      }

      setPipMode('video');
    } catch (err) {
      console.warn('[MiniHUD] Video PiP fallback nije uspio:', err);
      cleanupVideoPip();
      setPipMode(null);
      latestPropsRef.current.showHudToast?.(
        tr('Mini-HUD nije moguće otvoriti', 'Unable to open Mini-HUD'),
        err?.message || '',
        'amber'
      );
    }
  }, [cleanupDocPip, cleanupVideoPip, tr]);

  const openDocumentPip = useCallback(async () => {
    cleanupDocPip();
    cleanupVideoPip();

    const size = isCompactStripRef.current ? COMPACT_PIP_SIZE : STANDARD_PIP_SIZE;
    let pipWin;
    try {
      pipWin = await window.documentPictureInPicture.requestWindow({
        width: size.width,
        height: size.height
      });
    } catch (err) {
      if (err?.name === 'NotSupportedError' || err?.name === 'TypeError') {
        await openVideoCanvasPip();
        return;
      }
      console.warn('[MiniHUD] Document PiP greška:', err);
      latestPropsRef.current.showHudToast?.(
        tr('Mini-HUD otvaranje nije uspjelo', 'Failed to open Mini-HUD'),
        err?.message || '',
        'amber'
      );
      return;
    }

    pipWindowRef.current = pipWin;
    const clonedMap = new WeakMap();
    clonedHeadNodesRef.current = clonedMap;

    const pipDoc = pipWin.document;
    pipDoc.title = 'ErgVibe · Mini-HUD';
    syncRootAttributes(document, pipDoc);
    syncHeadStyles(document, pipDoc, clonedMap);

    pipDoc.body.className = 'bg-zinc-950 text-zinc-200 antialiased m-0 p-0 overflow-hidden';

    const mount = pipDoc.createElement('div');
    mount.id = 'ergvibe-pip-root';
    mount.className = 'w-screen h-screen overflow-hidden bg-zinc-950 text-zinc-200 select-none';
    pipDoc.body.appendChild(mount);

    const rootObserver = new MutationObserver(() => {
      syncRootAttributes(document, pipDoc);
    });
    rootObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme', 'data-glow', 'lang', 'class']
    });

    const headObserver = new MutationObserver(() => {
      syncHeadStyles(document, pipDoc, clonedMap);
    });
    headObserver.observe(document.head, { childList: true });

    observersRef.current = [rootObserver, headObserver];

    const handleResize = () => {
      if (pipWin.closed) return;
      setIsAutoShort(pipWin.innerHeight < 148);
    };
    handleResize();
    pipWin.addEventListener('resize', handleResize);

    const handlePipKeyDown = (e) => {
      const p = latestPropsRef.current;
      if (['INPUT', 'TEXTAREA'].includes(e.target?.tagName) || e.target?.isContentEditable) return;

      if (e.code === 'KeyP' || e.code === 'Escape') {
        e.preventDefault();
        closeMiniHud();
      } else if (e.code === 'KeyB') {
        e.preventDefault();
        toggleCompactStrip();
      } else if (e.code === 'Space') {
        e.preventDefault();
        p.onTogglePlayPause?.();
      } else if (e.code === 'ArrowUp' || e.code === 'Equal' || e.code === 'NumpadAdd') {
        e.preventDefault();
        if (p.controlMode === 'ERG') p.onIncreaseErg?.();
        else p.onIncreaseRes?.();
      } else if (e.code === 'ArrowDown' || e.code === 'Minus' || e.code === 'NumpadSubtract') {
        e.preventDefault();
        if (p.controlMode === 'ERG') p.onDecreaseErg?.();
        else p.onDecreaseRes?.();
      } else if (e.code === 'KeyM') {
        e.preventDefault();
        p.onToggleMode?.();
      } else if (e.code === 'KeyS') {
        e.preventDefault();
        p.onSkip?.();
      }
    };
    pipWin.addEventListener('keydown', handlePipKeyDown);

    pipWin.addEventListener(
      'pagehide',
      () => {
        pipWin.removeEventListener('resize', handleResize);
        pipWin.removeEventListener('keydown', handlePipKeyDown);
        cleanupDocPip();
        setPipMode(null);
      },
      { once: true }
    );

    setPipMountNode(mount);
    setPipMode('doc');
  }, [cleanupDocPip, cleanupVideoPip, closeMiniHud, openVideoCanvasPip, toggleCompactStrip, tr]);

  const toggleMiniHud = useCallback(() => {
    if (pipMode) {
      closeMiniHud();
      return;
    }
    if (hasDesktopMiniHudBridge()) {
      openDesktopMiniHud();
      return;
    }
    if (typeof window !== 'undefined' && 'documentPictureInPicture' in window) {
      openDocumentPip();
    } else if (typeof document !== 'undefined' && document.pictureInPictureEnabled) {
      openVideoCanvasPip();
    } else {
      latestPropsRef.current.showHudToast?.(
        tr('Preglednik ne podržava Mini-HUD (PiP)', 'Browser does not support Mini-HUD (PiP)'),
        '',
        'amber'
      );
    }
  }, [pipMode, closeMiniHud, openDesktopMiniHud, openDocumentPip, openVideoCanvasPip, tr]);

  // Redraw Canvas fallback PiP whenever live telemetry updates
  useEffect(() => {
    if (pipMode !== 'video' || !canvasElRef.current) return;
    const ctx = canvasElRef.current.getContext('2d');
    drawCanvasHudFrame(ctx, hudProps);
  }, [
    pipMode,
    hudProps.displayPower,
    hudProps.displayHR,
    hudProps.displayCadence,
    hudProps.stepRemaining,
    hudProps.elapsedTime,
    hudProps.totalDuration,
    hudProps.progressPercent,
    hudProps.isPlaying,
    hudProps.isAutoPaused,
    hudProps.isFinished,
    hudProps.controlMode,
    hudProps.ergIntensity,
    hudProps.virtualGear,
    hudProps.resPhysicsMode,
    hudProps.resistanceLevel,
    hudProps.simulatedGrade,
    hudProps.isStepRange,
    hudProps.currentStepIndex,
    hudProps.currentStep?.power,
    hudProps.workoutRecipe,
    hudProps.activeTargetPower,
    hudProps.minTargetWatts,
    hudProps.maxTargetWatts,
    hudProps.nextStepWattsLabel,
    hudProps.stepName
  ]);

  // Clean up PiP on unmount
  useEffect(() => {
    return () => {
      closeMiniHud();
    };
  }, [closeMiniHud]);

  return {
    isPipOpen: Boolean(pipMode),
    isDesktopMiniHud: pipMode === 'desktop',
    pipMode,
    pipMountNode,
    isCompact: isCompactStrip || isAutoShort,
    isCompactStrip,
    desktopHudPrefs,
    setDesktopHudLayout,
    toggleMiniHud,
    closeMiniHud,
    toggleCompactStrip
  };
}

function MiniHudView({ pipState, ...props }) {
  const { tr } = useI18n();
  const {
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
    stepName,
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
    onTogglePlayPause,
    onSkip,
    onExtend,
    onToggleMode,
    onIncreaseErg,
    onDecreaseErg,
    onIncreaseRes,
    onDecreaseRes
  } = props;

  const targetMeta = getTargetTelemetry(props);
  const totalRemaining = Math.max(0, (totalDuration || 0) - (elapsedTime || 0));
  const zoneBarClass = getZoneColorForTrainer(currentStep?.power || 55);
  const clampedProgress = Math.min(100, Math.max(0, progressPercent || 0));

  const handleReturnToApp = () => {
    try {
      window.focus();
    } catch {
      // ignore
    }
    pipState.closeMiniHud();
  };

  const handleStepAdjust = (dir) => {
    if (controlMode === 'ERG') {
      if (dir > 0) onIncreaseErg?.();
      else onDecreaseErg?.();
    } else {
      if (dir > 0) onIncreaseRes?.();
      else onDecreaseRes?.();
    }
  };

  // Ultra-Compact Strip Layout (520 x 112)
  if (pipState.isCompact) {
    return (
      <div className="w-full h-full bg-zinc-950 bg-telemetry-grid flex flex-col justify-between relative overflow-hidden">
        <div className={`w-full h-[3px] ${zoneBarClass} shrink-0 transition-colors duration-300`} />

        {shiftToast && (
          <div
            key={shiftToast.id}
            className="absolute top-1.5 left-1/2 -translate-x-1/2 z-30 pointer-events-none px-2.5 py-0.5 rounded bg-zinc-900/95 border border-volt-400/50 text-volt-300 font-mono text-[10px] font-bold shadow-lg whitespace-nowrap"
          >
            {shiftToast.text}
          </div>
        )}

        <div className="flex-1 flex items-center justify-between gap-2 px-2.5 min-h-0">
          <button
            type="button"
            onClick={onTogglePlayPause}
            title={isPlaying ? tr('Pauziraj (Space)', 'Pause (Space)') : tr('Pokreni (Space)', 'Start (Space)')}
            className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 transition-all ${
              isPlaying
                ? 'bg-zinc-800 border border-zinc-700 text-volt-400 hover:bg-zinc-700'
                : 'bg-volt-400 text-zinc-950 hover:bg-volt-300'
            }`}
          >
            {isPlaying ? <Pause className="w-4 h-4" fill="currentColor" /> : <Play className="w-4 h-4 ml-0.5" fill="currentColor" />}
          </button>

          {/* Power + Target */}
          <div className="flex items-baseline gap-1.5 min-w-0">
            <span className={`text-3xl font-display font-bold telemetry-num leading-none ${targetMeta.powerTextClass}`}>
              {displayPower}
            </span>
            <div className="flex flex-col leading-none">
              <span className="text-[10px] font-mono font-bold text-zinc-500">W</span>
              <span className="text-[10px] font-mono font-bold text-zinc-300 telemetry-num mt-0.5 whitespace-nowrap">
                {controlMode === 'ERG'
                  ? (isStepRange ? `${minTargetWatts}-${maxTargetWatts}` : `${activeTargetPower}W`)
                  : `G${virtualGear}`}
              </span>
            </div>
          </div>

          {/* Interval timer + next */}
          <div className="flex flex-col items-center leading-none px-1.5 border-x border-zinc-800/80 shrink-0">
            <span className={`text-xl font-display font-bold telemetry-num ${isPlaying ? 'text-volt-400' : 'text-zinc-400'}`}>
              {formatClock(stepRemaining)}
            </span>
            <span className="text-[9px] font-mono text-zinc-400 mt-0.5 whitespace-nowrap">
              {tr('SLJ:', 'NEXT:')} {nextStepWattsLabel || tr('KRAJ', 'END')}
            </span>
          </div>

          {/* HR + Cadence */}
          <div className="flex items-center gap-2.5 font-mono telemetry-num text-xs shrink-0">
            <div className="flex items-center gap-1" title={tr('Puls', 'Heart Rate')}>
              <Heart className="w-3 h-3 text-rose-500 shrink-0" />
              <span className={`font-bold ${isHrConnected && displayHR > 0 ? 'text-zinc-100' : 'text-zinc-600'}`}>
                {displayHR > 0 ? displayHR : '--'}
              </span>
            </div>
            <div className="flex items-center gap-1" title={tr('Kadenca', 'Cadence')}>
              <Zap className="w-3 h-3 text-volt-400 shrink-0" />
              <span className={`font-bold ${(isPmConnected || isPowerConnected) && displayCadence > 0 ? 'text-zinc-100' : 'text-zinc-600'}`}>
                {displayCadence > 0 ? displayCadence : '--'}
              </span>
            </div>
          </div>

          {/* Controls: -/+ , Expand Pod, Return */}
          <div className="flex items-center gap-1 shrink-0">
            <div className="flex items-center bg-zinc-900 border border-zinc-800 rounded-lg p-0.5">
              <button
                type="button"
                onClick={() => handleStepAdjust(-1)}
                title={controlMode === 'ERG' ? tr('Smanji intenzitet (-2%)', 'Decrease bias (-2%)') : tr('Niža brzina', 'Shift down')}
                className="p-1 text-zinc-400 hover:text-zinc-100 rounded hover:bg-zinc-800"
              >
                <Minus className="w-3 h-3" />
              </button>
              <span className="px-1 font-mono text-[10px] font-bold text-zinc-200 telemetry-num">
                {controlMode === 'ERG' ? `${ergIntensity}%` : `G${virtualGear}`}
              </span>
              <button
                type="button"
                onClick={() => handleStepAdjust(1)}
                title={controlMode === 'ERG' ? tr('Povećaj intenzitet (+2%)', 'Increase bias (+2%)') : tr('Viša brzina', 'Shift up')}
                className="p-1 text-zinc-400 hover:text-zinc-100 rounded hover:bg-zinc-800"
              >
                <Plus className="w-3 h-3" />
              </button>
            </div>

            <button
              type="button"
              onClick={pipState.toggleCompactStrip}
              title={tr('Prošireni Mini-HUD (B)', 'Expand Mini-HUD Pod (B)')}
              className="p-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-300 border border-zinc-800 transition-colors"
            >
              <LayoutPanelTop className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={handleReturnToApp}
              title={tr('Povratak u ErgVibe (P / Esc)', 'Return to ErgVibe (P / Esc)')}
              className="p-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-400 hover:text-white border border-zinc-800 transition-colors"
            >
              <Minimize2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Bottom 4px Workout Progress Bar */}
        <div className="w-full h-1 bg-zinc-900 shrink-0">
          <div className="h-full bg-volt-400 transition-all duration-1000 ease-linear" style={{ width: `${clampedProgress}%` }} />
        </div>

        {isFinished && (
          <div className="absolute inset-0 z-40 bg-zinc-950/95 flex items-center justify-between px-3 gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Award className="w-5 h-5 text-volt-400 shrink-0" />
              <span className="font-display font-bold text-sm uppercase tracking-wide text-zinc-100 truncate">
                {tr('Sesija završena', 'Session Complete')}
                {summaryStats?.avgPower ? ` · ${summaryStats.avgPower}W` : ''}
              </span>
            </div>
            <button
              type="button"
              onClick={handleReturnToApp}
              className="px-3 py-1 rounded-lg bg-volt-400 hover:bg-volt-300 text-zinc-950 font-mono font-bold text-[11px] uppercase tracking-wider shrink-0 flex items-center gap-1"
            >
              {tr('Otvori sažetak', 'View Summary')} <ExternalLink className="w-3 h-3" />
            </button>
          </div>
        )}
      </div>
    );
  }

  // Standard Pod Layout (420 x 232)
  return (
    <div className="w-full h-full bg-zinc-950 bg-telemetry-grid flex flex-col justify-between relative overflow-hidden">
      {/* Top 3px Zone Bar */}
      <div className={`w-full h-[3px] ${zoneBarClass} shrink-0 transition-colors duration-300`} />

      {/* Live Zwift Click / Bias Toast */}
      {shiftToast && (
        <div
          key={shiftToast.id}
          className={`absolute top-9 left-1/2 -translate-x-1/2 z-30 pointer-events-none px-3 py-1 rounded-lg border shadow-2xl flex items-center gap-1.5 font-mono animate-in fade-in zoom-in-95 ${
            shiftToast.tone === 'emerald'
              ? 'bg-zinc-950/95 border-volt-400/60 text-volt-300'
              : shiftToast.tone === 'amber'
              ? 'bg-zinc-950/95 border-amber-400/60 text-amber-200'
              : shiftToast.tone === 'cyan'
              ? 'bg-zinc-950/95 border-sky-400/60 text-sky-200'
              : 'bg-zinc-950/95 border-volt-400/50 text-zinc-100'
          }`}
        >
          <span className="text-xs font-bold whitespace-nowrap">{shiftToast.text}</span>
          {shiftToast.subtext && (
            <span className="text-[10px] opacity-80 border-l border-zinc-700 pl-1.5 whitespace-nowrap">
              {shiftToast.subtext}
            </span>
          )}
        </div>
      )}

      {/* Header Bar */}
      <div className="flex items-center justify-between gap-2 px-2.5 pt-1.5 pb-1 border-b border-zinc-800/80 bg-zinc-950/75 shrink-0">
        <div className="min-w-0 flex items-center gap-1.5">
          <span className="text-[10px] font-mono font-bold text-zinc-500 shrink-0">
            {currentStepIndex + 1}/{workoutRecipe?.length || 1}
          </span>
          <span className="text-xs font-display font-bold uppercase tracking-wide text-zinc-200 truncate">
            {stepName}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onToggleMode}
            title={tr('Prebaci ERG / RES (M)', 'Switch ERG / RES (M)')}
            className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-bold uppercase border transition-colors ${
              controlMode === 'ERG'
                ? 'bg-volt-400/15 text-volt-300 border-volt-400/35'
                : 'bg-sky-500/15 text-sky-300 border-sky-500/35'
            }`}
          >
            {controlMode}
          </button>

          <div className="flex items-center bg-zinc-900 border border-zinc-800 rounded px-0.5">
            <button
              type="button"
              onClick={() => handleStepAdjust(-1)}
              title={controlMode === 'ERG' ? tr('Smanji intenzitet (-2%)', 'Decrease bias (-2%)') : tr('Niža brzina', 'Shift down')}
              className="p-0.5 text-zinc-400 hover:text-zinc-100 rounded hover:bg-zinc-800"
            >
              <Minus className="w-3 h-3" />
            </button>
            <span className="px-1 font-mono text-[10px] font-bold text-zinc-200 telemetry-num min-w-[34px] text-center">
              {controlMode === 'ERG' ? `${ergIntensity}%` : `G${virtualGear}/${VIRTUAL_GEAR_MAX}`}
            </span>
            <button
              type="button"
              onClick={() => handleStepAdjust(1)}
              title={controlMode === 'ERG' ? tr('Povećaj intenzitet (+2%)', 'Increase bias (+2%)') : tr('Viša brzina', 'Shift up')}
              className="p-0.5 text-zinc-400 hover:text-zinc-100 rounded hover:bg-zinc-800"
            >
              <Plus className="w-3 h-3" />
            </button>
          </div>

          <button
            type="button"
            onClick={pipState.toggleCompactStrip}
            title={tr('Kompaktna traka (B)', 'Compact Video Strip (B)')}
            className="p-1 rounded bg-zinc-900 hover:bg-zinc-800 text-zinc-400 hover:text-zinc-100 border border-zinc-800 transition-colors"
          >
            <Rows2 className="w-3 h-3" />
          </button>

          <button
            type="button"
            onClick={handleReturnToApp}
            title={tr('Povratak u ErgVibe (P / Esc)', 'Return to ErgVibe (P / Esc)')}
            className="p-1 rounded bg-zinc-900 hover:bg-zinc-800 text-zinc-400 hover:text-white border border-zinc-800 transition-colors"
          >
            <Minimize2 className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* Main Telemetry Row */}
      <div className="flex-1 grid grid-cols-12 items-center gap-2 px-3 py-1.5 min-h-0">
        {/* Left: Live Power + Target Lock Bar */}
        <div className="col-span-5 flex flex-col justify-center min-w-0">
          <div className="flex items-baseline gap-1">
            <span className={`text-[44px] font-display font-bold telemetry-num leading-[0.9] tracking-tight ${targetMeta.powerTextClass}`}>
              {displayPower}
            </span>
            <span className="text-xs font-mono font-bold text-zinc-500">W</span>
          </div>

          {controlMode === 'ERG' ? (
            <div className="mt-1 flex flex-col gap-1">
              <div className="flex items-center justify-between gap-1 text-[10px] font-mono telemetry-num">
                <span className="text-zinc-400 font-bold truncate">
                  {tr('CILJ', 'TGT')} {isStepRange ? `${minTargetWatts}–${maxTargetWatts}` : `${activeTargetPower}W`}
                </span>
                <span
                  className={`font-bold shrink-0 ${
                    isAutoPaused && !isPlaying
                      ? 'text-amber-400 animate-pulse'
                      : !isPlaying && displayPower === 0
                      ? 'text-zinc-500'
                      : targetMeta.isLocked
                      ? 'text-volt-400'
                      : targetMeta.absDelta <= 22
                      ? 'text-amber-300'
                      : 'text-rose-400'
                  }`}
                >
                  {isAutoPaused && !isPlaying
                    ? 'AUTO-PAUSE'
                    : !isPlaying && displayPower === 0
                    ? 'READY'
                    : targetMeta.isLocked
                    ? `Δ ${targetMeta.powerDelta > 0 ? '+' : ''}${targetMeta.powerDelta}W`
                    : `${targetMeta.powerDelta > 0 ? '+' : ''}${targetMeta.powerDelta}W`}
                </span>
              </div>

              <div className="relative h-1.5 w-full rounded-full bg-zinc-900 border border-zinc-800 overflow-hidden">
                <div className="absolute inset-y-0 left-[38.5%] right-[38.5%] bg-volt-400/15 border-x border-volt-400/30" />
                <div className="absolute inset-y-0 left-1/2 w-px bg-zinc-600 -translate-x-1/2" />
                <div
                  className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2 h-2 rounded-full transition-all duration-300 ${
                    !isPlaying && displayPower === 0
                      ? 'bg-zinc-600'
                      : targetMeta.absDelta <= 8
                      ? 'bg-volt-400'
                      : targetMeta.absDelta <= 22
                      ? 'bg-amber-400'
                      : 'bg-rose-500'
                  }`}
                  style={{ left: `${targetMeta.needlePct}%` }}
                />
              </div>
            </div>
          ) : (
            <div className="mt-1 flex items-center gap-1.5 text-[10px] font-mono telemetry-num text-sky-300 font-bold">
              <span>G{virtualGear}/{VIRTUAL_GEAR_MAX}</span>
              <span className="text-zinc-600">·</span>
              <span>
                {resPhysicsMode === 'SIM'
                  ? `${simulatedGrade > 0 ? '+' : ''}${simulatedGrade.toFixed(1)}%`
                  : `${resistanceLevel}%`}
              </span>
            </div>
          )}
        </div>

        {/* Center: Interval Countdown + Next */}
        <div className="col-span-4 flex flex-col items-center justify-center text-center border-x border-zinc-800/70 px-1.5">
          <span className="text-[9px] font-mono font-bold uppercase tracking-widest text-zinc-500">
            {tr('INTERVAL', 'INTERVAL')}
          </span>
          <span className={`text-[30px] font-display font-bold telemetry-num leading-tight ${isPlaying ? 'text-volt-400' : 'text-zinc-400'}`}>
            {formatClock(stepRemaining)}
          </span>
          <span className="text-[10px] font-mono text-zinc-400 truncate max-w-full">
            {tr('SLJ:', 'NEXT:')} <strong className="text-zinc-200">{nextStepWattsLabel || tr('KRAJ', 'END')}</strong>
          </span>
        </div>

        {/* Right: HR & Cadence Stack */}
        <div className="col-span-3 flex flex-col justify-center gap-1.5 pl-1">
          <div className="bg-zinc-900/90 border border-zinc-800 rounded-lg px-2 py-1 flex items-center justify-between">
            <Heart className="w-3.5 h-3.5 text-rose-500 shrink-0" />
            <div className="flex items-baseline gap-0.5 font-mono telemetry-num">
              <span className={`text-sm font-bold leading-none ${isHrConnected && displayHR > 0 ? 'text-zinc-100' : 'text-zinc-600'}`}>
                {displayHR > 0 ? displayHR : '--'}
              </span>
              <span className="text-[8px] text-zinc-500">BPM</span>
            </div>
          </div>

          <div className="bg-zinc-900/90 border border-zinc-800 rounded-lg px-2 py-1 flex items-center justify-between">
            <Zap className="w-3.5 h-3.5 text-volt-400 shrink-0" />
            <div className="flex items-baseline gap-0.5 font-mono telemetry-num">
              <span className={`text-sm font-bold leading-none ${(isPmConnected || isPowerConnected) && displayCadence > 0 ? 'text-zinc-100' : 'text-zinc-600'}`}>
                {displayCadence > 0 ? displayCadence : '--'}
              </span>
              <span className="text-[8px] text-zinc-500">RPM</span>
            </div>
          </div>
        </div>
      </div>

      {/* Bottom Transport + Mini Workout Profile Bar */}
      <div className="flex items-center gap-2 px-2.5 py-1.5 border-t border-zinc-800/80 bg-zinc-950/90 shrink-0">
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onTogglePlayPause}
            title={isPlaying ? tr('Pauziraj (Space)', 'Pause (Space)') : tr('Pokreni (Space)', 'Start (Space)')}
            className={`w-7 h-7 rounded-md flex items-center justify-center transition-all ${
              isPlaying
                ? 'bg-zinc-800 border border-zinc-700 text-volt-400 hover:bg-zinc-700'
                : 'bg-volt-400 text-zinc-950 hover:bg-volt-300'
            }`}
          >
            {isPlaying ? <Pause className="w-3.5 h-3.5" fill="currentColor" /> : <Play className="w-3.5 h-3.5 ml-0.5" fill="currentColor" />}
          </button>

          <button
            type="button"
            onClick={onSkip}
            title={tr('Preskoči interval (S)', 'Skip interval (S)')}
            className="w-7 h-7 rounded-md bg-zinc-900 hover:bg-zinc-800 text-zinc-400 hover:text-zinc-100 border border-zinc-800 flex items-center justify-center transition-colors"
          >
            <FastForward className="w-3.5 h-3.5" fill="currentColor" />
          </button>

          <button
            type="button"
            onClick={onExtend}
            title={tr('Produži trenutni blok za 5 min', 'Extend current block by 5 min')}
            className="h-7 px-1.5 rounded-md bg-zinc-900 hover:bg-zinc-800 text-zinc-300 hover:text-volt-300 border border-zinc-800 font-mono text-[10px] font-bold transition-colors"
          >
            +5m
          </button>
        </div>

        {/* Mini Workout Zone Bar Graph */}
        <div className="relative flex-1 h-7 bg-zinc-900 rounded border border-zinc-800 overflow-hidden flex items-end">
          {(workoutRecipe || []).map((step, idx) => {
            const widthPct = totalDuration > 0 ? (step.duration / totalDuration) * 100 : 0;
            const scaledPower = (step.power || 50) * ((ergIntensity || 100) / 100);
            const heightPct = Math.min(Math.max((scaledPower / 135) * 100, 18), 100);
            const stepZoneCls = getZoneColorForTrainer(scaledPower);
            const isCurr = idx === currentStepIndex;
            return (
              <div
                key={idx}
                style={{ width: `${widthPct}%`, height: `${heightPct}%` }}
                className={`border-r border-zinc-950/60 ${stepZoneCls} ${isCurr ? 'opacity-95' : 'opacity-60'}`}
              />
            );
          })}
          <div
            className="absolute inset-y-0 left-0 bg-black/50 pointer-events-none transition-all duration-1000 ease-linear"
            style={{ width: `${clampedProgress}%` }}
          />
          <div
            className="absolute inset-y-0 w-[2px] bg-volt-400 shadow-[0_0_8px_rgba(var(--accent-400),0.9)] pointer-events-none transition-all duration-1000 ease-linear"
            style={{ left: `${clampedProgress}%` }}
          />
        </div>

        <span className="font-mono text-[11px] font-bold text-zinc-300 telemetry-num shrink-0">
          -{formatClock(totalRemaining)}
        </span>
      </div>

      {/* Completion Overlay */}
      {isFinished && (
        <div className="absolute inset-0 z-40 bg-zinc-950/95 backdrop-blur-sm flex flex-col items-center justify-center p-4 text-center gap-2.5 animate-in fade-in">
          <div className="p-2 rounded-xl bg-volt-400/15 border border-volt-400/35 text-volt-400">
            <Award className="w-6 h-6" />
          </div>
          <div>
            <div className="text-[10px] font-mono font-bold uppercase tracking-widest text-volt-400">
              {tr('SESIJA ZAVRŠENA', 'SESSION COMPLETE')}
            </div>
            {summaryStats?.avgPower > 0 && (
              <div className="text-sm font-mono font-bold text-zinc-200 mt-0.5 telemetry-num">
                {tr('Avg Snaga:', 'Avg Power:')} {summaryStats.avgPower} W · TSS {summaryStats.tss || 0}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={handleReturnToApp}
            className="px-4 py-2 rounded-lg bg-volt-400 hover:bg-volt-300 text-zinc-950 font-display font-bold text-xs uppercase tracking-wider shadow-volt-glow flex items-center gap-1.5 transition-all"
          >
            {tr('Otvori sažetak', 'View Summary')} <ExternalLink className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}

function DesktopMinimalHudBar({ pipState, ...props }) {
  const { tr } = useI18n();
  const {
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
    stepName,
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
    ftp = 200,
    onTogglePlayPause,
    onPreviousInterval,
    onSkip,
    onExtend,
    onToggleMode,
    onIncreaseErg,
    onDecreaseErg,
    onIncreaseRes,
    onDecreaseRes
  } = props;

  const [viewportH, setViewportH] = useState(() => (typeof window !== 'undefined' ? window.innerHeight : 180));

  useEffect(() => {
    const onResize = () => setViewportH(window.innerHeight);
    onResize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const isUltraSlim = viewportH < 130;
  const isTall = viewportH >= 220;

  const targetMeta = getTargetTelemetry(props);
  const zoneBarClass = getZoneColorForTrainer(currentStep?.power || 55);
  const totalRemaining = Math.max(0, (totalDuration || 0) - (elapsedTime || 0));
  const clampedProgress = Math.min(100, Math.max(0, progressPercent || 0));
  const dock = pipState?.desktopHudPrefs?.dock || 'bottom';
  const preset = pipState?.desktopHudPrefs?.preset || 'standard';

  const handleStepAdjust = (dir) => {
    if (controlMode === 'ERG') {
      if (dir > 0) onIncreaseErg?.();
      else onDecreaseErg?.();
    } else if (dir > 0) {
      onIncreaseRes?.();
    } else {
      onDecreaseRes?.();
    }
  };

  const handleReturnToCockpit = () => {
    pipState.closeMiniHud();
  };

  return (
    <div className="fixed inset-0 z-[200] bg-zinc-950 bg-telemetry-grid text-zinc-200 flex flex-col overflow-hidden select-none">
      {/* Top 3px Zone Color Bar */}
      <div className={`w-full h-[3px] ${zoneBarClass} shrink-0 transition-colors duration-300`} />

      {/* Live Toast Overlay (Zwift Click / OBC / ERG Bias / Interval Skip) */}
      {shiftToast && (
        <div
          key={shiftToast.id}
          className={`absolute top-2.5 left-1/2 -translate-x-1/2 z-40 pointer-events-none px-3 py-1 rounded-lg border shadow-2xl flex items-center gap-2 font-mono animate-in fade-in zoom-in-95 ${
            shiftToast.tone === 'emerald'
              ? 'bg-zinc-950/95 border-volt-400/60 text-volt-300'
              : shiftToast.tone === 'amber'
              ? 'bg-zinc-950/95 border-amber-400/60 text-amber-200'
              : shiftToast.tone === 'cyan'
              ? 'bg-zinc-950/95 border-sky-400/60 text-sky-200'
              : 'bg-zinc-950/95 border-volt-400/50 text-zinc-100'
          }`}
        >
          <span className="text-xs font-bold whitespace-nowrap">{shiftToast.text}</span>
          {shiftToast.subtext && (
            <span className="text-[10px] opacity-80 border-l border-zinc-700 pl-2 whitespace-nowrap">
              {shiftToast.subtext}
            </span>
          )}
        </div>
      )}

      {/* ROW 1: TrainerRoad-style Telemetry + Full Workout Controls */}
      <div
        className={`flex items-center justify-between gap-2.5 px-3 md:px-4 shrink-0 bg-zinc-950/85 ${
          isUltraSlim ? 'flex-1 py-1.5' : isTall ? 'py-2.5 border-b border-zinc-800/80' : 'py-1.5 border-b border-zinc-800/80'
        }`}
      >
        {/* LEFT: Power + Target Lock + Interval + HR/Cadence */}
        <div className="flex items-center gap-3 md:gap-4 min-w-0 flex-1">
          {/* Live Power + Target */}
          <div className="flex items-center gap-2.5 shrink-0">
            <div className="flex items-baseline gap-1">
              <span
                className={`${
                  isTall ? 'text-[46px]' : isUltraSlim ? 'text-[36px]' : 'text-[40px]'
                } font-display font-bold telemetry-num leading-none tracking-tight ${targetMeta.powerTextClass}`}
              >
                {displayPower}
              </span>
              <span className="text-xs font-mono font-bold text-zinc-500">W</span>
            </div>

            <div className="flex flex-col justify-center min-w-[104px] max-w-[140px]">
              {controlMode === 'ERG' ? (
                <>
                  <div className="flex items-center justify-between gap-1.5 text-[10px] font-mono telemetry-num leading-tight">
                    <span className="text-zinc-400 font-bold truncate">
                      {tr('CILJ', 'TGT')} {isStepRange ? `${minTargetWatts}-${maxTargetWatts}` : `${activeTargetPower}W`}
                    </span>
                    <span
                      className={`font-bold shrink-0 ${
                        isAutoPaused && !isPlaying
                          ? 'text-amber-400 animate-pulse'
                          : !isPlaying && displayPower === 0
                          ? 'text-zinc-500'
                          : targetMeta.isLocked
                          ? 'text-volt-400'
                          : targetMeta.absDelta <= 22
                          ? 'text-amber-300'
                          : 'text-rose-400'
                      }`}
                    >
                      {isAutoPaused && !isPlaying
                        ? 'AUTO-PAUSE'
                        : !isPlaying && displayPower === 0
                        ? 'RDY'
                        : `${targetMeta.powerDelta > 0 ? '+' : ''}${targetMeta.powerDelta}W`}
                    </span>
                  </div>
                  <div className="relative h-1.5 w-full rounded-full bg-zinc-900 border border-zinc-800 overflow-hidden mt-1">
                    <div className="absolute inset-y-0 left-[38.5%] right-[38.5%] bg-volt-400/15 border-x border-volt-400/30" />
                    <div className="absolute inset-y-0 left-1/2 w-px bg-zinc-600 -translate-x-1/2" />
                    <div
                      className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2 h-2 rounded-full transition-all duration-300 ${
                        !isPlaying && displayPower === 0
                          ? 'bg-zinc-600'
                          : targetMeta.absDelta <= 8
                          ? 'bg-volt-400'
                          : targetMeta.absDelta <= 22
                          ? 'bg-amber-400'
                          : 'bg-rose-500'
                      }`}
                      style={{ left: `${targetMeta.needlePct}%` }}
                    />
                  </div>
                </>
              ) : (
                <div className="text-[11px] font-mono telemetry-num text-sky-300 font-bold leading-tight">
                  <div>G{virtualGear}/{VIRTUAL_GEAR_MAX}</div>
                  <div className="text-[10px] text-zinc-400">
                    {resPhysicsMode === 'SIM'
                      ? `${simulatedGrade > 0 ? '+' : ''}${simulatedGrade.toFixed(1)}%`
                      : `RES ${resistanceLevel}%`}
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="h-9 w-px bg-zinc-800/90 shrink-0" />

          {/* Interval Timer + Current Step + Next */}
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex flex-col shrink-0">
              <span className="text-[9px] font-mono font-bold uppercase tracking-widest text-zinc-500 leading-none">
                {tr('INTERVAL', 'INTERVAL')} {currentStepIndex + 1}/{workoutRecipe?.length || 1}
              </span>
              <span
                className={`${
                  isTall ? 'text-[32px]' : 'text-[26px]'
                } font-display font-bold telemetry-num leading-tight ${isPlaying ? 'text-volt-400' : 'text-zinc-400'}`}
              >
                {formatClock(stepRemaining)}
              </span>
            </div>

            <div className="hidden sm:flex flex-col min-w-0 max-w-[180px] lg:max-w-[240px]">
              <span className="text-xs font-display font-bold uppercase tracking-wide text-zinc-200 truncate">
                {stepName}
              </span>
              <span className="text-[10px] font-mono text-zinc-400 truncate">
                {tr('SLJ:', 'NEXT:')} <strong className="text-zinc-200">{nextStepWattsLabel || tr('KRAJ', 'END')}</strong>
              </span>
            </div>
          </div>

          <div className="hidden md:block h-9 w-px bg-zinc-800/90 shrink-0" />

          {/* HR + Cadence + Remaining */}
          <div className="flex items-center gap-2 shrink-0">
            <div className="bg-zinc-900/90 border border-zinc-800 rounded-lg px-2.5 py-1 flex items-center gap-1.5 font-mono telemetry-num">
              <Heart className="w-3.5 h-3.5 text-rose-500 shrink-0" />
              <span className={`text-sm font-bold ${isHrConnected && displayHR > 0 ? 'text-zinc-100' : 'text-zinc-600'}`}>
                {displayHR > 0 ? displayHR : '--'}
              </span>
              <span className="hidden xl:inline text-[9px] text-zinc-500">BPM</span>
            </div>

            <div className="bg-zinc-900/90 border border-zinc-800 rounded-lg px-2.5 py-1 flex items-center gap-1.5 font-mono telemetry-num">
              <Zap className="w-3.5 h-3.5 text-volt-400 shrink-0" />
              <span className={`text-sm font-bold ${(isPmConnected || isPowerConnected) && displayCadence > 0 ? 'text-zinc-100' : 'text-zinc-600'}`}>
                {displayCadence > 0 ? displayCadence : '--'}
              </span>
              <span className="hidden xl:inline text-[9px] text-zinc-500">RPM</span>
            </div>

            <div className="hidden lg:flex flex-col items-end font-mono telemetry-num leading-tight pl-1">
              <span className="text-[10px] text-zinc-500">{formatClock(elapsedTime)}</span>
              <span className="text-xs font-bold text-zinc-200">-{formatClock(totalRemaining)}</span>
            </div>
          </div>
        </div>

        {/* RIGHT: Transport + ERG/RES + Height Presets + Dock + Exit */}
        <div className="flex items-center gap-1.5 shrink-0">
          {/* Transport */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onTogglePlayPause}
              title={isPlaying ? tr('Pauziraj (Space)', 'Pause (Space)') : tr('Pokreni (Space)', 'Start (Space)')}
              className={`w-8 h-8 rounded-lg flex items-center justify-center transition-all ${
                isPlaying
                  ? 'bg-zinc-800 border border-zinc-700 text-volt-400 hover:bg-zinc-700'
                  : 'bg-volt-400 text-zinc-950 hover:bg-volt-300 shadow-[0_0_12px_rgba(var(--accent-400),0.25)]'
              }`}
            >
              {isPlaying ? <Pause className="w-4 h-4" fill="currentColor" /> : <Play className="w-4 h-4 ml-0.5" fill="currentColor" />}
            </button>

            {onPreviousInterval && (
              <button
                type="button"
                onClick={onPreviousInterval}
                title={tr('Prethodni interval', 'Previous interval')}
                className="w-7 h-8 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-400 hover:text-zinc-100 border border-zinc-800 flex items-center justify-center transition-colors"
              >
                <Rewind className="w-3.5 h-3.5" fill="currentColor" />
              </button>
            )}

            <button
              type="button"
              onClick={onSkip}
              title={tr('Preskoči interval (S)', 'Skip interval (S)')}
              className="w-7 h-8 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-400 hover:text-zinc-100 border border-zinc-800 flex items-center justify-center transition-colors"
            >
              <FastForward className="w-3.5 h-3.5" fill="currentColor" />
            </button>

            <button
              type="button"
              onClick={onExtend}
              title={tr('Produži trenutni blok za 5 min', 'Extend current block by 5 min')}
              className="h-8 px-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-300 hover:text-volt-300 border border-zinc-800 font-mono text-[11px] font-bold transition-colors"
            >
              +5m
            </button>
          </div>

          <div className="h-6 w-px bg-zinc-800 shrink-0" />

          {/* Mode + Intensity / Gear */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={onToggleMode}
              title={tr('Prebaci ERG / RES (M)', 'Switch ERG / RES (M)')}
              className={`h-8 px-2 rounded-lg font-mono text-[11px] font-bold uppercase border transition-colors ${
                controlMode === 'ERG'
                  ? 'bg-volt-400/15 text-volt-300 border-volt-400/35'
                  : 'bg-sky-500/15 text-sky-300 border-sky-500/35'
              }`}
            >
              {controlMode}
            </button>

            <div className="flex items-center h-8 bg-zinc-900 border border-zinc-800 rounded-lg px-0.5">
              <button
                type="button"
                onClick={() => handleStepAdjust(-1)}
                title={controlMode === 'ERG' ? tr('Smanji intenzitet (-2%)', 'Decrease intensity (-2%)') : tr('Niža brzina', 'Shift down')}
                className="p-1 text-zinc-400 hover:text-zinc-100 rounded hover:bg-zinc-800"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <span className="px-1.5 font-mono text-[11px] font-bold text-zinc-200 telemetry-num min-w-[40px] text-center">
                {controlMode === 'ERG' ? `${ergIntensity}%` : `G${virtualGear}`}
              </span>
              <button
                type="button"
                onClick={() => handleStepAdjust(1)}
                title={controlMode === 'ERG' ? tr('Povećaj intenzitet (+2%)', 'Increase intensity (+2%)') : tr('Viša brzina', 'Shift up')}
                className="p-1 text-zinc-400 hover:text-zinc-100 rounded hover:bg-zinc-800"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="h-6 w-px bg-zinc-800 shrink-0" />

          {/* Window Height Presets (S / M / L) + Dock Top/Bottom + Return to Cockpit */}
          <div className="flex items-center gap-1">
            <div className="hidden sm:flex items-center h-8 bg-zinc-900 border border-zinc-800 rounded-lg p-0.5 font-mono text-[10px] font-bold">
              {[
                { id: 'slim', label: 'S', tip: tr('Tanka traka (~1/8 ekrana)', 'Slim bar (~1/8 screen)') },
                { id: 'standard', label: 'M', tip: tr('Standardna traka (~1/5 ekrana, s grafom)', 'Standard bar (~1/5 screen, with graph)') },
                { id: 'tall', label: 'L', tip: tr('Viša traka (~1/4 ekrana, veliki graf)', 'Tall bar (~1/4 screen, large graph)') }
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => pipState.setDesktopHudLayout?.({ preset: opt.id })}
                  title={opt.tip}
                  className={`px-1.5 h-full rounded transition-colors ${
                    preset === opt.id
                      ? 'bg-sky-400 text-zinc-950'
                      : 'text-zinc-400 hover:text-zinc-100'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => pipState.setDesktopHudLayout?.({ dock: dock === 'bottom' ? 'top' : 'bottom' })}
              title={
                dock === 'bottom'
                  ? tr('Prikvači na vrh ekrana (rub do ruba)', 'Dock to top of screen (edge-to-edge)')
                  : tr('Prikvači na dno ekrana (rub do ruba)', 'Dock to bottom of screen (edge-to-edge)')
              }
              className="w-8 h-8 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-300 hover:text-sky-300 border border-zinc-800 flex items-center justify-center transition-colors"
            >
              {dock === 'bottom' ? <ArrowUpToLine className="w-3.5 h-3.5" /> : <ArrowDownToLine className="w-3.5 h-3.5" />}
            </button>

            <button
              type="button"
              onClick={handleReturnToCockpit}
              title={tr('Povratak u puni ErgVibe Cockpit (P / Esc)', 'Return to full ErgVibe Cockpit (P / Esc)')}
              className="h-8 px-2.5 rounded-lg bg-zinc-900 hover:bg-volt-400 text-zinc-200 hover:text-zinc-950 border border-zinc-700 hover:border-volt-400 font-mono text-[11px] font-bold uppercase tracking-wider flex items-center gap-1.5 transition-all"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">{tr('Cockpit', 'Cockpit')}</span>
            </button>
          </div>
        </div>
      </div>

      {/* ROW 2: Full-Width Edge-to-Edge Workout Profile Graph (or 4px progress bar in ultra-slim mode) */}
      {isUltraSlim ? (
        <div className="relative w-full h-2 bg-zinc-900 overflow-hidden flex items-end shrink-0">
          {(workoutRecipe || []).map((step, idx) => {
            const widthPct = totalDuration > 0 ? (step.duration / totalDuration) * 100 : 0;
            const scaledPower = (step.power || 50) * ((ergIntensity || 100) / 100);
            const stepZoneCls = getZoneColorForTrainer(scaledPower);
            return (
              <div
                key={idx}
                style={{ width: `${widthPct}%`, height: '100%' }}
                className={`${stepZoneCls} ${idx === currentStepIndex ? 'opacity-100' : 'opacity-55'}`}
              />
            );
          })}
          <div
            className="absolute inset-y-0 left-0 bg-black/55 pointer-events-none transition-all duration-1000 ease-linear"
            style={{ width: `${clampedProgress}%` }}
          />
          <div
            className="absolute inset-y-0 w-[2px] bg-volt-400 pointer-events-none transition-all duration-1000 ease-linear"
            style={{ left: `${clampedProgress}%` }}
          />
        </div>
      ) : (
        <div className="relative flex-1 min-h-0 w-full bg-zinc-950/95 px-2.5 py-1.5 flex flex-col">
          <div className="relative flex-1 w-full bg-zinc-900/75 rounded-lg border border-zinc-800/90 overflow-hidden flex items-end">
            {/* 100% FTP Dashed Reference Line (matches 135% scale -> 74.1% height) */}
            <div
              className="absolute left-0 right-0 border-t border-dashed border-zinc-500/40 pointer-events-none z-10"
              style={{ bottom: `${(100 / 135) * 100}%` }}
            >
              <span className="absolute right-1.5 -top-3.5 text-[9px] font-mono font-bold text-zinc-500 bg-zinc-950/75 px-1 rounded">
                FTP {Math.round(ftp)}W
              </span>
            </div>

            {/* Interval Zone Blocks */}
            {(workoutRecipe || []).map((step, idx) => {
              const widthPct = totalDuration > 0 ? (step.duration / totalDuration) * 100 : 0;
              const scaledPct = (step.power || 50) * ((ergIntensity || 100) / 100);
              const heightPct = Math.min(Math.max((scaledPct / 135) * 100, 14), 100);
              const stepZoneCls = getZoneColorForTrainer(scaledPct);
              const isCurr = idx === currentStepIndex;
              const estWatts = Math.round((scaledPct / 100) * (ftp || 200));
              return (
                <div
                  key={idx}
                  title={`${idx + 1}. ${step.name || 'Interval'} · ${estWatts}W (${Math.round(scaledPct)}% FTP) · ${formatClock(step.duration)}`}
                  style={{ width: `${widthPct}%`, height: `${heightPct}%` }}
                  className={`border-r border-zinc-950/70 transition-opacity ${stepZoneCls} ${
                    isCurr ? 'opacity-95 ring-1 ring-inset ring-white/25' : 'opacity-65 hover:opacity-85'
                  }`}
                />
              );
            })}

            {/* Elapsed Dimming Overlay */}
            <div
              className="absolute inset-y-0 left-0 bg-black/50 pointer-events-none transition-all duration-1000 ease-linear z-10"
              style={{ width: `${clampedProgress}%` }}
            />

            {/* Live Playhead */}
            <div
              className="absolute inset-y-0 w-[2px] bg-volt-400 shadow-[0_0_10px_rgba(var(--accent-400),0.95)] pointer-events-none transition-all duration-1000 ease-linear z-20"
              style={{ left: `${clampedProgress}%` }}
            >
              <div className="w-2 h-2 rounded-full bg-volt-400 -ml-[3px] -mt-0.5 shadow-[0_0_8px_rgba(var(--accent-400),1)]" />
            </div>

            {/* Corner Time Overlays */}
            <div className="absolute bottom-1 left-2 z-20 pointer-events-none font-mono text-[10px] font-bold text-zinc-300/90 bg-zinc-950/70 px-1.5 py-0.5 rounded telemetry-num">
              {formatClock(elapsedTime)}
            </div>
            <div className="absolute bottom-1 right-2 z-20 pointer-events-none font-mono text-[10px] font-bold text-zinc-300/90 bg-zinc-950/70 px-1.5 py-0.5 rounded telemetry-num">
              -{formatClock(totalRemaining)}
            </div>
          </div>
        </div>
      )}

      {/* Completion Overlay */}
      {isFinished && (
        <div className="absolute inset-0 z-50 bg-zinc-950/95 backdrop-blur-sm flex items-center justify-between gap-4 px-5 animate-in fade-in">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2 rounded-xl bg-volt-400/15 border border-volt-400/35 text-volt-400 shrink-0">
              <Award className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-[10px] font-mono font-bold uppercase tracking-widest text-volt-400">
                {tr('SESIJA ZAVRŠENA', 'SESSION COMPLETE')}
              </div>
              {summaryStats?.avgPower > 0 && (
                <div className="text-sm font-mono font-bold text-zinc-100 telemetry-num truncate">
                  {tr('Avg Snaga:', 'Avg Power:')} {summaryStats.avgPower} W · TSS {summaryStats.tss || 0}
                </div>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={handleReturnToCockpit}
            className="px-4 py-2 rounded-xl bg-volt-400 hover:bg-volt-300 text-zinc-950 font-display font-bold text-xs uppercase tracking-wider shadow-lg flex items-center gap-1.5 shrink-0 transition-all"
          >
            {tr('Otvori sažetak', 'View Summary')} <ExternalLink className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}

export function TrainerMiniHudPortal({ pipState, ...hudProps }) {
  if (!pipState) return null;
  if (pipState.pipMode === 'desktop') {
    if (typeof document === 'undefined' || !document.body) return null;
    return createPortal(<DesktopMinimalHudBar pipState={pipState} {...hudProps} />, document.body);
  }
  if (pipState.pipMode !== 'doc' || !pipState.pipMountNode) {
    return null;
  }
  return createPortal(<MiniHudView pipState={pipState} {...hudProps} />, pipState.pipMountNode);
}
