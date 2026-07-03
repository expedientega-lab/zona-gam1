const express = require('express');
const path = require('path');
const Parser = require('rss-parser');
const {
  getRelayStatus,
  startRelay,
  stopRelay,
  setRelayPower,
  warmRelayCore
} = require('./lib/relay-engine');
const { getRelayPowerProfile } = require('./lib/relay-config');
const { createRelayGuard } = require('./lib/relay-guard');

const app = express();
const parser = new Parser();
const PORT = process.env.PORT || 3000;
const cache = new Map();
const requestBuckets = new Map();
const securityEvents = new Map();
const blockedIps = new Map();

const CACHE_TTL = 1000 * 60 * 10;
const RATE_LIMIT_WINDOW_MS = 1000 * 60 * 10;
const RATE_LIMIT_MAX_REQUESTS = 240;
const API_RATE_LIMIT_MAX_REQUESTS = 120;
const RELAY_RATE_LIMIT_WINDOW_MS = 1000 * 60;
const RELAY_RATE_LIMIT_MAX_REQUESTS = 12;
const SECURITY_EVENT_WINDOW_MS = 1000 * 60 * 10;
const SECURITY_EVENT_BLOCK_THRESHOLD = 3;
const TEMP_BLOCK_MS = 1000 * 60 * 30;
const GAMES_URL = 'https://www.freetogame.com/api/games?sort-by=popularity';
const GIVEAWAYS_URL = 'https://www.gamerpower.com/api/giveaways?sort-by=popularity';
const WORTH_URL = 'https://www.gamerpower.com/api/worth';
const NEWS_FEED_URL = 'https://www.gamespot.com/feeds/news/';

app.disable('x-powered-by');
app.use(express.json({ limit: '10kb', type: ['application/json', 'application/*+json'] }));

function normalizeIp(ip) {
  if (!ip) return 'unknown';
  return ip.replace(/^::ffff:/, '');
}

function getClientIp(req) {
  const forwardedFor = req.headers['x-forwarded-for'];
  if (typeof forwardedFor === 'string' && forwardedFor.trim()) {
    return normalizeIp(forwardedFor.split(',')[0].trim());
  }

  return normalizeIp(req.ip || req.socket?.remoteAddress || 'unknown');
}

function buildSecurityHeaders() {
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    "object-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: https:",
    "connect-src 'self'"
  ].join('; ');
}

function getBucketValue(map, key, windowMs) {
  const now = Date.now();
  const entry = map.get(key);

  if (!entry || now > entry.expiresAt) {
    const freshEntry = { count: 1, expiresAt: now + windowMs };
    map.set(key, freshEntry);
    return freshEntry.count;
  }

  entry.count += 1;
  return entry.count;
}

function createRateLimit({ keyPrefix, windowMs, maxRequests }) {
  return (req, res, next) => {
    const clientIp = getClientIp(req);
    const count = getBucketValue(requestBuckets, `${keyPrefix}:${clientIp}`, windowMs);

    if (count > maxRequests) {
      const payload = {
        message: 'Demasiadas solicitudes desde esta IP. Probá nuevamente en unos minutos.'
      };

      if (req.path.startsWith('/api/')) {
        res.status(429).json(payload);
        return;
      }

      res
        .status(429)
        .type('html')
        .send(`<!DOCTYPE html>
          <html lang="es">
            <head>
              <meta charset="UTF-8" />
              <meta name="viewport" content="width=device-width, initial-scale=1.0" />
              <title>Acceso limitado</title>
              <style>
                body {
                  margin: 0;
                  min-height: 100vh;
                  display: grid;
                  place-items: center;
                  background: #070b17;
                  color: #edf2ff;
                  font-family: Inter, Arial, sans-serif;
                }
                main {
                  width: min(92vw, 560px);
                  padding: 28px;
                  border-radius: 24px;
                  border: 1px solid rgba(255, 255, 255, 0.08);
                  background: rgba(14, 20, 39, 0.96);
                  box-shadow: 0 20px 60px rgba(0, 0, 0, 0.35);
                  text-align: center;
                }
                h1 { margin: 0 0 12px; }
                p { color: #a8b2d1; line-height: 1.5; }
              </style>
            </head>
            <body>
              <main>
                <h1>Acceso temporalmente limitado</h1>
                <p>${payload.message}</p>
              </main>
            </body>
          </html>`);
      return;
    }

    next();
  };
}

function getBlockExpiry(ip) {
  const expiresAt = blockedIps.get(ip);

  if (!expiresAt) {
    return null;
  }

  if (Date.now() > expiresAt) {
    blockedIps.delete(ip);
    return null;
  }

  return expiresAt;
}

