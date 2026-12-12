// Opt-in BLE Auto-Connect service for remembered garage sensors.
// - In ErgVibe Desktop (Electron): uses native silent select-bluetooth-device matching
//   by hardware MAC address / name (persistent across restarts, zero Chrome flags, zero crashes).
// - In Web browsers (Chrome / Edge): uses navigator.bluetooth.getDevices() + device.watchAdvertisements()
//   which requires chrome://flags/#enable-web-bluetooth-new-permissions-backend (or edge://flags/...).
// Connects matched devices strictly sequentially so Windows BLE adapters stay stable.
// Default is OFF on web so general users never see Chrome flag prompts or unexpected background scans.

export const BLE_AUTO_CONNECT_FLAG_URL = 'chrome://flags/#enable-web-bluetooth-new-permissions-backend';
export const BLE_AUTO_CONNECT_EDGE_FLAG_URL = 'edge://flags/#enable-web-bluetooth-new-permissions-backend';
export const BLE_SENSOR_ROLES = ['trainer', 'pm', 'hr', 'click', 'obc'];

const AUTO_CONNECT_ENABLED_KEY = 'ergvibe_ble_auto_connect_enabled_v1';
const KNOWN_DEVICES_STORAGE_KEY = 'ergvibe_ble_known_devices_v1';

// Union of all GATT services needed across Trainer, PowerMeter, HR, Zwift Click, and OpenBikeControl
// for ErgVibe Desktop's silent select-bluetooth-device auto-connect scan.
const ALL_DESKTOP_BLE_OPTIONAL_SERVICES = [
  '00001826-0000-1000-8000-00805f9b34fb', // FTMS
  'cycling_power',
  '00001818-0000-1000-8000-00805f9b34fb', // Cycling Power
  '49535343-fe7d-4ae5-8fa9-9fafd205e455', // Favero Assioma proprietary
  'heart_rate',
  '0000180d-0000-1000-8000-00805f9b34fb', // Heart Rate
  'battery_service',
  '0000180f-0000-1000-8000-00805f9b34fb', // Battery
  'device_information',
  '00000001-19ca-4651-86e5-fa29dcdd09d1', // Zwift Legacy
  '0000fc82-0000-1000-8000-00805f9b34fb', // Zwift Modern
  'd273f680-d548-419d-b9d1-fa0472345229', // OpenBikeControl
];

const VALID_ROLES = new Set(BLE_SENSOR_ROLES);

function sleepMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isFlagUnsupportedError(err) {
  const name = String(err?.name || '');
  const msg = String(err?.message || '').toLowerCase();
  return (
    name === 'NotSupportedError' ||
    name === 'SecurityError' ||
    msg.includes('not supported') ||
    msg.includes('experimental') ||
    msg.includes('watchadvertisements')
  );
}

export function isErgVibeDesktop() {
  return typeof window !== 'undefined' && Boolean(window.ergvibeDesktop?.isDesktop);
}

export function hasNativeDesktopAutoBle() {
  return (
    isErgVibeDesktop() &&
    typeof window.ergvibeDesktop?.armAutoBle === 'function' &&
    typeof window.ergvibeDesktop?.cancelAutoBle === 'function' &&
    typeof window.ergvibeDesktop?.consumeAutoBleMatch === 'function' &&
    typeof window.ergvibeDesktop?.runWithUserGesture === 'function'
  );
}

export function getBrowserBleFlagUrl() {
  if (typeof navigator !== 'undefined' && /Edg\//i.test(navigator.userAgent || '')) {
    return BLE_AUTO_CONNECT_EDGE_FLAG_URL;
  }
  return BLE_AUTO_CONNECT_FLAG_URL;
}

export function getBleAutoConnectCapabilities() {
  const hasBluetooth = typeof navigator !== 'undefined' && Boolean(navigator.bluetooth);
  const hasGetDevices = hasBluetooth && typeof navigator.bluetooth.getDevices === 'function';
  const hasWatchAdvertisements =
    typeof window !== 'undefined' &&
    typeof window.BluetoothDevice !== 'undefined' &&
    typeof window.BluetoothDevice.prototype?.watchAdvertisements === 'function';

  return {
    isDesktop: isErgVibeDesktop(),
    hasNativeDesktopAutoBle: hasNativeDesktopAutoBle(),
    hasBluetooth,
    hasGetDevices,
    hasWatchAdvertisements,
  };
}

