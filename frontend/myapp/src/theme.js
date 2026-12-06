import React, { useEffect, useState } from 'react';

// Світла / темна тема. Вибір зберігається в браузері.
// Світлі кольори задає src/theme-light.css (діє, коли на <html> є клас theme-light).
const KEY = 'codetrainer_theme';

export function getTheme() {
  try {
    return localStorage.getItem(KEY) === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function applyTheme(theme) {
  document.documentElement.classList.toggle('theme-light', theme === 'light');
}

export function setTheme(theme) {
  try { localStorage.setItem(KEY, theme); } catch { /* приватний режим */ }
  applyTheme(theme);
  window.dispatchEvent(new CustomEvent('themechange', { detail: theme }));
}

// Поточна тема для компонентів (наприклад, редактор коду: 'vs' / 'vs-dark')
export function useTheme() {
  const [theme, setThemeState] = useState(getTheme);
  useEffect(() => {
    const onChange = (e) => setThemeState(e.detail);
    // тема змінилася в іншій вкладці
    const onStorage = (e) => {
      if (e.key === KEY || e.key === null) {
        const t = getTheme();
        applyTheme(t);
        setThemeState(t);
      }
    };
    window.addEventListener('themechange', onChange);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('themechange', onChange);
      window.removeEventListener('storage', onStorage);
    };
  }, []);
  return theme;
}

// Кругла кнопка в правому нижньому куті — видно на всіх сторінках
export function ThemeToggle() {
  const theme = useTheme();
  const light = theme === 'light';
  return (
    <button
      type="button"
      onClick={() => setTheme(light ? 'dark' : 'light')}
      title={light ? 'Увімкнути темну тему' : 'Увімкнути світлу тему'}
      aria-label={light ? 'Увімкнути темну тему' : 'Увімкнути світлу тему'}
      className="fixed bottom-4 right-4 z-[100] w-11 h-11 rounded-full flex items-center justify-center text-lg
                 shadow-lg border transition-transform hover:scale-110
                 bg-slate-800 border-slate-600"
    >
      {light ? '🌙' : '☀️'}
    </button>
  );
}
