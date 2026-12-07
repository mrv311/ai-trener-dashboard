const {
  app,
  BrowserWindow,
  ipcMain,
  powerSaveBlocker,
  shell,
  session,
  Menu
} = require('electron');
const path = require('path');
const pkg = require('./package.json');

const PROD_URL = 'https://ergvibe.vercel.app';
const LOCAL_URL = 'http://localhost:5173';

const isLocalMode = process.argv.includes('--local');
const TARGET_URL = process.env.ERGVIBE_URL || (isLocalMode ? LOCAL_URL : PROD_URL);

// Enable Web Bluetooth persistent permissions & watchAdvertisements natively inside ErgVibe Desktop
// (users never need to touch chrome://flags).
app.commandLine.appendSwitch('enable-web-bluetooth');
app.commandLine.appendSwitch('enable-experimental-web-platform-features');
app.commandLine.appendSwitch('enable-features', 'WebBluetoothNewPermissionsBackend');
// Prevent Chromium from throttling 1s workout timers or BLE streams when window loses focus
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-renderer-backgrounding');

let mainWindow = null;
let powerSaveBlockerId = null;

// Active Web Bluetooth scan callback state
let pendingBleCallback = null;
let bleScanActive = false;
let bleCancelRequestedAt = 0;

function resolvePendingBle(deviceId = '') {
  if (typeof pendingBleCallback === 'function') {
    const cb = pendingBleCallback;
    pendingBleCallback = null;
    bleScanActive = false;
    bleCancelRequestedAt = 0;
    try {
      cb(deviceId || '');
    } catch (err) {
      console.warn('[ErgVibe Desktop] BLE callback error:', err);
    }
  } else {
    bleScanActive = false;
    if (!deviceId) {
      // User clicked Cancel before Electron emitted its first select-bluetooth-device event
      bleCancelRequestedAt = Date.now();
    }
  }
}

function setKeepAwake(active) {
  if (active) {
    if (powerSaveBlockerId === null || !powerSaveBlocker.isStarted(powerSaveBlockerId)) {
      powerSaveBlockerId = powerSaveBlocker.start('prevent-display-sleep');
    }
  } else if (powerSaveBlockerId !== null) {
    if (powerSaveBlocker.isStarted(powerSaveBlockerId)) {
      powerSaveBlocker.stop(powerSaveBlockerId);
    }
    powerSaveBlockerId = null;
  }
  return powerSaveBlockerId !== null && powerSaveBlocker.isStarted(powerSaveBlockerId);
}