export function isBleAutoConnectEnabled() {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.localStorage.getItem(AUTO_CONNECT_ENABLED_KEY);
    if (raw === '1') return true;
    if (raw === '0') return false;
    // In ErgVibe Desktop, BLE auto-connect works out-of-the-box without Chrome flags
    return isErgVibeDesktop();
  } catch {
    return isErgVibeDesktop();
  }
}

export function setBleAutoConnectEnabled(enabled) {
  const next = Boolean(enabled);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(AUTO_CONNECT_ENABLED_KEY, next ? '1' : '0');
    } catch {
      // Ignore storage quota errors
    }
  }
  return next;
}

export function getKnownBleDevices() {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(KNOWN_DEVICES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const sanitized = {};
    for (const role of BLE_SENSOR_ROLES) {
      const entry = parsed[role];
      if (entry && typeof entry === 'object' && (entry.id || entry.name || entry.desktopAddress)) {
        sanitized[role] = {
          id: typeof entry.id === 'string' ? entry.id : '',
          name: typeof entry.name === 'string' ? entry.name : '',
          desktopAddress: typeof entry.desktopAddress === 'string' ? entry.desktopAddress : '',
          updatedAt: Number(entry.updatedAt) || 0,
        };
      }
    }
    return sanitized;
  } catch {
    return {};
  }
}

