(() => {
  const ACCESS_CODE = '839174620581';
  const REQUIRE_CODE_TO_OPEN_STUDIO = true;
  const TRIAL_KEY = 'barhoum_trial_used_v2';
  const LICENSE_KEY = 'barhoum_access_granted_v2';
  const LEGACY_LICENSE_KEY = 'barhoum_access_granted_v1';
  const doc = document;
  const scriptBase = new URL('.', doc.currentScript.src);

  // صفحة الاستوديو مقفلة من البداية؛ تبقى الصفحة الرئيسية والدليل مفتوحين.
  let storedLicense = null;
  try { storedLicense = localStorage.getItem(LICENSE_KEY); } catch (_) {}
  if (REQUIRE_CODE_TO_OPEN_STUDIO && storedLicense !== 'yes') doc.documentElement.classList.add('access-required');

  const read = key => {
    try { return localStorage.getItem(key); } catch (_) { return null; }
  };
  const write = (key, value) => {
    try { localStorage.setItem(key, value); return true; } catch (_) { return false; }
  };

  // Preserve access for people who already activated the previous site-wide gate.
  if (read(LEGACY_LICENSE_KEY) === 'yes') write(LICENSE_KEY, 'yes');

  const isUnlocked = () => read(LICENSE_KEY) === 'yes';
  const trialUsed = () => read(TRIAL_KEY) === 'yes';
  const refreshStatus = () => {
    const box = doc.querySelector('#access-status');
    if (!box) return;
    const heading = box.querySelector('b');
    const message = box.querySelector('span');
    const activate = doc.querySelector('#activate-code');
    if (isUnlocked()) {
      box.className = 'notice access-status success';
      heading.textContent = 'تم تفعيل الاستوديو';
      message.textContent = 'كودك محفوظ على هذا المتصفح، وتقدر تجهّز مقاطعك.';
      if (activate) activate.hidden = true;
    } else if (trialUsed()) {
      box.className = 'notice access-status warn';
      heading.textContent = 'انتهت التجربة المجانية';
      message.textContent = 'استخدمت المقطع المجاني على هذا المتصفح. أدخل كود التفعيل لمتابعة الاستخدام.';
      if (activate) activate.hidden = false;
    } else {
      box.className = 'notice access-status info';
      heading.textContent = 'لديك مقطع واحد مجاني';
      message.textContent = 'لن تُحسب التجربة إلا بعد نجاح تجهيز الملف. بعد ذلك تحتاج كود تفعيل.';
      if (activate) activate.hidden = false;
    }
  };

  const normalize = value => value.trim()
    .replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, digit => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/\s+/g, '');

  let gate;
  const openCodeDialog = () => {
    if (!doc.body) return;
    if (!gate) {
      gate = doc.createElement('div');
      gate.className = 'access-gate';
      if (REQUIRE_CODE_TO_OPEN_STUDIO) gate.classList.add('required');
      gate.innerHTML = `
        <section class="access-card" role="dialog" aria-modal="true" aria-labelledby="access-title">
          <button class="access-close" type="button" aria-label="إغلاق" ${REQUIRE_CODE_TO_OPEN_STUDIO ? 'hidden' : ''}>×</button>
          <img class="access-logo" src="${new URL('brand/logo.svg', scriptBase).href}" alt="" width="64" height="64">
          <p class="access-kicker">برهوم</p>
          <h1 id="access-title">أدخل كود التفعيل</h1>
          <p class="access-copy">أدخل الكود لفتح استوديو برهوم والبدء بتجهيز مقاطعك.</p>
          <form class="access-form" novalidate>
            <label class="access-label" for="access-code">كود التفعيل</label>
            <input id="access-code" class="access-input" name="code" type="password" inputmode="numeric" autocomplete="one-time-code" autocapitalize="off" spellcheck="false" placeholder="أدخل الكود" required>
            <p class="access-error" role="alert" aria-live="polite"></p>
            <button class="access-submit" type="submit">تفعيل الكود</button>
          </form>
        </section>`;
      doc.body.append(gate);
      gate.querySelector('.access-close').addEventListener('click', closeCodeDialog);
      gate.querySelector('form').addEventListener('submit', event => {
        event.preventDefault();
        const input = gate.querySelector('.access-input');
        const error = gate.querySelector('.access-error');
        if (normalize(input.value) !== ACCESS_CODE) {
          error.textContent = 'الكود غير صحيح. تأكد منه وحاول مرة ثانية.';
          input.setAttribute('aria-invalid', 'true');
          input.select();
          return;
        }
        if (!write(LICENSE_KEY, 'yes')) {
          error.textContent = 'تعذر حفظ التفعيل في هذا المتصفح. فعّل التخزين ثم حاول مرة ثانية.';
          return;
        }
        doc.documentElement.classList.remove('access-required');
        closeCodeDialog();
        refreshStatus();
      });
      gate.querySelector('.access-input').addEventListener('input', () => {
        gate.querySelector('.access-error').textContent = '';
        gate.querySelector('.access-input').removeAttribute('aria-invalid');
      });
      gate.addEventListener('keydown', event => {
        if (event.key === 'Escape') closeCodeDialog();
      });
    }
    gate.hidden = false;
    gate.querySelector('.access-input').focus({ preventScroll: true });
  };

  function closeCodeDialog() {
    if (REQUIRE_CODE_TO_OPEN_STUDIO && !isUnlocked()) return;
    if (gate) gate.hidden = true;
    doc.querySelector('#activate-code')?.focus({ preventScroll: true });
  }

  window.BarhoumAccess = {
    canProcess() {
      if (isUnlocked() || !trialUsed()) return true;
      openCodeDialog();
      return false;
    },
    completeSuccessfulTrial() {
      if (!isUnlocked() && !trialUsed()) write(TRIAL_KEY, 'yes');
      refreshStatus();
    },
    openCodeDialog,
    refreshStatus,
  };

  const initialize = () => {
    doc.querySelector('#activate-code')?.addEventListener('click', openCodeDialog);
    refreshStatus();
    if (REQUIRE_CODE_TO_OPEN_STUDIO && !isUnlocked()) openCodeDialog();
  };
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', initialize, { once: true });
  else initialize();
  window.addEventListener('storage', refreshStatus);
})();
