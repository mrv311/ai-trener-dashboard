// OpenBikeControl (OBC) Web Bluetooth GATT v1 servis
// Potpuno odvojen od ZwiftClickController kako ne bi utjecao na postojeći Zwift Click setup.

import { tr } from '../i18n/i18nCore.js';

export const OBC_SERVICE_UUID = 'd273f680-d548-419d-b9d1-fa0472345229';
export const OBC_BUTTON_STATE_CHAR_UUID = 'd273f681-d548-419d-b9d1-fa0472345229';
export const OBC_HAPTIC_CHAR_UUID = 'd273f682-d548-419d-b9d1-fa0472345229';
export const OBC_APP_INFO_CHAR_UUID = 'd273f683-d548-419d-b9d1-fa0472345229';

export const OBC_MSG = {
  BUTTON_STATE: 0x01,
  HAPTIC: 0x03,
  APP_INFO: 0x04
};

export const OBC_BUTTON = {
  // Shifting
  SHIFT_UP: 0x01,
  SHIFT_DOWN: 0x02,
  GEAR_SET: 0x03,
  CHAINRING_SET: 0x04,
  CASSETTE_SET: 0x05,
  // Navigation
  UP: 0x10,
  DOWN: 0x11,
  LEFT: 0x12,
  RIGHT: 0x13,
  SELECT: 0x14,
  BACK: 0x15,
  MENU: 0x16,
  HOME: 0x17,
  STEER_LEFT: 0x18,
  STEER_RIGHT: 0x19,
  BRAKE: 0x1a,
  // Social
  EMOTE: 0x20,
  PUSH_TO_TALK: 0x21,
  SCREENSHOT: 0x24,
  // Training
  DIFFICULTY_UP: 0x30,
  DIFFICULTY_DOWN: 0x31,
  SKIP_INTERVAL: 0x32,
  PAUSE: 0x33,
  RESUME: 0x34,
  LAP: 0x35,
  PREV_INTERVAL: 0x36,
  U_TURN: 0x37,
  CHANGE_MODE: 0x38,
  // View
  CAMERA_VIEW: 0x40,
  HUD_TOGGLE: 0x44,
  MAP_TOGGLE: 0x45,
  SPECTATE: 0x46
};

export const OBC_HAPTIC_PATTERN = {
  STOP: 0x00,
  SHORT: 0x01,
  DOUBLE: 0x02,
  TRIPLE: 0x03,
  LONG: 0x04,
  SUCCESS: 0x05,
  WARNING: 0x06,
  ERROR: 0x07
};

export const ERGVIBE_OBC_APP_ID = 'ergvibe';
export const ERGVIBE_OBC_APP_VERSION = '7.2.1';
export const ERGVIBE_OBC_SUPPORTED_BUTTONS = [
  0x01, 0x02, 0x03, 0x30, 0x31, 0x32, 0x33, 0x34, 0x36, 0x38, 0x44
];

const STORAGE_KEY_HAPTICS = 'ergvibe_obc_haptics_v1';
const STORAGE_KEY_SWAP_SHIFT = 'ergvibe_obc_swap_shift_v1';

const sleepMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const BUTTON_LABELS = {
  [OBC_BUTTON.SHIFT_UP]: 'Shift Up',
  [OBC_BUTTON.SHIFT_DOWN]: 'Shift Down',
  [OBC_BUTTON.GEAR_SET]: 'Gear Set',
  [OBC_BUTTON.CHAINRING_SET]: 'Chainring Set',
  [OBC_BUTTON.CASSETTE_SET]: 'Cassette Set',
  [OBC_BUTTON.UP]: 'Up',
  [OBC_BUTTON.DOWN]: 'Down',
  [OBC_BUTTON.LEFT]: 'Left',
  [OBC_BUTTON.RIGHT]: 'Right',
  [OBC_BUTTON.SELECT]: 'Select',
  [OBC_BUTTON.BACK]: 'Back',
  [OBC_BUTTON.MENU]: 'Menu',
  [OBC_BUTTON.HOME]: 'Home',
  [OBC_BUTTON.STEER_LEFT]: 'Steer Left',
  [OBC_BUTTON.STEER_RIGHT]: 'Steer Right',
  [OBC_BUTTON.BRAKE]: 'Brake',
  [OBC_BUTTON.EMOTE]: 'Emote',
  [OBC_BUTTON.PUSH_TO_TALK]: 'Push to Talk',
  [OBC_BUTTON.SCREENSHOT]: 'Screenshot',
  [OBC_BUTTON.DIFFICULTY_UP]: 'ERG +',
  [OBC_BUTTON.DIFFICULTY_DOWN]: 'ERG -',
  [OBC_BUTTON.SKIP_INTERVAL]: 'Skip Interval',
  [OBC_BUTTON.PAUSE]: 'Pause',
  [OBC_BUTTON.RESUME]: 'Resume',
  [OBC_BUTTON.LAP]: 'Lap',
  [OBC_BUTTON.PREV_INTERVAL]: 'Prev Interval',
  [OBC_BUTTON.U_TURN]: 'U-Turn',
  [OBC_BUTTON.CHANGE_MODE]: 'ERG/RES Mode',
  [OBC_BUTTON.CAMERA_VIEW]: 'Camera View',
  [OBC_BUTTON.HUD_TOGGLE]: 'Mini-HUD',
  [OBC_BUTTON.MAP_TOGGLE]: 'Map Toggle',
  [OBC_BUTTON.SPECTATE]: 'Spectate'
};

export function obcBytesToHex(bytes) {
  if (!bytes || !bytes.length) return '';
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join(' ');
}

export function getObcButtonLabel(buttonId) {
  if (Object.prototype.hasOwnProperty.call(BUTTON_LABELS, buttonId)) {
    return BUTTON_LABELS[buttonId];
  }
  const hex = Number(buttonId ?? 0).toString(16).padStart(2, '0').toUpperCase();
  return `0x${hex}`;
}

/**
 * Dekodira binarnu OpenBikeControl Button State (0x01) poruku u niz parova { buttonId, state }.
 */
export function parseObcButtonPacket(bytes) {
  if (!bytes || bytes.length < 3 || bytes[0] !== OBC_MSG.BUTTON_STATE) {
    return null;
  }
  const entries = [];
  for (let i = 1; i + 1 < bytes.length; i += 2) {
    entries.push({
      buttonId: bytes[i],
      state: bytes[i + 1]
    });
  }
  return entries.length > 0 ? entries : null;
}

/**
 * Gradi 4-bajtnu OpenBikeControl Haptic Feedback (0x03) naredbu.
 */
export function buildObcHapticPacket(
  pattern = OBC_HAPTIC_PATTERN.SHORT,
  duration10ms = 0x03,
  intensity = 0x65
) {
  return new Uint8Array([
    OBC_MSG.HAPTIC,
    pattern & 0xff,
    duration10ms & 0xff,
    intensity & 0xff
  ]);
}

/**
 * Gradi OpenBikeControl App Information (0x04) paket prema v1 specifikaciji.
 */
export function buildObcAppInfoPacket(
  appId = ERGVIBE_OBC_APP_ID,
  appVersion = ERGVIBE_OBC_APP_VERSION,
  supportedButtons = ERGVIBE_OBC_SUPPORTED_BUTTONS
) {
  const encoder = new TextEncoder();
  const appIdBytes = encoder.encode(String(appId || '')).slice(0, 32);
  const appVerBytes = encoder.encode(String(appVersion || '')).slice(0, 32);
  const buttons = Array.isArray(supportedButtons) ? supportedButtons.slice(0, 255) : [];

  const totalLen = 1 + 1 + 1 + appIdBytes.length + 1 + appVerBytes.length + 1 + buttons.length;
  const out = new Uint8Array(totalLen);
  let offset = 0;

  out[offset++] = OBC_MSG.APP_INFO;
  out[offset++] = 0x01; // Protocol format version
  out[offset++] = appIdBytes.length;
  out.set(appIdBytes, offset);
  offset += appIdBytes.length;

  out[offset++] = appVerBytes.length;
  out.set(appVerBytes, offset);
  offset += appVerBytes.length;

  out[offset++] = buttons.length;
  for (let i = 0; i < buttons.length; i++) {
    out[offset++] = buttons[i] & 0xff;
  }

  return out;
}

