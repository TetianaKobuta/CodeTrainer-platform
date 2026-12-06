/* eslint-disable no-unused-vars, react-hooks/exhaustive-deps */
import React, { useState, useEffect, useRef } from 'react';
import Editor from '@monaco-editor/react';
import { API_BASE } from '../config';
import { useTheme } from '../theme';

// Нові завдання (параметри + приховані тести): над кодом учня є незмінний заголовок
// з import і читанням параметрів; сервер виконує "заголовок + код учня".
const isArgvTask = (task) => task?.task_type === 'argv' || typeof task?.header === 'string';

const PARAM_LABELS = {
  int: 'ціле число',
  float: 'дробове число',
  str: 'рядок',
  list: 'список цілих чисел',
};
const PARAM_EXAMPLES = { int: '5', float: '2.5', str: 'текст', list: '"1 2 3"' };

const EDITOR_LINE_HEIGHT = 22;

function TaskSolver({ predefinedTask = null, onBack = null, initialCode = '', submission = null }) {
  const [courses, setCourses] = useState([]);
  const [selectedCourse, setSelectedCourse] = useState(null);
  const [tasks, setTasks] = useState([]);

  const [selectedTask, setSelectedTask] = useState(predefinedTask);
  const [code, setCode] = useState(initialCode || '');
  const editorTheme = useTheme() === 'light' ? 'vs' : 'vs-dark';
  const [headerOpen, setHeaderOpen] = useState(true);    // заголовок над кодом можна згорнути
  const [userInput, setUserInput] = useState('');
  const [runArgs, setRunArgs] = useState('');            // аргументи для кнопки «Запустити»
  const [argsHint, setArgsHint] = useState(false);       // підсвітити поле аргументів
  const [consoleOutput, setConsoleOutput] = useState('');
  const [testResults, setTestResults] = useState([]);
  const [isRunning, setIsRunning] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitStatus, setSubmitStatus] = useState(null);  // null | 'success' | 'fail'
  const [alreadySubmitted, setAlreadySubmitted] = useState(false);
  const [serverStatus, setServerStatus] = useState(null);  // статус рішення на сервері (submitted | returned | closed)
  const consoleEndRef = useRef(null);

  // коментарі вчителя до рішення (панель у лівій колонці)
  const [subId, setSubId] = useState(submission?.id || null);
  const [comments, setComments] = useState([]);
  const [reply, setReply] = useState('');
  const [replyError, setReplyError] = useState('');
  const [sendingReply, setSendingReply] = useState(false);
  const commentsBoxRef = useRef(null);
  const lastCommentsCount = useRef(0);


  useEffect(() => {
    fetch(`${API_BASE}/api/courses`).then(r => r.json()).then(data => setCourses(Array.isArray(data) ? data : []));
  }, []);

  useEffect(() => {
    if (selectedCourse) {
      fetch(`${API_BASE}/api/courses/${selectedCourse.id}/tasks`).then(r => r.json()).then(data => setTasks(Array.isArray(data) ? data : []));
    }
  }, [selectedCourse]);

  useEffect(() => {
    if (predefinedTask) {
      setSelectedTask(predefinedTask);
      setUserInput(predefinedTask.input_data || "");
      setConsoleOutput('');
      setTestResults([]);
      setSubmitStatus(null);
    }
  }, [predefinedTask]);

  useEffect(() => {
    if (selectedTask) {
      checkSubmission();
    }
  }, [selectedTask]);

  useEffect(() => {
    // Автоскрол консолі вниз
    consoleEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [consoleOutput]);

  // коментарі оновлюються автоматично кожні 5 секунд
  useEffect(() => {
    if (!subId) return;
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch(`${API_BASE}/api/submissions/${subId}/comments`);
        const data = await res.json();
        if (!cancelled && Array.isArray(data)) {
          setComments(prev =>
            prev.length === data.length && prev[prev.length - 1]?.id === data[data.length - 1]?.id ? prev : data);
        }
      } catch (err) { console.error(err); }
    };
    load();
    const timer = setInterval(load, 5000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [subId]);

  // прокручуємо лише блок коментарів, коли з'являється новий
  useEffect(() => {
    if (comments.length > lastCommentsCount.current && commentsBoxRef.current) {
      commentsBoxRef.current.scrollTo({ top: commentsBoxRef.current.scrollHeight, behavior: 'smooth' });
    }
    lastCommentsCount.current = comments.length;
  }, [comments.length]);

  const sendReply = async () => {
    const value = reply.trim();
    if (!value || sendingReply || !subId) return;
    setSendingReply(true);
    setReplyError('');
    try {
      const res = await fetch(`${API_BASE}/api/submissions/${subId}/comments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          author_nickname: localStorage.getItem('nickname') || '',
          author_role: 'student',
          text: value,
        }),
      });
      if (res.ok) {
        setReply('');
        const r = await fetch(`${API_BASE}/api/submissions/${subId}/comments`);
        const d = await r.json();
        if (Array.isArray(d)) setComments(d);
      } else {
        const e = await res.json().catch(() => ({}));
        setReplyError(typeof e.detail === 'string' ? e.detail : 'Не вдалося надіслати коментар');
        if (res.status === 409) setServerStatus('closed');
      }
    } catch {
      setReplyError("Помилка з'єднання з сервером");
    } finally {
      setSendingReply(false);
    }
  };

  const fmtTime = (d) =>
    d ? new Date(d).toLocaleString('uk-UA', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';

  const handleTaskSelect = (task) => {
    setSelectedTask(task);
    setUserInput(task.input_data || "");

    if (task.language === 'javascript') {
      setCode(`function solution() {\n\n}`);
    } else {
      setCode(`# Write your solution here\n\n`);
    }

    setConsoleOutput('');
    setTestResults([]);
    setSubmitStatus(null);
    setAlreadySubmitted(false);
  };

  const checkSubmission = async () => {
    try {
      if (!selectedTask) return;
      const nickname = localStorage.getItem('nickname');
      if (!nickname) return;
      const res = await fetch(`${API_BASE}/api/submissions/check?task_id=${selectedTask.id}&nickname=${encodeURIComponent(nickname)}`);
      const data = await res.json();
      // для повернутого завдання submitted = false, тож учень може виправити й здати знову
      setAlreadySubmitted(!!data.submitted);
      setServerStatus(data.status || null);
    } catch (err) {
      console.error(err);
    }
  };

  const executeCode = async () => {
    const payload = new FormData();
    payload.append('task_id', selectedTask.id);
    payload.append('code', code);
    payload.append('user_input', userInput);
    payload.append('args', runArgs);

    const res = await fetch(`${API_BASE}/api/run`, { method: 'POST', body: payload });
    return await res.json();
  };

  const argvMode = isArgvTask(selectedTask);
  const params = Array.isArray(selectedTask?.params) ? selectedTask.params : [];
  const header = selectedTask?.header || '';
  // кількість рядків заголовка: код учня починається з рядка headerLines + 1
  const headerLines = argvMode ? (header.match(/\n/g) || []).length : 0;

  // Кнопка "Запустити" — просто виводить результат у консоль
  const runCode = async () => {
    if (!selectedTask) return;
    setIsRunning(true);
    setConsoleOutput('⏳ Виконання...\n');
    try {
      if (argvMode) {
        const data = await executeCode();
        if (data.status === 'done') {
          const out = (data.output || '').replace(/\n$/, '');
          // параметри є, а значень учень не ввів (або ввів не всі) -> пояснюємо, що робити
          const given = (data.args || []).length;
          const hint = params.length > 0 && given < params.length && data.error
            ? `\n\n💡 Задача має ${params.length} параметр(и): ${params.map(p => p.name).join(', ')}, а введено значень: ${given}.\n` +
              `   Введіть значення через пробіл у рядку «Аргументи» над консоллю і натисніть Enter.`
            : '';
          setConsoleOutput(`${out || (data.error ? '' : '(програма нічого не вивела)')}` +
            (data.error ? `${out ? '\n' : ''}❌ ${data.error}` : '') + hint);
          setArgsHint(!!hint);
        } else {
          setConsoleOutput(`❌ Помилка:\n${data.output}`);
        }
        return;
      }
      const data = await executeCode();

      if (data.status === "done") {
        const outputs = data.results.map((r, i) => {
          const argStr = r.args?.join(' ') || '';
          return `[Запуск ${i + 1}] args: ${argStr}\n→ ${r.actual}`;
        });
        setConsoleOutput(outputs.join('\n\n') || data.output || '(немає виводу)');
      } else {
        setConsoleOutput(`❌ Помилка:\n${data.output}`);
      }
    } catch (err) {
      setConsoleOutput("❌ Помилка з'єднання з сервером");
    } finally {
      setIsRunning(false);
    }
  };

  // Кнопка "Відправити на перевірку".
  // Нові завдання: код одразу відправляється, приховані тести запускає сервер,
  // а учень результату не бачить — оцінку побачить, коли вчитель завершить перевірку.
  const handleSubmit = async () => {
    if (alreadySubmitted) return;
    if (argvMode) {
      setIsSubmitting(true);
      setConsoleOutput('⏳ Відправлення...\n');
      try {
        const res = await fetch(`${API_BASE}/api/submit`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            task_id: selectedTask.id,
            student_nickname: localStorage.getItem('nickname') || 'Гість',
            code,
          }),
        });
        const result = await res.json();
        if (result.status === 'success') {
          setAlreadySubmitted(true);
          setServerStatus('submitted');
          if (result.id) setSubId(result.id);
          setConsoleOutput('📤 Рішення відправлено на перевірку.\nОцінку буде видно, коли вчитель завершить перевірку.');
        } else {
          setConsoleOutput(`⚠️ ${result.message || (typeof result.detail === 'string' ? result.detail : '') || 'Не вдалося відправити рішення'}`);
        }
      } catch {
        setConsoleOutput("❌ Помилка з'єднання з сервером");
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

    // старі завдання — як раніше: спочатку тести, потім відправлення
    setIsSubmitting(true);
    setSubmitStatus(null);
    setConsoleOutput('⏳ Перевірка на тестах...\n');
    try {
      const runData = await executeCode();

      let allPassed = false;
      let testLog = '';

      if (runData.status === "done") {
        allPassed = runData.all_passed;
        testLog = runData.results.map((r, i) =>
          `Тест ${i + 1}: ${r.status === 'success' ? '✅' : '❌'} | Очікувано: ${r.expected} | Отримано: ${r.actual}`
        ).join('\n');
        setConsoleOutput(`📋 Результати перевірки:\n${testLog}\n\n${allPassed ? '✅ Всі тести пройдено!' : '❌ Деякі тести не пройдено.'}`);
        setTestResults(runData.results);
      } else {
        setConsoleOutput(`❌ Помилка виконання:\n${runData.output}`);
        setIsSubmitting(false);
        return;
      }

      // Надсилаємо незалежно від результату (оцінку рахує сервер: тести пройдено — максимум, ні — 0)
      const submitRes = await fetch(`${API_BASE}/api/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          task_id: selectedTask.id,
          student_nickname: localStorage.getItem('nickname') || 'Гість',
          code: code,
          is_correct: allPassed ? 1 : 0
        })
      });
      const result = await submitRes.json();
      if (result.status === "success") {
        setSubmitStatus((result.is_correct ?? (allPassed ? 1 : 0)) ? 'success' : 'fail');
        setAlreadySubmitted(true);
        setServerStatus('submitted');
        if (result.id) setSubId(result.id);
      } else {
        setConsoleOutput(prev => `${prev}\n\n⚠️ ${result.message || (typeof result.detail === 'string' ? result.detail : '') || 'Не вдалося відправити рішення'}`);
      }
    } catch (err) {
      setConsoleOutput("❌ Помилка з'єднання з сервером");
    } finally {
      setIsSubmitting(false);
    }
  };

  if (selectedTask) {
    return (
      <div className="fixed inset-0 bg-[#1e1e1e] z-50 flex flex-col font-sans text-white text-left">
        {/* Топ-бар */}
        <div className="min-h-[3.5rem] border-b border-[#333] flex flex-wrap items-center justify-between gap-2 px-3 md:px-6 py-2 bg-[#252526]">
          <button
            onClick={() => { if (onBack) onBack(); else setSelectedTask(null); }}
            className="text-slate-400 hover:text-white font-bold text-xs uppercase transition-colors"
          >
            ← НАЗАД
          </button>

          <span className="text-amber-400 font-black text-sm uppercase italic hidden md:block">{selectedTask.title}</span>

          <div className="flex flex-wrap justify-end gap-2 md:gap-3 items-center">
            {serverStatus === 'returned' && !alreadySubmitted && (
              <div className="px-2 md:px-4 py-1.5 md:py-2 rounded-lg text-[10px] md:text-xs font-black uppercase bg-amber-600/20 text-amber-300 border border-amber-500/40">
                ↩️ Повернено вчителем — виправте й відправте знову
              </div>
            )}

            {alreadySubmitted && (
              <div className={`px-2 md:px-4 py-1.5 md:py-2 rounded-lg text-[10px] md:text-xs font-black uppercase ${
                serverStatus === 'closed'
                  ? 'bg-emerald-800 text-emerald-100'
                  : 'bg-amber-600/20 text-amber-300 border border-amber-500/40'}`}>
                {serverStatus === 'closed' ? '🏁 Завдання завершене' : '📤 Відправлено на перевірку'}
              </div>
            )}

            <button
              onClick={runCode}
              disabled={isRunning || isSubmitting || alreadySubmitted}
              className="bg-emerald-600 hover:bg-emerald-500 text-white disabled:opacity-40 px-4 md:px-6 py-2 md:py-1.5 rounded-lg font-bold text-xs uppercase transition-colors"
            >
              {isRunning ? '⏳ Виконання...' : '▶ Запустити'}
            </button>

            {!alreadySubmitted && (
              <button
                onClick={handleSubmit}
                disabled={isRunning || isSubmitting}
                className="bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-black px-4 md:px-6 py-2 md:py-1.5 rounded-lg font-bold text-xs uppercase shadow-lg transition-colors"
              >
                {isSubmitting ? '⏳ Відправлення...' : <>📤 <span className="hidden sm:inline">Відправити на перевірку</span><span className="sm:hidden">Здати</span></>}
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-col md:flex-row flex-1 overflow-y-auto md:overflow-hidden">
          {/* Бічна панель: опис завдання + коментарі вчителя */}
          <div className="w-full md:w-[30%] md:min-w-[300px] md:max-w-[460px] shrink-0 max-h-[45vh] md:max-h-none border-b md:border-b-0 md:border-r border-[#333] bg-[#252526] flex flex-col overflow-hidden">
            <div className={`p-6 overflow-y-auto flex flex-col gap-4 ${subId ? 'max-h-[40%] shrink-0' : 'flex-1'}`}>
              <h1 className="text-xl font-black uppercase text-amber-500 italic">{selectedTask.title}</h1>
              <div className="text-slate-300 text-sm whitespace-pre-line leading-relaxed">{selectedTask.description}</div>

              {argvMode && (
                <div className="rounded-xl border border-sky-500/30 bg-sky-500/5 p-4 text-xs text-slate-300 leading-relaxed">
                  <div className="text-[10px] font-black uppercase tracking-widest text-sky-400 mb-2">Вхідні параметри</div>
                  {params.length === 0 ? (
                    <p className="text-slate-400">Без параметрів програма не залежить від аргументів командного рядка.</p>
                  ) : (
                    <>
                      <ul className="space-y-1.5">
                        {params.map(p => (
                          <li key={p.name} className="flex items-baseline gap-2">
                            <code className="text-amber-300 font-mono text-sm">{p.name}</code>
                            <span className="text-slate-400">— {PARAM_LABELS[p.type] || p.type}</span>
                          </li>
                        ))}
                      </ul>
                      <p className="mt-3 text-slate-500">
                        Змінні вже створені в заголовку над вашим кодом — просто використовуйте їх.
                      </p>
                    </>
                  )}
                </div>
              )}
            </div>

            {subId && (
              <div className="flex-1 min-h-0 flex flex-col border-t border-[#333] bg-[#1f1f20]">
                <div className="shrink-0 px-4 pt-4 pb-2 flex items-center justify-between">
                  <span className="text-[10px] font-black uppercase tracking-widest text-amber-500">
                    💬 Коментарі ({comments.length})
                  </span>
                  {serverStatus === 'returned' && !alreadySubmitted && (
                    <span className="text-[9px] font-black uppercase text-rose-300 bg-rose-500/10 border border-rose-500/30 px-2 py-0.5 rounded-full">
                      Повернено
                    </span>
                  )}
                </div>

                {serverStatus === 'returned' && !alreadySubmitted && (
                  <p className="shrink-0 px-4 pb-2 text-[11px] text-rose-300/90 leading-snug">
                    Вчитель повернув завдання. Прочитайте коментарі, виправте код і відправте знову.
                  </p>
                )}

                <div ref={commentsBoxRef} className="flex-1 min-h-0 overflow-y-auto px-4 pb-3 space-y-2">
                  {comments.length === 0 ? (
                    <div className="text-xs text-slate-600 italic">Коментарів ще немає</div>
                  ) : comments.map(c => {
                    const fromTeacher = c.author_role === 'teacher';
                    return (
                      <div key={c.id}
                        className={`rounded-xl p-3 border ${fromTeacher ? 'bg-amber-500/5 border-amber-500/25' : 'bg-sky-500/5 border-sky-500/20'}`}>
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <span className={`text-[10px] font-black uppercase tracking-widest ${fromTeacher ? 'text-amber-400' : 'text-sky-400'}`}>
                            {fromTeacher ? 'Вчитель' : 'Ви'}
                          </span>
                          <span className="text-[9px] text-slate-600 font-bold">{fmtTime(c.created_at)}</span>
                        </div>
                        <p className="text-sm text-slate-200 whitespace-pre-wrap break-words">{c.text}</p>
                      </div>
                    );
                  })}
                </div>

                <div className="shrink-0 p-3 border-t border-[#333]">
                  {replyError && <p className="text-rose-400 text-xs font-bold mb-2">{replyError}</p>}
                  {serverStatus === 'closed' ? (
                    <div className="text-center text-[10px] text-slate-500 font-black uppercase tracking-widest py-2">
                      🏁 Завдання завершене — коментарі вимкнено
                    </div>
                  ) : (
                    <div className="flex gap-2 items-end">
                      <textarea
                        value={reply}
                        onChange={e => { setReply(e.target.value); setReplyError(''); }}
                        onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) sendReply(); }}
                        placeholder="Відповісти вчителю... (Ctrl+Enter)"
                        maxLength={2000}
                        className="flex-1 bg-[#1e1e1e] border border-[#3a3a3a] rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-amber-500 h-16 resize-none"
                      />
                      <button
                        onClick={sendReply}
                        disabled={sendingReply || !reply.trim()}
                        className="bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-black px-3 py-2 rounded-lg font-black text-[10px] uppercase transition-all"
                      >
                        {sendingReply ? '...' : 'Надіслати'}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Права частина: Редактор + Консоль */}
          <div className="flex-1 flex flex-col overflow-hidden min-h-[85vh] md:min-h-0">
            {/* Заголовок програми: import і параметри — лише для читання, можна згорнути */}
            {argvMode && header.trim() && (
              <div className="shrink-0 border-b-[3px] border-[#4a4a4a] bg-[#1b1b1b]">
                <button
                  onClick={() => setHeaderOpen(o => !o)}
                  className="w-full flex items-center justify-between px-4 h-8 text-[10px] font-black uppercase tracking-widest text-slate-400 hover:text-slate-200 bg-[#252526]"
                >
                  <span>{headerOpen ? '▾' : '▸'} Заголовок програми · рядки 1–{headerLines}</span>
                  <span className="text-slate-600 normal-case tracking-normal font-bold">🔒 не редагується</span>
                </button>
                {headerOpen && (
                  <div style={{ height: headerLines * EDITOR_LINE_HEIGHT + 8 }} className="opacity-80">
                    <Editor
                      height="100%"
                      theme={editorTheme}
                      path={`header-${selectedTask.id}`}
                      keepCurrentModel={false}
                      language={selectedTask?.language || 'python'}
                      value={header.replace(/\n$/, '')}
                      options={{
                        readOnly: true, domReadOnly: true, fontSize: 15, lineHeight: EDITOR_LINE_HEIGHT,
                        minimap: { enabled: false }, scrollBeyondLastLine: false, renderLineHighlight: 'none',
                        scrollbar: { vertical: 'hidden', horizontal: 'hidden', handleMouseWheel: false },
                        overviewRulerLanes: 0, folding: false, contextmenu: false, padding: { top: 4 },
                        lineNumbersMinChars: 3, lineDecorationsWidth: 10,
                      }}
                    />
                  </div>
                )}
              </div>
            )}

            {/* Редактор коду учня */}
            <div className="flex-1 relative overflow-hidden">
              <Editor
                height="100%"
                theme={editorTheme}
                path={`student-${selectedTask.id}`}
                keepCurrentModel={false}
                language={selectedTask?.language || "python"}
                value={code}
                onChange={v => setCode(v ?? '')}
                options={{
                  fontSize: 15, lineHeight: EDITOR_LINE_HEIGHT, minimap: { enabled: false }, scrollBeyondLastLine: false,
                  // нумерація продовжує заголовок, тож рядок у повідомленні про помилку збігається з видимим
                  lineNumbers: argvMode ? (n => String(n + headerLines)) : 'on',
                  padding: { top: 4 },
                  // однакова ширина колонки номерів, щоб код учня стояв рівно під заголовком
                  ...(argvMode ? { folding: false, lineNumbersMinChars: 3, lineDecorationsWidth: 10 } : {}),
                }}
              />
              {argvMode && !code.trim() && (
                <div className="pointer-events-none absolute top-1 left-[38px] text-slate-600 font-mono text-[15px] leading-[22px]">
                  {selectedTask.language === 'javascript' ? '// ' : '# '}
                  Пишіть свій код тут{params.length ? ` — ${params.map(p => p.name).join(', ')} уже готові` : ''}
                </div>
              )}
            </div>

            {/* Консоль виводу */}
            <div className="h-2/5 border-t-4 border-[#333] bg-[#0d0d0d] flex flex-col overflow-hidden">
              <div className="h-8 min-h-[2rem] bg-[#1a1a1a] flex items-center justify-between px-4 border-b border-[#2a2a2a]">
                <span className="text-[10px] font-black uppercase text-amber-500 tracking-wider">Консоль</span>
                <button
                  onClick={() => setConsoleOutput('')}
                  className="text-[10px] text-slate-600 hover:text-slate-400 font-bold uppercase transition-colors"
                >
                  Очистити
                </button>
              </div>
              {argvMode && params.length > 0 && (
                <div className={`flex items-center gap-2 px-4 py-2 bg-[#141414] border-b font-mono text-xs transition-colors ${
                  argsHint ? 'border-amber-500 ring-1 ring-amber-500/60' : 'border-[#2a2a2a]'}`}>
                  <span className="text-slate-500 whitespace-nowrap font-sans font-bold text-[10px] uppercase tracking-widest">Аргументи:</span>
                  <input
                    value={runArgs}
                    onChange={e => { setRunArgs(e.target.value); setArgsHint(false); }}
                    onKeyDown={e => { if (e.key === 'Enter' && !isRunning && !alreadySubmitted) runCode(); }}
                    placeholder={`${params.map(p => p.name).join(' ')}   (через пробіл, наприклад: ${params.map(p => PARAM_EXAMPLES[p.type] || '1').join(' ')})`}
                    spellCheck={false}
                    className="flex-1 bg-transparent outline-none text-amber-300 placeholder:text-slate-500"
                  />
                  <span className="text-[9px] text-slate-600 uppercase font-sans font-bold whitespace-nowrap">Enter — запустити</span>
                </div>
              )}
              <div className="flex-1 overflow-y-auto p-4 font-mono text-xs leading-relaxed">
                {consoleOutput ? (
                  <pre className="text-emerald-300 whitespace-pre-wrap break-words">{consoleOutput}</pre>
                ) : (
                  <span className="text-slate-700 italic">
                    {argvMode && params.length > 0
                      ? 'Введіть значення параметрів вище й натисніть «Запустити», щоб побачити вивід програми...'
                      : 'Натисніть «Запустити», щоб побачити вивід програми...'}
                  </span>
                )}
                <div ref={consoleEndRef} />
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Список модулів
  return (
    <div className="p-10 bg-slate-900 min-h-screen text-white text-left">
      <h1 className="text-4xl font-black mb-10 uppercase italic">Навчальні <span className="text-amber-500">Модулі</span></h1>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {courses.map(c => (
          <div key={c.id} onClick={() => setSelectedCourse(c)} className="bg-[#1e1e1e] p-8 rounded-[2rem] border border-slate-800 hover:border-amber-500 cursor-pointer transition-all">
            <h2 className="text-2xl font-black uppercase tracking-tight">{c.name}</h2>
            <p className="text-slate-500 text-xs mt-4 font-bold">{c.description}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

export default TaskSolver;