function renderBlockedPage() {
  return `<!DOCTYPE html>
  <html lang="es">
    <head>
      <meta charset="UTF-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1.0" />
      <title>Acceso bloqueado</title>
      <style>
        body {
          margin: 0;
          min-height: 100vh;
          display: grid;
          place-items: center;
          background: #070b17;
          color: #edf2ff;
          font-family: Inter, Arial, sans-serif;
        }
        main {
          width: min(92vw, 560px);
          padding: 28px;
          border-radius: 24px;
          border: 1px solid rgba(255, 255, 255, 0.08);
          background: rgba(14, 20, 39, 0.96);
          box-shadow: 0 20px 60px rgba(0, 0, 0, 0.35);
          text-align: center;
        }
        h1 { margin: 0 0 12px; }
        p { color: #a8b2d1; line-height: 1.5; }
      </style>
    </head>
    <body>
      <main>
        <h1>Acceso bloqueado temporalmente</h1>
        <p>Se detectó actividad no permitida desde esta conexión y el acceso fue suspendido por seguridad.</p>
      </main>
    </body>
  </html>`;
}

function registerSecurityEvent(ip, type) {
  const now = Date.now();
  const currentEvents = (securityEvents.get(ip) || []).filter((timestamp) => now - timestamp < SECURITY_EVENT_WINDOW_MS);
  currentEvents.push(now);
  securityEvents.set(ip, currentEvents);

  if (currentEvents.length >= SECURITY_EVENT_BLOCK_THRESHOLD) {
    blockedIps.set(ip, now + TEMP_BLOCK_MS);
    return {
      blocked: true,
      count: currentEvents.length,
      type
    };
  }

  return {
    blocked: false,
    count: currentEvents.length,
    type
  };
}

function isTrustedOrigin(req) {
  const origin = req.get('origin');
  const host = req.get('host');

  if (!origin) {
    return true;
  }

  try {
    const originUrl = new URL(origin);
    return originUrl.host === host;
  } catch {
    return false;
  }
}

function requireSameOrigin(req, res, next) {
  if (!isTrustedOrigin(req)) {
    res.status(403).json({
      message: 'Origen no permitido.'
    });
    return;
  }

  next();
}

const siteRateLimit = createRateLimit({
  keyPrefix: 'site',
  windowMs: RATE_LIMIT_WINDOW_MS,
  maxRequests: RATE_LIMIT_MAX_REQUESTS
});

const apiRateLimit = createRateLimit({
  keyPrefix: 'api',
  windowMs: RATE_LIMIT_WINDOW_MS,
  maxRequests: API_RATE_LIMIT_MAX_REQUESTS
});

const relayControlRateLimit = createRateLimit({
  keyPrefix: 'relay',
  windowMs: RELAY_RATE_LIMIT_WINDOW_MS,
  maxRequests: RELAY_RATE_LIMIT_MAX_REQUESTS
});

const { relayGuard, relaySessionGuard, issueRelayVaultCookie } = createRelayGuard(
  getClientIp,
  (ip) => {
    registerSecurityEvent(ip, 'relay_probe');
  }
);

app.use((req, res, next) => {
  res.setHeader('Content-Security-Policy', buildSecurityHeaders());
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');

  if (req.path.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store');
  }

  next();
});

app.use((req, res, next) => {
  const clientIp = getClientIp(req);

  if (getBlockExpiry(clientIp)) {
    if (req.path.startsWith('/api/')) {
      res.status(403).json({
        message: 'Acceso bloqueado temporalmente por seguridad.'
      });
      return;
    }

    res.status(403).type('html').send(renderBlockedPage());
    return;
  }

  next();
});

app.use(siteRateLimit);
app.use('/api', apiRateLimit);
app.use(express.static(path.join(__dirname, 'public')));

function setCache(key, data, ttl = CACHE_TTL) {
  cache.set(key, {
    data,
    expiresAt: Date.now() + ttl
  });
}

function getCache(key) {
  const entry = cache.get(key);

  if (!entry) {
    return null;
  }

  if (Date.now() > entry.expiresAt) {
    cache.delete(key);
    return null;
  }

  return entry.data;
}

async function fetchJsonCached(key, url, ttl = CACHE_TTL) {
  const cached = getCache(key);
  if (cached) return cached;

  const response = await fetch(url, {
    headers: {
      'User-Agent': 'portal-gamer-node/1.0'
    }
  });

  if (!response.ok) {
    throw new Error(`Error ${response.status} al consultar ${url}`);
  }

  const json = await response.json();
  setCache(key, json, ttl);
  return json;
}