function isAllowedInAppUrl(rawUrl) {
  if (!rawUrl) return false;
  if (rawUrl === 'about:blank' || rawUrl.startsWith('file://')) return true;
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    if (host === 'ergvibe.vercel.app' || host === 'localhost' || host === '127.0.0.1') return true;
    // Allow OAuth & Auth flows inside app window
    if (host.endsWith('.supabase.co')) return true;
    if (host === 'accounts.google.com' || host.endsWith('.google.com')) return true;
    if (host === 'www.strava.com' && parsed.pathname.startsWith('/oauth')) return true;
    if (host === 'intervals.icu' && parsed.pathname.startsWith('/oauth')) return true;
    return false;
  } catch {
    return false;
  }
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1420,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    title: 'ErgVibe',
    backgroundColor: '#09090b',
    icon: path.join(__dirname, 'build', 'icon.png'),
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false
    }
  });

  // Minimal application menu (hidden by default; Alt shows it if needed for reload/devtools)
  const menu = Menu.buildFromTemplate([
    {
      label: 'ErgVibe',
      submenu: [
        {
          label: 'Reload',
          accelerator: 'CmdOrCtrl+R',
          click: () => mainWindow && mainWindow.webContents.reload()
        },
        {
          label: 'Force Reload',
          accelerator: 'CmdOrCtrl+Shift+R',
          click: () => mainWindow && mainWindow.webContents.reloadIgnoringCache()
        },
        { type: 'separator' },
        {
          label: 'Toggle Fullscreen',
          accelerator: 'F11',
          click: () => mainWindow && mainWindow.setFullScreen(!mainWindow.isFullScreen())
        },
        {
          label: 'Developer Tools',
          accelerator: 'CmdOrCtrl+Shift+I',
          click: () => mainWindow && mainWindow.webContents.toggleDevTools()
        },
        { type: 'separator' },
        { role: 'quit', label: 'Exit ErgVibe' }
      ]
    }
  ]);
  Menu.setApplicationMenu(menu);

  mainWindow.once('ready-to-show', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
    }
  });

  // Intercept Web Bluetooth device selection so ErgVibe can show its own dark BLE picker
  // (works inside Fullscreen without Chromium's ChooserBubbleUi deadlock!)
  mainWindow.webContents.on('select-bluetooth-device', (event, deviceList, callback) => {
    event.preventDefault();
    if (bleCancelRequestedAt > 0 && Date.now() - bleCancelRequestedAt < 15000) {
      bleCancelRequestedAt = 0;
      try {
        callback('');
      } catch {
        // Ignore
      }
      return;
    }
    bleCancelRequestedAt = 0;
    pendingBleCallback = callback;
    bleScanActive = true;

    const normalized = (deviceList || []).map((d) => ({
      deviceId: d.deviceId,
      deviceName: d.deviceName || ''
    }));

    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('ergvibe:ble-devices', {
        active: true,
        devices: normalized
      });
    }
  });

  // Ensure Bluetooth permissions are granted cleanly for ErgVibe origins
  const ses = session.defaultSession;
  ses.setPermissionCheckHandler((_webContents, permission, requestingOrigin) => {
    if (
      permission === 'bluetooth' ||
      permission === 'bluetoothScanning' ||
      permission === 'clipboard-sanitized-write' ||
      permission === 'fullscreen' ||
      permission === 'window-management'
    ) {
      return isAllowedInAppUrl(requestingOrigin);
    }
    return true;
  });

  ses.setDevicePermissionHandler((details) => {
    if (details.deviceType === 'bluetooth' || details.deviceType === 'hid') {
      return isAllowedInAppUrl(details.origin);
    }
    return false;
  });

  if (typeof ses.setBluetoothPairingHandler === 'function') {
    ses.setBluetoothPairingHandler((details, callback) => {
      if (details.pairingKind === 'confirm') {
        callback({ confirmed: true });
      } else {
        callback({ confirmed: false });
      }
    });
  }

  // Handle popups: allow internal / PiP / OAuth windows; open external links in default browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedInAppUrl(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          backgroundColor: '#09090b',
          autoHideMenuBar: true,
          icon: path.join(__dirname, 'build', 'icon.png')
        }
      };
    }
    shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });

  // Cancel any dangling BLE picker callback on page reload/navigation
  mainWindow.webContents.on('did-start-navigation', (_event, _url, _isInPlace, isMainFrame) => {
    if (isMainFrame && bleScanActive) {
      resolvePendingBle('');
    }
  });

  // Graceful offline page if the garage PC has no internet when opening the app
  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame) return;
    if (errorCode === -3) return; // ERR_ABORTED (normal redirect)
    if (validatedURL && validatedURL.startsWith('file://')) return;
    console.warn(`[ErgVibe Desktop] Failed to load ${validatedURL}: ${errorDescription} (${errorCode})`);
    mainWindow.loadFile(path.join(__dirname, 'offline.html')).catch(() => {});
  });

  mainWindow.on('closed', () => {
    resolvePendingBle('');
    setKeepAwake(false);
    mainWindow = null;
  });

  mainWindow.loadURL(TARGET_URL).catch(() => {
    mainWindow.loadFile(path.join(__dirname, 'offline.html')).catch(() => {});
  });
}

// IPC handlers exposed via preload.js
ipcMain.handle('ergvibe:ble-prepare', () => {
  bleCancelRequestedAt = 0;
  return true;
});

ipcMain.handle('ergvibe:ble-select', (_event, deviceId) => {
  resolvePendingBle(typeof deviceId === 'string' ? deviceId : '');
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('ergvibe:ble-devices', {
      active: false,
      devices: []
    });
  }
  return true;
});

ipcMain.handle('ergvibe:set-keep-awake', (_event, active) => {
  return setKeepAwake(Boolean(active));
});

ipcMain.handle('ergvibe:toggle-fullscreen', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  const next = !mainWindow.isFullScreen();
  mainWindow.setFullScreen(next);
  return next;
});

ipcMain.handle('ergvibe:reload-app', () => {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  mainWindow.loadURL(TARGET_URL).catch(() => {});
  return true;
});

ipcMain.handle('ergvibe:get-info', () => ({
  isDesktop: true,
  version: pkg.version,
  platform: process.platform,
  targetUrl: TARGET_URL
}));

// Single-instance lock: prevent two ErgVibe windows fighting over BLE sensors
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    createMainWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createMainWindow();
      }
    });
  });
}

app.on('window-all-closed', () => {
  resolvePendingBle('');
  setKeepAwake(false);
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('will-quit', () => {
  resolvePendingBle('');
  setKeepAwake(false);
});
