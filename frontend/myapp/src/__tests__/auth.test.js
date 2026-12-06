import { getUser, homeFor, logout } from '../auth';

beforeEach(() => localStorage.clear());

describe('getUser', () => {
  test('нікого немає, якщо не увійшли', () => {
    expect(getUser()).toBeNull();
  });

  test('повертає нікнейм і роль', () => {
    localStorage.setItem('nickname', 'anna');
    localStorage.setItem('role', 'student');
    expect(getUser()).toEqual({ nickname: 'anna', role: 'student' });
  });

  test('без ролі користувач вважається невідомим', () => {
    localStorage.setItem('nickname', 'anna');
    expect(getUser()).toBeNull();
  });
});

describe('homeFor', () => {
  test.each([
    ['admin', '/admin'],
    ['teacher', '/courses'],
    ['student', '/courses'],
    ['hacker', '/login'],
    [undefined, '/login'],
  ])('роль %s -> %s', (role, path) => {
    expect(homeFor(role)).toBe(path);
  });
});

describe('logout', () => {
  test('стирає дані входу, але лишає тему', () => {
    localStorage.setItem('nickname', 'anna');
    localStorage.setItem('role', 'student');
    localStorage.setItem('codetrainer_theme', 'light');
    logout();
    expect(getUser()).toBeNull();
    expect(localStorage.getItem('codetrainer_theme')).toBe('light');
  });

  test('працює і без збереженої теми', () => {
    localStorage.setItem('nickname', 'anna');
    logout();
    expect(localStorage.length).toBe(0);
  });
});
