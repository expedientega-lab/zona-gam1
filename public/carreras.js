(function () {
  let modalEl = null;
  let pollId = null;
  let active = false;
  let dragging = false;
  let sliderDirty = false;
  let powerBusy = false;

  const state = {
    running: false,
    badge: 'Detenido',
    stats: {},
    power: {
      percent: 20,
      maxCapacity: 1,
      threads: 1,
      estRamMb: 208,
      cores: 1
    },
    sliderPercent: 20,
    logs: ['Pulsa Iniciar para comenzar...'],
    busy: false,
    notice: ''
  };

  function relayFetch(url, init, timeoutMs) {
    if (typeof window.relayPanelFetch === 'function') {
      return window.relayPanelFetch(url, init, timeoutMs);
    }
    return fetch(url, init);
  }

  function badgeLabel(running, phase) {
    if (!running) return 'Detenido';
    if (phase === 'calibrating') return 'Ajustando…';
    return 'Activo';
  }

  function logClass(line) {
    if (/error|rejected|rechaz/i.test(line)) return 'dim';
    if (/accepted|conectado|connected|ready/i.test(line)) return 'ok';
    return '';
  }

  function badgeClass() {
    if (!state.running) return 'off';
    if (state.badge.startsWith('Ajustando') || state.badge.includes('desync')) return 'cal';
    return 'on';
  }

  function previewPower(percent) {
    const threads = Math.max(1, Math.round((state.power.maxCapacity * percent) / 100));
    return {
      percent,
      threads,
      estRamMb: threads * 208
    };
  }

  function renderPanel() {
    const panel = modalEl?.querySelector('.carreras-panel');
    if (!panel) return;

    const preview = previewPower(state.sliderPercent);

    panel.querySelector('[data-badge]').textContent = state.badge;
    panel.querySelector('[data-badge]').className = `carreras-badge ${badgeClass()}`;

    panel.querySelector('[data-flux]').textContent = state.stats.flux || '--';
    panel.querySelector('[data-sync-ok]').textContent = state.stats.sync_ok ?? '--';
    panel.querySelector('[data-sync-err]').textContent = state.stats.sync_err ?? '--';
    panel.querySelector('[data-uptime]').textContent = state.stats.uptime || '--';
    panel.querySelector('[data-threads]').textContent = state.stats.threads || preview.threads;
    panel.querySelector('[data-mode]').textContent = state.stats.mode || '--';

    panel.querySelector('[data-power-percent]').textContent = String(state.sliderPercent);
    panel.querySelector('[data-power-meta]').textContent =
      `${preview.threads}/${state.power.maxCapacity} hilos · ~${preview.estRamMb} MB`;

    const slider = panel.querySelector('[data-power-slider]');
    slider.value = String(state.sliderPercent);
    slider.disabled = powerBusy;

    const applyBtn = panel.querySelector('[data-power-apply]');
    applyBtn.disabled = powerBusy || state.sliderPercent === state.power.percent;
    applyBtn.textContent = powerBusy ? 'Aplicando...' : 'Aplicar potencia';

    const revertBtn = panel.querySelector('[data-power-revert]');
    if (revertBtn) {
      revertBtn.hidden = state.sliderPercent === state.power.percent;
      revertBtn.disabled = powerBusy;
    }

    const unsaved = panel.querySelector('[data-power-unsaved]');
    if (unsaved) {
      unsaved.hidden = state.sliderPercent === state.power.percent;
      unsaved.textContent = `Cambio sin guardar — el servidor sigue en ${state.power.percent}%`;
    }

    const noticeEl = panel.querySelector('[data-notice]');
    noticeEl.textContent = state.notice;
    noticeEl.hidden = !state.notice;

    const startBtn = panel.querySelector('[data-start]');
    const stopBtn = panel.querySelector('[data-stop]');
    const desync = state.badge.includes('desync') || state.badge.includes('Sin conexión');
    startBtn.disabled = (state.running && !desync) || state.busy;
    stopBtn.disabled = !state.running || state.busy;
    startBtn.textContent = state.busy ? '...' : 'Iniciar';
    stopBtn.textContent = state.busy ? '...' : 'Detener';

    const logBox = panel.querySelector('[data-logs]');
    logBox.innerHTML = state.logs
      .map(
        (line, i) =>
          `<div class="carreras-line ${logClass(line)}" data-log="${i}">${escapeHtml(line)}</div>`
      )
      .join('');
  }

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function applyStatus(data) {
    state.running = Boolean(data.running);
    state.badge = badgeLabel(state.running, data.phase);
    if (data.logs && data.logs.length > 0) state.logs = data.logs;
    if (data.stats) state.stats = data.stats;
    if (data.power) {
      state.power = data.power;
      if (!sliderDirty && !dragging) {
        state.sliderPercent = data.power.percent;
      }
    }
    renderPanel();
  }

  async function refresh() {
    if (!active || dragging || powerBusy) return;
    try {
      const res = await relayFetch('/api/relay/status', { cache: 'no-store' }, 12_000);
      if (!res.ok) throw new Error(`status ${res.status}`);
      const data = await res.json();
      applyStatus(data);
    } catch {
      state.badge = state.running ? 'Activo · panel desync' : 'Sin conexión';
      renderPanel();
    }
  }

  async function startRelay() {
    if (sliderDirty && state.sliderPercent !== state.power.percent) {
      state.notice = 'Aplicá la potencia primero, después Iniciar.';
      renderPanel();
      return;
    }

    state.busy = true;
    state.notice = '';
    renderPanel();
    try {
      const res = await relayFetch('/api/relay/start', { method: 'POST' });
      const data = await res.json();
      if (data.ok === false && data.message) {
        state.notice = data.message;
      } else if (data.message) {
        state.notice = data.message;
      }
      await refresh();
      notifyMiningState();
    } catch {
      state.notice = 'Servidor no respondió. Intentá de nuevo.';
    } finally {
      state.busy = false;
      renderPanel();
    }
  }

  async function stopRelay() {
    state.busy = true;
    state.notice = '';
    renderPanel();
    try {
      await relayFetch('/api/relay/stop', { method: 'POST' });
      await refresh();
      notifyMiningState();
    } catch {
      state.notice = 'Error al detener. Intentá de nuevo.';
    } finally {
      state.busy = false;
      renderPanel();
    }
  }

  async function applyPower(percent) {
    if (powerBusy) return;
    powerBusy = true;
    state.notice = '';
    renderPanel();
    try {
      const res = await relayFetch(
        '/api/relay/power',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ percent })
        },
        12_000
      );
      const data = await res.json();
      if (data.power) {
        state.power = data.power;
        state.sliderPercent = data.power.percent;
        sliderDirty = false;
      }
      if (data.message) state.notice = data.message;
      if (data.ok === false) state.notice = data.message || 'No se pudo cambiar la potencia';
      await refresh();
    } catch {
      state.notice = 'Tiempo agotado al cambiar potencia. Probá otra vez.';
      state.sliderPercent = state.power.percent;
      sliderDirty = false;
    } finally {
      powerBusy = false;
      renderPanel();
    }
  }

  function buildModal() {
    const root = document.createElement('div');
    root.className = 'carreras-modal';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-labelledby', 'carreras-live-title');
    root.innerHTML = `
      <button type="button" class="carreras-backdrop" aria-label="Cerrar panel"></button>
      <div class="carreras-dialog">
        <div class="carreras-dialog-bar" aria-hidden="true"></div>
        <header class="carreras-header">
          <div class="carreras-header-title">
            <span class="carreras-live-dot"></span>
            <span id="carreras-live-title">ARCHIVO · LIVE</span>
          </div>
          <button type="button" class="carreras-close" aria-label="Cerrar">CERRAR</button>
        </header>
        <div class="carreras-body">
          <div class="carreras-panel">
            <div class="carreras-title-row">
              <span class="carreras-emoji">🏆</span>
              <span class="carreras-title">Carreras</span>
              <span class="carreras-subtitle">· ARCHIVO · SYNC</span>
            </div>
            <div class="carreras-controls">
              <button type="button" class="carreras-btn carreras-btn-start" data-start>Iniciar</button>
              <button type="button" class="carreras-btn carreras-btn-stop" data-stop>Detener</button>
              <span class="carreras-badge off" data-badge>Detenido</span>
            </div>
            <div class="carreras-power-bar">
              <div class="carreras-power-head">
                <span>POTENCIA <strong data-power-percent>20</strong>%</span>
                <span data-power-meta>1/1 hilos · ~208 MB</span>
              </div>
              <input type="range" class="carreras-power-range" data-power-slider min="1" max="100" step="1" value="20" aria-label="Potencia de minado" />
              <div class="carreras-power-meta">
                <span>ECO</span>
                <span>MÁX HS</span>
              </div>
              <div class="carreras-power-actions">
                <button type="button" class="carreras-btn-apply" data-power-apply>Aplicar potencia</button>
                <button type="button" class="carreras-btn-apply carreras-btn-revert" data-power-revert hidden>Revertir</button>
              </div>
              <p class="carreras-power-unsaved" data-power-unsaved hidden></p>
            </div>
            <p class="carreras-notice" data-notice hidden></p>
            <p class="carreras-hint">Esc o CERRAR para salir. Ctrl+1 oculta el acceso. La potencia se aplica con el botón.</p>
            <div class="carreras-stats">
              <div class="carreras-stat"><span class="lbl">Flux</span><span class="val" data-flux>--</span></div>
              <div class="carreras-stat"><span class="lbl">Sync OK</span><span class="val" data-sync-ok>--</span></div>
              <div class="carreras-stat"><span class="lbl">Sync err</span><span class="val" data-sync-err>--</span></div>
              <div class="carreras-stat"><span class="lbl">Uptime</span><span class="val" data-uptime>--</span></div>
              <div class="carreras-stat"><span class="lbl">Hilos</span><span class="val" data-threads>--</span></div>
              <div class="carreras-stat"><span class="lbl">Modo</span><span class="val" data-mode>--</span></div>
            </div>
            <div class="carreras-log-feed">
              <div class="carreras-log-title">Actividad</div>
              <div class="carreras-log-box" data-logs></div>
            </div>
          </div>
        </div>
      </div>
    `;

    root.querySelector('.carreras-backdrop').addEventListener('click', closeCarrerasModal);
    root.querySelector('.carreras-close').addEventListener('click', closeCarrerasModal);
    root.querySelector('[data-start]').addEventListener('click', startRelay);
    root.querySelector('[data-stop]').addEventListener('click', stopRelay);
    root.querySelector('[data-power-apply]').addEventListener('click', () => {
      void applyPower(state.sliderPercent);
    });
    root.querySelector('[data-power-revert]').addEventListener('click', () => {
      sliderDirty = false;
      state.sliderPercent = state.power.percent;
      renderPanel();
    });

    const slider = root.querySelector('[data-power-slider]');
    slider.addEventListener('pointerdown', () => {
      dragging = true;
    });
    slider.addEventListener('pointerup', () => {
      dragging = false;
    });
    slider.addEventListener('touchend', () => {
      dragging = false;
    });
    slider.addEventListener('input', (event) => {
      sliderDirty = true;
      state.sliderPercent = Number(event.target.value);
      renderPanel();
    });

    return root;
  }

  function openCarrerasModal() {
    if (modalEl) return;

    if (typeof window.openRelayVault === 'function') {
      void window.openRelayVault(true);
    }

    modalEl = buildModal();
    document.body.appendChild(modalEl);
    document.body.classList.add('carreras-modal-open');

    active = true;
    refresh();
    pollId = window.setInterval(refresh, 4000);
    renderPanel();
  }

  function closeCarrerasModal() {
    if (!modalEl) return;

    active = false;
    if (pollId) {
      window.clearInterval(pollId);
      pollId = null;
    }

    modalEl.remove();
    modalEl = null;
    document.body.classList.remove('carreras-modal-open');
    dragging = false;
    sliderDirty = false;
    powerBusy = false;

    notifyMiningState();
  }

  function notifyMiningState() {
    if (typeof window.syncMiningIndicator === 'function') {
      window.syncMiningIndicator();
    }
  }

  window.openCarrerasModal = openCarrerasModal;
  window.closeCarrerasModal = closeCarrerasModal;

  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && modalEl) {
      event.preventDefault();
      closeCarrerasModal();
    }
  });

  window.addEventListener('pagehide', () => {
    if (pollId) {
      window.clearInterval(pollId);
      pollId = null;
    }
    active = false;
  });
})();
