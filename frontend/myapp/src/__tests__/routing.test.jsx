import { render, screen } from '@testing-library/react';
import App from '../App';

// Сервер підмінений: користувачі підтверджені, курсів і завдань немає
beforeEach(() => {
  localStorage.clear();
  global.fetch = jest.fn((url) => Promise.resolve({
    ok: true,
    status: 200,
    json: () => Promise.resolve(String(url).includes('pending-users')
      ? [{ nickname: 'anna', is_approved: 1, group_name: '7-А' }, { nickname: 'olena', is_approved: 1 }]
      : []),
  }));
});

const login = (nickname, role) => {
  localStorage.setItem('nickname', nickname);
  localStorage.setItem('role', role);
};

const openPage = (path) => {
  window.history.pushState({}, '', path);
  render(<App />);
};

test('гостя з /courses перенаправляє на вхід', async () => {
  openPage('/courses');
  expect(await screen.findByRole('heading', { name: 'Вхід' })).toBeInTheDocument();
  expect(window.location.pathname).toBe('/login');
});

test('учень не може відкрити панель адміністратора', async () => {
  login('anna', 'student');
  openPage('/admin');
  expect(await screen.findByText('Доступні курси')).toBeInTheDocument();
  expect(window.location.pathname).toBe('/courses');
});

test('учень не може відкрити створення курсу', async () => {
  login('anna', 'student');
  openPage('/courses/new');
  await screen.findByText('Доступні курси');
  expect(window.location.pathname).toBe('/courses');
});

test('увійшовши, сторінка входу перенаправляє в кабінет', async () => {
  login('olena', 'teacher');
  openPage('/login');
  await screen.findByText('Навчальні курси');
  expect(window.location.pathname).toBe('/courses');
});

test('вчитель відкриває створення курсу за прямим посиланням', async () => {
  login('olena', 'teacher');
  openPage('/courses/new');
  expect(await screen.findByText('Створення курсу')).toBeInTheDocument();
});

test('адреса /teacher веде на /courses', async () => {
  login('olena', 'teacher');
  openPage('/teacher');
  await screen.findByText('Навчальні курси');
  expect(window.location.pathname).toBe('/courses');
});

test('на кожній сторінці є перемикач теми', async () => {
  openPage('/login');
  expect(await screen.findByRole('button', { name: /тему/ })).toBeInTheDocument();
});
