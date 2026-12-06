import React, { useState } from 'react';
import { API_BASE } from '../config';

// Типи параметрів (мають збігатися з backend/task_tests.py)
export const PARAM_TYPES = {
  int:   { label: 'ціле число',         short: 'int',   py: a => `int(${a})`,                        js: a => `parseInt(${a}, 10)`,  placeholder: '5' },
  float: { label: 'дробове число',      short: 'float', py: a => `float(${a})`,                      js: a => `Number(${a})`,         placeholder: '2.5' },
  str:   { label: 'рядок',              short: 'str',   py: a => a,                                  js: a => a,                      placeholder: 'текст' },
  list:  { label: 'список цілих чисел', short: 'list',  py: a => `[int(x) for x in ${a}.split()]`,  js: a => `${a}.split(/\\s+/).filter(Boolean).map(Number)`, placeholder: '1 2 3' },
};

const RESERVED = new Set(['sys', 'print', 'input', 'len', 'int', 'float', 'str', 'list', 'range', 'process',
  'console', 'require', 'const', 'let', 'var', 'function', 'return', 'Number', 'if', 'else', 'for', 'while',
  'def', 'class', 'import', 'from', 'in', 'is', 'not', 'and', 'or', 'None', 'True', 'False', 'lambda']);

// Заголовок, який учень побачить над своїм кодом (як backend/task_tests.py::build_header)
export function buildHeader(language, params, title, description) {
  const js = language === 'javascript';
  const c = js ? '//' : '#';
  const lines = [];
  if (title) lines.push(`${c} Завдання: ${title}`);
  const desc = (description || '').split('\n').map(l => l.trim()).filter(Boolean);
  desc.slice(0, 3).forEach(l => lines.push(`${c} ${l.length > 100 ? l.slice(0, 99) + '…' : l}`));
  if (desc.length > 3) lines.push(`${c} …`);
  if (params.length) {
    if (lines.length) lines.push('');
    if (!js) lines.push('import sys', '');   // sys потрібен лише для читання параметрів
  }
  params.forEach((p, i) => {
    const t = PARAM_TYPES[p.type] || PARAM_TYPES.str;
    lines.push(js
      ? `const ${p.name || '?'} = ${t.js(`process.argv[${i + 2}]`)};`
      : `${p.name || '?'} = ${t.py(`sys.argv[${i + 1}]`)}`);
  });
  return lines.join('\n').replace(/\n+$/, '');
}

export function paramError(p, i, all) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(p.name)) return `Параметр ${i + 1}: назва латиницею, наприклад a або numbers`;
  if (RESERVED.has(p.name)) return `Параметр ${i + 1}: назву «${p.name}» використовувати не можна`;
  if (all.findIndex(o => o.name === p.name) !== i) return `Параметр «${p.name}» повторюється`;
  return null;
}

export function valueError(p, value) {
  const v = (value || '').trim();
  if (p.type === 'int' && !/^-?\d+$/.test(v)) return 'ціле число';
  if (p.type === 'float' && (v === '' || Number.isNaN(Number(v)))) return 'число';
  if (p.type === 'list' && v !== '' && !v.split(/\s+/).every(x => /^-?\d+$/.test(x))) return 'цілі числа через пробіл';
  return null;
}

// Тести старого текстового формату / без параметрів -> рядки форми
function initialParamsAndTests(data) {
  const tests = Array.isArray(data?.tests) ? data.tests.map(t => ({ args: [...(t.args || [])], expected: t.expected || '' })) : [];
  let params = Array.isArray(data?.params) ? data.params.map(p => ({ ...p })) : [];
  const maxArgs = Math.max(0, ...tests.map(t => t.args.length));
  if (!params.length && maxArgs > 0) {
    params = Array.from({ length: maxArgs }, (_, i) => ({ name: `arg${i + 1}`, type: 'str' }));
  }
  tests.forEach(t => { while (t.args.length < params.length) t.args.push(''); });
  return { params, tests };
}