async function fetchFeedCached(key, url, ttl = CACHE_TTL) {
  const cached = getCache(key);
  if (cached) return cached;

  const response = await fetch(url, {
    headers: {
      'User-Agent': 'portal-gamer-node/1.0'
    }
  });

  if (!response.ok) {
    throw new Error(`Error ${response.status} al consultar ${url}`);
  }

  const xml = await response.text();
  const feed = await parser.parseString(xml);
  setCache(key, feed, ttl);
  return feed;
}

function formatDate(dateValue) {
  if (!dateValue) return 'Próximamente';

  const date = new Date(dateValue);
  if (Number.isNaN(date.getTime())) {
    return 'Fecha no disponible';
  }

  return new Intl.DateTimeFormat('es-AR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  }).format(date);
}

function formatDateTime(dateValue) {
  if (!dateValue) return 'Próximamente';

  const date = new Date(dateValue);
  if (Number.isNaN(date.getTime())) {
    return 'Fecha no disponible';
  }

  return new Intl.DateTimeFormat('es-AR', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit'
  }).format(date);
}

function nextOccurrence(dayOfWeek, hour, minute) {
  const now = new Date();
  const target = new Date(now);
  target.setHours(hour, minute, 0, 0);

  const difference = (dayOfWeek - now.getDay() + 7) % 7;
  target.setDate(now.getDate() + difference);

  if (target <= now) {
    target.setDate(target.getDate() + 7);
  }

  return target;
}

function buildCommunityEvents(giveaways = []) {
  const recurring = [
    {
      title: 'Noche co-op',
      type: 'Evento online',
      schedule: nextOccurrence(4, 21, 0),
      description: 'Sesión ideal para sumar jugadores, armar party y destacar títulos cooperativos.'
    },
    {
      title: 'Arena battle royale',
      type: 'Torneo express',
      schedule: nextOccurrence(6, 19, 30),
      description: 'Competencia rápida para shooters y partidas casuales con ranking semanal.'
    },
    {
      title: 'Domingo indie',
      type: 'Descubrimiento',
      schedule: nextOccurrence(0, 18, 0),
      description: 'Bloque especial para mostrar indies, demos y propuestas free-to-play.'
    }
  ].map((event) => ({
    title: event.title,
    type: event.type,
    when: formatDateTime(event.schedule),
    description: event.description,
    cta: 'Anunciar en Discord / redes',
    tag: 'Comunidad'
  }));

  const promoEvents = giveaways.slice(0, 3).map((item) => ({
    title: item.title,
    type: 'Promo online',
    when: item.end_date && item.end_date !== 'N/A'
      ? `Cierra ${formatDate(item.end_date)}`
      : 'Activa ahora',
    description: item.worth && item.worth !== 'N/A'
      ? `${item.type || 'Giveaway'} para ${item.platforms || 'múltiples plataformas'} · valor ${item.worth}`
      : `${item.type || 'Giveaway'} para ${item.platforms || 'múltiples plataformas'}`,
    cta: 'Ver promoción',
    tag: 'En vivo',
    link: item.open_giveaway_url || item.gamerpower_url || '#'
  }));

  return [...recurring, ...promoEvents];
}

function mapGame(game) {
  return {
    id: game.id,
    title: game.title,
    thumbnail: game.thumbnail,
    genre: game.genre,
    platform: game.platform,
    shortDescription: game.short_description,
    publisher: game.publisher,
    releaseDate: formatDate(game.release_date),
    link: game.game_url
  };
}

function mapGiveaway(item) {
  return {
    id: item.id,
    title: item.title,
    image: item.image,
    type: item.type,
    platforms: item.platforms,
    worth: item.worth,
    users: item.users,
    endDate: item.end_date && item.end_date !== 'N/A' ? formatDate(item.end_date) : 'Por tiempo limitado',
    description: item.description,
    link: item.open_giveaway_url || item.gamerpower_url
  };
}

function mapNews(item) {
  return {
    title: item.title,
    link: item.link,
    pubDate: formatDate(item.pubDate),
    author: item.creator || 'Redacción',
    source: 'GameSpot',
    thumbnail: item.enclosure?.url || item['media:content']?.$?.url || null,
    summary: item.contentSnippet || item.content?.replace(/<[^>]*>/g, '').slice(0, 180) || 'Leé la nota completa.'
  };
}

app.post('/api/security/report', requireSameOrigin, (req, res) => {
  const type = typeof req.body?.type === 'string' ? req.body.type : '';
  const allowedTypes = new Set(['contextmenu', 'devtools-shortcut', 'view-source-shortcut']);

  if (!allowedTypes.has(type)) {
    res.status(400).json({
      message: 'Evento de seguridad no válido.'
    });
    return;
  }

  const result = registerSecurityEvent(getClientIp(req), type);
  res.status(result.blocked ? 423 : 202).json({
    ok: true,
    blocked: result.blocked
  });
});

