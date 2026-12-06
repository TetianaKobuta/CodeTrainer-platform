import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { API_BASE } from '../config';

function Login() {
  const [nickname, setNickname] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false); // Стан для ока
  const navigate = useNavigate();

  const handleSubmit = async (e) => {
    e.preventDefault();
    try {
      const response = await fetch(`${API_BASE}/api/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nickname, password }),
      });

      const data = await response.json();

      // Спочатку перевіряємо, чи успішний відповідь від сервера
      if (response.ok) {
        // Зберігаємо роль та дані в браузер
        localStorage.setItem('token', data.token);
        localStorage.setItem('role', data.role);
        localStorage.setItem('nickname', data.nickname);

        // 🧭 РОЗПОДІЛ РОЛЕЙ ЗГІДНО З APP.JSX:
        if (data.role === 'admin') {
          navigate('/admin');      // ⬅️ Адміна на AdminPanel (/admin)
        } else if (data.role === 'teacher') {
          navigate('/teacher');    // ⬅️ Вчителя на TeacherPanel (/teacher)
        } else if (data.role === 'student') {
          localStorage.setItem('group_name', data.group_name || 'Не визначено');
          navigate('/dashboard');  // ⬅️ Студента на Dashboard (/dashboard)
        } else {
          alert("Невідома роль користувача.");
        }
      } else {
        // Якщо сервер повернув помилку (наприклад, 400 чи 401)
        alert("Помилка: " + (data.detail || "Невірні дані"));
      }
    } catch (err) {
      console.error(err);
      alert("Сервер не відповідає.");
    }
  };

  return (
    <div className="bg-slate-800 p-6 sm:p-8 rounded-3xl shadow-2xl border border-slate-700 w-full max-w-sm">
      <h2 className="text-3xl font-bold text-white text-center mb-8">Вхід</h2>
      <form onSubmit={handleSubmit} className="space-y-6">
        <input 
          type="text" 
          placeholder="Нікнейм" 
          required 
          value={nickname} 
          onChange={(e) => setNickname(e.target.value)} 
          className="w-full px-4 py-3 rounded-xl bg-slate-900 text-white border border-slate-700 placeholder-slate-500 focus:outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/30 transition"
        />
        
        {/* Поле пароля з оком */}
        <div className="relative">
          <input 
            type={showPass ? "text" : "password"} 
            placeholder="Пароль" 
            required 
            value={password} 
            onChange={(e) => setPassword(e.target.value)} 
            className="w-full px-4 py-3 rounded-xl bg-slate-900 text-white border border-slate-700 placeholder-slate-500 focus:outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/30 transition"
          />
          <button 
            type="button" 
            onClick={() => setShowPass(!showPass)}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-xl"
          >
            {showPass ? "👁️" : "🙈"}
          </button>
        </div>

        <button type="submit" className="w-full bg-amber-500 text-slate-900 py-3 rounded-xl font-black uppercase tracking-wider hover:bg-amber-400 shadow-lg shadow-amber-500/20 transition">УВІЙТИ</button>
      </form>
      
      <div className="flex flex-col items-center mt-6 space-y-2 text-sm">
        <Link to="/reset-password" title='Відновити доступ' className="text-amber-400 hover:text-amber-300">
          Забули пароль?
        </Link>
        <div className="text-slate-400">
          Немає акаунту? <Link to="/register" className="text-amber-400 hover:text-amber-300">Створити акаунт</Link>
        </div>
      </div>
    </div>
  );
}

export default Login;