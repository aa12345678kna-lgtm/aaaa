self.onmessage = ({ data }) => {
  if (data.type !== 'prepare') return;
  const messages = [
    [18, 'فحص مسار الفيديو…'],
    [42, 'تجهيز الإطارات…'],
    [67, 'تحضير الصوت والصورة…'],
    [86, 'إنهاء الحزمة المحلية…'],
  ];
  let index = 0;
  const advance = () => {
    if (index >= messages.length) {
      self.postMessage({ type: 'ready' });
      return;
    }
    const [value, message] = messages[index++];
    self.postMessage({ type: 'progress', value, message });
    setTimeout(advance, 260);
  };
  advance();
};
