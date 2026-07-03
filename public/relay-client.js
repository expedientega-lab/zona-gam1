(function () {
  const RELAY_PANEL_HEADER = 'x-mk-panel';
  const RELAY_PANEL_TOKEN = 'archivo';

  function relayPanelHeaders(extra) {
    return {
      [RELAY_PANEL_HEADER]: RELAY_PANEL_TOKEN,
      ...(extra || {})
    };
  }

  let vaultPromise = null;

  function openRelayVault(force) {
    if (!force && vaultPromise) return vaultPromise;
    vaultPromise = fetch('/api/relay/session', {
      method: 'POST',
      credentials: 'include',
      headers: relayPanelHeaders(),
      cache: 'no-store'
    })
      .then((res) => res.ok)
      .catch(() => false);
    return vaultPromise;
  }

  async function relayPanelFetch(url, init, timeoutMs) {
    await openRelayVault();
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), timeoutMs || 20_000);

    const extra = {};
    if (init && init.headers) {
      if (init.headers instanceof Headers) {
        init.headers.forEach((v, k) => {
          extra[k] = v;
        });
      } else if (Array.isArray(init.headers)) {
        for (const [k, v] of init.headers) extra[k] = v;
      } else {
        Object.assign(extra, init.headers);
      }
    }

    try {
      return await fetch(url, {
        ...init,
        credentials: 'include',
        cache: 'no-store',
        signal: controller.signal,
        headers: relayPanelHeaders(extra)
      });
    } finally {
      window.clearTimeout(timer);
    }
  }

  window.relayPanelFetch = relayPanelFetch;
  window.openRelayVault = openRelayVault;
})();
