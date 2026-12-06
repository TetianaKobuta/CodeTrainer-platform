import React, { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { API_BASE } from '../config';

const MIN_PASSWORD_LENGTH = 6;

const input = 'w-full px-4 py-3 rounded-xl bg-slate-900 text-white border border-slate-700 placeholder-slate-500 focus:outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/30 transition';

// Скидання пароля в два кроки:
//  1) /reset-password            — користувач вводить пошту, сервер надсилає лист із посиланням;
//  2) /reset-password?token=...  — сторінка з листа: введення нового пароля.
function ResetPassword() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token');
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [message, setMessage] = useState({ text: '', isError: false });
  const [sending, setSending] = useState(false);
  const [done, setDone] = useState(false);

  const errorText = (data, fallback) => (typeof data?.detail === 'string' ? data.detail : fallback);

  const handleRequestLink = async (e) => {
    e.preventDefault();
    setSending(true);
    setMessage({ text: '', isError: false });
    try {
      const res = await fetch(`${API_BASE}/api/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setDone(true);
        setMessage({ text: data.message, isError: false });
      } else {
        setMessage({ text: errorText(data, 'Не вдалося надіслати лист'), isError: true });
      }
    } catch {
      setMessage({ text: "Сервер не відповідає. Спробуйте пізніше.", isError: true });
    } finally {
      setSending(false);
    }
  };

  const handleSetNewPassword = async (e) => {
    e.preventDefault();
    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      setMessage({ text: `Пароль має містити щонайменше ${MIN_PASSWORD_LENGTH} символів`, isError: true });
      return;
    }
    if (newPassword !== confirmPassword) {
      setMessage({ text: 'Паролі не збігаються', isError: true });
      return;
    }
    setSending(true);
    try {
      const res = await fetch(`${API_BASE}/api/complete-reset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, new_password: newPassword }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setDone(true);
        setMessage({
          text: `Пароль змінено! Тепер увійдіть${data.nickname ? ` як «${data.nickname}»` : ''} з новим паролем.`,
          isError: false,
        });
        setTimeout(() => navigate('/login'), 3000);
      } else {
        setMessage({ text: errorText(data, 'Не вдалося змінити пароль'), isError: true });
      }
    } catch {
      setMessage({ text: "Сервер не відповідає. Спробуйте пізніше.", isError: true });
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="bg-slate-800 p-6 sm:p-8 rounded-3xl shadow-2xl border border-slate-700 w-full max-w-sm">
      <h2 className="text-3xl font-bold text-white text-center mb-2">
        {token ? 'Новий пароль' : 'Забули пароль?'}
      </h2>
      <p className="text-sm text-slate-400 text-center mb-6">
        {token
          ? 'Придумайте новий пароль для свого акаунта.'
          : 'Введіть пошту, яку вказали під час реєстрації. Ми надішлемо на неї посилання для скидання пароля.'}
      </p>

      {message.text && (
        <div className={`mb-5 p-3 text-sm text-center rounded-lg border ${message.isError
          ? 'bg-rose-950/40 border-rose-500/40 text-rose-300'
          : 'bg-emerald-950/40 border-emerald-500/40 text-emerald-300'}`}>
          {message.text}
        </div>
      )}

      {!token && !done && (
        <form onSubmit={handleRequestLink} className="space-y-5">
          <input type="email" placeholder="Ваша пошта" required autoFocus value={email}
            onChange={(e) => setEmail(e.target.value)} className={input} />
          <button type="submit" disabled={sending}
            className="w-full bg-amber-500 text-slate-900 py-3 rounded-xl font-black uppercase tracking-wider hover:bg-amber-400 shadow-lg shadow-amber-500/20 disabled:opacity-50 transition">
            {sending ? 'НАДСИЛАННЯ...' : 'НАДІСЛАТИ ПОСИЛАННЯ'}
          </button>
        </form>
      )}

      {!token && done && (
        <button type="button" onClick={() => { setDone(false); setMessage({ text: '', isError: false }); }}
          className="w-full text-sm text-amber-400 hover:text-amber-300">
          Не прийшов лист? Надіслати ще раз
        </button>
      )}

      {token && !done && (
        <form onSubmit={handleSetNewPassword} className="space-y-5">
          <div className="relative">
            <input type={showPass ? 'text' : 'password'} placeholder="Новий пароль" required autoFocus
              value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className={input} />
            <button type="button" onClick={() => setShowPass(!showPass)} className="absolute right-3 top-1/2 -translate-y-1/2 text-xl"
              aria-label={showPass ? 'Сховати пароль' : 'Показати пароль'}>
              {showPass ? '👁️' : '🙈'}
            </button>
          </div>
          <input type={showPass ? 'text' : 'password'} placeholder="Повторіть пароль" required
            value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} className={input} />
          <p className="text-xs text-slate-500">Щонайменше {MIN_PASSWORD_LENGTH} символів.</p>
          <button type="submit" disabled={sending}
            className="w-full bg-emerald-600 text-white py-3 rounded-xl font-black uppercase tracking-wider hover:bg-emerald-500 disabled:opacity-50 transition">
            {sending ? 'ЗБЕРЕЖЕННЯ...' : 'ЗБЕРЕГТИ ПАРОЛЬ'}
          </button>
        </form>
      )}

      <div className="text-center mt-6 text-sm">
        <Link to="/login" className="text-amber-400 hover:text-amber-300">← Повернутися до входу</Link>
      </div>
    </div>
  );
}

export default ResetPassword;
