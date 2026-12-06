import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import CourseJournal from './CourseJournal';
import CourseStats from './CourseStats';
import TaskForm from '../components/TaskForm';
import { API_BASE } from '../config';
import { logout } from '../auth';


// 1 тест, 2 тести, 5 тестів
const plural = (n, one, few, many) => {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
};

// вкладки сторінки курсу: /courses/:id, /courses/:id?tab=journal, /courses/:id?tab=stats
const COURSE_TABS = [
  { key: 'tasks', mode: 'settings', label: 'Завдання' },
  { key: 'journal', mode: 'check', label: 'Журнал' },
  { key: 'stats', mode: 'stats', label: 'Статистика' },
];

// view (з маршруту): null | 'new_course' | 'edit_course' | 'new_task' | 'edit_task'
// Кожен екран має свою адресу, тож посилання можна скопіювати й відкрити в іншій вкладці:
//   /courses, /courses/new, /courses/:id, /courses/:id?tab=journal|stats,
//   /courses/:id/edit, /courses/:id/tasks/new, /tasks/:taskId/edit
function CoursesManager({ view = null }) {
  const { courseId: courseIdParam, taskId } = useParams();
  const [searchParams] = useSearchParams();
  const [courses, setCourses]         = useState([]);
  const [coursesLoaded, setCoursesLoaded] = useState(false);
  const [isLoading, setIsLoading]     = useState(false);
  const [tasks, setTasks]             = useState([]);
  const [editingTask, setEditingTask] = useState(null);      // для /tasks/:taskId/edit
  const [editingTaskError, setEditingTaskError] = useState('');
  const [courseData, setCourseData]   = useState({ id: null, name: '', description: '', group_codes: [], join_code: '' });
  const [classSearch, setClassSearch] = useState('');
  const [showClassDropdown, setShowClassDropdown] = useState(false);
  const [availableClasses, setAvailableClasses]   = useState([]);

  // 'checking' | 'pending' | 'approved' — вчитель працює лише після підтвердження адміном
  const [accessStatus, setAccessStatus] = useState('checking');

  const navigate    = useNavigate();
  const dropdownRef = useRef(null);

  useEffect(() => {
    const role = localStorage.getItem('role');
    if (role !== 'admin' && role !== 'teacher') {
      navigate('/login');
    }
  }, [navigate]);

  useEffect(() => {
    const handler = (e) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target))
        setShowClassDropdown(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const handleLogout = () => { logout(); navigate('/login'); };

  // Перевірка підтвердження акаунта + автооновлення кожні 5 с
  useEffect(() => {
    const role = localStorage.getItem('role');
    const nickname = localStorage.getItem('nickname');

    if (role === 'admin') { setAccessStatus('approved'); return; }

    let cancelled = false;
    const checkApproval = async () => {
      try {
        const res = await fetch(`${API_BASE}/api/admin/pending-users`);
        if (!res.ok) throw new Error('status ' + res.status);
        const users = await res.json();
        const me = users.find(u => u.nickname === nickname);
        const ok = !!me && (me.is_approved === 1 || me.is_approved === true || me.is_approved === '1');
        if (!cancelled) setAccessStatus(ok ? 'approved' : 'pending');
      } catch (err) {
        console.error('Помилка перевірки статусу:', err);
        if (!cancelled) setAccessStatus(prev => (prev === 'checking' ? 'pending' : prev));
      }
    };

    checkApproval();
    const timer = setInterval(checkApproval, 5000);
    return () => { cancelled = true; clearInterval(timer); };
  }, []);

  const fetchCourses = async () => {
    try {
      // вчитель бачить лише свої курси, адмін — усі
      const role = localStorage.getItem('role');
      const nickname = localStorage.getItem('nickname') || '';
      const query = role === 'teacher' ? `?teacher=${encodeURIComponent(nickname)}` : '';
      const r = await fetch(`${API_BASE}/api/courses${query}`);
      if (!r.ok) throw new Error('Помилка завантаження курсів');
      const data = await r.json();
      setCourses(data.map(c => ({
        ...c,
        group_codes: c.group_code
          ? c.group_code.split(',').map(g => g.trim()).filter(Boolean)
          : [],
        join_code: c.join_code || ''
      })));
    } catch (err) { console.error(err); }
    finally { setCoursesLoaded(true); }
  };

  const fetchAvailableClasses = async () => {
    try {
      const res = await fetch(`${API_BASE}/api/admin/groups`);
      if (!res.ok) return;
      const data = await res.json();
      const names = (Array.isArray(data) ? data : [])
        .map(c => (typeof c === 'string' ? c : c?.name || ''))
        .filter(Boolean);
      setAvailableClasses(names);
    } catch (err) { console.error('Помилка завантаження класів:', err); }
  };

  const fetchTasks = async (courseId) => {
    if (!courseId) return;
    setIsLoading(true);
    setTasks([]);
    try {
      // include_tests=true — вчитель бачить тести (учням вони не віддаються)
      const r = await fetch(`${API_BASE}/api/tasks?course_id=${courseId}&include_tests=true`);
      const data = await r.json();
      if (Array.isArray(data)) {
        setTasks(data.filter(t => Number(t.course_id) === Number(courseId)).sort((a, b) => b.id - a.id));
      }
    } catch (err) { console.error(err); }
    finally { setIsLoading(false); }
  };

  useEffect(() => {
    if (accessStatus === 'approved') {
      fetchCourses();
      fetchAvailableClasses();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessStatus]);

  // для /tasks/:taskId/edit курс береться із самого завдання
  const courseId = courseIdParam || (editingTask ? String(editingTask.course_id) : undefined);

  // відкритий курс береться з адреси сторінки
  const selectedCourse = courseId ? courses.find(c => String(c.id) === String(courseId)) || null : null;
  const activeTab = COURSE_TABS.find(t => t.key === searchParams.get('tab')) || COURSE_TABS[0];
  let mode = 'list';
  if (view === 'new_course' || view === 'edit_course') mode = 'edit_course';
  else if (view === 'new_task' || view === 'edit_task') mode = view;
  else if (courseId) mode = activeTab.mode;
  const openCourse = (id, tab = 'tasks') => navigate(tab === 'tasks' ? `/courses/${id}` : `/courses/${id}?tab=${tab}`);

  useEffect(() => {
    if (courseIdParam && !view && accessStatus === 'approved') fetchTasks(courseIdParam);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [courseIdParam, view, accessStatus]);

  // форма курсу: /courses/new — порожня, /courses/:id/edit — дані курсу
  useEffect(() => {
    if (view === 'new_course') {
      setCourseData({ id: null, name: '', description: '', group_codes: [], join_code: '' });
      setClassSearch('');
    } else if (view === 'edit_course' && selectedCourse) {
      setCourseData(selectedCourse);
      setClassSearch('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, selectedCourse?.id]);

  // /tasks/:taskId/edit — завантажуємо завдання разом із тестами
  useEffect(() => {
    setEditingTask(null);
    setEditingTaskError('');
    if (view !== 'edit_task' || !taskId || accessStatus !== 'approved') return;
    fetch(`${API_BASE}/api/tasks/${taskId}?include_tests=true`)
      .then(r => (r.ok ? r.json() : Promise.reject(new Error(r.status === 404 ? 'Завдання не знайдено' : `HTTP ${r.status}`))))
      .then(setEditingTask)
      .catch(e => setEditingTaskError(e.message));
  }, [view, taskId, accessStatus]);

  const handleCourseSubmit = async (e) => {
    e.preventDefault();
    const method = courseData.id ? 'PUT' : 'POST';
    const url    = courseData.id ? `${API_BASE}/api/courses/${courseData.id}` : `${API_BASE}/api/courses`;
    const payload = {
      name:        courseData.name,
      description: courseData.description,
      join_code:   courseData.join_code,
      group_code:  courseData.group_codes.join(', '),
      teacher_nickname: localStorage.getItem('nickname') || ''
    };
    try {
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (!res.ok) {
        const e = await res.json().catch(() => ({}));
        alert('Помилка збереження курсу: ' + (typeof e.detail === 'string' ? e.detail : `HTTP ${res.status}`));
        return;
      }
      const saved = await res.json().catch(() => ({}));
      await fetchCourses();
      navigate(courseData.id ? `/courses/${courseData.id}` : (saved.id ? `/courses/${saved.id}` : '/courses'));
    } catch (err) { console.error(err); }
  };

  const handleCreateTask = async (payload) => {
    try {
      const res = await fetch(`${API_BASE}/api/tasks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (!res.ok) {
        const e = await res.json().catch(() => ({}));
        alert('Помилка збереження: ' + (typeof e.detail === 'string' ? e.detail : `HTTP ${res.status}`));
        return;
      }
      navigate(`/courses/${courseId}`);
    } catch (err) { console.error(err); }
  };

  const handleUpdateTask = async (payload) => {
    try {
      const res = await fetch(`${API_BASE}/api/tasks/${editingTask.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (!res.ok) {
        const e = await res.json().catch(() => ({}));
        alert('Помилка збереження: ' + (typeof e.detail === 'string' ? e.detail : `HTTP ${res.status}`));
        return;
      }
      navigate(`/courses/${editingTask.course_id}`);
    } catch (err) { console.error(err); }
  };

  const handleDeleteTask = async (taskId) => {
    if (!window.confirm('Видалити завдання? Учні втратять до нього доступ!')) return;
    try {
      const res = await fetch(`${API_BASE}/api/tasks/${taskId}`, { method: 'DELETE' });
      if (res.ok) setTasks(prev => prev.filter(t => t.id !== taskId));
      else alert('Помилка сервера при видаленні.');
    } catch (err) { console.error(err); }
  };

  const toggleClass = (name) => {
    setCourseData(prev => ({
      ...prev,
      group_codes: prev.group_codes.includes(name)
        ? prev.group_codes.filter(c => c !== name)
        : [...prev.group_codes, name]
    }));
  };

  const filteredClasses = availableClasses.filter(name =>
    name.toLowerCase().includes(classSearch.toLowerCase())
  );

  // ---------- Екрани очікування / завантаження ----------
  if (accessStatus === 'checking') {
    return (
      <div className="min-h-screen bg-[#0f172a] flex items-center justify-center">
        <div className="text-amber-500 font-black uppercase animate-pulse tracking-widest">Завантаження...</div>
      </div>
    );
  }

  if (accessStatus === 'pending') {
    return (
      <div className="min-h-screen bg-[#0f172a] text-white flex flex-col items-center justify-center text-center px-4">
        <div className="text-8xl mb-6 animate-pulse">⏳</div>
        <h1 className="text-3xl md:text-4xl font-black uppercase italic tracking-tight text-amber-500 mb-4">
          Очікуйте підтвердження
        </h1>
        <p className="text-slate-400 font-bold max-w-md text-sm md:text-base mb-6">
          Ваш акаунт вчителя ще не підтверджений адміністратором. Сторінка оновиться автоматично, щойно доступ буде відкрито.
        </p>
        <button
          onClick={handleLogout}
          className="bg-slate-800/80 hover:bg-rose-950/40 text-slate-400 hover:text-rose-400 border border-slate-700 hover:border-rose-500/30 px-5 py-2 rounded-xl text-xs font-black uppercase tracking-wider transition-all"
        >Вийти 🚪</button>
      </div>
    );
  }

  return (
    <div className="text-white text-left font-sans min-h-[400px]">

      {/* Нове завдання / редагування завдання */}
      {(mode === 'new_task' || mode === 'edit_task') && (
        <div className="max-w-3xl mx-auto w-full px-4 pt-2 animate-fadeIn">
          <button onClick={() => navigate(courseId ? `/courses/${courseId}` : '/courses')}
            className="text-slate-500 hover:text-amber-500 font-black uppercase text-[10px] mb-6 transition-colors">
            ← Назад до завдань{selectedCourse ? ` курсу «${selectedCourse.name}»` : ''}
          </button>
          <h2 className="text-2xl font-black uppercase italic text-amber-500 mb-6 tracking-tighter">
            {mode === 'new_task' ? 'Нове завдання' : 'Редагування завдання'}
          </h2>
          {mode === 'new_task' && (
            <TaskForm key={`new-${courseId}`} initialData={null} courseId={Number(courseId)}
              onSubmit={handleCreateTask} onCancel={() => navigate(`/courses/${courseId}`)} />
          )}
          {mode === 'edit_task' && (editingTaskError ? (
            <p className="text-slate-500 font-black uppercase text-sm tracking-widest py-10 text-center">{editingTaskError}</p>
          ) : !editingTask ? (
            <p className="text-amber-500 font-black uppercase animate-pulse tracking-widest py-10 text-center">Завантаження завдання...</p>
          ) : (
            <TaskForm key={`edit-${editingTask.id}`} initialData={editingTask} courseId={Number(editingTask.course_id)}
              onSubmit={handleUpdateTask} onCancel={() => navigate(`/courses/${editingTask.course_id}`)} />
          ))}
        </div>
      )}

      {/* Курс з адреси не знайдено */}
      {courseIdParam && !selectedCourse && mode !== 'new_task' && (
        <div className="py-24 text-center">
          {coursesLoaded ? (
            <p className="text-slate-500 font-black uppercase text-sm tracking-widest mb-6">Курс не знайдено або він належить іншому вчителю</p>
          ) : (
            <p className="text-amber-500 font-black uppercase animate-pulse tracking-widest mb-6">Завантаження курсу...</p>
          )}
          <button onClick={() => navigate('/courses')} className="text-slate-500 hover:text-amber-500 font-black uppercase text-[10px] transition-colors">← До всіх курсів</button>
        </div>
      )}

      {/* LIST */}
      {mode === 'list' && (
        <div className="animate-fadeIn">
          <div className="flex flex-wrap justify-between items-center gap-4 mb-8 px-2">
            <h2 className="text-2xl font-black uppercase italic text-amber-500 tracking-tighter">Навчальні курси</h2>
            <div className="flex items-center gap-3">
              <button
                onClick={() => navigate('/courses/new')}
                className="bg-amber-500 text-slate-900 px-6 py-2 rounded-xl font-black uppercase text-[10px] shadow-lg shadow-amber-500/20 hover:scale-105 transition-transform">
                + Створити курс
              </button>
              <button onClick={handleLogout}
                className="bg-slate-800 hover:bg-rose-950/40 text-slate-400 hover:text-rose-400 border border-slate-700 hover:border-rose-500/30 px-5 py-2 rounded-xl font-black uppercase text-[10px] transition-all">
                Вийти 🚪
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {courses.length === 0 && (
              <div className="col-span-full text-center py-20">
                <div className="text-6xl mb-4 opacity-30">📂</div>
                <p className="text-slate-600 font-black uppercase text-sm tracking-widest">
                  У вас ще немає курсів. Натисніть «+ Створити курс», щоб почати.
                </p>
              </div>
            )}

            {courses.map(course => (
              <div key={course.id} className="bg-slate-800 p-8 rounded-[40px] border border-slate-700 hover:border-amber-500 transition-all relative group flex flex-col">
                <button
                  onClick={() => navigate(`/courses/${course.id}/edit`)}
                  className="absolute top-6 right-6 opacity-0 group-hover:opacity-100 transition-opacity p-2 bg-slate-900 rounded-lg">✏️
                </button>
                <div className="text-6xl mb-4 group-hover:rotate-12 transition-transform">📁</div>
                <h2 className="text-2xl font-black uppercase text-amber-500 mb-2 pr-8 line-clamp-2 break-words" title={course.name}>{course.name}</h2>

                <div className="text-[10px] font-bold text-slate-500 mb-6 uppercase tracking-widest">
                  {course.group_codes?.length > 0
                    ? `Доступно для: ${course.group_codes.join(', ')}`
                    : course.join_code?.trim()
                      ? `Доступно за кодом: ${course.join_code}`
                      : 'Доступно для: Всі класи'}
                </div>

                {/* mt-auto: кнопки завжди внизу картки, навіть якщо назва курсу коротка */}
                <div className="grid grid-cols-3 gap-2 mt-auto">
                  <button onClick={() => openCourse(course.id)}
                    className="flex-1 bg-sky-600/10 text-sky-400 py-3 rounded-2xl text-[9px] font-black uppercase border border-sky-600/30 hover:bg-sky-600 hover:text-white transition-all">
                    Завдання
                  </button>
                  <button onClick={() => openCourse(course.id, 'journal')}
                    className="flex-1 bg-amber-500/10 text-amber-500 py-3 rounded-2xl text-[9px] font-black uppercase border border-amber-500/30 hover:bg-amber-500 hover:text-black transition-all">
                    Журнал
                  </button>
                  <button onClick={() => openCourse(course.id, 'stats')}
                    className="flex-1 bg-emerald-500/10 text-emerald-400 py-3 rounded-2xl text-[9px] font-black uppercase border border-emerald-500/30 hover:bg-emerald-500 hover:text-black transition-all">
                    Статистика
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* SETTINGS / CHECK */}
      {selectedCourse && (mode === 'settings' || mode === 'check' || mode === 'stats') && (
        <div className="animate-fadeIn w-full">
          <button onClick={() => navigate('/courses')}
            className="text-slate-500 hover:text-amber-500 font-black uppercase text-[10px] mb-8 transition-colors">
            ← До всіх курсів
          </button>

          <div className="mb-10 bg-slate-800/30 p-6 rounded-[30px] border border-slate-700 w-full">
            <h2 className="text-2xl sm:text-3xl font-black text-white uppercase italic tracking-tighter break-words">{selectedCourse?.name}</h2>
            <p className="text-[10px] text-slate-500 font-black uppercase mt-1 tracking-widest">
              {selectedCourse?.group_codes?.length > 0
                ? `Доступно для: ${selectedCourse.group_codes.join(', ')}`
                : selectedCourse?.join_code?.trim()
                  ? `Доступно за кодом: ${selectedCourse.join_code}`
                  : 'Доступно для: Всі класи'}
            </p>
            <div className="grid grid-cols-3 sm:flex sm:flex-wrap gap-2 mt-5">
              {COURSE_TABS.map(t => (
                <button key={t.key} onClick={() => openCourse(selectedCourse.id, t.key)}
                  className={`px-1 sm:px-4 py-2.5 sm:py-2 rounded-xl text-[10px] font-black uppercase tracking-wide sm:tracking-widest text-center border transition-all ${
                    activeTab.key === t.key
                      ? 'bg-amber-500 text-slate-900 border-amber-500'
                      : 'bg-transparent text-slate-400 border-slate-700 hover:border-amber-500/50 hover:text-amber-400'}`}>
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          {mode === 'settings' && (
            <div className="w-full">
              <div className="flex flex-wrap justify-between items-center gap-3 mb-6">
                <h3 className="text-xs font-black uppercase text-slate-500 tracking-[0.2em]">Список завдань курсу</h3>
                <button onClick={() => navigate(`/courses/${selectedCourse.id}/tasks/new`)}
                  className="bg-amber-500 text-slate-900 px-6 py-2 rounded-xl font-black uppercase text-[10px] hover:bg-amber-400 transition-colors shadow-lg shadow-amber-500/20">
                  + Нове завдання
                </button>
              </div>

              {isLoading ? (
                <div className="py-20 text-center text-amber-500 font-black animate-pulse uppercase tracking-[0.3em]">Завантаження завдань...</div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8 w-full">
                  {tasks.length === 0 && (
                    <div className="col-span-full text-center py-20 text-slate-600 italic font-bold">У цьому курсі ще немає завдань</div>
                  )}
                  {tasks.map(t => (
                    <div key={t.id} className="bg-slate-800/30 p-8 rounded-[30px] border border-slate-700 flex flex-col justify-between hover:bg-slate-800/60 hover:border-amber-500/50 transition-all duration-300 hover:-translate-y-1 text-left shadow-lg min-h-[220px]">
                      <div>
                        <h3 className="text-2xl font-black text-white uppercase italic tracking-tight leading-tight break-words">{t.title}</h3>
                      </div>
                      <div className="mt-6">
                        <div className="text-[10px] text-slate-400 font-black uppercase tracking-widest mb-2">
                          Макс. оцінка: <span className="text-amber-500">{Number(t.max_score ?? 10)}</span>
                        </div>
                        {t.deadline && (
                          <div className="text-[10px] text-amber-500 font-black uppercase tracking-widest mb-3">
                            ⏰ {new Date(t.deadline).toLocaleString([], { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' })}
                          </div>
                        )}
                        <div className="flex items-center justify-between border-t border-slate-800 pt-4 mt-2 gap-4">
                          <div className="flex items-center gap-3 text-[9px] text-slate-500 font-black uppercase tracking-widest">
                            <span className="text-amber-500/80">{t.language || 'python'}</span>
                            <span>•</span>
                            <span>{t.task_type === 'argv' || t.header
                              ? (t.tests_count > 0 ? `🧪 ${t.tests_count} ${plural(t.tests_count, 'тест', 'тести', 'тестів')}` : '✍️ без тестів')
                              : 'старий формат'}</span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <button onClick={() => navigate(`/tasks/${t.id}/edit`)}
                              className="bg-slate-900/80 border border-slate-700 px-4 py-2 rounded-xl text-[10px] font-black uppercase text-slate-400 hover:text-amber-500 hover:border-amber-500 transition-all">
                              Редагувати
                            </button>
                            <button onClick={() => handleDeleteTask(t.id)}
                              className="bg-slate-900/80 border border-slate-700 px-3 py-2 rounded-xl text-[10px] font-black uppercase text-slate-500 hover:text-rose-500 hover:border-rose-500/50 transition-all">
                              ✕
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Журнал курсу: учні, оцінки, деталі */}
          {mode === 'check' && selectedCourse && <CourseJournal course={selectedCourse} />}

          {/* Статистика курсу: діаграма оцінок і розбиття по завданнях */}
          {mode === 'stats' && selectedCourse && <CourseStats course={selectedCourse} />}
        </div>
      )}

      {/* СТВОРЕННЯ / РЕДАГУВАННЯ КУРСУ */}
      {mode === 'edit_course' && (view === 'new_course' || selectedCourse) && (
        <div className="max-w-xl mx-auto bg-slate-800 p-12 rounded-[50px] border border-slate-700 shadow-2xl animate-fadeIn">
          <h2 className="text-3xl font-black uppercase italic text-amber-500 mb-10 tracking-tighter">
            {courseData.id ? 'Налаштування курсу' : 'Створення курсу'}
          </h2>
          <form onSubmit={handleCourseSubmit} className="space-y-6 text-left">
            <div>
              <label className="text-[10px] font-black uppercase text-slate-600 px-2 mb-2 block tracking-widest">Назва курсу</label>
              <input className="w-full bg-slate-900 border border-slate-700 rounded-2xl px-6 py-4 outline-none focus:border-amber-500 text-white"
                value={courseData.name} onChange={e => setCourseData({ ...courseData, name: e.target.value })} required />
            </div>

            <div>
              <label className="text-[10px] font-black uppercase text-emerald-500 px-2 mb-2 block tracking-widest">
                Код доступу (для приєднання учнів)
              </label>
              <input type="text"
                className="w-full bg-slate-900 border border-emerald-500/30 rounded-2xl px-6 py-4 outline-none focus:border-emerald-500 text-white font-mono placeholder-slate-600"
                placeholder="Наприклад: math2026"
                value={courseData.join_code}
                onChange={e => setCourseData({ ...courseData, join_code: e.target.value })} />
              <span className="text-[11px] leading-snug text-slate-500 px-2 block mt-2">
                Учні обраних нижче класів бачать курс автоматично, код їм не потрібен. Код дає доступ окремим учням з інших класів (гурток, підготовка до олімпіади). Якщо класи не обрано, курс бачать лише ті, хто ввів код; якщо немає ні класів, ні коду, курс відкритий для всіх. Код має бути унікальним.
              </span>
            </div>

            {/* МУЛЬТИСЕЛЕКТ КЛАСІВ */}
            <div className="relative" ref={dropdownRef}>
              <label className="text-[10px] font-black uppercase text-amber-500 px-2 mb-2 block tracking-widest">
                Класи {availableClasses.length > 0 ? `(${availableClasses.length} доступно)` : '(завантаження...)'}
              </label>

              <input type="text"
                className="w-full bg-slate-900 border border-amber-500/30 rounded-2xl px-6 py-4 outline-none focus:border-amber-500 text-white placeholder-slate-600 text-sm"
                placeholder="Пошук класу (напр. 7-А)..."
                value={classSearch}
                onChange={e => { setClassSearch(e.target.value); setShowClassDropdown(true); }}
                onFocus={() => setShowClassDropdown(true)} />

              {showClassDropdown && (
                <div className="absolute left-0 right-0 mt-2 bg-slate-900 border border-slate-700 rounded-2xl max-h-48 overflow-y-auto z-50 shadow-2xl divide-y divide-slate-800">
                  {filteredClasses.length === 0 ? (
                    <div className="p-4 text-xs text-slate-500 italic">
                      {availableClasses.length === 0
                        ? '⚠️ Класи не завантажено — перевірте бекенд /api/admin/groups'
                        : 'Класів не знайдено за пошуком'}
                    </div>
                  ) : (
                    filteredClasses.map((name, idx) => {
                      const isSelected = courseData.group_codes.includes(name);
                      return (
                        <div key={idx}
                          onMouseDown={e => { e.preventDefault(); toggleClass(name); setClassSearch(''); }}
                          className={`p-4 text-xs font-bold uppercase tracking-wider cursor-pointer transition-colors flex justify-between items-center ${isSelected ? 'bg-amber-500/10 text-amber-500' : 'text-slate-300 hover:bg-slate-800'}`}>
                          <span>{name}</span>
                          {isSelected && <span className="text-amber-500 text-[10px]">✓ ВИБРАНО</span>}
                        </div>
                      );
                    })
                  )}
                </div>
              )}

              {/* Теги вибраних класів */}
              <div className="flex flex-wrap gap-2 mt-3 px-2">
                {courseData.group_codes.length === 0
                  ? <span className="text-[10px] text-slate-600 italic px-1">
                      {courseData.join_code?.trim() ? 'Класи не обрано: курс бачать лише учні, які ввели код' : 'Доступно для: Всі класи'}
                    </span>
                  : courseData.group_codes.map((name, i) => (
                    <span key={i} className="bg-amber-500 text-slate-900 text-[10px] font-black uppercase tracking-wider px-3 py-1.5 rounded-lg flex items-center gap-2 shadow-md">
                      {name}
                      <button type="button" onClick={() => toggleClass(name)}
                        className="font-black hover:text-rose-700 transition-colors text-xs">✕
                      </button>
                    </span>
                  ))
                }
              </div>
            </div>

            <div>
              <label className="text-[10px] font-black uppercase text-slate-600 px-2 mb-2 block tracking-widest">Опис або теги</label>
              <textarea className="w-full bg-slate-900 border border-slate-700 rounded-2xl px-6 py-4 outline-none focus:border-amber-500 text-white min-h-[120px]"
                value={courseData.description} onChange={e => setCourseData({ ...courseData, description: e.target.value })} />
            </div>

            <div className="flex gap-4 pt-6">
              <button type="submit"
                className="flex-1 bg-amber-500 text-slate-900 py-4 rounded-2xl font-black uppercase text-xs shadow-lg shadow-amber-500/20 hover:bg-amber-400 transition-colors">
                Зберегти
              </button>
              <button type="button" onClick={() => navigate(courseData.id ? `/courses/${courseData.id}` : '/courses')}
                className="flex-1 bg-transparent border border-slate-700 text-slate-400 py-4 rounded-2xl font-black uppercase text-xs hover:bg-slate-700/30 transition-all">
                Скасувати
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

export default CoursesManager;
