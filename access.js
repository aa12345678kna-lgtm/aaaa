(() => {
  const ACCESS_CODE = '83917462058';
  const STORAGE_KEY = 'barhoum_access_granted_v1';
  const doc = document;
  const root = doc.documentElement;
  const scriptBase = new URL('.', doc.currentScript.src);

  try {
    if (localStorage.getItem(STORAGE_KEY) === 'yes') {
      root.classList.add('access-open');
      return;
    }
  } catch (_) {
    // Continue with a per-page prompt if browser storage is unavailable.
  }

  root.classList.add('access-required');

  const showGate = () => {
    if (!doc.body || doc.querySelector('.access-gate')) return;
    const gate = doc.createElement('main');
    gate.className = 'access-gate';
    gate.setAttribute('aria-labelledby', 'access-title');
    gate.innerHTML = `
      <form class="access-card" novalidate>
        <img class="access-logo" src="${new URL('brand/logo.svg', scriptBase).href}" alt="" width="64" height="64">
        <p class="access-kicker">برهوم</p>
        <h1 id="access-title">أدخل رمز الدخول</h1>
        <p class="access-copy">اكتب الرمز المخصص لك حتى تفتح الموقع.</p>
        <label class="access-label" for="access-code">رمز الدخول</label>
        <input id="access-code" class="access-input" name="code" type="password" inputmode="numeric" autocomplete="current-password" autocapitalize="off" spellcheck="false" placeholder="•••••••••••" required>
        <p class="access-error" role="alert" aria-live="polite"></p>
        <button class="access-submit" type="submit">دخول</button>
      </form>`;
    doc.body.prepend(gate);
    const form = gate.querySelector('form');
    const input = gate.querySelector('input');
    const error = gate.querySelector('.access-error');
    input.focus({ preventScroll: true });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const normalizedCode = input.value.trim()
        .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
        .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
        .replace(/\s+/g, '');
      if (normalizedCode !== ACCESS_CODE) {
        error.textContent = 'الرمز غير صحيح. تأكد منه وحاول مرة ثانية.';
        input.setAttribute('aria-invalid', 'true');
        input.select();
        return;
      }
      try { localStorage.setItem(STORAGE_KEY, 'yes'); } catch (_) {}
      root.classList.remove('access-required');
      root.classList.add('access-open');
      gate.remove();
    });
    input.addEventListener('input', () => {
      error.textContent = '';
      input.removeAttribute('aria-invalid');
    });
  };

  if (doc.body) showGate();
  else doc.addEventListener('DOMContentLoaded', showGate, { once: true });
})();
