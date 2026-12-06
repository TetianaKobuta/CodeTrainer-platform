import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { API_BASE } from '../config';

function Register() {
  const [nickname, setNickname] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [role, setRole] = useState('student'); // 'student' або 'teacher'
  
  // Стан для показу паролів
  const [showPass, setShowPass] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const navigate = useNavigate();

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (password !== confirmPassword) {
      alert('Паролі не співпадають!');
      return;
    }

    try {
      const response = await fetch(`${API_BASE}/api/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ 
          nickname: nickname, 
          email: email,
          password: password,
          role: role 
        })
      });

      if (response.ok) {
        alert("Реєстрація успішна! Очікуйте підтвердження адміном.");
        navigate('/login');
      } else {
        const data = await response.json();
        alert("Помилка: " + data.detail);
      }
    } catch (err) {
      alert("Сервер не доступний.");
    }
  };

  return (
    <div className="bg-slate-800 p-6 sm:p-8 rounded-3xl shadow-2xl border border-slate-700 w-full max-w-sm text-left">
      <h2 className="text-3xl font-bold text-white text-center mb-6">Реєстрація</h2>
      
      {/* Вибір ролі: Тільки Учень та Вчитель */}
      <div className="flex gap-3 mb-6 text-center">
        <button 
          type="button"
          onClick={() => setRole('student')}
          className={`w-1/2 py-2.5 px-2 rounded-xl text-xs font-bold transition uppercase tracking-wider ${
            role === 'student' ? 'bg-sky-600 text-white shadow-lg shadow-sky-600/20' : 'bg-slate-700 text-slate-400 hover:bg-slate-600'
          }`}
        >
          Учень
        </button>
        <button 
          type="button"
          onClick={() => setRole('teacher')}
          className={`w-1/2 py-2.5 px-2 rounded-xl text-xs font-bold transition uppercase tracking-wider ${
            role === 'teacher' ? 'bg-amber-600 text-white shadow-lg shadow-amber-600/20' : 'bg-slate-700 text-slate-400 hover:bg-slate-600'
          }`}
        >
          Вчитель
        </button>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        <input 
          type="text" 
          placeholder="Нікнейм" 
          required 
          value={nickname} 
          onChange={(e)=>setNickname(e.target.value)} 
          className="w-full px-4 py-3 rounded-xl bg-slate-900 text-white border border-slate-700 placeholder-slate-500 focus:outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/30 transition"
        />
        <input 
          type="email" 
          placeholder="Email" 
          required 
          value={email} 
          onChange={(e)=>setEmail(e.target.value)} 
          className="w-full px-4 py-3 rounded-xl bg-slate-900 text-white border border-slate-700 placeholder-slate-500 focus:outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/30 transition"
        />
        
        {/* Пароль з оком */}
        <div className="relative">
          <input 
            type={showPass ? "text" : "password"} 
            placeholder="Пароль" 
            required 
            value={password} 
            onChange={(e)=>setPassword(e.target.value)} 
            className="w-full px-4 py-3 rounded-xl bg-slate-900 text-white border border-slate-700 placeholder-slate-500 focus:outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/30 transition"
          />
          <button 
            type="button" 
            onClick={() => setShowPass(!showPass)}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-xl focus:outline-none"
          >
            {showPass ? "👁️" : "🙈"}
          </button>
        </div>

        {/* Підтвердження з оком */}
        <div className="relative">
          <input 
            type={showConfirm ? "text" : "password"} 
            placeholder="Підтвердіть пароль" 
            required 
            value={confirmPassword} 
            onChange={(e)=>setConfirmPassword(e.target.value)} 
            className="w-full px-4 py-3 rounded-xl bg-slate-900 text-white border border-slate-700 placeholder-slate-500 focus:outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/30 transition"
          />
          <button 
            type="button" 
            onClick={() => setShowConfirm(!showConfirm)}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-xl focus:outline-none"
          >
            {showConfirm ? "👁️" : "🙈"}
          </button>
        </div>

        <button 
          type="submit" 
          className="w-full bg-amber-500 text-slate-900 py-3 rounded-xl font-black hover:bg-amber-400 shadow-lg shadow-amber-500/20 transition uppercase tracking-wider mt-2"
        >
          ЗАРЕЄСТРУВАТИСЯ
        </button>
      </form>
      
      <p className="text-center text-slate-400 mt-4 text-sm">
        Вже є акаунт? <Link to="/login" className="text-amber-400 hover:underline">Увійти</Link>
      </p>
    </div>
  );
}

export default Register;