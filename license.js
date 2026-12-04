// وضوح: أكواد التفعيل.
// المعالجة نفسها ما تتغير هنا. هذا الملف بس يقرر: هل يقدر المستخدم يجهّز مقطع الحين؟

// البيع مفتوح. لإيقافه مؤقتاً: SALES_OPEN = false (والتجربة تبقى ممكنة من studio.html?gate=1).
export const SALES_OPEN = true;
export const BUY_URL = 'https://gamenasa.com/%D9%83%D9%88%D8%AF%20%D8%AA%D9%81%D8%B9%D9%8A%D9%84%20%D9%88%D8%B6%D9%88%D8%AD/p176282969';
export const SUPPORT_URL = 'https://wa.me/966509940667?text=%D8%A7%D9%84%D8%B3%D9%84%D8%A7%D9%85%20%D8%B9%D9%84%D9%8A%D9%83%D9%85%D8%8C%20%D8%B9%D9%86%D8%AF%D9%8A%20%D8%A7%D8%B3%D8%AA%D9%81%D8%B3%D8%A7%D8%B1%20%D8%B9%D9%86%20%D9%83%D9%88%D8%AF%20%D8%AA%D9%81%D8%B9%D9%8A%D9%84%20%D9%88%D8%B6%D9%88%D8%AD';

// v11: مقطع واحد مجاني للتجربة، وبعده يحتاج كود. لإلغاء التجربة خلّ الرقم 0.
const FREE_CLIPS = 1;
const RECHECK_MS = 24 * 60 * 60 * 1000;       // v9: نتأكد من الكود مرة باليوم إذا فيه نت
const GRACE_MS = 30 * 24 * 60 * 60 * 1000;    // وبدون نت يبقى شغال 30 يوم
const KEYS = { device: 'wudooh.device', license: 'wudooh.license', trial: 'wudooh.trial' };
const DEVICE_SHAPE = /^[A-Za-z0-9-]{16,64}$/;

const forcedGate = new URLSearchParams(location.search).get('gate') === '1';
// v9: القفل ما ينطفي لو خادم الأكواد ما رد. اللي فعّل قبل يكمل عادي (التفعيل محفوظ على جهازه 30 يوم).
export const gateActive = SALES_OPEN || forcedGate;

const read = key => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key, value) => {
  try { if (value == null) localStorage.removeItem(key); else localStorage.setItem(key, value); } catch {}
};

function deviceId() {
  let id = read(KEYS.device);
  if (!id || !DEVICE_SHAPE.test(id)) {
    id = crypto.randomUUID?.() || Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
    write(KEYS.device, id);
  }
  return id;
}

function storedLicense() {
  try { return JSON.parse(read(KEYS.license) || 'null'); } catch { return null; }
}

export function isLicensed() {
  const license = storedLicense();
  return Boolean(license?.code) && Date.now() - (license.okAt || 0) < GRACE_MS;
}

// التجربة تنحفظ في المتصفح وفي كوكيز من الخادم، عشان ما ترجع لو سفاري مسح بيانات الموقع بعد أسبوع.
const cookieTrial = () => { try { return Number.parseInt((document.cookie.match(/(?:^|;\s*)wdh_trial=(\d+)/) || [])[1] || '0', 10) || 0; } catch { return 0; } };
const trialUsed = () => Math.max(0, Number.parseInt(read(KEYS.trial) || '0', 10) || 0, cookieTrial());

export function trialLeft() {
  return Math.max(0, FREE_CLIPS - trialUsed());
}

export function canPrepare() {
  return !gateActive || isLicensed() || trialLeft() > 0;
}

// تنحسب التجربة بس بعد ما يطلع الملف جاهز. لو فشل التجهيز ما ينقص شي.
export function recordUse() {
  if (!gateActive || isLicensed()) return;
  const used = trialUsed() + 1;
  write(KEYS.trial, String(used));
  try { document.cookie = `wdh_trial=${used}; Path=/; Max-Age=34560000; Secure; SameSite=Lax`; } catch {}
  deviceTraits().then(fp => fetch('/api/license', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'trial', used, fp }), keepalive: true })).catch(() => {});
}

