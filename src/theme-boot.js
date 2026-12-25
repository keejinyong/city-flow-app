/* Apply saved appearance before first paint without requiring inline script CSP exceptions. */
try {
  var cfTheme = localStorage.getItem('cityflow_theme');
  var csMeta = document.getElementById('color-scheme-meta');
  if (csMeta) csMeta.setAttribute('content', cfTheme === 'light' || cfTheme === 'dark' ? cfTheme : 'light dark');
  var cfDark = cfTheme === 'dark' || (cfTheme !== 'light' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.setAttribute('data-theme', cfDark ? 'dark' : 'light');
  var tcMeta = document.getElementById('theme-color-meta');
  if (tcMeta) tcMeta.setAttribute('content', cfDark ? '#0E0E0D' : '#F6F4EF');
} catch (_err) {
  // Ignore blocked storage in restricted browser contexts
}
