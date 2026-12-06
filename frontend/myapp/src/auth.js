// Робота з поточним користувачем.
// Дані входу зберігаються в localStorage, який спільний для всіх вкладок браузера,
// тому в одному браузері одночасно може бути відкритий лише ОДИН акаунт.

const AUTH_KEYS = ['nickname', 'role'];

export function getUser() {
  const nickname = localStorage.getItem('nickname');
  const role = localStorage.getItem('role');
  return nickname && role ? { nickname, role } : null;
}

// Головна сторінка для кожної ролі
export function homeFor(role) {
  if (role === 'admin') return '/admin';
  if (role === 'teacher' || role === 'student') return '/courses';
  return '/login';
}

export const ROLE_NAMES = {
  admin: 'адміністратор',
  teacher: 'вчитель',
  student: 'учень',
};

// Вихід: стираємо дані входу, але лишаємо вибрану тему оформлення
export function logout() {
  const theme = localStorage.getItem('codetrainer_theme');
  localStorage.clear();
  if (theme) localStorage.setItem('codetrainer_theme', theme);
}

// Якщо в іншій вкладці увійшли в інший акаунт або вийшли,
// перезавантажуємо цю вкладку, щоб вона не діяла від імені "чужого" користувача.
export function watchOtherTabs() {
  const handler = (e) => {
    if (e.key === null || AUTH_KEYS.includes(e.key)) {
      window.location.reload();
    }
  };
  window.addEventListener('storage', handler);
  return () => window.removeEventListener('storage', handler);
}
