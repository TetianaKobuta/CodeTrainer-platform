import React, { useState, useEffect, useMemo } from 'react';
import SubmissionViewer, { StatusBadge } from './SubmissionViewer';
import FinishDialog from './FinishDialog';
import { API_BASE } from '../config';


// fetch, який кидає помилку з текстом від сервера (замість тихого порожнього списку)
const getJson = async (url) => {
  const r = await fetch(url);
  const data = await r.json().catch(() => null);
  if (!r.ok) throw new Error((data && typeof data.detail === 'string' && data.detail) || `HTTP ${r.status}`);
  return data;
};

const isApproved = (u) => u.is_approved === 1 || u.is_approved === true || u.is_approved === '1';
const subStatus = (s) => s?.status || 'submitted';

const COURSE_STATUS_CLS = {
  'Не розпочато': 'bg-slate-700/30 text-slate-400 border-slate-600/40',
  'В процесі':    'bg-amber-500/10 text-amber-400 border-amber-500/30',
  'Завершено':    'bg-emerald-500/10 text-emerald-400 border-emerald-500/30',
};

/**
 * Журнал курсу.
 * 1) список усіх учнів курсу із загальною оцінкою та прогресом
 * 2) «Переглянути деталі» — завдання окремого учня з діями
 */
export default function CourseJournal({ course }) {
  const [tasks, setTasks] = useState([]);
  const [subs, setSubs] = useState([]);
  const [users, setUsers] = useState([]);
  const [enrolled, setEnrolled] = useState([]);   // учні, що приєднались до курсу за кодом
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState('');
  const [selected, setSelected] = useState(null);   // нікнейм учня, чиї деталі відкриті
  const [viewing, setViewing] = useState(null);     // рішення, відкрите для перегляду коду
  const [busyId, setBusyId] = useState(null);
  const [finishing, setFinishing] = useState(null);  // рішення, яке вчитель завершує (діалог оцінки)

  const role = localStorage.getItem('role') === 'admin' ? 'admin' : 'teacher';

  const notify = (text) => {
    setMessage(text);
    setTimeout(() => setMessage(''), 3500);
  };

  const load = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [t, s, u, en] = await Promise.all([
        getJson(`${API_BASE}/api/tasks?course_id=${course.id}`),
        getJson(`${API_BASE}/api/submissions?course_id=${course.id}`),
        getJson(`${API_BASE}/api/admin/pending-users`),
        getJson(`${API_BASE}/api/courses/${course.id}/enrollments`).catch(() => []),
      ]);
      setTasks(Array.isArray(t)
        ? t.filter(x => Number(x.course_id) === Number(course.id)).sort((a, b) => a.id - b.id)
        : []);
      setSubs(Array.isArray(s) ? s : []);
      setUsers(Array.isArray(u) ? u : []);
      setEnrolled(Array.isArray(en) ? en : []);
    } catch (err) {
      console.error(err);
      if (!silent) notify(`⚠️ Не вдалося завантажити журнал: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  // автоматичне оновлення: нові рішення учнів з'являються самі кожні 5 секунд
  useEffect(() => {
    setSelected(null);
    load();
    const timer = setInterval(() => load(true), 5000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [course.id]);

  // ---------- Рядки зі списком учнів ----------
  const rows = useMemo(() => {
    const codes = course.group_codes || [];

    // всі підтверджені учні з класів курсу (якщо класи не задані — усі учні)
    const list = users
      .filter(u => u.role !== 'teacher' && u.role !== 'admin' && isApproved(u)
        && (codes.length === 0 || codes.includes(u.group_name)))
      .map(u => ({ nickname: u.nickname, group: u.group_name || '' }));

    // + ті, хто вже здавав рішення (наприклад, приєднались за кодом з іншого класу)
    const known = new Set(list.map(x => x.nickname));

    // + учні, які приєднались до курсу за кодом (навіть з іншого класу), ще до першої здачі
    enrolled.forEach(n => {
      if (!known.has(n)) {
        known.add(n);
        list.push({ nickname: n, group: users.find(u => u.nickname === n)?.group_name || '' });
      }
    });
    subs.forEach(s => {
      const n = s.student_nickname || 'Гість';
      if (!known.has(n)) {
        known.add(n);
        list.push({ nickname: n, group: users.find(u => u.nickname === n)?.group_name || '' });
      }
    });

    return list
      .map(st => {
        const mine = subs.filter(s => (s.student_nickname || 'Гість') === st.nickname);
        // максимум за курс: для кожного завдання — підвищений максимум рішення, якщо він є
        const maxTotal = tasks.reduce((a, t) => {
          const own = mine.find(s => Number(s.task_id) === Number(t.id));
          return a + Number(own?.max_score ?? t.max_score ?? 10);
        }, 0);
        const counted = mine.filter(s => subStatus(s) !== 'returned'); // повернені ще не зараховуються
        const score = counted.reduce((a, s) => a + Number(s.score || 0), 0);
        const closedCount = mine.filter(s => subStatus(s) === 'closed').length;

        let status = 'Не розпочато';
        if (tasks.length > 0 && closedCount === tasks.length) status = 'Завершено';
        else if (mine.length > 0) status = 'В процесі';

        const pending = mine.filter(s => subStatus(s) === 'submitted').length;
        return { ...st, done: counted.length, total: tasks.length, score, maxTotal, status, pending };
      })
      .sort((a, b) => a.nickname.localeCompare(b.nickname, 'uk', { sensitivity: 'base' }));
  }, [tasks, subs, users, enrolled, course.group_codes]);

  // ---------- Дії ----------
  const changeStatus = async (sub, status) => {
    setBusyId(sub.id);
    try {
      const res = await fetch(`${API_BASE}/api/submissions/${sub.id}/status`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      if (res.ok) {
        setSubs(prev => prev.map(s => (s.id === sub.id ? { ...s, status } : s)));
        notify(status === 'returned'
          ? '↩️ Повернено на доопрацювання. Відкрийте «Деталі» й залиште коментар, щоб пояснити, що виправити.'
          : '🏁 Завдання завершено. Учень бачить оцінку.');
      } else {
        const e = await res.json().catch(() => ({}));
        notify(`⚠️ ${typeof e.detail === 'string' ? e.detail : 'Не вдалося змінити статус'}`);
      }
    } catch {
      notify('⚠️ Помилка з’єднання з сервером');
    } finally {
      setBusyId(null);
    }
  };

  const btn = 'px-4 py-2 rounded-xl text-[10px] font-black uppercase border transition-all';
  const btnOff = 'bg-slate-900/40 border-slate-800 text-slate-700 cursor-not-allowed';

  if (loading) {
    return <div className="py-20 text-center text-amber-500 font-black animate-pulse uppercase tracking-[0.3em]">Оновлення журналу...</div>;
  }

  const student = selected ? rows.find(r => r.nickname === selected) : null;

  return (
    <div className="w-full space-y-4">
      {message && (
        <div className={`p-3 rounded-xl text-xs font-bold text-center border ${
          message.startsWith('⚠️')
            ? 'bg-rose-950/40 border-rose-900 text-rose-400'
            : 'bg-emerald-950/40 border-emerald-900 text-emerald-400'}`}>
          {message}
        </div>
      )}

      {/* ================= ДЕТАЛІ УЧНЯ ================= */}
      {student ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <button onClick={() => setSelected(null)}
              className="text-slate-500 hover:text-amber-500 font-black uppercase text-[10px] transition-colors">
              ← До списку учнів
            </button>
            <button onClick={() => load()}
              className="text-slate-500 hover:text-amber-500 font-black uppercase text-[10px] transition-colors">
              ⟳ Оновити
            </button>
          </div>

          <div className="bg-slate-800 p-6 rounded-[2rem] border border-slate-700 flex flex-wrap gap-6 items-center justify-between">
            <div>
              <div className="text-2xl font-black uppercase italic text-amber-500 tracking-tighter">{student.nickname}</div>
              <div className="text-[10px] text-slate-500 font-black uppercase tracking-widest mt-1">
                {student.group ? `Клас: ${student.group}` : 'Клас не призначено'}
              </div>
            </div>
            <div className="text-right">
              <div className="text-[10px] text-slate-500 font-black uppercase tracking-widest">Загальна оцінка</div>
              <div className="text-2xl font-black text-white">
                <span className="text-amber-500">{student.score}</span> / {student.maxTotal}
              </div>
            </div>
          </div>

          <div className="bg-slate-800 rounded-[2rem] border border-slate-700 overflow-x-auto shadow-2xl">
            <table className="w-full text-left">
              <thead className="bg-slate-900/50 text-slate-500 text-[9px] font-black uppercase tracking-widest border-b border-slate-700">
                <tr>
                  <th className="p-6">Завдання</th>
                  <th className="p-6 text-center">Оцінка</th>
                  <th className="p-6 text-center">Статус</th>
                  <th className="p-6 text-right">Дії</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-700/50">
                {tasks.length === 0 && (
                  <tr><td colSpan="4" className="p-16 text-center text-slate-600 font-bold italic uppercase tracking-widest">У курсі ще немає завдань</td></tr>
                )}
                {tasks.map(t => {
                  const sub = subs.find(s =>
                    Number(s.task_id) === Number(t.id) && (s.student_nickname || 'Гість') === student.nickname);
                  const st = sub ? subStatus(sub) : 'none';
                  const taskMax = Number(t.max_score ?? 10);
                  const max = Number(sub?.max_score ?? taskMax); // з урахуванням підвищеного максимуму
                  const busy = sub && busyId === sub.id;

                  return (
                    <tr key={t.id} className="hover:bg-slate-700/20 transition-colors">
                      <td className="p-6">
                        <div className="font-black text-slate-200 uppercase text-sm">{t.title}</div>
                      </td>
                      <td className="p-6 text-center font-black text-sm">
                        {sub && st !== 'returned'
                          ? <><span className="text-amber-500">{sub.score ?? 0}</span><span className="text-slate-500"> / {max}</span></>
                          : <span className="text-slate-600">— / {max}</span>}
                      </td>
                      <td className="p-6 text-center"><StatusBadge status={st} /></td>
                      <td className="p-6">
                        <div className="flex flex-wrap justify-end gap-2">
                          <button
                            disabled={!sub}
                            onClick={() => setViewing({ ...sub, task_title: t.title, max_score: max, task_max_score: taskMax })}
                            className={`${btn} ${sub ? 'bg-slate-900 border-slate-700 text-slate-300 hover:bg-amber-500 hover:text-black hover:border-amber-500' : btnOff}`}>
                            Деталі
                          </button>
                          <button
                            disabled={!sub || st !== 'submitted' || busy}
                            onClick={() => changeStatus(sub, 'returned')}
                            className={`${btn} ${sub && st === 'submitted' ? 'bg-slate-900 border-slate-700 text-rose-400 hover:bg-rose-500/20 hover:border-rose-500/50' : btnOff}`}>
                            Повернути
                          </button>
                          <button
                            disabled={!sub || st === 'closed' || busy}
                            onClick={() => setFinishing({ ...sub, task_title: t.title, max_score: max, task_max_score: taskMax })}
                            className={`${btn} ${sub && st !== 'closed' ? 'bg-slate-900 border-slate-700 text-emerald-400 hover:bg-emerald-500/20 hover:border-emerald-500/50' : btnOff}`}>
                            Завершити
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        /* ================= СПИСОК УЧНІВ ================= */
        <>
          <div className="flex items-center justify-between">
            <span className="text-[10px] text-slate-500 font-black uppercase tracking-wider">
              Учнів: <span className="text-amber-500">{rows.length}</span> · Завдань у курсі: <span className="text-amber-500">{tasks.length}</span>
            </span>
            <button onClick={() => load()}
              className="text-slate-500 hover:text-amber-500 font-black uppercase text-[10px] transition-colors">
              ⟳ Оновити
            </button>
          </div>

          <div className="bg-slate-800 rounded-[2rem] border border-slate-700 overflow-x-auto shadow-2xl">
            <table className="w-full text-left">
              <thead className="bg-slate-900/50 text-slate-500 text-[9px] font-black uppercase tracking-widest border-b border-slate-700">
                <tr>
                  <th className="p-6">Учень</th>
                  <th className="p-6 text-center">Загальна оцінка</th>
                  <th className="p-6">Виконано</th>
                  <th className="p-6 text-center">Статус курсу</th>
                  <th className="p-6 text-right">Дія</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-700/50">
                {rows.length === 0 && (
                  <tr><td colSpan="5" className="p-16 text-center text-slate-600 font-bold italic uppercase tracking-widest">
                    У цьому курсі ще немає учнів
                  </td></tr>
                )}
                {rows.map(r => (
                  <tr key={r.nickname} className="hover:bg-slate-700/20 transition-colors">
                    <td className="p-6">
                      <div className="font-black text-amber-500 uppercase text-sm tracking-tight">{r.nickname}</div>
                      <div className="text-[9px] text-slate-600 font-bold mt-1 uppercase">{r.group || 'Без класу'}</div>
                    </td>
                    <td className="p-6 text-center font-black text-sm">
                      <span className="text-amber-500">{r.score}</span><span className="text-slate-500"> / {r.maxTotal}</span>
                    </td>
                    <td className="p-6 min-w-[160px]">
                      <div className="flex items-center gap-2">
                        <div className="flex-1 bg-slate-700 rounded-full h-1.5">
                          <div className="bg-amber-500 h-1.5 rounded-full transition-all"
                            style={{ width: `${r.total ? (r.done / r.total) * 100 : 0}%` }} />
                        </div>
                        <span className="text-[10px] font-black text-slate-400 whitespace-nowrap">{r.done}/{r.total}</span>
                      </div>
                      {r.pending > 0 && (
                        <div className="text-[9px] font-black text-amber-400 uppercase tracking-widest mt-1">
                          ⏳ {r.pending} на перевірці
                        </div>
                      )}
                    </td>
                    <td className="p-6 text-center">
                      <span className={`px-4 py-1.5 rounded-full text-[9px] font-black border tracking-widest uppercase whitespace-nowrap ${COURSE_STATUS_CLS[r.status]}`}>
                        {r.status}
                      </span>
                    </td>
                    <td className="p-6 text-right">
                      <button onClick={() => setSelected(r.nickname)}
                        className="bg-slate-900 border border-slate-700 px-5 py-2.5 rounded-xl text-[10px] font-black uppercase hover:bg-amber-500 hover:text-black hover:border-amber-500 transition-all whitespace-nowrap">
                        Переглянути деталі
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {viewing && (
        <SubmissionViewer
          submission={viewing}
          viewerRole={role}
          onClose={() => setViewing(null)}
          onChanged={(id, patch) => setSubs(prev => prev.map(s => (s.id === id ? { ...s, ...patch } : s)))}
        />
      )}

      {finishing && (
        <FinishDialog
          submission={finishing}
          onClose={() => setFinishing(null)}
          onDone={(patch) => {
            setSubs(prev => prev.map(s => (s.id === finishing.id ? { ...s, ...patch } : s)));
            setFinishing(null);
            notify('🏁 Завдання завершено. Учень бачить оцінку.');
          }}
        />
      )}
    </div>
  );
}
