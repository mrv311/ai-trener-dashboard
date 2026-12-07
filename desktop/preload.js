const { contextBridge, ipcRenderer } = require('electron');
const pkg = require('./package.json');

contextBridge.exposeInMainWorld('ergvibeDesktop', {
  isDesktop: true,
  version: pkg.version,
  platform: process.platform,

  // Live Bluetooth devices discovered during Electron's select-bluetooth-device scan
  onBleDevices: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, payload) => {
      try {
        callback(payload);
      } catch (err) {
        console.warn('[ErgVibe Desktop] onBleDevices handler error:', err);
      }
    };
    ipcRenderer.on('ergvibe:ble-devices', listener);
    return () => {
      ipcRenderer.removeListener('ergvibe:ble-devices', listener);
    };
  },

  prepareBleScan: () => ipcRenderer.invoke('ergvibe:ble-prepare'),
  selectBleDevice: (deviceId) => ipcRenderer.invoke('ergvibe:ble-select', deviceId),
  cancelBleSelect: () => ipcRenderer.invoke('ergvibe:ble-select', ''),

  // Keep display awake during indoor cycling workouts
  setKeepAwake: (active) => ipcRenderer.invoke('ergvibe:set-keep-awake', Boolean(active)),

  toggleFullscreen: () => ipcRenderer.invoke('ergvibe:toggle-fullscreen'),
  reloadApp: () => ipcRenderer.invoke('ergvibe:reload-app'),
  getInfo: () => ipcRenderer.invoke('ergvibe:get-info'),

  // Native Desktop TrainerRoad-style edge-to-edge Mini-HUD mode
  enterMiniHud: (opts) => ipcRenderer.invoke('ergvibe:mini-hud-enter', opts || {}),
  updateMiniHud: (opts) => ipcRenderer.invoke('ergvibe:mini-hud-update', opts || {}),
  exitMiniHud: () => ipcRenderer.invoke('ergvibe:mini-hud-exit'),
  getMiniHudState: () => ipcRenderer.invoke('ergvibe:mini-hud-get-state'),
  onMiniHudState: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, payload) => {
      try {
        callback(payload);
      } catch (err) {
        console.warn('[ErgVibe Desktop] onMiniHudState handler error:', err);
      }
    };
    ipcRenderer.on('ergvibe:mini-hud-state', listener);
    return () => {
      ipcRenderer.removeListener('ergvibe:mini-hud-state', listener);
    };
  }
});
