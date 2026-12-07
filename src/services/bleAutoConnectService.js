// Opt-in Web Bluetooth Auto-Connect service for remembered garage sensors.
// Uses navigator.bluetooth.getDevices() + device.watchAdvertisements() when available,
// connecting matched devices strictly sequentially so Windows BLE adapters stay stable.
// Default is OFF so general users never see Chrome flag prompts or unexpected background scans.

export const BLE_AUTO_CONNECT_FLAG_URL = 'chrome://flags/#enable-experimental-web-platform-features';
export const BLE_SENSOR_ROLES = ['trainer', 'pm', 'hr', 'click', 'obc'];

const AUTO_CONNECT_ENABLED_KEY = 'ergvibe_ble_auto_connect_enabled_v1';
const KNOWN_DEVICES_STORAGE_KEY = 'ergvibe_ble_known_devices_v1';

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

export function getBleAutoConnectCapabilities() {
  const hasBluetooth = typeof navigator !== 'undefined' && Boolean(navigator.bluetooth);
  const hasGetDevices = hasBluetooth && typeof navigator.bluetooth.getDevices === 'function';
  const hasWatchAdvertisements =
    typeof window !== 'undefined' &&
    typeof window.BluetoothDevice !== 'undefined' &&
    typeof window.BluetoothDevice.prototype?.watchAdvertisements === 'function';

  return {
    isDesktop: isErgVibeDesktop(),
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
      if (entry && typeof entry === 'object' && (entry.id || entry.name)) {
        sanitized[role] = {
          id: typeof entry.id === 'string' ? entry.id : '',
          name: typeof entry.name === 'string' ? entry.name : '',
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

export function rememberKnownBleDevice(role, device, fallbackName = '') {
  if (!VALID_ROLES.has(role) || !device) return getKnownBleDevices();
  const id = typeof device.id === 'string' ? device.id : '';
  const name = (typeof device.name === 'string' && device.name.trim()) ? device.name.trim() : String(fallbackName || '').trim();
  if (!id && !name) return getKnownBleDevices();

  const current = getKnownBleDevices();
  current[role] = {
    id,
    name,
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

  const stop = (reason = 'stopped') => {
    if (stopped) return;
    stopped = true;
    try {
      masterAbort.abort();
    } catch {
      // Ignore
    }
    cleanupAllWatchers();
    state.active = false;
    state.connectingRole = null;
    state.phase = state.connectedRoles.length > 0 ? 'done' : 'idle';
    state.reason = reason;
    emitStatus();
  };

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
          await attachRoleDevice(role, device);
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
              onLog('info', role, `Auto-BLE preskočen (uređaj nije u dometu ili nedostaje Chrome flag)`, err);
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
    const caps = getBleAutoConnectCapabilities();
    if (!caps.hasGetDevices) {
      state.active = false;
      state.phase = 'idle';
      state.flagNeeded = true;
      state.reason = 'unsupported_browser';
      emitStatus();
      return;
    }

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

    const usedDeviceIds = new Set();
    const matched = [];

    for (const role of targetRoles) {
      const saved = known[role];
      let found = null;
      if (saved.id) {
        found = permittedDevices.find((d) => d.id === saved.id && !usedDeviceIds.has(d.id));
      }
      if (!found && saved.name) {
        found = permittedDevices.find((d) => d.name && d.name === saved.name && !usedDeviceIds.has(d.id));
      }
      if (found) {
        usedDeviceIds.add(found.id);
        matched.push({ role, device: found });
      }
    }

    if (matched.length === 0) {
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
          onLog('info', 'SYS', 'Auto-BLE prozor čekanja istekao (neprobuđeni senzori ostaju na ručnom gumbu)', state.waitingRoles.join(', '));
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