// v19: صفات عامة للجهاز (نوع الجهاز والمتصفح والشاشة واللغة)، تنرسل مشفّرة بس. ما تتغير في التصفح الخفي.
async function deviceTraits() {
  const parts = [navigator.userAgent, `${screen.width}x${screen.height}`, window.devicePixelRatio, navigator.language,
    Intl.DateTimeFormat().resolvedOptions().timeZone, navigator.hardwareConcurrency, navigator.platform].join('|');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(parts));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

// v19: لو نفس الجهاز على نفس الشبكة جرّب قبل (حتى من تصفح خفي)، نعتبر التجربة مستخدمة.
async function checkTrialOnServer() {
  if (!gateActive || isLicensed() || trialLeft() === 0) return false;
  try {
    const response = await fetch('/api/license', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'trial-check', fp: await deviceTraits() }) });
    if (!response.ok) return false;
    const result = await response.json();
    if (result.used) { write(KEYS.trial, String(FREE_CLIPS)); return true; }
  } catch {}
  return false;
}

const pretty = code => {
  const raw = String(code || '').toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/^WDH/, '');
  return raw.length === 16 ? `WDH-${raw.match(/.{4}/g).join('-')}` : String(code || '').trim();
};

async function askServer(action, code) {
  const response = await fetch('/api/license', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(action === 'restore' ? { action, device: deviceId() } : { action, code, device: deviceId() }),
  });
  if (response.status === 429) throw new Error('busy');
  if (response.status >= 500 || response.status === 404) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

// الخادم يرجع الجهاز والكود اللي اعتمدهم، فنحفظهم على الجهاز.
function keep(result, typed) {
  if (DEVICE_SHAPE.test(result.device || '')) write(KEYS.device, result.device);
  write(KEYS.license, JSON.stringify({ code: result.code || pretty(typed), okAt: Date.now() }));
}

const hasSavedActivation = () => { try { return /(?:^|;\s*)wdh_has=1(?:;|$)/.test(document.cookie); } catch { return false; } };

const clipsText = left => left >= 3 ? `عندك ${left} مقاطع مجانية` : left === 2 ? 'باقي لك مقطعين مجانيين'
  : FREE_CLIPS === 1 ? 'عندك مقطع واحد مجاني تجرّب فيه وضوح' : 'باقي لك مقطع مجاني واحد';
const devicesText = n => n === 1 ? 'جهاز واحد' : n === 2 ? 'جهازين' : `${n} أجهزة`;
const LIMIT_TEXT = limit => `هذا الكود شغال الحين على ${devicesText(limit || 2)}، وهذا الحد. الجهاز اللي ما تفتح عليه وضوح 30 يوم ينفك مكانه تلقائي، وإذا غيّرت جوالك راسلنا ونفكه لك.`;

