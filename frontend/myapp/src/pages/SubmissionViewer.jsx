import React, { useState, useEffect, useRef } from 'react';
import FinishDialog from './FinishDialog';
import { API_BASE } from '../config';


// Спільний бейдж статусу рішення (використовується і в журналі, і тут).
// Внутрішній статус 'closed' у інтерфейсі називається «Завершено».
const STATUS_META = {
  none:      { label: 'Не здано',     cls: 'bg-slate-700/30 text-slate-400 border-slate-600/40' },
  submitted: { label: 'На перевірці', cls: 'bg-amber-500/10 text-amber-400 border-amber-500/30' },
  returned:  { label: 'Повернено',    cls: 'bg-rose-500/10 text-rose-400 border-rose-500/30' },
  closed:    { label: 'Завершено ✓',  cls: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30' },
};

export function StatusBadge({ status }) {
  const meta = STATUS_META[status || 'none'] || STATUS_META.none;
  return (
    <span className={`px-4 py-1.5 rounded-full text-[9px] font-black border tracking-widest uppercase whitespace-nowrap ${meta.cls}`}>
      {meta.label}
    </span>
  );
}

/**
 * Деталі рішення: код, оцінка, коментарі. Оновлюється автоматично кожні 4 секунди.
 * Вікно має фіксовану висоту, прокручуються лише коментарі.
 *
 * submission: { id, code, task_title, status, score, max_score, student_nickname }
 * viewerRole: 'student' | 'teacher' | 'admin'
 * onChanged(id, patch): викликається після зміни оцінки вчителем
 *
 * Правила:
 *  - учень бачить оцінку лише після того, як вчитель завершив завдання;
 *  - після завершення оцінку змінити неможливо, коментарі вимкнені.
 */
export default function SubmissionViewer({ submission, viewerRole, onClose, onChanged }) {
  const myNickname = localStorage.getItem('nickname') || '';
  const isStudent = viewerRole === 'student';

  const [sub, setSub] = useState(submission);
  const [finishing, setFinishing] = useState(false);
  const [showCode, setShowCode] = useState(false);   // код показується лише після натискання «Код»
  const [returning, setReturning] = useState(false);
  const [comments, setComments] = useState([]);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(true);

  const [draft, setDraft] = useState(String(submission.score ?? 0));
  const [savingScore, setSavingScore] = useState(false);
  const dirtyRef = useRef(false); // поки вчитель редагує оцінку, автооновлення її не перезаписує
  const commentsRef = useRef(null);
  const lastCountRef = useRef(0);

  const finished = sub.status === 'closed';
  const maxScore = Number(sub.max_score ?? 10);

  // Автооновлення: коментарі + актуальний статус/оцінка/код
  const refresh = async () => {
    try {
      const [cRes, sRes] = await Promise.all([
        fetch(`${API_BASE}/api/submissions/${submission.id}/comments`),
        fetch(`${API_BASE}/api/submissions/${submission.id}${isStudent ? '?for_student=1' : ''}`),
      ]);
      const cs = await cRes.json();
      if (Array.isArray(cs)) {
        setComments(prev =>
          prev.length === cs.length && prev[prev.length - 1]?.id === cs[cs.length - 1]?.id ? prev : cs);
      }
      if (sRes.ok) {
        const data = await sRes.json();
        setSub(prev => ({ ...prev, ...data }));
        if (!dirtyRef.current && data.score != null) setDraft(String(data.score));
      }
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 4000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [submission.id]);

  // прокручуємо лише блок коментарів, і тільки коли з'явився новий коментар
  useEffect(() => {
    if (comments.length > lastCountRef.current && commentsRef.current) {
      commentsRef.current.scrollTo({ top: commentsRef.current.scrollHeight, behavior: 'smooth' });
    }
    lastCountRef.current = comments.length;
  }, [comments.length]);

  const flash = (msg) => {
    setNotice(msg);
    setTimeout(() => setNotice(''), 2500);
  };

  const sendComment = async () => {
    const value = text.trim();
    if (!value || sending) return;
    setSending(true);
    setError('');
    try {
      const res = await fetch(`${API_BASE}/api/submissions/${submission.id}/comments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          author_nickname: myNickname,
          author_role: isStudent ? 'student' : 'teacher',
          text: value,
        }),
      });
      if (res.ok) {
        setText('');
        await refresh();
      } else {
        const e = await res.json().catch(() => ({}));
        setError(typeof e.detail === 'string' ? e.detail : 'Не вдалося надіслати коментар');
        if (res.status === 409) setSub(prev => ({ ...prev, status: 'closed' }));
      }
    } catch {
      setError('Помилка з’єднання з сервером');
    } finally {
      setSending(false);
    }
  };

  const saveScore = async () => {
    const value = Number(draft);
    if (draft === '' || !Number.isInteger(value) || value < 0 || value > maxScore) {
      setError(`Оцінка має бути цілим числом від 0 до ${maxScore}`);
      return;
    }
    setSavingScore(true);
    setError('');
    try {
      const res = await fetch(`${API_BASE}/api/submissions/${submission.id}/score`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ score: value }),
      });
      if (res.ok) {
        dirtyRef.current = false;
        setSub(prev => ({ ...prev, score: value }));
        if (onChanged) onChanged(submission.id, { score: value });
        flash('✅ Оцінку збережено');
      } else {
        const e = await res.json().catch(() => ({}));
        setError(typeof e.detail === 'string' ? e.detail : 'Не вдалося зберегти оцінку');
        if (res.status === 409) setSub(prev => ({ ...prev, status: 'closed' }));
      }
    } catch {
      setError('Помилка з’єднання з сервером');
    } finally {
      setSavingScore(false);
    }
  };

  // Повернути на доопрацювання прямо з вікна: вчитель пише коментар і одразу повертає завдання
  const returnForRevision = async () => {
    setReturning(true);
    setError('');
    try {
      const res = await fetch(`${API_BASE}/api/submissions/${submission.id}/status`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'returned' }),
      });
      if (res.ok) {
        setSub(prev => ({ ...prev, status: 'returned' }));
        if (onChanged) onChanged(submission.id, { status: 'returned' });
        flash('↩️ Повернено на доопрацювання');
      } else {
        const e = await res.json().catch(() => ({}));
        setError(typeof e.detail === 'string' ? e.detail : 'Не вдалося повернути завдання');
      }
    } catch {
      setError('Помилка з’єднання з сервером');
    } finally {
      setReturning(false);
    }
  };

  const fmt = (d) =>
    d ? new Date(d).toLocaleString('uk-UA', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';

  const scoreDirty = draft !== '' && Number(draft) !== Number(sub.score ?? 0);

  // ---------- блок оцінки в шапці ----------
  const renderScore = () => {
    if (isStudent) {
      if (finished && sub.score != null) {
        return (
          <span className="text-[10px] text-slate-400 font-black uppercase tracking-widest">
            Оцінка: <span className="text-amber-500 text-sm">{sub.score}</span> / {maxScore}
          </span>
        );
      }
      if (sub.status === 'returned') return null;
      return (
        <span className="text-[10px] text-slate-500 font-black uppercase tracking-widest">
          Оцінка з’явиться після завершення завдання
        </span>
      );
    }

    // вчитель
    if (finished) {
      return (
        <span className="text-[10px] text-slate-400 font-black uppercase tracking-widest">
          Оцінка: <span className="text-amber-500 text-sm">{sub.score ?? 0}</span> / {maxScore}
        </span>
      );
    }
    return (
      <div className="flex items-center gap-2">
        <span className="text-[10px] text-slate-400 font-black uppercase tracking-widest">Оцінка:</span>
        <input
          type="number" min="0" max={maxScore}
          value={draft}
          onChange={e => { dirtyRef.current = true; setDraft(e.target.value); setError(''); }}
          onKeyDown={e => { if (e.key === 'Enter') saveScore(); }}
          className="w-16 bg-slate-900 border border-slate-700 rounded-lg px-2 py-1 text-sm text-amber-400 font-black text-center outline-none focus:border-amber-500"
        />
        <span className="text-[10px] text-slate-500 font-black">/ {maxScore}</span>
        <button
          onClick={saveScore}
          disabled={savingScore || !scoreDirty}
          className="bg-emerald-500 hover:bg-emerald-400 disabled:opacity-30 text-slate-900 px-3 py-1 rounded-lg text-[10px] font-black uppercase transition-all">
          {savingScore ? '...' : 'Зберегти'}
        </button>
      </div>
    );
  };

  return (
    <div className="fixed inset-0 bg-black/80 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div
        className="bg-slate-800 border border-slate-700 rounded-3xl max-w-3xl w-full h-[90vh] flex flex-col overflow-hidden text-left text-white"
        onClick={e => e.stopPropagation()}
      >
        {/* Шапка (не прокручується) */}
        <div className="shrink-0 flex justify-between items-start gap-4 p-6 border-b border-slate-700">
          <div className="min-w-0">
            <h3 className="text-amber-500 font-black uppercase italic tracking-tighter text-xl truncate">
              {sub.task_title || 'Завдання'}
            </h3>
            <div className="flex flex-wrap items-center gap-3 mt-2">
              {!isStudent && (
                <span className="text-[10px] text-slate-500 font-black uppercase tracking-widest">
                  Учень: <span className="text-slate-300">{sub.student_nickname}</span>
                </span>
              )}
              <StatusBadge status={sub.status} />
              {renderScore()}
            </div>
            {!isStudent && finished && (
              <p className="text-[10px] text-slate-500 mt-2">
                Завдання завершене — оцінку змінити неможливо.
                {maxScore > Number(sub.task_max_score ?? maxScore) && ` Максимальну оцінку підвищено з ${sub.task_max_score} до ${maxScore}.`}
              </p>
            )}
            {!isStudent && sub.status === 'returned' && (
              <p className="text-[10px] text-slate-500 mt-2">
                Завдання повернено: оцінка не зараховується, доки учень не здасть його повторно.
              </p>
            )}
            {notice && <p className="text-emerald-400 text-xs font-bold mt-2">{notice}</p>}
          </div>
          <button onClick={onClose} className="text-slate-500 hover:text-white font-black text-lg">✕</button>
        </div>

        {/* Код: спочатку прихований, показується після натискання кнопки */}
        <div className="shrink-0 px-6 pt-5">
          <button
            onClick={() => setShowCode(c => !c)}
            className={`px-4 py-2 rounded-xl text-[10px] font-black uppercase tracking-widest border transition-all ${
              showCode
                ? 'bg-amber-500 text-slate-900 border-amber-500'
                : 'bg-slate-900 text-slate-300 border-slate-700 hover:border-amber-500 hover:text-amber-400'}`}
          >
            {showCode ? '▲ Сховати код' : '💻 Код'}
          </button>
          {showCode && (
            <pre className="bg-slate-900 p-4 rounded-xl text-emerald-400 font-mono text-xs overflow-auto max-h-[26vh] mt-3">
              {sub.code}
            </pre>
          )}
        </div>

        {/* Коментарі — єдиний блок, що прокручується */}
        <div className="flex-1 min-h-0 flex flex-col px-6 pt-5 pb-4">
          <div className="shrink-0 text-[9px] font-black uppercase text-slate-500 tracking-widest mb-2">
            Коментарі ({comments.length})
          </div>

          <div
            ref={commentsRef}
            className="flex-1 min-h-0 overflow-y-auto bg-slate-900/60 border border-slate-700 rounded-2xl p-4 space-y-3"
          >
            {loading ? (
              <div className="text-xs text-slate-600 italic">Завантаження...</div>
            ) : comments.length === 0 ? (
              <div className="text-xs text-slate-600 italic">Коментарів ще немає</div>
            ) : (
              comments.map(c => {
                const fromTeacher = c.author_role === 'teacher';
                return (
                  <div
                    key={c.id}
                    className={`rounded-xl p-3 border ${
                      fromTeacher
                        ? 'bg-amber-500/5 border-amber-500/20'
                        : 'bg-sky-500/5 border-sky-500/20'}`}
                  >
                    <div className="flex items-center justify-between gap-3 mb-1">
                      <span className={`text-[10px] font-black uppercase tracking-widest ${fromTeacher ? 'text-amber-400' : 'text-sky-400'}`}>
                        {c.author_nickname} · {fromTeacher ? 'вчитель' : 'учень'}
                      </span>
                      <span className="text-[9px] text-slate-600 font-bold">{fmt(c.created_at)}</span>
                    </div>
                    <p className="text-sm text-slate-200 whitespace-pre-wrap break-words">{c.text}</p>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Поле введення (не прокручується) */}
        <div className="shrink-0 px-6 pb-6 pt-2 border-t border-slate-700/60">
          {error && <p className="text-rose-400 text-xs font-bold mb-3 mt-3">{error}</p>}

          {!isStudent && !finished && (
            <div className="flex justify-end gap-2 mt-3">
              <button
                onClick={returnForRevision}
                disabled={returning || sub.status === 'returned'}
                className="px-4 py-2 rounded-xl text-[10px] font-black uppercase border transition-all bg-slate-900 border-slate-700 text-rose-400 hover:bg-rose-500/20 hover:border-rose-500/50 disabled:opacity-30 disabled:cursor-not-allowed">
                ↩️ Повернути на доопрацювання
              </button>
              <button
                onClick={() => setFinishing(true)}
                className="px-4 py-2 rounded-xl text-[10px] font-black uppercase border transition-all bg-slate-900 border-slate-700 text-emerald-400 hover:bg-emerald-500/20 hover:border-emerald-500/50">
                🏁 Завершити
              </button>
            </div>
          )}

          {finished ? (
            <div className="text-center text-[11px] text-slate-500 font-black uppercase tracking-widest py-3">
              🏁 Завдання завершене — нові коментарі вимкнено
            </div>
          ) : (
            <div className="flex gap-3 items-end mt-3">
              <textarea
                value={text}
                onChange={e => { setText(e.target.value); setError(''); }}
                onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) sendComment(); }}
                placeholder="Напишіть коментар... (Ctrl+Enter — надіслати)"
                maxLength={2000}
                className="flex-1 bg-slate-900 border border-slate-700 rounded-xl px-4 py-3 text-sm text-white outline-none focus:border-amber-500 h-20 resize-none"
              />
              <button
                onClick={sendComment}
                disabled={sending || !text.trim()}
                className="bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-900 px-6 py-3 rounded-xl font-black text-xs uppercase tracking-wider transition-all"
              >
                {sending ? '...' : 'Надіслати'}
              </button>
            </div>
          )}
        </div>

        {finishing && (
          <FinishDialog
            submission={{ ...sub, task_max_score: sub.task_max_score ?? maxScore }}
            onClose={() => setFinishing(false)}
            onDone={(patch) => {
              dirtyRef.current = false;
              setSub(prev => ({ ...prev, ...patch }));
              setDraft(String(patch.score));
              if (onChanged) onChanged(submission.id, patch);
              setFinishing(false);
              flash('🏁 Завдання завершено');
            }}
          />
        )}
      </div>
    </div>
  );
}
