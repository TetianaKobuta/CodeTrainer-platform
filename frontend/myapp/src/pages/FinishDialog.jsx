import React, { useState } from 'react';
import { API_BASE } from '../config';


/**
 * Діалог завершення завдання.
 * Вчитель фіксує оцінку і, за потреби, збільшує максимальну оцінку (лише вгору — не нижче, ніж у завданні).
 *
 * submission: { id, task_title, student_nickname, score, max_score, task_max_score }
 * onDone(patch): patch = { status: 'closed', score, max_score }
 */
export default function FinishDialog({ submission, onClose, onDone }) {
  const taskMax = Number(submission.task_max_score ?? submission.max_score ?? 10);
  const currentMax = Number(submission.max_score ?? taskMax);

  const [score, setScore] = useState(String(submission.score ?? 0));
  const [maxScore, setMaxScore] = useState(String(currentMax));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const scoreNum = Number(score);
  const maxNum = Number(maxScore);
  const raised = Number.isInteger(maxNum) && maxNum > taskMax;

  const validate = () => {
    if (maxScore === '' || !Number.isInteger(maxNum)) return 'Максимальна оцінка має бути цілим числом';
    if (maxNum < taskMax) return `Максимальну оцінку можна лише збільшити: не менше ${taskMax}`;
    if (maxNum > 1000) return 'Максимальна оцінка не може перевищувати 1000';
    if (score === '' || !Number.isInteger(scoreNum)) return 'Оцінка має бути цілим числом';
    if (scoreNum < 0 || scoreNum > maxNum) return `Оцінка має бути від 0 до ${maxNum}`;
    return '';
  };

  const finish = async () => {
    const problem = validate();
    if (problem) { setError(problem); return; }

    setSaving(true);
    setError('');
    try {
      const res = await fetch(`${API_BASE}/api/submissions/${submission.id}/finish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ score: scoreNum, max_score: maxNum }),
      });
      if (res.ok) {
        onDone({ status: 'closed', score: scoreNum, max_score: maxNum });
      } else {
        const e = await res.json().catch(() => ({}));
        setError(typeof e.detail === 'string' ? e.detail : 'Не вдалося завершити завдання');
      }
    } catch {
      setError('Помилка з’єднання з сервером');
    } finally {
      setSaving(false);
    }
  };

  const field = 'w-full bg-slate-900 border border-slate-700 rounded-xl px-4 py-3 text-lg font-black text-center outline-none focus:border-amber-500';

  return (
    <div className="fixed inset-0 bg-black/80 z-[60] flex items-center justify-center p-4" onClick={onClose}>
      <div
        className="bg-slate-800 border border-slate-700 rounded-3xl max-w-md w-full p-8 text-left text-white shadow-2xl"
        onClick={e => e.stopPropagation()}
      >
        <h3 className="text-2xl font-black uppercase italic tracking-tighter text-emerald-400 mb-1">Завершення завдання</h3>
        <p className="text-[10px] text-slate-500 font-black uppercase tracking-widest mb-6 truncate">
          {submission.student_nickname ? `${submission.student_nickname} · ` : ''}{submission.task_title}
        </p>

        <div className="grid grid-cols-2 gap-4 mb-2">
          <div>
            <label className="text-[9px] font-black uppercase text-slate-400 mb-1 block tracking-widest">Оцінка</label>
            <input
              type="number" min="0" className={`${field} text-amber-400`}
              value={score}
              onChange={e => { setScore(e.target.value); setError(''); }}
              onKeyDown={e => { if (e.key === 'Enter') finish(); }}
              autoFocus
            />
          </div>
          <div>
            <label className="text-[9px] font-black uppercase text-slate-400 mb-1 block tracking-widest">Максимальна оцінка</label>
            <input
              type="number" min={taskMax} className={`${field} text-white`}
              value={maxScore}
              onChange={e => { setMaxScore(e.target.value); setError(''); }}
              onKeyDown={e => { if (e.key === 'Enter') finish(); }}
            />
          </div>
        </div>

        <p className="text-[10px] text-slate-500 mb-5">
          У завданні максимальна оцінка — {taskMax}. Її можна лише збільшити, і тільки для цього учня.
          {raised && <span className="text-amber-400 font-bold"> Буде підвищено до {maxNum}.</span>}
        </p>

        <div className="bg-slate-900/60 border border-slate-700 rounded-2xl p-4 text-[11px] text-slate-400 leading-relaxed mb-5">
          Після завершення учень побачить оцінку, але не зможе виправляти завдання та коментувати.
          Оцінку й максимум змінити буде неможливо.
        </div>

        {error && <p className="text-rose-400 text-xs font-bold mb-4">{error}</p>}

        <div className="flex gap-3">
          <button
            onClick={finish}
            disabled={saving}
            className="flex-1 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-900 py-3 rounded-xl font-black text-xs uppercase tracking-wider transition-all"
          >
            {saving ? '...' : '🏁 Завершити'}
          </button>
          <button
            onClick={onClose}
            className="px-6 border border-slate-700 text-slate-400 hover:bg-slate-700/30 py-3 rounded-xl font-black text-xs uppercase transition-all"
          >
            Скасувати
          </button>
        </div>
      </div>
    </div>
  );
}
