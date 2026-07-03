const { createHmac, randomBytes, timingSafeEqual } = require('crypto');

const RELAY_VAULT_COOKIE = 'relay_vault';
const RELAY_PANEL_HEADER = 'x-mk-panel';
const RELAY_PANEL_TOKEN = 'archivo';

const guardBuckets = new Map();

function vaultSecret() {
  return process.env.RELAY_VAULT_SECRET?.trim() || 'mystika-relay-vault-dev';
}

function signVault(ip, nonce) {
  return createHmac('sha256', vaultSecret()).update(`${ip}:${nonce}`).digest('base64url');
}

function safeEqual(a, b) {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

function verifyRelayVault(ip, value) {
  if (!value || !ip || ip === 'unknown') return false;
  const dot = value.indexOf('.');
  if (dot <= 0) return false;
  const nonce = value.slice(0, dot);
  const sig = value.slice(dot + 1);
  return safeEqual(sig, signVault(ip, nonce));
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function issueRelayVaultCookie(res, ip) {
  const nonce = randomBytes(18).toString('hex');
  const value = `${nonce}.${signVault(ip, nonce)}`;
  const secure = process.env.NODE_ENV === 'production';
  const parts = [
    `${RELAY_VAULT_COOKIE}=${value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${60 * 60 * 6}`
  ];
  if (secure) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function isRelayPanelRequest(req) {
  return req.get(RELAY_PANEL_HEADER) === RELAY_PANEL_TOKEN;
}

function isGuardRateLimited(key, max, windowMs) {
  const now = Date.now();
  const entry = guardBuckets.get(key);

  if (!entry || now > entry.expiresAt) {
    guardBuckets.set(key, { count: 1, expiresAt: now + windowMs });
    return false;
  }

  entry.count += 1;
  return entry.count > max;
}

function createRelayGuard(getClientIp, onProbe) {
  function relayDenied(res) {
    res.status(404).json({ error: 'No encontrado' });
  }

  function relayGuard(options = {}) {
    return (req, res, next) => {
      const ip = getClientIp(req);

      if (options.requirePanelHeader && !isRelayPanelRequest(req)) {
        if (typeof onProbe === 'function') onProbe(ip, Boolean(options.mutate));
        relayDenied(res);
        return;
      }

      const limitKey = options.mutate ? `relay-m:${ip}` : `relay-r:${ip}`;
      const max = options.mutate ? 10 : 45;
      if (isGuardRateLimited(limitKey, max, 60_000)) {
        if (typeof onProbe === 'function') onProbe(ip, Boolean(options.mutate));
        relayDenied(res);
        return;
      }

      const vault = parseCookies(req)[RELAY_VAULT_COOKIE];
      if (!verifyRelayVault(ip, vault)) {
        if (typeof onProbe === 'function') onProbe(ip, Boolean(options.mutate));
        relayDenied(res);
        return;
      }

      next();
    };
  }

  function relaySessionGuard(req, res, next) {
    const ip = getClientIp(req);

    if (!isRelayPanelRequest(req)) {
      if (typeof onProbe === 'function') onProbe(ip, false);
      relayDenied(res);
      return;
    }

    if (isGuardRateLimited(`relay-session:${ip}`, 8, 60_000)) {
      relayDenied(res);
      return;
    }

    next();
  }

  return { relayGuard, relaySessionGuard, issueRelayVaultCookie };
}

module.exports = {
  RELAY_PANEL_HEADER,
  RELAY_PANEL_TOKEN,
  createRelayGuard,
  verifyRelayVault
};