export function mountLicense() {
  const panel = document.querySelector('#license');
  const heading = document.querySelector('#license-title');
  const text = document.querySelector('#license-text');
  const form = document.querySelector('#license-form');
  const field = document.querySelector('#license-code');
  const submit = document.querySelector('#license-submit');
  const message = document.querySelector('#license-msg');
  const buy = document.querySelector('#buy-link');
  const support = document.querySelector('#support-link');
  const note = document.querySelector('#trial-note');
  const noteText = document.querySelector('#trial-text');
  const haveCode = document.querySelector('#have-code');

  buy.parentElement.hidden = !(BUY_URL || SUPPORT_URL);
  if (BUY_URL) { buy.href = BUY_URL; buy.hidden = false; }
  if (SUPPORT_URL) { support.href = SUPPORT_URL; support.hidden = false; }

  const say = (value, tone = '') => { message.textContent = value; message.dataset.tone = tone; };
  // لو فيه تفعيل محفوظ في الكوكيز، نرجعه قبل ما نطلب الكود.
  let restoring = gateActive && !storedLicense() && hasSavedActivation();

  function render(openWhenDone = true) {
    if (!gateActive) { panel.hidden = true; note.hidden = true; return; }
    note.hidden = false;
    if (isLicensed()) {
      panel.hidden = true; haveCode.hidden = true;
      noteText.textContent = 'وضوح مفعّل على هذا الجهاز.';
      return;
    }
    if (restoring) { haveCode.hidden = true; noteText.textContent = 'نرجّع تفعيلك على هذا الجهاز…'; return; }
    const left = trialLeft();
    haveCode.hidden = false;
    noteText.textContent = left > 0 ? `${clipsText(left)}. بعدها تحتاج كود تفعيل. `
      : FREE_CLIPS === 0 ? 'التجهيز يحتاج كود تفعيل. ' : FREE_CLIPS === 1 ? 'خلصت التجربة المجانية. ' : 'خلصت المقاطع المجانية. ';
    if (left === 0 && openWhenDone) open();
  }

  function open() {
    if (!gateActive) return;
    const left = trialLeft();
    heading.textContent = left > 0 || FREE_CLIPS === 0 ? 'فعّل وضوح' : FREE_CLIPS === 1 ? 'خلصت التجربة المجانية' : 'خلصت المقاطع المجانية';
    text.textContent = left > 0 || FREE_CLIPS === 0
      ? 'أدخل كود التفعيل اللي وصلك بعد الشراء. الكود شخصي، ويشتغل على جهازين بنفس الوقت بدون حد للمقاطع.'
      : `جربت وضوح على ${FREE_CLIPS === 1 ? 'مقطع مجاني' : `${FREE_CLIPS} مقاطع`}. عشان تكمل، أدخل كود التفعيل اللي وصلك بعد الشراء. الكود شخصي، ويشتغل على جهازين بنفس الوقت بدون حد للمقاطع.`;
    panel.hidden = false;
  }

  haveCode.addEventListener('click', () => { open(); field.focus(); });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    const code = field.value.trim();
    if (!code) { say('اكتب الكود أول.', 'error'); field.focus(); return; }
    submit.disabled = true; say('نتحقق من الكود…');
    try {
      const result = await askServer('activate', code);
      if (result.ok) {
        keep(result, code);
        field.value = ''; say('');
        restoring = false;
        render();
        noteText.textContent = 'تم التفعيل. وضوح صار شغال على هذا الجهاز بدون حد.';
        document.dispatchEvent(new CustomEvent('wudooh:licensed'));
      } else if (result.reason === 'limit') {
        say(LIMIT_TEXT(result.limit), 'error');
      } else {
        say('الكود هذا غير صحيح. تأكد منه حرف حرف، وجرّب مرة ثانية.', 'error');
      }
    } catch (cause) {
      say(cause?.message === 'busy'
        ? 'محاولات كثيرة ورا بعض. انتظر دقيقة وجرّب مرة ثانية.'
        : 'ما قدرنا نتحقق من الكود الحين. تأكد من الإنترنت وجرّب مرة ثانية.', 'error');
    } finally {
      submit.disabled = false;
    }
  });

  (async () => {
    if (!gateActive) return;
    if (!restoring && await checkTrialOnServer()) render();
    const license = storedLicense();
    // v9: سفاري ممكن يمسح بيانات الموقع إذا ما انفتح أسبوع. نرجّع التفعيل من الكوكيز بدون ما نطلب الكود.
    if (restoring) {
      try {
        const result = await askServer('restore');
        if (result.ok) {
          keep(result);
          restoring = false; render();
          noteText.textContent = 'رجّعنا تفعيلك. وضوح شغال على هذا الجهاز.';
          document.dispatchEvent(new CustomEvent('wudooh:licensed'));
          return;
        }
        if (result.reason === 'limit') { restoring = false; render(); say(LIMIT_TEXT(result.limit), 'error'); return; }
      } catch {}
      restoring = false; render();
      return;
    }
    // نتأكد من الكود المحفوظ بالخلفية مرة باليوم. لو النت مقطوع نتركه يشتغل.
    if (!license?.code || Date.now() - (license.okAt || 0) < RECHECK_MS) return;
    try {
      const result = await askServer('activate', license.code);
      if (result.ok) keep(result, license.code);
      else if (result.reason === 'invalid' || result.reason === 'limit') { write(KEYS.license, null); render(); }
    } catch {}
  })();

  render();
  return { render, open };
}
