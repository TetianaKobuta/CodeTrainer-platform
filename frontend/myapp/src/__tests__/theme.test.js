import { render, screen, fireEvent, act } from '@testing-library/react';
import { applyTheme, getTheme, setTheme, ThemeToggle } from '../theme';

beforeEach(() => {
  localStorage.clear();
  document.documentElement.classList.remove('theme-light');
});

test('за замовчуванням темна тема', () => {
  expect(getTheme()).toBe('dark');
});

test('setTheme зберігає вибір і вмикає клас theme-light', () => {
  setTheme('light');
  expect(getTheme()).toBe('light');
  expect(document.documentElement).toHaveClass('theme-light');
  setTheme('dark');
  expect(document.documentElement).not.toHaveClass('theme-light');
});

test('applyTheme лише змінює вигляд, не зберігаючи вибір', () => {
  applyTheme('light');
  expect(document.documentElement).toHaveClass('theme-light');
  expect(localStorage.getItem('codetrainer_theme')).toBeNull();
});

test('невідоме значення вважається темною темою', () => {
  localStorage.setItem('codetrainer_theme', 'purple');
  expect(getTheme()).toBe('dark');
});

test('кнопка перемикає тему туди й назад', () => {
  render(<ThemeToggle />);
  const button = screen.getByRole('button', { name: 'Увімкнути світлу тему' });
  fireEvent.click(button);
  expect(getTheme()).toBe('light');
  expect(screen.getByRole('button', { name: 'Увімкнути темну тему' })).toHaveTextContent('🌙');
  fireEvent.click(screen.getByRole('button', { name: 'Увімкнути темну тему' }));
  expect(getTheme()).toBe('dark');
});

test('кнопка реагує на зміну теми в іншій вкладці', () => {
  render(<ThemeToggle />);
  act(() => {
    localStorage.setItem('codetrainer_theme', 'light');
    window.dispatchEvent(new StorageEvent('storage', { key: 'codetrainer_theme' }));
  });
  expect(screen.getByRole('button', { name: 'Увімкнути темну тему' })).toBeInTheDocument();
  expect(document.documentElement).toHaveClass('theme-light');
});