function loadHapticsPreference() {
  try {
    const val = localStorage.getItem(STORAGE_KEY_HAPTICS);
    return val === null ? true : val !== 'false';
  } catch {
    return true;
  }
}

function loadSwapShiftPreference() {
  try {
    return localStorage.getItem(STORAGE_KEY_SWAP_SHIFT) === 'true';
  } catch {
    return false;
  }
}

export class OpenBikeControlController {
  constructor() {
    this.device = null;
    this.server = null;
    this.buttonChar = null;
    this.hapticChar = null;
    this.appInfoChar = null;

    this.connected = false;
    this.intentionalDisconnect = false;
    this.deviceName = '';
    this.batteryLevel = null;
    this.hasHaptics = false;
    this.appInfoSent = false;
    this.packetCount = 0;
    this.actionCount = 0;
    this.lastPacketHex = '';
    this.lastActionLabel = '';

    this.hapticsEnabled = loadHapticsPreference();
    this.swapShiftButtons = loadSwapShiftPreference();

    this.pressedButtons = new Map(); // buttonId -> { state, downAt, timer }
    this._writingHaptic = false;

    this.onButtonDown = null;
    this.onButtonUp = null;
    this.onAnalogChange = null;
    this.onStateChange = null;

    this._boundDisconnectHandler = this._handleDisconnected.bind(this);
    this._boundNotificationHandler = this._handleNotification.bind(this);
  }

  getSnapshot() {
    return {
      connected: this.connected,
      deviceName: this.deviceName,
      batteryLevel: this.batteryLevel,
      hasHaptics: this.hasHaptics,
      appInfoSent: this.appInfoSent,
      packetCount: this.packetCount,
      actionCount: this.actionCount,
      lastPacketHex: this.lastPacketHex,
      lastActionLabel: this.lastActionLabel,
      hapticsEnabled: this.hapticsEnabled,
      swapShiftButtons: this.swapShiftButtons
    };
  }

  _emitState() {
    if (typeof this.onStateChange === 'function') {
      this.onStateChange(this.getSnapshot());
    }
  }

  setHapticsEnabled(enabled) {
    this.hapticsEnabled = Boolean(enabled);
    try {
      localStorage.setItem(STORAGE_KEY_HAPTICS, String(this.hapticsEnabled));
    } catch {
      // ignore
    }
    this._emitState();
  }

  toggleHaptics() {
    this.setHapticsEnabled(!this.hapticsEnabled);
    return this.hapticsEnabled;
  }

  setSwapShiftButtons(swap) {
    this.swapShiftButtons = Boolean(swap);
    try {
      localStorage.setItem(STORAGE_KEY_SWAP_SHIFT, String(this.swapShiftButtons));
    } catch {
      // ignore
    }
    this._emitState();
  }

  toggleSwapShiftButtons() {
    this.setSwapShiftButtons(!this.swapShiftButtons);
    return this.swapShiftButtons;
  }

  async requestAndConnect({ acceptAll = false } = {}) {
    if (typeof navigator === 'undefined' || !navigator.bluetooth) {
      throw new Error(
        tr(
          'Tvoj preglednik ne podržava Web Bluetooth (koristi Chrome ili Edge).',
          'Your browser does not support Web Bluetooth (please use Google Chrome or Microsoft Edge).'
        )
      );
    }

    const optionalServices = [OBC_SERVICE_UUID, 'battery_service', 'device_information'];
    const options = acceptAll
      ? { acceptAllDevices: true, optionalServices }
      : { filters: [{ services: [OBC_SERVICE_UUID] }], optionalServices };

    const device = await navigator.bluetooth.requestDevice(options);
    await this.connectDevice(device);
    return this.getSnapshot();
  }

