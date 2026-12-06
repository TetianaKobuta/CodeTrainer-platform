import React, { useState, useEffect, useMemo } from 'react';
import { API_BASE } from '../config';


const getJson = async (url) => {
  const r = await fetch(url);
  const data = await r.json().catch(() => null);
  if (!r.ok) throw new Error((data && typeof data.detail === 'string' && data.detail) || `HTTP ${r.status}`);
  return data;
};

const fmt = (n) => (n === null || n === undefined ? '—' : Number(n).toLocaleString('uk-UA', { maximumFractionDigits: 2 }));

// ---------- Стовпчаста діаграма (SVG, без зовнішніх бібліотек) ----------
function ScoreChart({ bins }) {
  const W = 760, H = 340, padL = 56, padR = 16, padT = 28, padB = 64;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;

  const maxCount = Math.max(1, ...bins.map(b => b.count));
  const step = Math.max(1, Math.ceil(maxCount / 5));
  const yMax = step * Math.ceil(maxCount / step);
  const ticks = [];
  for (let v = 0; v <= yMax; v += step) ticks.push(v);

  const slot = innerW / bins.length;
  const barW = Math.min(48, slot * 0.7);
  const labelEvery = bins.length > 16 ? 2 : 1;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="Розподіл оцінок">
      {/* горизонтальні лінії та підписи осі Y */}
      {ticks.map(v => {
        const y = padT + innerH - (v / yMax) * innerH;
        return (
          <g key={v}>
            <line x1={padL} x2={W - padR} y1={y} y2={y} className="stroke-slate-700" strokeWidth="1" strokeDasharray={v === 0 ? '0' : '4 4'} />
            <text x={padL - 10} y={y + 4} textAnchor="end" fontSize="12" className="fill-slate-400">{v}</text>
          </g>
        );
      })}

      {/* стовпчики */}
      {bins.map((b, i) => {
        const h = (b.count / yMax) * innerH;
        const x = padL + slot * i + (slot - barW) / 2;
        const y = padT + innerH - h;
        return (
          <g key={i}>
            <rect x={x} y={y} width={barW} height={Math.max(h, b.count > 0 ? 2 : 0)} rx="4" fill="#fbbf24">
              <title>{`Оцінка ${b.label}: ${b.count}`}</title>
            </rect>
            {b.count > 0 && (
              <text x={x + barW / 2} y={y - 6} textAnchor="middle" fontSize="12" fontWeight="700" className="fill-amber-200">{b.count}</text>
            )}
            {i % labelEvery === 0 && (
              <text x={x + barW / 2} y={padT + innerH + 18} textAnchor="middle" fontSize="12" className="fill-slate-400">{b.label}</text>
            )}
          </g>
        );
      })}

      {/* назви осей */}
      <text x={padL + innerW / 2} y={H - 10} textAnchor="middle" fontSize="12" fontWeight="700" className="fill-slate-400">Оцінка</text>
      <text x={16} y={padT + innerH / 2} textAnchor="middle" fontSize="12" fontWeight="700" className="fill-slate-400"
        transform={`rotate(-90 16 ${padT + innerH / 2})`}>Кількість оцінок</text>
    </svg>
  );
}

/**
 * Статистика курсу.
 * Враховуються всі здані рішення (повернені на доопрацювання ще не зараховуються).
 */
