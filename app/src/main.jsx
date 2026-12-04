import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowLeft, ArrowUpRight, Check, ChevronDown, Clapperboard, Download, FileVideo2, Info, Menu, ShieldCheck, Upload, X } from 'lucide-react';
import { FFmpeg } from '@ffmpeg/ffmpeg';
import { toBlobURL } from '@ffmpeg/util';
import coreJs from '@ffmpeg/core?url';
import coreWasm from '@ffmpeg/core/wasm?url';
import './style.css';

const formatSize = (n) => { if (!n) return '—'; const u = ['بايت', 'KB', 'MB', 'GB']; let i = 0, v = n; while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; } return `${v.toFixed(i ? 1 : 0)} ${u[i]}`; };
const formatDuration = (n) => Number.isFinite(n) ? `${Math.floor(n / 60)}:${String(Math.floor(n % 60)).padStart(2, '0')}` : '—';
const MAX_BYTES = 350 * 1024 * 1024;

function App() {
  const [page, setPage] = useState('home');
  const [menuOpen, setMenuOpen] = useState(false);
  const [file, setFile] = useState(null);
  const [metadata, setMetadata] = useState(null);
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState('');
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');
  const [output, setOutput] = useState(null);
  const [engineReady, setEngineReady] = useState(false);
  const inputRef = useRef(null), videoRef = useRef(null), ffmpegRef = useRef(null), inputUrl = useRef(null), outputUrl = useRef(null);
  const go = (p) => { setPage(p); setMenuOpen(false); window.scrollTo({ top: 0, behavior: 'smooth' }); };
  useEffect(() => () => { if (inputUrl.current) URL.revokeObjectURL(inputUrl.current); if (outputUrl.current) URL.revokeObjectURL(outputUrl.current); }, []);
  useEffect(() => {
    if (!file || !videoRef.current) return;
    const url = URL.createObjectURL(file);
    inputUrl.current = url;
    videoRef.current.src = url;
    videoRef.current.onloadedmetadata = () => setMetadata({ width: videoRef.current.videoWidth, height: videoRef.current.videoHeight, duration: videoRef.current.duration });
    videoRef.current.onerror = () => setError('تعذّرت معاينة الملف في المتصفح. تأكد أنه فيديو أصلي بصيغة MOV أو MP4.');
    return () => { if (inputUrl.current === url) inputUrl.current = null; URL.revokeObjectURL(url); };
  }, [file]);
  function chooseFile(f) {
    setError(''); setOutput(null); setMetadata(null);
    if (!f) return;
    const ext = f.name.split('.').pop()?.toLowerCase();
    if (!['mov', 'mp4'].includes(ext)) { setFile(null); setError('اختر ملف MOV أو MP4 أصليًا من كاميرا الجوال.'); return; }
    if (f.size > MAX_BYTES) { setFile(null); setError('حجم الملف أكبر من 350 ميجابايت. جرّب مقطعًا أقصر أو نسخة أصغر.'); return; }
    if (outputUrl.current) { URL.revokeObjectURL(outputUrl.current); outputUrl.current = null; }
    setFile(f);
  }
  async function getEngine() {
    if (ffmpegRef.current) return ffmpegRef.current;
    const engine = new FFmpeg();
    engine.on('progress', ({ progress: p }) => setProgress(Math.max(0, Math.min(99, Math.round((p || 0) * 100)))));
    engine.on('log', ({ message }) => { if (/Output #0|muxing overhead|frame=/.test(message)) setStage('ترتيب الملف الجاهز…'); });
    setStage('تحميل محرك المعالجة المفتوح المصدر لأول مرة…');
    await engine.load({ coreURL: await toBlobURL(coreJs, 'text/javascript'), wasmURL: await toBlobURL(coreWasm, 'application/wasm') });
    ffmpegRef.current = engine;
    setEngineReady(true);
    return engine;
  }
  async function prepare() {
    if (!file || busy) return;
    setBusy(true); setError(''); setOutput(null); setProgress(0);
    const engine = await getEngine().catch((e) => { throw e; }).catch((e) => e);
    if (engine instanceof Error) { setError(`لم يكتمل تحميل المحرك: ${String(engine.message || engine).slice(0, 160)}. تحقق من الاتصال ثم أعد المحاولة.`); setBusy(false); setStage(''); return; }
    const ext = file.name.split('.').pop().toLowerCase();
    const inName = `camera-source-${Date.now()}.${ext}`;
    const outName = `mahyar-ready-${Date.now()}.mp4`;
    try {
      setStage('قراءة الملف الأصلي محليًا…');
      await engine.writeFile(inName, new Uint8Array(await file.arrayBuffer()));
      setStage('فحص المسارات وتوافق الحاوية…');
      setStage('نسخ الصورة والصوت دون إعادة ضغط…');
      await engine.exec(['-i', inName, '-map', '0:v:0', '-map', '0:a:0?', '-c', 'copy', '-map_metadata', '0', '-movflags', '+faststart', outName]);
      setStage('إعداد الملف للحفظ…');
      const bytes = await engine.readFile(outName);
      const blob = new Blob([bytes], { type: 'video/mp4' });
      if (outputUrl.current) URL.revokeObjectURL(outputUrl.current);
      outputUrl.current = URL.createObjectURL(blob);
      setOutput({ url: outputUrl.current, size: blob.size, name: outName });
      setProgress(100); setStage('تم تجهيز الملف.');
    } catch (e) {
      const msg = String(e?.message || e);
      setError(/memory|allocate|Array buffer/i.test(msg) ? 'قد تكون ذاكرة المتصفح غير كافية لهذا المقطع. أغلق التبويبات الأخرى وجرّب مقطعًا أقصر.' : `تعذّر تجهيز هذا الفيديو من دون ضغط: ${msg.slice(0, 180)}. جرّب ملف كاميرا أصليًا بصيغة MOV أو MP4 وترميز H.264 أو HEVC مع صوت AAC.`);
      setStage('');
    } finally {
      try { await engine.deleteFile(inName); } catch {}
      try { await engine.deleteFile(outName); } catch {}
      setBusy(false);
    }
  }
  function saveFile() {
    if (!output) return;
    const a = document.createElement('a'); a.href = output.url; a.download = `${file?.name.replace(/\.[^.]+$/, '') || 'video'}-mahyar-ready.mp4`; a.click();
  }
  const Brand = () => <a className="brand" href="#home" onClick={(e) => { e.preventDefault(); go('home'); }} aria-label="مِهيار، الصفحة الرئيسية"><span className="brand-symbol">م</span><span className="brand-name">مِهيار<small>استوديو محلي</small></span></a>;
  const Header = () => <header className="topbar"><Brand /><button className="menu-toggle" onClick={() => setMenuOpen(!menuOpen)} aria-label="القائمة">{menuOpen ? <X size={19} /> : <Menu size={19} />}</button><nav className={menuOpen ? 'nav open' : 'nav'}><button onClick={() => go('studio')} className={page === 'studio' ? 'nav-link active' : 'nav-link'}>الاستوديو</button><button onClick={() => go('guide')} className={page === 'guide' ? 'nav-link active' : 'nav-link'}>الدليل</button></nav></header>;
  const Footer = () => <footer className="footer"><div className="footer-links"><button onClick={() => go('home')}>الرئيسية</button><button onClick={() => go('studio')}>الاستوديو</button><button onClick={() => go('guide')}>الدليل</button><button onClick={() => go('notice')}>الخصوصية والتراخيص</button></div><p>مِهيار أداة مستقلة، ولا علاقة لها بشركة TikTok.</p><small>© {new Date().getFullYear()} مِهيار · FFmpeg WebAssembly</small></footer>;
  function Home() {
    return <div className="home-page">
      <section className="home-hero"><span className="hero-corner corner-a" /><span className="hero-corner corner-b" /><span className="hero-corner corner-c" /><span className="hero-corner corner-d" /><span className="mini-label">معالجة محلية · مجانية</span><h1>الملف الأصلي،<br />جاهز للرفع</h1><p>جهّز فيديو الكاميرا للرفع من جوالك، بدون إعادة ضغط أو تصغير للدقة. المعالجة داخل المتصفح، والفيديو ما يطلع من جهازك.</p><div className="hero-buttons"><button className="btn primary" onClick={() => go('studio')}>جرّب مقطع مجانًا <ArrowUpRight size={15} /></button><button className="btn secondary" onClick={() => go('guide')}>اقرأ الدليل</button></div><div className="hero-proof"><ShieldCheck size={14} /> بلا حساب · بلا اشتراك · بلا حد استخدام</div></section>
      <section className="content-section how-section"><div className="section-head"><span className="section-kicker">من الجوال، بدون كمبيوتر</span><h2>كيف يشتغل</h2><p>ثلاث خطوات من اختيار الفيديو إلى رفعه.</p></div><div className="step-list"><article><span className="step-number">١</span><div><h3>اختر الفيديو الأصلي</h3><p>من تطبيق «الملفات». إذا كان المقطع في الصور، شاركه ثم احفظه في الملفات. النسخ المرسلة عبر واتساب أو المحفوظة من TikTok قد تكون مضغوطة مسبقًا.</p></div></article><article><span className="step-number">٢</span><div><h3>جهّزه في الاستوديو</h3><p>يفحص محرك FFmpeg الفيديو ثم ينسخ مسارات الصورة والصوت إلى MP4 دون إعادة ترميزها أو ضغطها.</p></div></article><article><span className="step-number">٣</span><div><h3>ارفعه من المتصفح</h3><p>احفظ الملف على جهازك ثم اختره في TikTok Studio من Safari أو Chrome بوضع سطح المكتب.</p></div></article></div></section>
      <section className="content-section upload-steps" id="upload-steps"><div className="section-head"><span className="section-kicker">من الحفظ إلى النشر</span><h2>طريقة الرفع الصحيحة من الجوال</h2><p>ارفع الملف المحفوظ من المتصفح، وليس من مكتبة الصور.</p></div><div className="compact-steps">{[['احفظ الملف في «الملفات»', 'على iPhone احفظه في تطبيق «الملفات» داخل «التنزيلات». وعلى Android راجعه في مجلد Downloads.'], ['افتح TikTok Studio', 'من Safari أو Chrome افتح TikTok Studio وسجّل الدخول إلى حسابك.'], ['فعّل وضع سطح المكتب', 'في Safari اضغط aA ثم «طلب موقع ويب سطح المكتب». وفي Chrome افتح القائمة واختر «موقع سطح المكتب».'], ['اختر الملف من التنزيلات', 'اضغط «اختيار فيديو» ثم «تصفح» واختر ملف MP4 الذي جهزته. لا تختره من مكتبة الصور.'], ['انتظر اكتمال الرفع', 'اترك الشاشة مفتوحة حتى يصل الرفع إلى 100٪. اختر الجمهور المناسب ولا تضف مؤثرات أو صوتًا جديدًا أثناء اختبار الجودة.'], ['انشر وتحقق', 'قد يحتاج TikTok دقائق لمعالجة المقطع بعد النشر. لا يمكن لأداة التجهيز التحكم في جودة العرض داخل المنصة.']].map(([h, p], i) => <article key={h}><span>{String(i + 1).padStart(2, '0')}</span><div><h3>{h}</h3><p>{p}</p></div></article>)}</div><a className="text-link" href="https://www.tiktok.com/tiktokstudio/upload" target="_blank" rel="noreferrer">فتح TikTok Studio <ArrowUpRight size={14} /></a></section>
      <section className="content-section capability-section"><div className="section-head"><span className="section-kicker">بوضوح ومن البداية</span><h2>وش يسوي مِهيار بالضبط؟</h2><p>ما نعدّل محتوى الفيديو؛ نرتب ملفه فقط.</p></div><div className="capability-grid"><article><h3><Check size={15} /> يسوي</h3><ul><li>ينسخ مسارات الصورة والصوت كما هي دون إعادة ضغط.</li><li>يحافظ على دقة وإطارات المصدر متى دعمها الملف والجهاز.</li><li>يعيد تغليف المسارات المتوافقة داخل MP4.</li><li>يعالج الفيديو محليًا ولا يرفعه إلى خادم.</li></ul></article><article><h3><X size={15} /> ما يسوي</h3><ul><li>ما يرفع دقة فيديو أقل ولا يضيف تفاصيل جديدة.</li><li>ما يحسن التصوير الضعيف أو المهزوز.</li><li>ما يضمن الجودة التي يعرضها TikTok بعد رفعه.</li><li>ما يعيد ترميز الصيغ غير المتوافقة؛ يظهر لك سبب الفشل بدل تغييرها خفية.</li></ul></article></div><div className="free-card"><div><strong>مجاني بالكامل</strong><p>ابدأ مباشرة، بلا حساب أو كود تفعيل أو اشتراك.</p></div><button className="btn primary" onClick={() => go('studio')}>جهّز مقطعك <ArrowLeft size={15} /></button></div></section>
      <section className="content-section help-short"><div className="section-head"><span className="section-kicker">المساعدة</span><h2>تحتاج مساعدة؟</h2><p>الدليل يشرح الخطوات ويعرض حلول المشاكل المعروفة.</p></div><div className="help-links"><button onClick={() => go('guide')}>اختيار الملف الأصلي <ArrowUpRight size={14} /></button><button onClick={() => go('guide')}>حفظ الملف الجاهز <ArrowUpRight size={14} /></button><button onClick={() => go('guide')}>طريقة الرفع الصحيحة <ArrowUpRight size={14} /></button><button onClick={() => go('guide')}>أسئلة وحلول <ArrowUpRight size={14} /></button></div></section>
    </div>;
  }
  function Studio() {
    return <section className="studio-page"><div className="studio-heading"><span className="section-kicker">اختيار · تجهيز · حفظ</span><h1>جهّز مقطعك للرفع</h1><p>اختر فيديو الكاميرا الأصلي، ونجهّزه على جهازك بدون ضغط.</p></div><div className="studio-card"><div className="studio-tabs"><span className="current">اختيار</span><span className={busy ? 'current' : ''}>تجهيز</span><span className={output ? 'current' : ''}>حفظ</span></div><p className="studio-hint">على الآيفون اختر الفيديو من «الملفات». إذا كان في الصور، شاركه ثم اختر «حفظ في الملفات». <button onClick={() => go('guide')}>الشرح بالدليل</button></p>{!file ? <label className="dropzone" htmlFor="video-file"><Upload size={22} /><strong>اختر الفيديو الأصلي</strong><span>من الكاميرا، مو نسخة واتساب أو TikTok</span><input id="video-file" ref={inputRef} type="file" accept="video/mp4,video/quicktime,.mp4,.mov" onChange={(e) => chooseFile(e.target.files?.[0])} /></label> : <div className="selected-file"><video ref={videoRef} controls playsInline /><div className="file-info"><div><strong>{file.name}</strong><small>{formatSize(file.size)}{metadata ? ` · ${metadata.width} × ${metadata.height} · ${formatDuration(metadata.duration)}` : ''}</small></div><button onClick={() => { setFile(null); setMetadata(null); setOutput(null); setError(''); }} aria-label="إزالة الملف"><X size={17} /></button></div></div>}{error && <div className="error-note"><Info size={15} />{error}</div>}<button className="btn prepare-button" onClick={prepare} disabled={!file || busy || !!output}>{busy ? <><span className="spinner" /> {stage || 'جارٍ التجهيز…'}</> : output ? <><Check size={16} /> تم تجهيز الملف</> : 'جهّز الملف'}</button>{busy && <div className="progress-area"><div className="progress-top"><span>{stage}</span><b>{progress}%</b></div><div className="progress-track"><i style={{ width: `${progress}%` }} /></div></div>}{output && <div className="ready-box"><h2><Check size={17} /> ملفك جاهز للحفظ</h2><p>نسخنا مسارات الصورة والصوت كما هي دون إعادة ضغط. الناتج {formatSize(output.size)}.</p><video src={output.url} controls playsInline /><button className="btn primary save-button" onClick={saveFile}><Download size={16} /> احفظ الملف</button><button className="reset-button" onClick={() => { setFile(null); setMetadata(null); setOutput(null); setError(''); if (outputUrl.current) { URL.revokeObjectURL(outputUrl.current); outputUrl.current = null; } }}>جهّز مقطعًا آخر</button></div>}<details className="compatibility"><summary>أي فيديو يناسب؟ <ChevronDown size={16} /></summary><ul><li>ملف MOV أو MP4 أصلي من كاميرا الجوال.</li><li>ترميز فيديو H.264 أو HEVC (H.265) داخل MP4.</li><li>المسار الصوتي AAC هو الأنسب للحفظ داخل MP4.</li><li>حتى 4K و60 إطارًا إذا كان هذا في الملف الأصلي.</li><li>حجم الملف أقل من 350 ميجابايت.</li></ul></details></div><p className="privacy-note"><ShieldCheck size={14} /> المعالجة كلها داخل متصفحك، والفيديو ما يُرسل لأي خادم.</p><p className="studio-caveat">قد لا يقبل MP4 كل ترميزات MOV. تيك توك يعالج المقطع بعد الرفع، لذلك لا يمكن ضمان جودة العرض على المنصة.</p></section>;
  }
  function Guide() {
    const faq = [['الاستوديو يقول إن الترميز غير مدعوم', 'قد يكون الملف نسخة مرسلة عبر تطبيق أو فيديو معدّل. جرّب الملف الأصلي من الكاميرا. الأداة تنسخ المسارات ولا تعيد ترميزها.'], ['الصفحة قفلت أو علقت أثناء التجهيز', 'قد تكون ذاكرة المتصفح غير كافية. أغلق التبويبات الأخرى وجرّب مقطعًا أقصر من 350 ميجابايت، وأبقِ الصفحة مفتوحة أثناء العمل.'], ['يطول تحميل المحرك', 'في أول استخدام يُنزّل المتصفح ملفات FFmpeg WebAssembly، وحجمها كبير نسبيًا. استخدم Wi‑Fi وافتح الرابط مباشرة في Safari أو Chrome.'], ['ما لقيت الملف الجاهز في الصور', 'يُحفظ الملف في تطبيق «الملفات» على iPhone أو مجلد التنزيلات على Android. في TikTok Studio اختر «تصفح» من التنزيلات.'], ['تيك توك ما عرض المقطع بجودة عالية', 'تحقق أنك رفعت الملف الجاهز نفسه. TikTok يعالج كل فيديو بعد الرفع، ومِهيار لا يتحكم في المعالجة أو جودة العرض داخل المنصة.'], ['هل ينرفع الفيديو لكم؟', 'لا. الفيديو يُقرأ ويُجهز محليًا. الاتصال بالإنترنت يُستخدم لتحميل الموقع وملفات المحرك، وليس لنقل المقطع.'], ['هل يعمل على الكمبيوتر؟', 'نعم، جرّبه في Chrome أو Safari أو Edge حديث. اختر الملف الأصلي من جهازك واترك صفحة الاستوديو مفتوحة.']];
    return <section className="guide-page"><div className="guide-heading"><span className="section-kicker">خطوة بخطوة</span><h1>دليل مِهيار</h1><p>من اختيار الملف الأصلي إلى نشره من الجوال.</p></div><section id="before"><h2>قبل ما تبدأ</h2><ul className="guide-list"><li>استخدم ملف MOV أو MP4 الأصلي من كاميرا الجوال. النسخ المرسلة عبر واتساب أو المحفوظة من TikTok قد تكون مضغوطة مسبقًا.</li><li>استخدم Safari أو Chrome حديثًا واتصالًا ثابتًا. ملفات محرك FFmpeg تُنزّل أول مرة؛ الفيديو نفسه لا يُرفع.</li><li>جرّب مقطعًا قصيرًا وتأكد من توفر مساحة كافية. الحد الأقصى هنا 350 ميجابايت.</li></ul></section><section id="pick"><h2>١. اختيار الملف الأصلي</h2><h3>على iPhone</h3><ol><li>افتح الفيديو في تطبيق الصور واضغط مشاركة.</li><li>اختر «حفظ في الملفات»، وحدد مجلدًا مثل «على iPhone» أو «التنزيلات».</li><li>في الاستوديو اضغط «اختر الفيديو الأصلي» ثم تصفّح إلى المجلد.</li></ol><h3>على Android</h3><ol><li>اختر الملف من «الملفات» أو مجلد DCIM/Camera.</li><li>تجنب نسخ WhatsApp وTikTok والملفات التي سبق ضغطها أو تعديلها.</li></ol></section><section id="prepare"><h2>٢. التجهيز في الاستوديو</h2><ol><li>بعد الاختيار يظهر اسم الملف وحجمه ومعلومات الصورة.</li><li>اضغط «جهّز الملف» واترك الصفحة مفتوحة والشاشة تعمل.</li><li>يُنسخ الفيديو والصوت كما هما إلى MP4 دون ترميز جديد. يتوقف التجهيز إذا كان أحد المسارات غير مناسب لحاوية MP4.</li></ol></section><section id="save"><h2>٣. حفظ الملف الجاهز</h2><p>اضغط «احفظ الملف». على iPhone اختر تنزيل وسيظهر في تطبيق «الملفات» داخل «التنزيلات». على Android ستجده في «التنزيلات». احتفظ بالمقطع الأصلي، وافتح الناتج للتأكد منه قبل الرفع.</p></section><section id="upload"><h2>٤. الرفع من المتصفح</h2><ol><li>افتح TikTok Studio في Safari أو Chrome وسجّل الدخول هناك، لا داخل هذا الموقع.</li><li>فعّل وضع سطح المكتب: من aA في Safari، أو قائمة Chrome ثم «موقع سطح المكتب».</li><li>اختر «اختيار فيديو» ثم «تصفح» وحدد الملف الجاهز من التنزيلات.</li><li>انتظر اكتمال الرفع. تجنب إضافة صوت أو مؤثرات أو قص إذا كنت تريد اختبار الملف كما هو.</li></ol><a className="text-link" href="https://www.tiktok.com/tiktokstudio/upload" target="_blank" rel="noreferrer">فتح TikTok Studio <ArrowUpRight size={14} /></a></section><section id="faq"><h2>أسئلة وحلول</h2><div className="faq-list">{faq.map(([q, a]) => <details key={q}><summary>{q}<ChevronDown size={16} /></summary><p>{a}</p></details>)}</div></section></section>;
  }
  function Notice() { return <section className="guide-page"><div className="guide-heading"><span className="section-kicker">معلومات واضحة</span><h1>الخصوصية والتراخيص</h1></div><section><h2>الخصوصية</h2><ul className="guide-list"><li>ملف الفيديو يُقرأ ويُجهز محليًا داخل متصفحك ولا يُرسل إلى خادم الموقع.</li><li>لا يوجد تسجيل دخول أو حساب أو كود تفعيل أو اشتراك أو بوابة دفع.</li><li>تحتاج إلى الإنترنت لتحميل الموقع ومحرك FFmpeg WebAssembly عند أول استخدام.</li><li>عند تنزيل الناتج أو رفعه بنفسك إلى خدمة أخرى، تنتقل النسخة إلى المكان الذي تختاره.</li></ul></section><section><h2>التراخيص</h2><p>يستخدم الاستوديو حزم FFmpeg WebAssembly المنشورة عبر npm، ومنها @ffmpeg/core بترخيص GPL-2.0-or-later. راجع ملف الترخيص المرفق في المستودع قبل إعادة توزيع الموقع.</p><p><a className="text-link" href={`${import.meta.env.BASE_URL}licenses/GPL-2.0.txt`} target="_blank" rel="noreferrer">قراءة ترخيص GPL-2.0 <ArrowUpRight size={14} /></a></p><p>مِهيار أداة مستقلة ولا علاقة لها بشركة TikTok.</p></section></section>; }
  return <><Header /><main>{page === 'home' ? <Home /> : page === 'studio' ? <Studio /> : page === 'guide' ? <Guide /> : <Notice />}</main><Footer /></>;
}
createRoot(document.getElementById('root')).render(<App />);