function TaskForm({ initialData, onSubmit, onCancel, courseId }) {
  const init = initialParamsAndTests(initialData);
  const [form, setForm] = useState({
    title: initialData?.title || '',
    description: initialData?.description || '',
    language: initialData?.language || 'python',
    max_score: initialData?.max_score ?? 10,
    has_deadline: !!initialData?.deadline,
    deadline: initialData?.deadline ? initialData.deadline.slice(0, 16) : '',
  });
  const [params, setParams] = useState(init.params);
  const [tests, setTests] = useState(init.tests);
  const set = (field, val) => setForm(prev => ({ ...prev, [field]: val }));

  // старе завдання (вхідні дані / функція) можна зберегти як є
  const isLegacy = ['script', 'function'].includes(initialData?.task_type) && !init.tests.length && !init.params.length;
  const touchedNewFormat = params.length > 0 || tests.length > 0;

  // ---- параметри
  const addParam = () => {
    const used = new Set(params.map(p => p.name));
    const name = ['a', 'b', 'c', 'd', 'n', 'x', 'y', 'z'].find(n => !used.has(n)) || `p${params.length + 1}`;
    setParams(ps => [...ps, { name, type: 'int' }]);
    setTests(ts => ts.map(t => ({ ...t, args: [...t.args, ''] })));
  };
  const updateParam = (i, patch) => setParams(ps => ps.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const removeParam = (i) => {
    setParams(ps => ps.filter((_, j) => j !== i));
    setTests(ts => ts.map(t => ({ ...t, args: t.args.filter((_, j) => j !== i) })));
  };

  // ---- тести
  const addTest = () => setTests(ts => [...ts, { args: params.map(() => ''), expected: '' }]);
  const updateArg = (ti, pi, value) =>
    setTests(ts => ts.map((t, j) => (j === ti ? { ...t, args: t.args.map((a, k) => (k === pi ? value : a)) } : t)));
  const updateExpected = (ti, value) => setTests(ts => ts.map((t, j) => (j === ti ? { ...t, expected: value } : t)));
  const removeTest = (ti) => setTests(ts => ts.filter((_, j) => j !== ti));

  // ---- перевірка
  const paramErrors = params.map((p, i) => paramError(p, i, params)).filter(Boolean);
  const cellError = (ti, pi) => valueError(params[pi], tests[ti].args[pi]);
  const testErrors = tests.flatMap((t, ti) => [
    ...params.map((p, pi) => (cellError(ti, pi) ? `Тест ${ti + 1}: ${p.name} — потрібне ${cellError(ti, pi)}` : null)),
    !t.expected.trim() ? `Тест ${ti + 1}: вкажіть очікуваний результат` : null,
  ]).filter(Boolean);
  const errors = [...paramErrors, ...testErrors];
  const canSave = errors.length === 0;

  const header = buildHeader(form.language, params, form.title, form.description);

  // ---- перевірка тестів на еталонному рішенні
  const [showCheck, setShowCheck] = useState(false);
  const [refCode, setRefCode] = useState('');
  const [checking, setChecking] = useState(false);
  const [check, setCheck] = useState(null);

  const runCheck = async () => {
    setChecking(true);
    setCheck(null);
    try {
      const res = await fetch(`${API_BASE}/api/tasks/check-tests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ language: form.language, params, tests, code: refCode, title: form.title, description: form.description }),
      });
      const data = await res.json();
      setCheck(res.ok ? data : { error: typeof data.detail === 'string' ? data.detail : `HTTP ${res.status}` });
    } catch {
      setCheck({ error: "Помилка з'єднання з сервером" });
    } finally {
      setChecking(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!canSave) return;
    const keepLegacy = isLegacy && !touchedNewFormat;
    await onSubmit({
      ...(keepLegacy ? initialData : {}),
      ...form,
      course_id: courseId,
      task_type: keepLegacy ? initialData.task_type : 'argv',
      params: keepLegacy ? null : params,
      tests: keepLegacy ? null : tests,
      max_score: Number(form.max_score) || 0,
      deadline: form.has_deadline ? form.deadline : null,
    });
  };

  const label = 'text-[9px] font-black uppercase text-slate-400 mb-1 block tracking-widest';
  const input = 'w-full bg-slate-900 p-3 rounded-lg border border-slate-700 outline-none text-xs text-white focus:border-amber-500';
  const cell = (bad) => `w-full bg-slate-950 px-2 py-1.5 rounded-md border outline-none font-mono text-xs ${
    bad ? 'border-rose-500/70 text-rose-200' : 'border-slate-700 text-slate-100 focus:border-emerald-500'}`;
  const smallBtn = 'text-[10px] font-black uppercase tracking-widest px-3 py-1.5 rounded-lg border transition-all';

  return (
    <form onSubmit={handleSubmit} className="bg-slate-800 p-5 rounded-[1.5rem] border border-amber-500/30 mb-8 text-left shadow-2xl w-full">

      {/* Назва */}
      <div className="mb-3">
        <label className={label}>Назва завдання *</label>
        <input className={input} value={form.title} onChange={e => set('title', e.target.value)} required />
      </div>

      {/* Умова */}
      <div className="mb-3">
        <label className={label}>Умова завдання та опис *</label>
        <textarea className={`${input} h-24`} value={form.description} onChange={e => set('description', e.target.value)} required />
      </div>

      {/* Мова */}
      <div className="mb-4">
        <label className={label}>Мова програмування</label>
        <select className={input} value={form.language} onChange={e => { set('language', e.target.value); setCheck(null); }}>
          <option value="python">Python</option>
          <option value="javascript">JavaScript</option>
        </select>
      </div>

      {isLegacy && !touchedNewFormat && (
        <div className="mb-4 p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-300">
          Це завдання створене у старому форматі й працює як раніше.
          Додайте параметри або тести, щоб перевести його у новий формат.
        </div>
      )}

      {/* Параметри */}
      <div className="mb-4 p-4 rounded-xl bg-slate-900/50 border border-slate-700">
        <div className="flex items-center justify-between mb-2">
          <span className="text-[9px] font-black uppercase tracking-widest text-sky-400">Вхідні параметри</span>
          <button type="button" onClick={addParam} className={`${smallBtn} border-sky-500/40 text-sky-300 hover:bg-sky-500/10`}>+ Параметр</button>
        </div>
        {params.length === 0 ? (
          <p className="text-[11px] text-slate-500">Без параметрів програма не залежить від аргументів командного рядка.</p>
        ) : (
          <div className="space-y-2">
            {params.map((p, i) => (
              <div key={i} className="flex items-center gap-2">
                <input value={p.name} onChange={e => updateParam(i, { name: e.target.value.trim() })}
                  placeholder="назва" spellCheck={false}
                  className={`${cell(!!paramError(p, i, params))} max-w-[160px]`} />
                <select value={p.type} onChange={e => updateParam(i, { type: e.target.value })}
                  className="bg-slate-950 px-2 py-1.5 rounded-md border border-slate-700 text-xs text-slate-200 outline-none">
                  {Object.entries(PARAM_TYPES).map(([k, t]) => <option key={k} value={k}>{t.label}</option>)}
                </select>
                <button type="button" onClick={() => removeParam(i)} title="Видалити параметр"
                  className="text-slate-500 hover:text-rose-400 px-2 text-sm">✕</button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Тести */}
      <div className="mb-4 p-4 rounded-xl bg-slate-900/50 border border-slate-700">
        <div className="flex items-center justify-between mb-2">
          <span className="text-[9px] font-black uppercase tracking-widest text-emerald-500">
            Тести <span className="text-slate-500 normal-case tracking-normal font-bold">— приховані від учня</span>
          </span>
          <button type="button" onClick={addTest} className={`${smallBtn} border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10`}>+ Тест</button>
        </div>
        {tests.length === 0 ? (
          <p className="text-[11px] text-slate-500">Без тестів розв'язок завдання не перевіряється автоматично.</p>
        ) : (
          <table className="w-full">
            <thead>
              <tr className="text-[9px] font-black uppercase tracking-widest text-slate-500 text-left">
                <th className="pb-1 pr-2 w-6">№</th>
                {params.map((p, i) => <th key={i} className="pb-1 pr-2 font-mono normal-case tracking-normal">{p.name || '?'}</th>)}
                <th className="pb-1 pr-2">Очікуваний результат</th>
                <th className="pb-1 w-6"></th>
              </tr>
            </thead>
            <tbody>
              {tests.map((t, ti) => (
                <tr key={ti}>
                  <td className="py-1 pr-2 text-[11px] text-slate-600">{ti + 1}</td>
                  {params.map((p, pi) => (
                    <td key={pi} className="py-1 pr-2">
                      <input value={t.args[pi] ?? ''} onChange={e => updateArg(ti, pi, e.target.value)}
                        placeholder={(PARAM_TYPES[p.type] || PARAM_TYPES.str).placeholder} spellCheck={false}
                        className={cell(!!cellError(ti, pi))} />
                    </td>
                  ))}
                  <td className="py-1 pr-2">
                    <input value={t.expected} onChange={e => updateExpected(ti, e.target.value)} spellCheck={false}
                      className={cell(!t.expected.trim())} />
                  </td>
                  <td className="py-1">
                    <button type="button" onClick={() => removeTest(ti)} title="Видалити тест"
                      className="text-slate-500 hover:text-rose-400 px-1 text-sm">✕</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {errors.length > 0 && (
          <ul className="mt-2 space-y-1">
            {errors.slice(0, 5).map((err, i) => <li key={i} className="text-[11px] font-bold text-rose-400">⚠️ {err}</li>)}
          </ul>
        )}
      </div>

      {/* Що бачить учень */}
      {!(isLegacy && !touchedNewFormat) && (
        <div className="mb-4">
          <label className={label}>Заголовок, який учень побачить над своїм кодом (не редагується)</label>
          <pre className="bg-[#1e1e1e] border border-slate-700 rounded-lg p-3 text-xs font-mono text-slate-300 whitespace-pre-wrap">{header}</pre>
        </div>
      )}

      {/* Перевірка на еталонному рішенні */}
      {tests.length > 0 && errors.length === 0 && (
        <div className="mb-4">
          <button type="button" onClick={() => setShowCheck(v => !v)}
            className="text-[10px] font-black uppercase tracking-widest text-sky-400 hover:text-sky-300">
            {showCheck ? '▾' : '▸'} Перевірити тести на своєму рішенні
          </button>
          {showCheck && (
            <div className="mt-2 p-3 rounded-lg bg-slate-900/70 border border-sky-500/30">
              <p className="text-[11px] text-slate-500 mb-2">Напишіть рішення так, як його писатиме учень, — код після заголовка.</p>
              <textarea value={refCode} onChange={e => { setRefCode(e.target.value); setCheck(null); }} spellCheck={false}
                className="w-full bg-slate-950 p-3 rounded-lg border border-slate-700 outline-none h-28 font-mono text-xs text-slate-200 focus:border-sky-500" />
              <button type="button" onClick={runCheck} disabled={checking || !refCode.trim()}
                className="mt-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white px-4 py-2 rounded-lg font-black uppercase text-[10px]">
                {checking ? '⏳ Перевірка...' : '▶ Запустити тести'}
              </button>
              {check?.error && <p className="mt-2 text-[11px] font-bold text-rose-400 whitespace-pre-wrap">⚠️ {check.error}</p>}
              {check?.results && (
                <div className="mt-3">
                  <p className={`text-xs font-black mb-2 ${check.all_passed ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {check.all_passed ? '✅' : '❌'} Пройдено {check.passed} з {check.total}
                  </p>
                  <table className="w-full text-[11px] font-mono">
                    <tbody>
                      {check.results.map(r => (
                        <tr key={r.test} className="border-t border-slate-800 align-top">
                          <td className="py-1 pr-2">{r.status === 'success' ? '✅' : '❌'}</td>
                          <td className="py-1 pr-2 text-slate-400">
                            {params.length ? params.map((p, i) => `${p.name}=${r.args[i]}`).join(', ') : 'без параметрів'}
                          </td>
                          <td className="py-1 pr-2 text-slate-500">очікується <span className="text-emerald-400">{r.expected}</span></td>
                          <td className="py-1 text-slate-500 break-all">
                            отримано <span className={r.status === 'success' ? 'text-emerald-400' : 'text-rose-300'}>
                              {r.error ? r.error.split('\n').filter(Boolean).pop() : (r.actual || '(порожньо)')}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Оцінка */}
      <div className="mb-3">
        <label className={label}>Максимальна оцінка *</label>
        <input type="number" min="0" max="1000" className={input}
          value={form.max_score}
          onChange={e => set('max_score', e.target.value === '' ? '' : Number(e.target.value))} required />
        <span className="text-[9px] text-slate-500 block mt-1">
          {tests.length > 0
            ? 'Усі тести пройдено — учень отримає максимальну оцінку, ні — 0.'
            : "Без тестів розв'язок завдання не перевіряється автоматично — оцінку виставляє вчитель."}
        </span>
      </div>

      {/* Кінцевий термін */}
      <div className="mb-4">
        <label className={label}>Кінцевий термін виконання</label>
        <div className="p-3 bg-slate-900/50 rounded-xl border border-slate-700 flex flex-col justify-center min-h-[50px]">
          <div className="flex items-center gap-3">
            <input type="checkbox" checked={form.has_deadline} onChange={e => set('has_deadline', e.target.checked)}
              className="w-4 h-4 accent-amber-500 cursor-pointer" />
            <span className="text-[9px] font-black uppercase tracking-widest text-amber-500">Встановити кінцевий термін</span>
          </div>
          {form.has_deadline && (
            <input type="datetime-local" className="w-full bg-slate-900 p-2 mt-2 rounded-lg border border-amber-500/30 text-xs text-white outline-none"
              value={form.deadline} onChange={e => set('deadline', e.target.value)} required={form.has_deadline} />
          )}
        </div>
      </div>

      <div className="flex gap-3">
        <button type="submit" disabled={!canSave}
          className="flex-1 bg-emerald-600 disabled:opacity-40 disabled:cursor-not-allowed text-white py-3 rounded-xl font-black uppercase text-xs hover:bg-emerald-500 transition-all shadow-xl shadow-emerald-600/20">
          {initialData?.id ? 'Зберегти зміни' : 'Опублікувати завдання'}
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel}
            className="px-6 bg-transparent border border-slate-700 text-slate-400 py-3 rounded-xl font-black uppercase text-xs hover:bg-slate-700/30 transition-all">
            Скасувати
          </button>
        )}
      </div>
    </form>
  );
}

export default TaskForm;
