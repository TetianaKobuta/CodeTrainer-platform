import React, { useEffect } from 'react';
import { BrowserRouter as Router, Routes, Route, Link, Navigate } from 'react-router-dom';
import { getUser, homeFor, watchOtherTabs } from './auth';
import { ThemeToggle } from './theme';
import './App.css'; 

// Імпорт сторінок
import Login from './pages/Login';
import Register from './pages/Register';
import CoursesPage from './pages/CoursesPage';
import TaskRunPage from './pages/TaskRunPage';
import AdminPanel from './pages/AdminPanel';
// Імпорт компонента скидання пароля
import ResetPassword from './components/ResetPassword';


// Обгортка для маленьких сторінок, які МАЮТЬ бути строго по центру екрана (Вхід, Реєстрація, Головна)
function CenteredLayout({ children }) {
  return (
    <div className="w-full min-h-screen flex items-center justify-center p-4">
      {children}
    </div>
  );
}

// Пускає на сторінку лише користувачів з дозволеними ролями.
// Не увійшов -> на сторінку входу; інша роль -> на свою головну сторінку.
function ProtectedRoute({ roles, children }) {
  const user = getUser();
  if (!user) return <Navigate to="/login" replace />;
  if (!roles.includes(user.role)) return <Navigate to={homeFor(user.role)} replace />;
  return children;
}

// Сторінки входу й реєстрації: якщо вже увійшли — одразу на свою сторінку,
// щоб у тому самому браузері не можна було зайти ще в один акаунт.
function GuestRoute({ children }) {
  const user = getUser();
  if (user) return <Navigate to={homeFor(user.role)} replace />;
  return children;
}

function Home() {
  return (
    <div className="p-6 sm:p-8 text-center bg-slate-800 rounded-3xl shadow-2xl border border-slate-700 max-w-2xl w-full">
      <h1 className="text-3xl sm:text-4xl font-black text-white mb-6">Code<span className="text-amber-500">Trainer</span></h1>
      <p className="text-lg text-slate-300 mb-8">Оберіть вашу роль або дію для продовження.</p>
      
      <div className="flex flex-wrap justify-center gap-4">
        <Link to="/login" className="bg-amber-500 text-slate-900 font-bold py-2 px-6 rounded-xl hover:bg-amber-400 transition">
          Вхід
        </Link>
        <Link to="/register" className="bg-emerald-600 text-white py-2 px-6 rounded-lg hover:bg-emerald-700 transition">
          Реєстрація
        </Link>
      </div>
    </div>
  );
}

function App() {
  // вхід/вихід в іншій вкладці -> оновлюємо цю
  useEffect(() => watchOtherTabs(), []);

  return (
    <Router>
      <div className="App min-h-screen bg-slate-900 text-white">
        <ThemeToggle />
        <Routes>
          {/* Маленькі сторінки загортаємо в CenteredLayout */}
          <Route path="/" element={<GuestRoute><CenteredLayout><Home /></CenteredLayout></GuestRoute>} />
          <Route path="/login" element={<GuestRoute><CenteredLayout><Login /></CenteredLayout></GuestRoute>} />
          <Route path="/register" element={<GuestRoute><CenteredLayout><Register /></CenteredLayout></GuestRoute>} />
          <Route path="/reset-password" element={<CenteredLayout><ResetPassword /></CenteredLayout>} />
          
          {/* Курси: вчитель бачить керування курсами, учень — свої курси */}
          <Route path="/courses" element={<ProtectedRoute roles={['student', 'teacher', 'admin']}><CoursesPage /></ProtectedRoute>} />
          <Route path="/courses/:courseId" element={<ProtectedRoute roles={['student', 'teacher', 'admin']}><CoursesPage /></ProtectedRoute>} />
          {/* Екрани вчителя — кожен має свою адресу */}
          <Route path="/courses/new" element={<ProtectedRoute roles={['teacher', 'admin']}><CoursesPage view="new_course" /></ProtectedRoute>} />
          <Route path="/courses/:courseId/edit" element={<ProtectedRoute roles={['teacher', 'admin']}><CoursesPage view="edit_course" /></ProtectedRoute>} />
          <Route path="/courses/:courseId/tasks/new" element={<ProtectedRoute roles={['teacher', 'admin']}><CoursesPage view="new_task" /></ProtectedRoute>} />
          <Route path="/tasks/:taskId/edit" element={<ProtectedRoute roles={['teacher', 'admin']}><CoursesPage view="edit_task" /></ProtectedRoute>} />
          {/* Виконання завдання учнем */}
          <Route path="/tasks/:taskId/run" element={<ProtectedRoute roles={['student', 'admin']}><TaskRunPage /></ProtectedRoute>} />

          {/* Старі адреси ведуть на нові */}
          <Route path="/dashboard" element={<Navigate to="/courses" replace />} />
          <Route path="/teacher" element={<Navigate to="/courses" replace />} />
          <Route path="/solve" element={<Navigate to="/courses" replace />} />
          
          {/* 🌟 НОВИЙ МАРШРУТ ДЛЯ АДМІНІСТРАТОРА */}
          <Route path="/admin" element={<ProtectedRoute roles={['admin']}><AdminPanel /></ProtectedRoute>} />
          
          <Route path="*" element={
            <CenteredLayout>
              <h1 className="text-white text-3xl sm:text-4xl font-black text-center">404 - Сторінку не знайдено</h1>
            </CenteredLayout>
          } />
        </Routes>
      </div>
    </Router>
  );
}

// Перехоплювач помилок
window.addEventListener('error', e => {
  if (e.message.includes('ResizeObserver') || e.message.includes('toUpperCase')) {
    e.stopImmediatePropagation();
    e.stopPropagation();
  }
});

export default App;