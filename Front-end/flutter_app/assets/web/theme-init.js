(() => {
  const notifyNativeTheme = (theme) => {
    const message = `educontrol-theme:${theme}`;
    if (window.EduControlTheme) window.EduControlTheme.postMessage(message);
    else window.chrome?.webview?.postMessage(message);
  };

  let theme = 'dark';
  try {
    if (localStorage.getItem('admin-theme') === 'light') theme = 'light';
  } catch { /* Storage may be unavailable in private browsing. */ }
  const root = document.documentElement;
  root.setAttribute('data-theme', theme);
  root.style.colorScheme = theme;
  document.querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', theme === 'dark' ? '#11161f' : '#d5dce2');
  window.notifyEduControlTheme = notifyNativeTheme;
  notifyNativeTheme(theme);
})();
