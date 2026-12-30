// Runs first inside every imported page. The sandbox takes some things away that many pages use.
// Without these stand-ins, a script stops at the first use, and the rest of the page is missing.
(() => {
  for (const name of ['localStorage', 'sessionStorage']) {
    const all = new Map();
    Object.defineProperty(window, name, { value: {
      getItem: (k) => all.has(String(k)) ? all.get(String(k)) : null, setItem: (k, v) => { all.set(String(k), String(v)); },
      removeItem: (k) => { all.delete(String(k)); }, clear: () => all.clear(), key: (i) => [...all.keys()][i] ?? null,
      get length() { return all.size; },
    } });
  }
  const cookies = new Map();
  Object.defineProperty(document, 'cookie', {
    get: () => [...cookies].map(([k, v]) => `${k}=${v}`).join('; '),
    set: (text) => { const [, k, v] = /^\s*([^=;]*)=?([^;]*)/.exec(String(text)); cookies.set(k.trim(), v.trim()); },
  });
  // The page has no address of its own, so a new address is left out.
  for (const name of ['pushState', 'replaceState']) {
    const original = history[name].bind(history);
    history[name] = (state, title) => original(state, title);
  }
  const errors = new Set();
  Object.defineProperty(window, '__pageErrors', { value: errors });
  addEventListener('error', (event) => { if (event.message) errors.add(event.message); });
  addEventListener('unhandledrejection', (event) => errors.add(String(event.reason)));
})();