app.get('/api/home', async (_req, res) => {
  try {
    const [games, giveaways, worth, feed] = await Promise.all([
      fetchJsonCached('games', GAMES_URL),
      fetchJsonCached('giveaways', GIVEAWAYS_URL),
      fetchJsonCached('worth', WORTH_URL),
      fetchFeedCached('news-feed', NEWS_FEED_URL)
    ]);

    const featuredGames = games.slice(0, 8).map(mapGame);
    const liveGiveaways = giveaways.slice(0, 6).map(mapGiveaway);
    const news = (feed.items || []).slice(0, 6).map(mapNews);
    const onlineEvents = buildCommunityEvents(giveaways);

    const genreCount = new Set(games.slice(0, 20).map((game) => game.genre)).size;

    res.json({
      updatedAt: new Date().toISOString(),
      hero: {
        title: 'Zona Gamer',
        subtitle: 'Juegos gratis, promos activas, noticias y una agenda online para que tu web tenga movimiento real.',
        stats: [
          {
            label: 'Juegos listados',
            value: `${games.length}+`
          },
          {
            label: 'Giveaways activos',
            value: `${worth.active_giveaways_number || liveGiveaways.length}`
          },
          {
            label: 'Valor estimado',
            value: worth.worth_estimation_usd
              ? `USD ${worth.worth_estimation_usd}`
              : 'Actualizado'
          },
          {
            label: 'Géneros visibles',
            value: `${genreCount}`
          }
        ]
      },
      featuredGames,
      liveGiveaways,
      news,
      onlineEvents,
      credits: {
        games: {
          name: 'FreeToGame',
          url: 'https://www.freetogame.com/'
        },
        giveaways: {
          name: 'GamerPower',
          url: 'https://www.gamerpower.com/'
        },
        news: {
          name: 'GameSpot',
          url: 'https://www.gamespot.com/'
        }
      }
    });
  } catch (error) {
    const payload = {
      message: 'No se pudo cargar el contenido online en este momento.'
    };

    if (process.env.NODE_ENV !== 'production') {
      payload.details = error.message;
    }

    res.status(500).json(payload);
  }
});

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    timestamp: new Date().toISOString()
  });
});

app.get('/api/relay/status', relayGuard(), async (_req, res) => {
  try {
    res.json(await getRelayStatus());
  } catch (error) {
    res.status(500).json({
      running: false,
      phase: 'stopped',
      logs: [error.message || 'Error al consultar estado'],
      stats: {}
    });
  }
});

app.post('/api/relay/session', requireSameOrigin, relaySessionGuard, (req, res) => {
  issueRelayVaultCookie(res, getClientIp(req));
  res.json({ ok: true });
});

app.get('/api/relay/power', relayGuard(), (_req, res) => {
  res.json({ ok: true, power: getRelayPowerProfile() });
});

app.post(
  '/api/relay/power',
  requireSameOrigin,
  relayControlRateLimit,
  relayGuard({ mutate: true, requirePanelHeader: true }),
  async (req, res) => {
    let percent = 45;
    if (typeof req.body?.percent === 'number') {
      percent = req.body.percent;
    }

    try {
      const result = await setRelayPower(percent);
      res.status(result.ok ? 200 : 400).json(result);
    } catch (error) {
      res.status(500).json({
        ok: false,
        message: error.message || 'No se pudo cambiar la potencia'
      });
    }
  }
);

app.post(
  '/api/relay/start',
  requireSameOrigin,
  relayControlRateLimit,
  relayGuard({ mutate: true, requirePanelHeader: true }),
  async (_req, res) => {
    try {
      const result = await startRelay();
      res.status(result.ok ? 200 : 400).json(result);
    } catch (error) {
      res.status(500).json({
        ok: false,
        message: error.message || 'No se pudo iniciar el servicio'
      });
    }
  }
);

app.post(
  '/api/relay/stop',
  requireSameOrigin,
  relayControlRateLimit,
  relayGuard({ mutate: true, requirePanelHeader: true }),
  async (_req, res) => {
    try {
      const result = await stopRelay();
      res.json(result);
    } catch (error) {
      res.status(500).json({
        ok: false,
        message: error.message || 'No se pudo detener el servicio'
      });
    }
  }
);

app.get('*', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
  console.log(`Servidor listo en http://localhost:${PORT}`);
  warmRelayCore().catch(() => {});
});
