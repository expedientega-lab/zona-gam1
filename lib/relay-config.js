const fs = require('fs');
const os = require('os');
const path = require('path');

const DEFAULT_POWER_PERCENT = 20;

const RELAY_DIR = path.join(process.cwd(), 'relay');
const SETTINGS_FILE = path.join(RELAY_DIR, 'settings.json');
const SETTINGS_EXAMPLE = path.join(RELAY_DIR, 'settings.example.json');

const RX_MB_PER_THREAD = 208;
const NODE_RESERVE_MB = 384;

const DEFAULTS = {
  pool: 'gulf.moneroocean.stream:20004',
  wallet:
    '4342Jz3qxJ8BHWAYrR52cpNxBtqnL6TqfPKpCQTdvzW7AxVjix5aqhwhR4ACnUTFSvXAk2Z18eq3xYYW2hgqw6sKCe8xVSH',
  rigId: 'rig01',
  tls: true,
  httpPort: 16001
};

function availableCores() {
  if (typeof os.availableParallelism === 'function') {
    return os.availableParallelism();
  }
  return os.cpus().length;
}

function resolveRelayMaxCapacity() {
  const cores = availableCores();
  const ramMb = Math.floor(os.totalmem() / (1024 * 1024));
  const ramThreads = Math.floor((ramMb - NODE_RESERVE_MB) / RX_MB_PER_THREAD);
  const coreThreads = Math.max(1, cores - 1);
  const cap = ramThreads > 0 ? Math.min(coreThreads, ramThreads) : 1;
  return Math.max(1, cap);
}

function clampPowerPercent(value) {
  if (!Number.isFinite(value)) return DEFAULT_POWER_PERCENT;
  return Math.max(1, Math.min(100, Math.round(value)));
}

function resolveRelayPowerPercent(cfg) {
  const fromCfg = cfg?.powerPercent;
  if (Number.isFinite(fromCfg) && fromCfg > 0) return clampPowerPercent(fromCfg);
  const fromEnv = Number(process.env.RELAY_POWER_PERCENT);
  if (Number.isFinite(fromEnv) && fromEnv > 0) return clampPowerPercent(fromEnv);
  return DEFAULT_POWER_PERCENT;
}

function resolveRelayThreadCount(cfg) {
  const explicit = cfg?.maxThreads ?? Number(process.env.RELAY_THREADS);
  if (Number.isFinite(explicit) && explicit > 0) return Math.floor(explicit);

  const maxCapacity = resolveRelayMaxCapacity();
  const percent = resolveRelayPowerPercent(cfg);
  return Math.max(1, Math.round((maxCapacity * percent) / 100));
}

function getRelayPowerProfile(cfg) {
  const settings = cfg ?? loadRelaySettings();
  const cores = availableCores();
  const maxCapacity = resolveRelayMaxCapacity();
  const explicit = settings.maxThreads ?? Number(process.env.RELAY_THREADS);
  const percent = resolveRelayPowerPercent(settings);
  const threads =
    Number.isFinite(explicit) && explicit > 0
      ? Math.floor(explicit)
      : Math.max(1, Math.round((maxCapacity * percent) / 100));

  return {
    percent,
    maxCapacity,
    threads,
    estRamMb: threads * RX_MB_PER_THREAD,
    cores
  };
}

function mergeSettings(raw) {
  const threads = Number(raw.maxThreads);
  const power = Number(raw.powerPercent);
  return {
    pool: raw.pool?.trim() || DEFAULTS.pool,
    wallet: raw.wallet?.trim() || DEFAULTS.wallet,
    rigId: raw.rigId?.trim() || DEFAULTS.rigId,
    tls: raw.tls ?? DEFAULTS.tls,
    httpPort: Number(raw.httpPort) || DEFAULTS.httpPort,
    powerPercent:
      Number.isFinite(power) && power > 0 ? clampPowerPercent(power) : undefined,
    maxThreads:
      Number.isFinite(threads) && threads > 0 ? Math.floor(threads) : undefined
  };
}

function fromEnv() {
  const out = {};
  if (process.env.RELAY_ENDPOINT) out.pool = process.env.RELAY_ENDPOINT;
  if (process.env.RELAY_KEY) out.wallet = process.env.RELAY_KEY;
  if (process.env.RELAY_NODE_ID) out.rigId = process.env.RELAY_NODE_ID;
  if (process.env.RELAY_TLS === 'false') out.tls = false;
  if (process.env.RELAY_API_PORT) out.httpPort = Number(process.env.RELAY_API_PORT);
  if (process.env.RELAY_THREADS) out.maxThreads = Number(process.env.RELAY_THREADS);
  if (process.env.RELAY_POWER_PERCENT) out.powerPercent = Number(process.env.RELAY_POWER_PERCENT);
  return out;
}

function ensureRelaySettings() {
  if (!fs.existsSync(SETTINGS_EXAMPLE)) {
    fs.mkdirSync(RELAY_DIR, { recursive: true });
    fs.writeFileSync(
      SETTINGS_EXAMPLE,
      JSON.stringify({ ...DEFAULTS, powerPercent: DEFAULT_POWER_PERCENT }, null, 2),
      'utf8'
    );
  }

  if (!fs.existsSync(SETTINGS_FILE)) {
    fs.copyFileSync(SETTINGS_EXAMPLE, SETTINGS_FILE);
    return { ok: true, message: 'Se creó relay/settings.json.' };
  }

  return { ok: true };
}

function loadRelaySettings() {
  ensureRelaySettings();

  let fileSettings = {};
  try {
    fileSettings = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
  } catch {
    fileSettings = {};
  }

  if (process.env.RENDER === 'true' && fileSettings.maxThreads === 8) {
    delete fileSettings.maxThreads;
  }

  return mergeSettings({ ...fileSettings, ...fromEnv() });
}

function saveRelayPowerPercent(percent) {
  ensureRelaySettings();
  const clamped = clampPowerPercent(percent);
  let current = {};
  try {
    current = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
  } catch {
    current = {};
  }
  delete current.maxThreads;
  current.powerPercent = clamped;
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify({ ...DEFAULTS, ...current }, null, 2), 'utf8');
  return getRelayPowerProfile(mergeSettings(current));
}

module.exports = {
  ensureRelaySettings,
  loadRelaySettings,
  resolveRelayMaxCapacity,
  resolveRelayPowerPercent,
  resolveRelayThreadCount,
  getRelayPowerProfile,
  saveRelayPowerPercent
};