function saveKnownBleDevices(map) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(KNOWN_DEVICES_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

export function rememberKnownBleDevice(role, device, fallbackName = '', extra = {}) {
  if (!VALID_ROLES.has(role) || !device) return getKnownBleDevices();
  const id = typeof device.id === 'string' ? device.id : '';
  const deviceName = typeof device.name === 'string' ? device.name.trim() : '';
  const explicitAddr =
    typeof extra?.desktopAddress === 'string' && extra.desktopAddress.trim()
      ? extra.desktopAddress.trim()
      : '';

  const current = getKnownBleDevices();
  const prev = current[role];
  const sameDevice = Boolean(
    prev && (
      (explicitAddr && prev.desktopAddress && prev.desktopAddress.toLowerCase() === explicitAddr.toLowerCase()) ||
      (id && prev.id && prev.id === id) ||
      (deviceName && prev.name && prev.name.trim().toLowerCase() === deviceName.toLowerCase())
    )
  );
  const preservedName = !deviceName && prev?.name ? prev.name.trim() : '';
  const name = deviceName || preservedName || String(fallbackName || '').trim();

  if (!id && !name && !explicitAddr) return getKnownBleDevices();

  const preservedAddr =
    !explicitAddr && prev?.desktopAddress && sameDevice
      ? prev.desktopAddress
      : '';

  current[role] = {
    id: id || (sameDevice ? prev?.id || '' : ''),
    name,
    desktopAddress: explicitAddr || preservedAddr,
    updatedAt: Date.now(),
  };
  saveKnownBleDevices(current);
  return current;
}

export function forgetKnownBleDevice(role) {
  if (!VALID_ROLES.has(role)) return getKnownBleDevices();
  const current = getKnownBleDevices();
  if (current[role]) {
    delete current[role];
    saveKnownBleDevices(current);
  }
  return current;
}

export function clearKnownBleDevices() {
  saveKnownBleDevices({});
  return {};
}

/**
 * Starts a non-blocking, strictly sequential auto-connect session for remembered BLE devices.
 * Returns a controller with { stop() }.
 */
export function startBleAutoConnectSession({
  skippedRoles = new Set(),
  isRoleConnected,
  isManualBusy,
  attachRoleDevice,
  onStatus,
  onLog,
  timeoutMs = 90000,
  settleDelayMs = 650,
} = {}) {
  const masterAbort = new AbortController();
  const roleWatchAborts = new Map();
  let timeoutId = null;
  let stopped = false;

  const state = {
    active: false,
    phase: 'idle', // 'idle' | 'watching' | 'connecting' | 'done'
    matchedRoles: [],
    waitingRoles: [],
    connectingRole: null,
    connectedRoles: [],
    failedRoles: [],
    permittedCount: 0,
    flagNeeded: false,
    reason: null,
  };

  const emitStatus = () => {
    if (typeof onStatus === 'function') {
      onStatus({
        ...state,
        matchedRoles: [...state.matchedRoles],
        waitingRoles: [...state.waitingRoles],
        connectedRoles: [...state.connectedRoles],
        failedRoles: [...state.failedRoles],
      });
    }
  };

  const stopRoleWatcher = (role) => {
    const ctrl = roleWatchAborts.get(role);
    if (ctrl) {
      try {
        ctrl.abort();
      } catch {
        // Ignore
      }
      roleWatchAborts.delete(role);
    }
    state.waitingRoles = state.waitingRoles.filter((r) => r !== role);
  };

  const cleanupAllWatchers = () => {
    for (const role of Array.from(roleWatchAborts.keys())) {
      stopRoleWatcher(role);
    }
    if (timeoutId) {
      clearTimeout(timeoutId);
      timeoutId = null;
    }
  };

  const stop = (reason = 'stopped', options = {}) => {
    if (stopped) return;
    stopped = true;
    try {
      masterAbort.abort();
    } catch {
      // Ignore
    }
    cleanupAllWatchers();
    if (hasNativeDesktopAutoBle()) {
      try {
        window.__ergvibeRunWithGesture = null;
        if (!options?.skipDesktopCancel) {
          window.ergvibeDesktop.cancelAutoBle?.().catch?.(() => {});
        }
      } catch {
        // Ignore
      }
    }
    state.active = false;
    state.connectingRole = null;
    state.waitingRoles = [];
    state.phase = state.connectedRoles.length > 0 ? 'done' : 'idle';
    state.reason = reason;
    emitStatus();
  };

  // --- ENGINE A: ERGVIBE DESKTOP NATIVE AUTO-BLE (Electron select-bluetooth-device) ---
  const runDesktopAutoConnect = async (targetRoles, known) => {
    if (!hasNativeDesktopAutoBle()) {
      if (typeof onLog === 'function') {
        onLog(
          'warn',
          'SYS',
          'Instaliraj novu ErgVibe Desktop verziju (v1.1.1+) za stabilno automatsko BLE spajanje bez rušenja.'
        );
      }
      state.active = false;
      state.phase = 'idle';
      state.reason = 'desktop_update_needed';
      emitStatus();
      return;
    }

    if (typeof navigator === 'undefined' || !navigator.bluetooth) {
      state.active = false;
      state.phase = 'idle';
      state.reason = 'unsupported_browser';
      emitStatus();
      return;
    }

    let remaining = targetRoles
      .map((role) => ({
        role,
        address: known[role]?.desktopAddress || '',
        name: known[role]?.name || '',
      }))
      .filter((t) => Boolean(t.address || t.name));

    if (remaining.length === 0) {
      state.active = false;
      state.phase = 'idle';
      state.reason = 'nothing_to_connect';
      emitStatus();
      return;
    }

    state.active = true;
    state.phase = 'watching';
    state.matchedRoles = remaining.map((t) => t.role);
    state.waitingRoles = remaining.map((t) => t.role);
    emitStatus();

    if (typeof onLog === 'function') {
      onLog(
        'info',
        'SYS',
        `Desktop Auto-BLE aktivan za ${remaining.length} poznatih uređaja`,
        remaining.map((t) => `${t.role}:${t.name || t.address}`).join(', ')
      );
    }

    timeoutId = setTimeout(() => {
      if (!stopped) {
        if (typeof onLog === 'function' && state.waitingRoles.length > 0) {
          onLog(
            'info',
            'SYS',
            'Desktop Auto-BLE prozor čekanja istekao (neprobuđeni senzori ostaju na ručnom gumbu)',
            state.waitingRoles.join(', ')
          );
        }
        stop('timeout');
      }
    }, timeoutMs);

    try {
      while (remaining.length > 0 && !stopped && !masterAbort.signal.aborted) {
        // Filter out roles that were already connected manually or skipped
        remaining = remaining.filter(
          (t) =>
            !skippedRoles.has(t.role) &&
            !(typeof isRoleConnected === 'function' && isRoleConnected(t.role))
        );
        state.waitingRoles = remaining.map((t) => t.role);
        if (remaining.length === 0) break;

        state.phase = 'watching';
        emitStatus();

        // Yield politely if user is actively using a manual BLE picker
        let waitedForManual = 0;
        while (typeof isManualBusy === 'function' && isManualBusy() && !stopped && waitedForManual < 15000) {
          await sleepMs(450);
          waitedForManual += 450;
        }
        if (stopped || masterAbort.signal.aborted) break;

        const armed = await window.ergvibeDesktop.armAutoBle(remaining);
        if (!armed || stopped || masterAbort.signal.aborted) break;

        let reqPromise = null;
        let reqSyncError = null;
        window.__ergvibeRunWithGesture = () => {
          try {
            reqPromise = navigator.bluetooth.requestDevice({
              acceptAllDevices: true,
              optionalServices: ALL_DESKTOP_BLE_OPTIONAL_SERVICES,
            });
          } catch (e) {
            reqSyncError = e;
          }
        };

        const gestureOk = await window.ergvibeDesktop.runWithUserGesture();
        window.__ergvibeRunWithGesture = null;

        if (stopped || masterAbort.signal.aborted) {
          await window.ergvibeDesktop.cancelAutoBle().catch(() => {});
          break;
        }

        if (!gestureOk || reqSyncError || !reqPromise) {
          await window.ergvibeDesktop.cancelAutoBle().catch(() => {});
          if (typeof onLog === 'function') {
            onLog('warn', 'SYS', 'Desktop Auto-BLE nije uspio pokrenuti skeniranje', reqSyncError);
          }
          state.reason = 'scan_failed';
          break;
        }

        let device = null;
        try {
          device = await reqPromise;
        } catch (err) {
          if (stopped || masterAbort.signal.aborted) break;
          if (typeof onLog === 'function') {
            onLog('info', 'SYS', 'Desktop Auto-BLE skeniranje završeno bez odabira', err);
          }
          state.reason = 'scan_cancelled';
          break;
        }

        if (stopped || masterAbort.signal.aborted) break;

        const match = await window.ergvibeDesktop.consumeAutoBleMatch().catch(() => null);
        let matchedTarget = match?.role ? remaining.find((t) => t.role === match.role) : null;
        if (!matchedTarget && device?.name) {
          const normName = device.name.trim().toLowerCase();
          matchedTarget = remaining.find((t) => t.name && t.name.trim().toLowerCase() === normName) || null;
        }
        if (!matchedTarget) {
          // Unexpected unmatched device — avoid infinite retry
          break;
        }

        const role = matchedTarget.role;
        remaining = remaining.filter((t) => t.role !== role);
        state.waitingRoles = remaining.map((t) => t.role);
        state.connectingRole = role;
        state.phase = 'connecting';
        emitStatus();

        try {
          await attachRoleDevice(role, device, {
            desktopAddress: match?.deviceId || matchedTarget.address || '',
            knownName: matchedTarget.name || '',
          });
          if (!state.connectedRoles.includes(role)) {
            state.connectedRoles.push(role);
          }
          if (typeof onLog === 'function') {
            const connectedLabel = (device.name && device.name.trim()) || matchedTarget.name || role;
            onLog('ok', role, `Desktop Auto-BLE spojen: ${connectedLabel}`);
          }
        } catch (err) {
          if (!state.failedRoles.includes(role)) {
            state.failedRoles.push(role);
          }
          if (typeof onLog === 'function') {
            onLog('warn', role, `Desktop Auto-BLE spajanje nije uspjelo (ostaje ručni gumb)`, err);
          }
        } finally {
          state.connectingRole = null;
          state.phase = remaining.length > 0 && !stopped ? 'watching' : 'done';
          emitStatus();
        }

        if (remaining.length > 0 && !stopped && !masterAbort.signal.aborted) {
          await sleepMs(settleDelayMs);
        }
      }
    } finally {
      window.__ergvibeRunWithGesture = null;
      if (!stopped) {
        cleanupAllWatchers();
        state.active = false;
        state.connectingRole = null;
        state.waitingRoles = [];
        state.phase = state.connectedRoles.length > 0 ? 'done' : 'idle';
        if (!state.reason) state.reason = 'completed';
        emitStatus();
      }
    }
  };

  // --- ENGINE B: WEB BROWSER AUTO-BLE (Chrome / Edge getDevices + watchAdvertisements) ---
  const queue = [];
  const enqueuedOrSettled = new Set();
  let processingQueue = false;

  const maybeFinishIfSettled = () => {
    if (stopped) return;
    if (!processingQueue && queue.length === 0 && roleWatchAborts.size === 0) {
      cleanupAllWatchers();
      state.active = false;
      state.connectingRole = null;
      state.phase = 'done';
      state.reason = 'completed';
      emitStatus();
    }
  };

  const drainQueue = async () => {
    if (processingQueue || stopped) return;
    processingQueue = true;

    try {
      while (queue.length > 0 && !stopped && !masterAbort.signal.aborted) {
        // Yield politely if the user opened a manual BLE picker
        let waitedForManual = 0;
        while (typeof isManualBusy === 'function' && isManualBusy() && !stopped && waitedForManual < 15000) {
          await sleepMs(450);
          waitedForManual += 450;
        }
        if (stopped || masterAbort.signal.aborted) break;

        const { role, device, directFallback } = queue.shift();
        if (skippedRoles.has(role) || (typeof isRoleConnected === 'function' && isRoleConnected(role))) {
          continue;
        }

        state.connectingRole = role;
        state.phase = 'connecting';
        emitStatus();

        try {
          await attachRoleDevice(role, device, {});
          if (!state.connectedRoles.includes(role)) {
            state.connectedRoles.push(role);
          }
          if (typeof onLog === 'function') {
            onLog('ok', role, `Auto-BLE spojen: ${device.name || role}`);
          }
        } catch (err) {
          if (!state.failedRoles.includes(role)) {
            state.failedRoles.push(role);
          }
          if (typeof onLog === 'function') {
            if (directFallback) {
              onLog('info', role, `Auto-BLE preskočen (uređaj nije u dometu ili nedostaje Chrome/Edge flag)`, err);
            } else {
              onLog('warn', role, `Auto-BLE spajanje nije uspjelo (ostaje ručni gumb)`, err);
            }
          }
        } finally {
          state.connectingRole = null;
          state.phase = roleWatchAborts.size > 0 || queue.length > 0 ? 'watching' : 'done';
          emitStatus();
        }

        // Small gap between sequential GATT handshakes so Windows BLE radio stays happy
        if ((queue.length > 0 || roleWatchAborts.size > 0) && !stopped) {
          await sleepMs(settleDelayMs);
        }
      }
    } finally {
      processingQueue = false;
      maybeFinishIfSettled();
    }
  };

  const enqueueConnect = (role, device, directFallback = false) => {
    if (stopped || masterAbort.signal.aborted) return;
    if (enqueuedOrSettled.has(role)) return;
    if (skippedRoles.has(role) || (typeof isRoleConnected === 'function' && isRoleConnected(role))) {
      stopRoleWatcher(role);
      enqueuedOrSettled.add(role);
      maybeFinishIfSettled();
      return;
    }

    enqueuedOrSettled.add(role);
    stopRoleWatcher(role);
    queue.push({ role, device, directFallback });
    drainQueue();
  };

  // Kick off async discovery & watching
  (async () => {
    const known = getKnownBleDevices();
    const targetRoles = BLE_SENSOR_ROLES.filter(
      (role) =>
        Boolean(known[role]) &&
        !skippedRoles.has(role) &&
        !(typeof isRoleConnected === 'function' && isRoleConnected(role))
    );

    if (targetRoles.length === 0) {
      state.active = false;
      state.phase = 'idle';
      state.reason = 'nothing_to_connect';
      emitStatus();
      return;
    }

    // ErgVibe Desktop uses native Electron select-bluetooth-device matching (never WebBluetoothNewPermissionsBackend)
    if (isErgVibeDesktop()) {
      await runDesktopAutoConnect(targetRoles, known);
      return;
    }

    const caps = getBleAutoConnectCapabilities();
    if (!caps.hasGetDevices) {
      if (typeof onLog === 'function') {
        onLog(
          'warn',
          'SYS',
          `Auto-BLE: navigator.bluetooth.getDevices() nije dostupan — uključi ${getBrowserBleFlagUrl()} i restartaj preglednik.`
        );
      }
      state.active = false;
      state.phase = 'idle';
      state.flagNeeded = true;
      state.reason = 'unsupported_browser';
      emitStatus();
      return;
    }

    let permittedDevices = [];
    try {
      permittedDevices = await navigator.bluetooth.getDevices();
    } catch (err) {
      if (typeof onLog === 'function') {
        onLog('warn', 'SYS', 'navigator.bluetooth.getDevices() nije dostupan', err);
      }
      state.active = false;
      state.phase = 'idle';
      state.flagNeeded = true;
      state.reason = 'get_devices_failed';
      emitStatus();
      return;
    }

    if (stopped || masterAbort.signal.aborted) return;

    state.permittedCount = Array.isArray(permittedDevices) ? permittedDevices.length : 0;

    if (state.permittedCount === 0) {
      if (typeof onLog === 'function') {
        onLog(
          'warn',
          'SYS',
          `Auto-BLE: preglednik je vratio 0 zapamćenih BLE dozvola — uključi ${getBrowserBleFlagUrl()}, restartaj preglednik i jednom ručno upari senzore.`
        );
      }
      state.active = false;
      state.phase = 'idle';
      state.flagNeeded = true;
      state.reason = 'no_permitted_devices';
      emitStatus();
      return;
    }

    const usedDeviceIds = new Set();
    const matched = [];

    for (const role of targetRoles) {
      const saved = known[role];
      const savedNameTrimmed = (saved.name || '').trim();
      const savedNameLower = savedNameTrimmed.toLowerCase();
      let found = null;
      if (saved.id) {
        found = permittedDevices.find((d) => d.id === saved.id && !usedDeviceIds.has(d.id));
      }
      if (!found && savedNameTrimmed) {
        found = permittedDevices.find(
          (d) => typeof d.name === 'string' && d.name.trim() === savedNameTrimmed && !usedDeviceIds.has(d.id)
        );
      }
      if (!found && savedNameLower) {
        found = permittedDevices.find(
          (d) =>
            typeof d.name === 'string' &&
            d.name.trim().toLowerCase() === savedNameLower &&
            !usedDeviceIds.has(d.id)
        );
      }
      if (found) {
        usedDeviceIds.add(found.id);
        matched.push({ role, device: found });
      }
    }

    if (matched.length === 0) {
      if (typeof onLog === 'function') {
        const permList = permittedDevices.map((d) => d.name || d.id).join(', ');
        const knownList = targetRoles.map((r) => `${r}:${known[r].name || known[r].id}`).join(', ');
        onLog(
          'warn',
          'SYS',
          'Auto-BLE: nema podudaranja između zapamćenih senzora i dozvola preglednika (ponovno upari senzore jednom ručno)',
          `Browser=[${permList}] vs ErgVibe=[${knownList}]`
        );
      }
      state.active = false;
      state.phase = 'idle';
      state.reason = 'no_permitted_match';
      emitStatus();
      return;
    }

    state.active = true;
    state.phase = 'watching';
    state.matchedRoles = matched.map((m) => m.role);
    emitStatus();

    if (typeof onLog === 'function') {
      onLog(
        'info',
        'SYS',
        `Auto-BLE aktivan za ${matched.length} poznatih uređaja`,
        matched.map((m) => `${m.role}:${m.device.name || m.device.id}`).join(', ')
      );
    }

    timeoutId = setTimeout(() => {
      if (!stopped) {
        if (typeof onLog === 'function' && state.waitingRoles.length > 0) {
          onLog(
            'info',
            'SYS',
            'Auto-BLE prozor čekanja istekao (neprobuđeni senzori ostaju na ručnom gumbu)',
            state.waitingRoles.join(', ')
          );
        }
        stop('timeout');
      }
    }, timeoutMs);

    for (const { role, device } of matched) {
      if (stopped || masterAbort.signal.aborted) break;

      if (device.gatt?.connected) {
        enqueueConnect(role, device, false);
        continue;
      }

      if (typeof device.watchAdvertisements === 'function') {
        const roleAbort = new AbortController();
        roleWatchAborts.set(role, roleAbort);
        if (!state.waitingRoles.includes(role)) {
          state.waitingRoles.push(role);
        }
        emitStatus();

        const onAd = () => {
          enqueueConnect(role, device, false);
        };
        device.addEventListener('advertisementreceived', onAd, { once: true, signal: roleAbort.signal });

        try {
          await device.watchAdvertisements({ signal: roleAbort.signal });
        } catch (err) {
          stopRoleWatcher(role);
          if (err?.name === 'AbortError' || stopped) continue;

          if (typeof onLog === 'function') {
            onLog('info', role, 'watchAdvertisements nije uspio — pokušavam direktni GATT spoj', err);
          }

          if (isFlagUnsupportedError(err)) {
            state.flagNeeded = true;
            emitStatus();
          }
          // Try a single quiet direct connect fallback (works if device is already cached/active in OS)
          enqueueConnect(role, device, true);
        }
      } else {
        state.flagNeeded = true;
        emitStatus();
        enqueueConnect(role, device, true);
      }
    }

    maybeFinishIfSettled();
  })();

  return { stop };
}