  async connectDevice(device) {
    if (this.device && this.device !== device) {
      this.disconnect();
    }

    this.intentionalDisconnect = false;
    this.device = device;
    this.deviceName = device.name || 'OpenBikeControl';
    this.hasHaptics = false;
    this.appInfoSent = false;
    this._clearAllPressedButtons();

    device.removeEventListener('gattserverdisconnected', this._boundDisconnectHandler);
    device.addEventListener('gattserverdisconnected', this._boundDisconnectHandler);

    const server = await device.gatt.connect();
    this.server = server;

    let obcService = null;
    try {
      obcService = await server.getPrimaryService(OBC_SERVICE_UUID);
    } catch {
      obcService = null;
    }

    if (!obcService) {
      try {
        if (device.gatt?.connected) device.gatt.disconnect();
      } catch {
        // ignore
      }
      throw new Error(
        tr(
          'Odabrani uređaj ne oglašava OpenBikeControl servis (d273f680-...). Provjeri je li uređaj ili BikeControl aplikacija u OpenBikeControl BLE načinu rada.',
          'The selected device does not advertise the OpenBikeControl service (d273f680-...). Make sure the controller or BikeControl app is in OpenBikeControl BLE mode.'
        )
      );
    }

    // Obavezna karakteristika za stanja tipki (Read / Notify)
    const buttonChar = await obcService.getCharacteristic(OBC_BUTTON_STATE_CHAR_UUID);
    await buttonChar.startNotifications();
    buttonChar.removeEventListener('characteristicvaluechanged', this._boundNotificationHandler);
    buttonChar.addEventListener('characteristicvaluechanged', this._boundNotificationHandler);
    this.buttonChar = buttonChar;

    // Opcionalna karakteristika za haptiku (Write)
    this.hapticChar = null;
    try {
      const hapticChar = await obcService.getCharacteristic(OBC_HAPTIC_CHAR_UUID);
      this.hapticChar = hapticChar;
      this.hasHaptics = true;
    } catch {
      this.hapticChar = null;
      this.hasHaptics = false;
    }

    // Opcionalna karakteristika za App Information (Write)
    this.appInfoChar = null;
    try {
      const appInfoChar = await obcService.getCharacteristic(OBC_APP_INFO_CHAR_UUID);
      this.appInfoChar = appInfoChar;
      await this._writeCharacteristic(appInfoChar, buildObcAppInfoPacket());
      this.appInfoSent = true;
    } catch {
      this.appInfoChar = null;
      this.appInfoSent = false;
    }

    // Opcionalno očitaj razinu baterije
    try {
      const battService = await server.getPrimaryService('battery_service');
      const battChar = await battService.getCharacteristic('battery_level');
      const battVal = await battChar.readValue();
      if (battVal && battVal.byteLength >= 1) {
        this.batteryLevel = battVal.getUint8(0);
      }
    } catch {
      // Baterijski servis nije obavezan
    }

    this.connected = true;
    this._emitState();
    console.log(`[OBC] Spojen: ${this.deviceName}`);
  }

  async _writeCharacteristic(char, data) {
    if (!char) return;
    if (char.properties?.writeWithoutResponse && char.writeValueWithoutResponse) {
      await char.writeValueWithoutResponse(data);
    } else if (char.writeValueWithResponse) {
      await char.writeValueWithResponse(data);
    } else if (char.writeValue) {
      await char.writeValue(data);
    }
  }

  async sendHaptic(
    pattern = OBC_HAPTIC_PATTERN.SHORT,
    duration10ms = 0x03,
    intensity = 0x65
  ) {
    if (!this.connected || !this.hapticChar || !this.hapticsEnabled) return false;
    if (this._writingHaptic) return false;
    this._writingHaptic = true;
    try {
      const payload = buildObcHapticPacket(pattern, duration10ms, intensity);
      await this._writeCharacteristic(this.hapticChar, payload);
      return true;
    } catch {
      return false;
    } finally {
      this._writingHaptic = false;
    }
  }

