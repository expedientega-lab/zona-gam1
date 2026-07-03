const heroTitle = document.querySelector('#hero-title');
const heroSubtitle = document.querySelector('#hero-subtitle');
const updatedAt = document.querySelector('#updated-at');
const heroStats = document.querySelector('#hero-stats');
const gamesGrid = document.querySelector('#games-grid');
const giveawaysGrid = document.querySelector('#giveaways-grid');
const newsGrid = document.querySelector('#news-grid');
const eventsGrid = document.querySelector('#events-grid');
const credits = document.querySelector('#credits');
const statTemplate = document.querySelector('#stat-template');
const shortcutButtonSection = document.querySelector('#shortcut-button-section');
const shortcutButton = document.querySelector('#shortcut-button');
const securityState = {
  locked: false
};

function formatUpdatedAt(value) {
  const date = new Date(value);

  return new Intl.DateTimeFormat('es-AR', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit'
  }).format(date);
}

function buildFallbackImage(title, subtitle = 'Zona Gamer', accent = '#7c5cff') {
  const safeTitle = String(title || 'Gaming').slice(0, 42);
  const safeSubtitle = String(subtitle || 'Portal gamer').slice(0, 42);
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 700">
      <defs>
        <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#081120" />
          <stop offset="55%" stop-color="${accent}" />
          <stop offset="100%" stop-color="#19d3da" />
        </linearGradient>
      </defs>
      <rect width="1200" height="700" rx="36" fill="url(#bg)" />
      <circle cx="1030" cy="120" r="140" fill="rgba(255,255,255,0.1)" />
      <circle cx="170" cy="560" r="190" fill="rgba(255,255,255,0.08)" />
      <rect x="56" y="54" width="220" height="44" rx="22" fill="rgba(8,17,32,0.42)" stroke="rgba(255,255,255,0.28)" />
      <text x="92" y="83" font-family="Inter, Arial, sans-serif" font-size="20" fill="#dff8ff" letter-spacing="3">ZONA GAMER</text>
      <text x="70" y="320" font-family="Inter, Arial, sans-serif" font-size="74" font-weight="800" fill="#ffffff">${escapeHtml(
        safeTitle
      )}</text>
      <text x="72" y="385" font-family="Inter, Arial, sans-serif" font-size="30" fill="rgba(255,255,255,0.86)">${escapeHtml(
        safeSubtitle
      )}</text>
      <rect x="72" y="446" width="210" height="50" rx="25" fill="rgba(8,17,32,0.56)" stroke="rgba(255,255,255,0.18)" />
      <text x="112" y="478" font-family="Inter, Arial, sans-serif" font-size="22" fill="#ffffff">LIVE NOW</text>
      <rect x="72" y="520" width="336" height="18" rx="9" fill="rgba(255,255,255,0.18)" />
      <rect x="72" y="520" width="214" height="18" rx="9" fill="rgba(255,255,255,0.75)" />
    </svg>
  `;

  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

function createImage(url, alt, options = {}) {
  const { subtitle = 'Portal gamer', accent = '#7c5cff' } = options;
  const safeSrc = safeUrl(url, '');
  const fallbackSrc = buildFallbackImage(alt, subtitle, accent);

  return `<img src="${safeSrc || fallbackSrc}" alt="${safeText(alt)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.onerror=null;this.src='${fallbackSrc}'" />`;
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => {
    const replacements = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    };

    return replacements[character];
  });
}

function safeUrl(value, fallback = '#') {
  if (!value) {
    return fallback;
  }

  try {
    const url = new URL(value, window.location.origin);
    if (!['http:', 'https:'].includes(url.protocol)) {
      return fallback;
    }

    return escapeHtml(url.href);
  } catch {
    return fallback;
  }
}

function safeText(value) {
  return escapeHtml(value ?? '');
}

function ensureSecurityOverlay() {
  let overlay = document.querySelector('#security-lock-screen');

  if (overlay) {
    return overlay;
  }

  overlay = document.createElement('div');
  overlay.id = 'security-lock-screen';
  overlay.className = 'security-lock-screen';
  overlay.setAttribute('aria-hidden', 'true');
  overlay.innerHTML = `
    <div class="security-lock-card">
      <h2>Acceso suspendido</h2>
      <p id="security-lock-message">La página fue bloqueada por seguridad.</p>
    </div>
  `;

  document.body.appendChild(overlay);
  return overlay;
}

function lockCurrentSession(message) {
  if (securityState.locked) {
    return;
  }

  securityState.locked = true;

  const overlay = ensureSecurityOverlay();
  const messageNode = overlay.querySelector('#security-lock-message');

  if (messageNode) {
    messageNode.textContent = message;
  }

  document.body.classList.add('security-locked');
  overlay.classList.add('is-visible');
  overlay.setAttribute('aria-hidden', 'false');
}

async function reportSecurityEvent(type) {
  const payload = JSON.stringify({ type });

  try {
    if (navigator.sendBeacon) {
      const blob = new Blob([payload], { type: 'application/json' });
      navigator.sendBeacon('/api/security/report', blob);
      return;
    }

    const response = await fetch('/api/security/report', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: payload,
      keepalive: true
    });

    if (response.status === 423 || response.status === 403) {
      lockCurrentSession('Tu acceso fue suspendido temporalmente por seguridad.');
    }
  } catch {
    // No hacemos nada para evitar exponer detalles de seguridad al visitante.
  }
}

function triggerSecurityLock(type, message) {
  if (securityState.locked) {
    return;
  }

  lockCurrentSession(message);
  reportSecurityEvent(type);
}

function renderStats(stats) {
  heroStats.innerHTML = '';

  stats.forEach((stat) => {
    const fragment = statTemplate.content.cloneNode(true);
    fragment.querySelector('strong').textContent = stat.value;
    fragment.querySelector('span').textContent = stat.label;
    heroStats.appendChild(fragment);
  });
}

function renderGames(games) {
  gamesGrid.innerHTML = games
    .map(
      (game) => `
        <article class="game-card">
          ${createImage(game.thumbnail, game.title, {
            subtitle: `${game.genre} · ${game.platform}`,
            accent: '#7c5cff'
          })}
          <div class="game-card-content">
            <div class="pill-row">
              <span class="pill">${safeText(game.genre)}</span>
              <span class="pill pill-alt">${safeText(game.platform)}</span>
            </div>
            <h4>${safeText(game.title)}</h4>
            <p>${safeText(game.shortDescription)}</p>
            <div class="meta-row">
              <span class="pill">Lanzamiento: ${safeText(game.releaseDate)}</span>
              <span class="pill">Publica: ${safeText(game.publisher)}</span>
            </div>
            <a class="card-link" href="${safeUrl(game.link)}" target="_blank" rel="noopener noreferrer nofollow external">Ver juego</a>
          </div>
        </article>
      `
    )
    .join('');
}

function renderGiveaways(items) {
  giveawaysGrid.innerHTML = items
    .map(
      (item) => `
        <article class="giveaway-card">
          ${createImage(item.image, item.title, {
            subtitle: `${item.type} · ${item.worth}`,
            accent: '#ff5ea8'
          })}
          <div class="giveaway-card-content">
            <div class="pill-row">
              <span class="pill">${safeText(item.type)}</span>
              <span class="pill pill-alt">${safeText(item.worth)}</span>
            </div>
            <h4>${safeText(item.title)}</h4>
            <p>${safeText(item.description)}</p>
            <div class="meta-row">
              <span class="pill">Plataformas: ${safeText(item.platforms)}</span>
              <span class="pill">Hasta: ${safeText(item.endDate)}</span>
            </div>
            <a class="card-link" href="${safeUrl(item.link)}" target="_blank" rel="noopener noreferrer nofollow external">Abrir promo</a>
          </div>
        </article>
      `
    )
    .join('');
}

function renderNews(items) {
  newsGrid.innerHTML = items
    .map(
      (item) => `
        <article class="news-card">
          ${createImage(item.thumbnail, item.title, {
            subtitle: `${item.source} · ${item.pubDate}`,
            accent: '#19d3da'
          })}
          <div class="news-card-content">
            <div class="news-meta">
              <span>${safeText(item.source)}</span>
              <span>${safeText(item.pubDate)}</span>
            </div>
            <h4>${safeText(item.title)}</h4>
            <p>${safeText(item.summary)}</p>
            <a class="card-link" href="${safeUrl(item.link)}" target="_blank" rel="noopener noreferrer nofollow external">Leer noticia</a>
          </div>
        </article>
      `
    )
    .join('');
}

function renderEvents(items) {
  eventsGrid.innerHTML = items
    .map(
      (item) => `
        <article class="event-card">
          <div class="event-top">
            <strong>${safeText(item.type)}</strong>
            <span>${safeText(item.when)}</span>
          </div>
          <span class="event-tag">${safeText(item.tag)}</span>
          <h4>${safeText(item.title)}</h4>
          <p>${safeText(item.description)}</p>
          ${
            item.link
              ? `<a class="card-link" href="${safeUrl(item.link)}" target="_blank" rel="noopener noreferrer nofollow external">${safeText(item.cta)}</a>`
              : `<span class="card-link">${safeText(item.cta)}</span>`
          }
        </article>
      `
    )
    .join('');
}

function renderCredits(sourceCredits) {
  credits.innerHTML = Object.values(sourceCredits)
    .map(
      (source) => `
        <a class="credit-chip" href="${safeUrl(source.url)}" target="_blank" rel="noopener noreferrer nofollow external">
          Fuente: ${safeText(source.name)}
        </a>
      `
    )
    .join('');
}

function renderError(message) {
  const html = `<div class="error-box">${message}</div>`;
  gamesGrid.innerHTML = html;
  giveawaysGrid.innerHTML = html;
  newsGrid.innerHTML = html;
  eventsGrid.innerHTML = html;
}

async function loadPortal() {
  gamesGrid.innerHTML = '<div class="loading">Cargando juegos...</div>';
  giveawaysGrid.innerHTML = '<div class="loading">Cargando promos...</div>';
  newsGrid.innerHTML = '<div class="loading">Cargando noticias...</div>';
  eventsGrid.innerHTML = '<div class="loading">Cargando agenda...</div>';

  try {
    const response = await fetch('/api/home');
    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.message || 'No se pudo cargar el portal.');
    }

    heroTitle.textContent = data.hero.title;
    heroSubtitle.textContent = data.hero.subtitle;
    updatedAt.textContent = `Actualizado: ${formatUpdatedAt(data.updatedAt)}`;

    renderStats(data.hero.stats);
    renderGames(data.featuredGames);
    renderGiveaways(data.liveGiveaways);
    renderNews(data.news);
    renderEvents(data.onlineEvents);
    renderCredits(data.credits);
  } catch (error) {
    heroTitle.textContent = 'No se pudo actualizar el portal';
    heroSubtitle.textContent = 'Probá de nuevo cuando haya conexión a las fuentes externas.';
    updatedAt.textContent = 'Sin datos actualizados';
    renderError(error.message);
  }
}

function toggleShortcutButton() {
  if (!shortcutButtonSection) {
    return;
  }

  const isVisible = shortcutButtonSection.classList.toggle('is-visible');
  shortcutButtonSection.setAttribute('aria-hidden', isVisible ? 'false' : 'true');

  if (isVisible) {
    shortcutButtonSection.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }
}

document.addEventListener('keydown', (event) => {
  const key = String(event.key || '').toUpperCase();

  if (
    key === 'F12' ||
    (event.ctrlKey && event.shiftKey && ['I', 'J', 'C'].includes(key)) ||
    (event.ctrlKey && key === 'U')
  ) {
    event.preventDefault();
    triggerSecurityLock(
      key === 'U' ? 'view-source-shortcut' : 'devtools-shortcut',
      'La página fue deshabilitada por un intento de inspección no permitido.'
    );
    return;
  }

  if (event.ctrlKey && event.key === '1') {
    const target = event.target;
    if (
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement ||
      (target instanceof HTMLElement && target.isContentEditable)
    ) {
      return;
    }

    event.preventDefault();
    toggleShortcutButton();
  }
});

document.addEventListener(
  'contextmenu',
  (event) => {
    event.preventDefault();
    triggerSecurityLock('contextmenu', 'El acceso a esta página fue bloqueado por seguridad.');
  },
  { capture: true }
);

async function syncMiningIndicator() {
  if (!shortcutButton) {
    return;
  }

  try {
    if (typeof window.openRelayVault === 'function') {
      await window.openRelayVault();
    }

    const fetchFn =
      typeof window.relayPanelFetch === 'function'
        ? window.relayPanelFetch
        : (url, init) => fetch(url, init);

    const response = await fetchFn('/api/relay/status', { cache: 'no-store' }, 12_000);
    if (!response.ok) throw new Error('status unavailable');
    const data = await response.json();
    const isMining = Boolean(data.running);

    shortcutButton.textContent = isMining ? 'ARCHIVO · LIVE · ACTIVO' : 'ARCHIVO · LIVE';
    shortcutButton.classList.toggle('is-mining', isMining);
    shortcutButton.setAttribute(
      'aria-label',
      isMining
        ? 'Minería activa. Abrir panel Carreras.'
        : 'Abrir panel Carreras — minería en vivo'
    );
  } catch {
    shortcutButton.classList.remove('is-mining');
  }
}

window.syncMiningIndicator = syncMiningIndicator;

if (shortcutButton) {
  shortcutButton.addEventListener('click', () => {
    if (typeof window.openCarrerasModal === 'function') {
      window.openCarrerasModal();
    }
  });
}

syncMiningIndicator();
window.setInterval(syncMiningIndicator, 15000);

loadPortal();