export default function CourseStats({ course }) {
  const [tasks, setTasks] = useState([]);
  const [subs, setSubs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [t, s] = await Promise.all([
        getJson(`${API_BASE}/api/tasks?course_id=${course.id}`),
        getJson(`${API_BASE}/api/submissions?course_id=${course.id}`),
      ]);
      setTasks(Array.isArray(t)
        ? t.filter(x => Number(x.course_id) === Number(course.id)).sort((a, b) => a.id - b.id)
        : []);
      setSubs(Array.isArray(s) ? s : []);
      setError('');
    } catch (err) {
      console.error(err);
      if (!silent) setError(`Не вдалося завантажити статистику: ${err.message}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    const timer = setInterval(() => load(true), 10000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [course.id]);

  const stats = useMemo(() => {
    // зараховані здачі: не повернені на доопрацювання
    const counted = subs.filter(s => (s.status || 'submitted') !== 'returned');
    const scores = counted.map(s => Number(s.score || 0));

    const calc = (arr) => arr.length === 0
      ? { count: 0, max: null, min: null, avg: null }
      : {
          count: arr.length,
          max: Math.max(...arr),
          min: Math.min(...arr),
          avg: arr.reduce((a, b) => a + b, 0) / arr.length,
        };

    // діаграма: по одному стовпчику на оцінку; якщо діапазон великий — групуємо в інтервали
    const axisMax = Math.max(0, ...tasks.map(t => Number(t.max_score ?? 10)), ...scores);
    let bins;
    let grouped = false;
    if (axisMax <= 30) {
      bins = Array.from({ length: axisMax + 1 }, (_, i) => ({ from: i, to: i, label: String(i), count: 0 }));
    } else {
      grouped = true;
      const width = Math.ceil((axisMax + 1) / 20);
      const n = Math.ceil((axisMax + 1) / width);
      bins = Array.from({ length: n }, (_, i) => {
        const from = i * width;
        const to = Math.min(axisMax, from + width - 1);
        return { from, to, label: from === to ? String(from) : `${from}–${to}`, count: 0 };
      });
    }
    scores.forEach(sc => {
      const b = bins.find(x => sc >= x.from && sc <= x.to);
      if (b) b.count += 1;
    });

    const perTask = tasks.map(t => {
      const own = counted.filter(s => Number(s.task_id) === Number(t.id)).map(s => Number(s.score || 0));
      return { task: t, maxPossible: Number(t.max_score ?? 10), ...calc(own) };
    });

    return {
      overall: calc(scores),
      students: new Set(counted.map(s => s.student_nickname)).size,
      bins, grouped, perTask,
    };
  }, [tasks, subs]);

  if (loading) {
    return <div className="py-20 text-center text-amber-500 font-black animate-pulse uppercase tracking-[0.3em]">Завантаження статистики...</div>;
  }

  const { overall, bins, grouped, perTask, students } = stats;

  const Card = ({ label, value, accent }) => (
    <div className="bg-slate-800 border border-slate-700 rounded-[2rem] p-6 text-center">
      <div className="text-[10px] text-slate-500 font-black uppercase tracking-widest mb-2">{label}</div>
      <div className={`text-4xl font-black ${accent}`}>{fmt(value)}</div>
    </div>
  );

  return (
    <div className="w-full space-y-6 text-white text-left">
      {error && (
        <div className="p-3 rounded-xl text-xs font-bold text-center border bg-rose-950/40 border-rose-900 text-rose-400">{error}</div>
      )}

      <div className="flex items-center justify-between">
        <span className="text-[10px] text-slate-500 font-black uppercase tracking-wider">
          Здано: <span className="text-amber-500">{overall.count}</span> · Учнів: <span className="text-amber-500">{students}</span> · Завдань: <span className="text-amber-500">{tasks.length}</span>
        </span>
        <button onClick={() => load()} className="text-slate-500 hover:text-amber-500 font-black uppercase text-[10px] transition-colors">
          ⟳ Оновити
        </button>
      </div>

      {overall.count === 0 ? (
        <div className="bg-slate-800 border border-slate-700 rounded-[2rem] py-20 text-center text-slate-600 font-bold italic uppercase tracking-widest">
          Рішень ще не надходило — статистики поки немає
        </div>
      ) : (
        <>
          {/* Діаграма */}
          <div className="bg-slate-800 border border-slate-700 rounded-[2rem] p-6">
            <h3 className="text-xs font-black uppercase text-slate-500 tracking-[0.2em] mb-4">Розподіл оцінок</h3>
            <ScoreChart bins={bins} />
            {grouped && (
              <p className="text-[10px] text-slate-500 mt-2">Оцінки згруповано в інтервали, щоб діаграма залишалась читабельною.</p>
            )}
          </div>

          {/* Загальні показники текстом */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Card label="Максимальна набрана оцінка" value={overall.max} accent="text-emerald-400" />
            <Card label="Мінімальна набрана оцінка" value={overall.min} accent="text-rose-400" />
            <Card label="Середня оцінка" value={overall.avg} accent="text-amber-400" />
          </div>

          {/* Таблиця по завданнях */}
          <div className="bg-slate-800 border border-slate-700 rounded-[2rem] overflow-x-auto">
            <table className="w-full text-left">
              <thead className="text-slate-500 text-[9px] font-black uppercase tracking-widest border-b border-slate-700">
                <tr>
                  <th className="p-4 pl-6">Завдання</th>
                  <th className="p-4 text-center">Максимальна оцінка</th>
                  <th className="p-4 text-center">Здано</th>
                  <th className="p-4 text-center">Найвища оцінка</th>
                  <th className="p-4 text-center">Найнижча оцінка</th>
                  <th className="p-4 text-center pr-6">Середня оцінка</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-700/50">
                {perTask.length === 0 && (
                  <tr><td colSpan="6" className="p-10 text-center text-slate-600 font-bold italic uppercase tracking-widest">У курсі ще немає завдань</td></tr>
                )}
                {perTask.map(({ task, maxPossible, count, max, min, avg }) => (
                  <tr key={task.id} className="hover:bg-slate-700/20 transition-colors">
                    <td className="p-4 pl-6">
                      <div className="font-black text-slate-200 uppercase text-sm">{task.title}</div>
                    </td>
                    <td className="p-4 text-center text-slate-400 font-black text-sm">{maxPossible}</td>
                    <td className="p-4 text-center text-slate-400 font-black text-sm">{count}</td>
                    <td className="p-4 text-center text-emerald-400 font-black text-sm">{fmt(max)}</td>
                    <td className="p-4 text-center text-rose-400 font-black text-sm">{fmt(min)}</td>
                    <td className="p-4 text-center text-amber-400 font-black text-sm pr-6">{fmt(avg)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