  async _handleDisconnected() {
    this._clearAllPressedButtons();
    this.connected = false;
    this.buttonChar = null;
    this.hapticChar = null;
    this.appInfoChar = null;
    this.hasHaptics = false;
    this.appInfoSent = false;
    this._writingHaptic = false;
    this._emitState();

    if (!this.intentionalDisconnect && this.device) {
      console.info('[OBC] Neočekivani prekid veze, pokušavam automatski rekonekt za 800ms...');
      await sleepMs(800);
      if (!this.intentionalDisconnect && this.device && !this.connected) {
        try {
          await this.connectDevice(this.device);
        } catch (reErr) {
          console.info('[OBC] Automatski rekonekt nije uspio:', reErr);
        }
      }
    }
  }

  disconnect() {
    this.intentionalDisconnect = true;
    this._clearAllPressedButtons();

    if (this.buttonChar) {
      try {
        this.buttonChar.removeEventListener('characteristicvaluechanged', this._boundNotificationHandler);
      } catch {
        // ignore
      }
    }
    this.buttonChar = null;
    this.hapticChar = null;
    this.appInfoChar = null;

    if (this.device) {
      try {
        this.device.removeEventListener('gattserverdisconnected', this._boundDisconnectHandler);
        if (this.device.gatt?.connected) {
          this.device.gatt.disconnect();
        }
      } catch (e) {
        console.warn('[OBC] Greška pri odspajanju:', e);
      }
    }

    this.device = null;
    this.server = null;
    this.connected = false;
    this.hasHaptics = false;
    this.appInfoSent = false;
    this.batteryLevel = null;
    this._writingHaptic = false;
    this._emitState();
  }

  _clearAllPressedButtons() {
    for (const entry of this.pressedButtons.values()) {
      if (entry?.timer) clearTimeout(entry.timer);
    }
    this.pressedButtons.clear();
  }

  _mapButtonId(rawButtonId) {
    if (!this.swapShiftButtons) return rawButtonId;
    if (rawButtonId === OBC_BUTTON.SHIFT_UP) return OBC_BUTTON.SHIFT_DOWN;
    if (rawButtonId === OBC_BUTTON.SHIFT_DOWN) return OBC_BUTTON.SHIFT_UP;
    return rawButtonId;
  }

  _handleNotification(event) {
    const dv = event?.target?.value;
    if (!dv || dv.byteLength === 0) return;

    const bytes = new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength);
    this.packetCount += 1;
    this.lastPacketHex = obcBytesToHex(bytes);

    const parsed = parseObcButtonPacket(bytes);
    if (!parsed) {
      this._emitState();
      return;
    }

    const now = Date.now();
    for (const { buttonId: rawButtonId, state } of parsed) {
      const buttonId = this._mapButtonId(rawButtonId);
      const prev = this.pressedButtons.get(buttonId);

      if (state > 0) {
        if (!prev) {
          const timer = setTimeout(() => {
            const current = this.pressedButtons.get(buttonId);
            if (!current) return;
            this.pressedButtons.delete(buttonId);
            if (typeof this.onButtonUp === 'function') {
              this.onButtonUp(buttonId, Date.now() - current.downAt, {
                timestamp: Date.now(),
                rawButtonId,
                timeout: true
              });
            }
          }, 4000);

          this.pressedButtons.set(buttonId, {
            state,
            downAt: now,
            timer
          });

          this.actionCount += 1;
          this.lastActionLabel = getObcButtonLabel(buttonId);

          if (typeof this.onButtonDown === 'function') {
            this.onButtonDown(buttonId, state, { timestamp: now, rawButtonId });
          }
        } else if (state !== prev.state) {
          prev.state = state;
          this.lastActionLabel = getObcButtonLabel(buttonId);
          if (typeof this.onAnalogChange === 'function') {
            this.onAnalogChange(buttonId, state, { timestamp: now, rawButtonId });
          }
        }
      } else if (prev) {
        if (prev.timer) clearTimeout(prev.timer);
        this.pressedButtons.delete(buttonId);
        const heldMs = Math.max(0, now - prev.downAt);
        if (typeof this.onButtonUp === 'function') {
          this.onButtonUp(buttonId, heldMs, { timestamp: now, rawButtonId });
        }
      }
    }

    this._emitState();
  }
}
