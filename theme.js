// Light or dark theme, shared by every page. With no saved choice, the page
// follows the system setting. The choice is remembered in this browser only.
const THEME_KEY = 'snehro.theme';

function isDark() {
  const theme = document.documentElement.dataset.theme;
  return theme === 'dark' || (theme !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
}

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  const dark = isDark();
  const icon = document.getElementById('theme-icon');
  const button = document.getElementById('theme');
  if (icon) icon.setAttribute('href', dark ? '#i-sun' : '#i-moon');
  if (button) button.setAttribute('aria-pressed', String(dark));
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0a0b10' : '#f4f5f9');
}

export function setupTheme() {
  applyTheme(document.documentElement.dataset.theme || 'system');
  document.getElementById('theme')?.addEventListener('click', () => {
    const next = isDark() ? 'light' : 'dark';
    try { localStorage.setItem(THEME_KEY, next); } catch { /* the choice lasts only this page */ }
    applyTheme(next);
  });
}
