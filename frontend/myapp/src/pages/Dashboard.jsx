import React, { useState, useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import SubmissionViewer from './SubmissionViewer';
import { API_BASE } from '../config';
import { logout } from '../auth';

function Dashboard() {
  const navigate = useNavigate();
  // /courses/:courseId — відкритий курс береться з адреси сторінки
  const { courseId } = useParams();

  // ключ у localStorage для «уже бачених» завдань цього учня
  const SEEN_KEY = `seen_tasks_${localStorage.getItem('nickname') || ''}`;

  const [courses, setCourses] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [enrolledCourses, setEnrolledCourses] = useState([]); // курси, до яких учень приєднався за кодом (зберігаються на сервері)
  const [joining, setJoining] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [showJoinModal, setShowJoinModal] = useState(false);
  const [coursesLoaded, setCoursesLoaded] = useState(false);
  const [submissions, setSubmissions] = useState([]);
  const [viewingSubmission, setViewingSubmission] = useState(null);
  const [joinError, setJoinError] = useState('');
  const [joinSuccess, setJoinSuccess] = useState('');
  const [userGroup, setUserGroup] = useState('');
  const [isApproved, setIsApproved] = useState(false); // Початково доступ закритий
  const [isLoadingGroup, setIsLoadingGroup] = useState(true);

  // null = ще не ініціалізовано (при першому вході всі наявні завдання вважаються баченими)
  const [seenTasks, setSeenTasks] = useState(() => {
    try {
      const v = JSON.parse(localStorage.getItem(SEEN_KEY));
      return Array.isArray(v) ? v : null;
    } catch { return null; }
  });

  // останній прочитаний коментар вчителя для кожного рішення: { [submissionId]: commentId }
  const COMMENTS_KEY = `seen_comments_${localStorage.getItem('nickname') || ''}`;
  const [seenComments, setSeenComments] = useState(() => {
    try { return JSON.parse(localStorage.getItem(COMMENTS_KEY)) || {}; } catch { return {}; }
  });

  const markCommentSeen = (sub) => {
    if (!sub?.last_teacher_comment_id) return;
    setSeenComments(prev => {
      const next = { ...prev, [sub.id]: sub.last_teacher_comment_id };
      localStorage.setItem(COMMENTS_KEY, JSON.stringify(next));
      return next;
    });
  };

  const hasNewComment = (sub) =>
    !!sub?.last_teacher_comment_id && Number(seenComments[sub.id] || 0) < Number(sub.last_teacher_comment_id);

  const markSeen = (ids) => {
    setSeenTasks(prev => {
      const next = Array.from(new Set([...(prev || []), ...ids]));
      localStorage.setItem(SEEN_KEY, JSON.stringify(next));
      return next;
    });
  };

  useEffect(() => {
    // Чистимо старі стейти курсів, щоб уникнути відображення даних минулого сеансу
    setCourses([]);
    setTasks([]);

    fetchSubmittedTasks();
    fetchUserCurrentStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    // Завантажуємо курси та завдання ТІЛЬКИ якщо користувач ОФІЦІЙНО підтверджений адміном
    if (!isLoadingGroup && isApproved) {
      fetchCoursesForUser();
      fetchEnrolledCourses();
      fetchAllTasks();
    } else if (!isLoadingGroup && !isApproved) {
      setCourses([]);
      setTasks([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userGroup, isLoadingGroup, isApproved]);

  // 🔄 АВТООНОВЛЕННЯ кожні 5 с: статус акаунта, курси, завдання, оцінки та статуси рішень
  useEffect(() => {
    if (isLoadingGroup) return;
    const timer = setInterval(() => {
      fetchUserCurrentStatus();
      if (isApproved) {
        fetchCoursesForUser();
        fetchEnrolledCourses();
        fetchAllTasks();
        fetchSubmittedTasks();
      }
    }, 5000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoadingGroup, isApproved, userGroup]);

  const fetchUserCurrentStatus = async () => {
    try {
      const nickname = localStorage.getItem('nickname');
      const role = localStorage.getItem('role');

      if (!nickname) {
        setIsApproved(false);
        setIsLoadingGroup(false);
        return;
      }

      // Якщо зайшов Головний Адмін — йому доступ відкритий завжди
      if (role === 'admin') {
        setIsApproved(true);
        setIsLoadingGroup(false);
        return;
      }

      const res = await fetch(`${API_BASE}/api/admin/pending-users`);
      if (res.ok) {
        const users = await res.json();
        // Шукаємо користувача строго за його поточним нікнеймом
        const currentUser = users.find(u => u.nickname === nickname);

        if (currentUser) {
          const approvedStatus = currentUser.is_approved === 1 || currentUser.is_approved === true || currentUser.is_approved === '1';

          if (approvedStatus) {
            setIsApproved(true);
            if (currentUser.group_name) {
              setUserGroup(currentUser.group_name);
              localStorage.setItem('group_name', currentUser.group_name);
            }
          } else {
            // Користувач є в базі, але адмін його не підтвердив (або деактивував)
            setIsApproved(false);
            setUserGroup('Не визначено');
            localStorage.removeItem('group_name');
          }
        } else {
          setIsApproved(false);
        }
      }
    } catch (err) {
      // збій мережі під час автооновлення не має «блокувати» вже підтвердженого учня
      console.error("Помилка оновлення статусу користувача:", err);
    } finally {
      setIsLoadingGroup(false);
    }
  };

  const fetchCoursesForUser = async () => {
    try {
      const role = localStorage.getItem('role');

      if (role === 'teacher' || role === 'admin') {
        const res = await fetch(`${API_BASE}/api/courses`);
        const data = await res.json();
        setCourses(Array.isArray(data) ? data.map(normalizeCourse) : []);
        return;
      }

      const group = userGroup || localStorage.getItem('group_name');
      if (!group || group === 'Не визначено') {
        const res = await fetch(`${API_BASE}/api/courses`);
        const data = await res.json();
        const openCourses = data.filter(c => !c.group_code || c.group_code.trim() === '');
        setCourses(openCourses.map(normalizeCourse));
        return;
      }

      const res = await fetch(`${API_BASE}/api/courses/by-group/${encodeURIComponent(group)}`);
      if (res.ok) {
        const data = await res.json();
        setCourses(Array.isArray(data) ? data.map(normalizeCourse) : []);
      }
    } catch (err) {
      console.error("Помилка завантаження курсів:", err);
    } finally {
      setCoursesLoaded(true);
    }
  };

  const fetchEnrolledCourses = async () => {
    try {
      const nickname = localStorage.getItem('nickname');
      if (!nickname) return;
      const res = await fetch(`${API_BASE}/api/courses/enrolled/${encodeURIComponent(nickname)}`);
      const data = await res.json();
      if (Array.isArray(data)) setEnrolledCourses(data.map(normalizeCourse));
    } catch (err) {
      console.error("Помилка завантаження курсів за кодом:", err);
    }
  };

  const normalizeCourse = (c) => ({
    ...c,
    group_codes: c.group_code
      ? c.group_code.split(',').map(g => g.trim()).filter(Boolean)
      : [],
    join_code: c.join_code || ''
  });

  const fetchAllTasks = async () => {
    try {
      const res = await fetch(`${API_BASE}/api/tasks`);
      const data = await res.json();
      const list = Array.isArray(data) ? data : [];
      setTasks(list);

      // перший вхід: усе, що вже існує, вважаємо баченим — «нове» буде лише те, що додадуть пізніше
      setSeenTasks(prev => {
        if (prev !== null) return prev;
        const ids = list.map(t => t.id);
        localStorage.setItem(SEEN_KEY, JSON.stringify(ids));
        return ids;
      });
    } catch (err) {
      console.error("Помилка завантаження завдань:", err);
    }
  };

  const fetchSubmittedTasks = async () => {
    try {
      const nickname = localStorage.getItem('nickname');
      if (!nickname) return;
      const res = await fetch(`${API_BASE}/api/submissions/student/${encodeURIComponent(nickname)}`);
      const data = await res.json();
      if (Array.isArray(data)) setSubmissions(data);
    } catch (err) {
      console.error(err);
    }
  };

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  const handleJoinByPin = async () => {
    const cleanPin = pinInput.trim();
    setJoinError('');
    setJoinSuccess('');
    if (!cleanPin || joining) return;

    setJoining(true);
    try {
      const res = await fetch(`${API_BASE}/api/courses/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: cleanPin, nickname: localStorage.getItem('nickname') || '' }),
      });
      const data = await res.json().catch(() => ({}));

      if (res.ok && data.status === 'already' && Array.isArray(data.courses) && data.courses.length > 0) {
        // курс і так доступний класу учня: просто відкриваємо його
        const course = data.courses[0];
        setJoinSuccess(`✅ Курс "${course.name}" уже доступний вашому класу`);
        setTimeout(() => {
          setPinInput('');
          setShowJoinModal(false);
          setJoinSuccess('');
          navigate(`/courses/${course.id}`);
        }, 1200);
      } else if (res.ok && Array.isArray(data.courses) && data.courses.length > 0) {
        const joined = data.courses.map(normalizeCourse);
        setEnrolledCourses(prev => [...prev.filter(c => !joined.some(j => j.id === c.id)), ...joined]);
        setJoinSuccess(joined.length === 1
          ? `✅ Ви приєднались до курсу "${joined[0].name}"`
          : `✅ Ви приєднались до курсів: ${joined.length}`);
        setTimeout(() => {
          setPinInput('');
          setShowJoinModal(false);
          setJoinSuccess('');
          if (joined.length === 1) navigate(`/courses/${joined[0].id}`);
        }, 1200);
      } else if (res.status === 404 || res.ok) {
        setJoinError('❌ Код невірний або курс не існує.');
      } else {
        setJoinError(`❌ ${typeof data.detail === 'string' ? data.detail : 'Не вдалося приєднатись до курсу'}`);
      }
    } catch {
      setJoinError("❌ Помилка з'єднання з сервером");
    } finally {
      setJoining(false);
    }
  };

  const myGroup = userGroup || localStorage.getItem('group_name');
  const enrolledIds = enrolledCourses.map(c => c.id);

  // курси мого класу або відкриті для всіх (без коду)...
  const baseVisible = courses.filter(course => {
    if (enrolledIds.includes(course.id)) return true;
    if (course.group_codes?.includes(myGroup)) return true;
    return !course.join_code?.trim();
  });
  // ...плюс курси, до яких я приєднався за кодом (навіть якщо вони для іншого класу)
  const visibleCourses = [
    ...baseVisible,
    ...enrolledCourses.filter(c => !baseVisible.some(b => b.id === c.id)),
  ].sort((a, b) => b.id - a.id);

  // повернені завдання не вважаються здданими
  const submittedTasks = submissions.filter(s => s.status !== 'returned').map(s => s.task_id);
  const submissionByTask = Object.fromEntries(submissions.map(s => [s.task_id, s]));
  const selectedCourse = courseId
    ? visibleCourses.find(c => String(c.id) === String(courseId)) || null
    : null;
  const openCourse = (course) => navigate(`/courses/${course.id}`);
  const openTask = (task) => navigate(`/tasks/${task.id}/run`);

  // «нове» = ще не бачене і ще не здане
  const isNewTask = (t) => seenTasks !== null && !seenTasks.includes(t.id) && !submissionByTask[t.id];

  const leaveCourse = () => {
    if (selectedCourse) {
      markSeen(tasks.filter(t => Number(t.course_id) === Number(selectedCourse.id)).map(t => t.id));
    }
    navigate('/courses');
  };

  if (isLoadingGroup) {
    return (
      <div className="min-h-screen bg-[#0f172a] flex items-center justify-center">
        <div className="text-amber-500 font-black uppercase animate-pulse tracking-widest">Завантаження...</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0f172a] text-white font-sans p-4 md:p-8 w-full relative">

      {/* Модальне вікно приєднання */}
      {showJoinModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm">
          <div className="bg-slate-900 border border-slate-700 rounded-3xl p-8 w-full max-w-md shadow-2xl">
            <h2 className="text-2xl font-black uppercase italic text-amber-400 mb-2">Приєднатись до курсу</h2>
            <p className="text-slate-500 text-xs uppercase tracking-widest mb-6">Введіть код доступу, який надав викладач</p>
            <div className="bg-slate-800 p-2 rounded-2xl flex border-2 border-slate-700 focus-within:border-amber-500 transition-all mb-3">
              <input
                type="text"
                placeholder="КОД ДОСТУПУ..."
                value={pinInput}
                onChange={(e) => { setPinInput(e.target.value); setJoinError(''); setJoinSuccess(''); }}
                onKeyDown={(e) => e.key === 'Enter' && handleJoinByPin()}
                autoFocus
                className="bg-transparent px-4 py-3 text-xl font-black outline-none w-full min-w-0 tracking-widest uppercase placeholder:text-slate-600"
              />
              <button onClick={handleJoinByPin} disabled={joining || !pinInput.trim()} className="bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-900 px-5 py-3 rounded-xl font-black text-sm whitespace-nowrap transition-all active:scale-95">{joining ? '...' : 'Приєднатись'}</button>
            </div>
            {joinError && <p className="text-rose-400 text-xs font-bold mb-3">{joinError}</p>}
            {joinSuccess && <p className="text-emerald-400 text-xs font-bold mb-3">{joinSuccess}</p>}
            <button
              onClick={() => { setShowJoinModal(false); setPinInput(''); setJoinError(''); setJoinSuccess(''); }}
              className="w-full mt-2 text-slate-500 text-xs font-black uppercase tracking-widest hover:text-slate-300 transition-colors py-2"
            >Скасувати</button>
          </div>
        </div>
      )}

      {/* Деталі рішення: код, оцінка, коментарі */}
      {viewingSubmission && (
        <SubmissionViewer
          submission={viewingSubmission}
          viewerRole="student"
          onClose={() => setViewingSubmission(null)}
        />
      )}

      {/* Верхня панель */}
      <div className="absolute top-4 right-4 md:top-8 md:right-8 z-10 flex flex-wrap items-center justify-end gap-3 max-w-[90%]">

        {isApproved ? (
          <div className="bg-emerald-950/40 border border-emerald-500/30 px-4 py-2 rounded-xl flex items-center gap-2 shadow-lg backdrop-blur-sm">
            <span className="text-[10px] font-black text-emerald-500 uppercase tracking-wider">Акаунт:</span>
            <span className="text-xs font-black text-emerald-400 uppercase tracking-wide">Verified ✓</span>
          </div>
        ) : (
          <div className="bg-rose-950/40 border border-rose-500/30 px-4 py-2 rounded-xl flex items-center gap-2 shadow-lg backdrop-blur-sm">
            <span className="text-[10px] font-black text-rose-500 uppercase tracking-wider">Статус:</span>
            <span className="text-xs font-black text-rose-400 uppercase tracking-wide">Очікує ⏳</span>
          </div>
        )}

        {isApproved && localStorage.getItem('role') !== 'teacher' && localStorage.getItem('role') !== 'admin' && (
          <div className="bg-slate-800/90 border border-slate-700/60 px-4 py-2 rounded-xl flex items-center gap-2 shadow-lg backdrop-blur-sm">
            <span className="text-[10px] font-black text-slate-500 uppercase tracking-wider">Клас:</span>
            <span className="text-xs font-black text-amber-400 uppercase tracking-wide">{userGroup || 'Не визначено'}</span>
          </div>
        )}

        {isApproved && (
          <button
            onClick={() => setShowJoinModal(true)}
            className="bg-amber-500 hover:bg-amber-400 text-slate-900 px-4 py-2 rounded-xl font-black text-xs uppercase tracking-wider transition-all active:scale-95 shadow-md shadow-amber-500/10 flex items-center gap-1.5"
          >
            <span>＋</span> Приєднатись до курсу
          </button>
        )}

        <button
          onClick={handleLogout}
          className="bg-slate-800/80 hover:bg-rose-950/40 text-slate-400 hover:text-rose-400 border border-slate-700 hover:border-rose-500/30 px-4 py-2 rounded-xl text-xs font-black uppercase tracking-wider transition-all"
        >Вийти 🚪</button>
      </div>

      <div className="max-w-6xl mx-auto">

        {/* ЧЕРВОНИЙ ЕКРАН БЛОКУВАННЯ (ЗАМОЧОК), ЯКЩО НЕ ВЕРИФІКОВАНО */}
        {!isApproved ? (
          <div className="flex flex-col items-center justify-center min-h-[75vh] text-center px-4 animate-fadeIn">
            <div className="text-8xl mb-6 animate-pulse">🔒</div>
            <h1 className="text-3xl md:text-4xl font-black uppercase italic tracking-tight text-rose-500 mb-4">
              Доступ обмежено
            </h1>
            <p className="text-slate-400 font-bold max-w-md text-sm md:text-base mb-2">
              Ви ще не підтверджені в системі. Зверніться до адміністратора для підтвердження вашого акаунту.
            </p>
            <span className="text-slate-600 text-xs font-black uppercase tracking-widest bg-slate-900/80 px-4 py-2 rounded-xl border border-rose-950/30 text-rose-400 mt-4">
              Сторінка оновиться автоматично після підтвердження
            </span>
          </div>
        ) : (

          /* ВІДКРИТИЙ ДАШБОРД (КУРСИ), ЯКЩО ВЕРИФІКОВАНО */
          <>
            {courseId && !selectedCourse ? (
              <div className="flex flex-col items-center justify-center py-32 text-center gap-6 mt-24 md:mt-10">
                {coursesLoaded ? (
                  <>
                    <div className="text-6xl opacity-40">🔍</div>
                    <p className="text-slate-500 font-black uppercase text-sm tracking-widest">Курс не знайдено або у вас немає до нього доступу</p>
                  </>
                ) : (
                  <div className="text-amber-500 font-black uppercase animate-pulse tracking-widest">Завантаження курсу...</div>
                )}
                <button onClick={() => navigate('/courses')} className="text-slate-500 text-[10px] font-black uppercase tracking-[0.3em] hover:text-amber-500 transition-colors">← До всіх курсів</button>
              </div>
            ) : !selectedCourse ? (
              <>
                <div className="flex flex-col items-center justify-center mb-12 mt-24 md:mt-20">
                  <h1 className="text-3xl md:text-4xl font-black italic tracking-tight uppercase text-center leading-tight">
                    Мої <span className="text-amber-500 ml-4">курси</span>
                  </h1>
                </div>

                <h2 className="text-xs font-black mb-10 text-slate-500 uppercase tracking-[0.5em] text-center">Доступні курси</h2>

                {visibleCourses.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-20 text-center">
                    <div className="text-6xl mb-4 opacity-30">📂</div>
                    <p className="text-slate-600 font-black uppercase text-sm tracking-widest">
                      {userGroup && userGroup !== 'Не визначено'
                        ? `Для класу ${userGroup} курсів ще немає`
                        : 'Викладач або адмін ще не додав вас до навчальної групи'}
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-8">
                    {visibleCourses.map(course => {
                      const courseTasks = tasks.filter(t => Number(t.course_id) === Number(course.id));
                      const courseTaskCount = courseTasks.length;
                      const doneCount = courseTasks.filter(t => submittedTasks.includes(t.id)).length;
                      const newCount = courseTasks.filter(isNewTask).length;
                      const returnedCount = courseTasks.filter(t => submissionByTask[t.id]?.status === 'returned').length;
                      const newCommentCount = courseTasks.filter(t => hasNewComment(submissionByTask[t.id])).length;
                      const needsAttention = newCount > 0 || returnedCount > 0 || newCommentCount > 0;
                      return (
                        <div
                          key={course.id}
                          onClick={() => openCourse(course)}
                          className={`group relative bg-slate-800/50 rounded-[2.5rem] p-8 border hover:border-amber-500/50 cursor-pointer transition-all backdrop-blur-sm shadow-xl ${
                            needsAttention ? 'border-amber-500 ring-2 ring-amber-500/30' : 'border-slate-700'}`}
                        >
                          {needsAttention && (
                            <div className="absolute top-5 right-5 flex flex-col items-end gap-1">
                              {newCount > 0 && (
                                <span className="bg-amber-500 text-slate-900 text-[10px] font-black px-3 py-1 rounded-full animate-pulse">
                                  🆕 {newCount} {newCount === 1 ? 'нове' : 'нових'}
                                </span>
                              )}
                              {returnedCount > 0 && (
                                <span className="bg-rose-500 text-white text-[10px] font-black px-3 py-1 rounded-full">
                                  ↩️ {returnedCount} на доопрацювання
                                </span>
                              )}
                              {newCommentCount > 0 && (
                                <span className="bg-sky-600 text-white text-[10px] font-black px-3 py-1 rounded-full animate-pulse">
                                  💬 {newCommentCount} {newCommentCount === 1 ? 'новий коментар' : 'нових коментарів'}
                                </span>
                              )}
                            </div>
                          )}
                          <div className="text-5xl mb-6 transform group-hover:-rotate-12 transition-transform">📁</div>
                          <h3 className="text-2xl font-black mb-2 group-hover:text-amber-400 transition-colors uppercase italic">{course.name}</h3>
                          <p className="text-slate-400 text-sm mb-4 line-clamp-2">{course.description}</p>
                          {courseTaskCount > 0 && (
                            <div className="flex items-center gap-2 mt-auto">
                              <div className="flex-1 bg-slate-700 rounded-full h-1.5">
                                <div
                                  className="bg-amber-500 h-1.5 rounded-full transition-all"
                                  style={{ width: `${(doneCount / courseTaskCount) * 100}%` }}
                                />
                              </div>
                              <span className="text-[10px] font-black text-slate-500 uppercase">{doneCount}/{courseTaskCount}</span>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            ) : (
              <div className="animate-fadeIn mt-24 md:mt-10">
                <button onClick={leaveCourse} className="text-slate-500 text-[10px] font-black uppercase tracking-[0.3em] hover:text-amber-500 transition-colors mb-4">← Назад до курсів</button>
                <h1 className="text-4xl font-black uppercase text-white italic tracking-tighter mb-4">{selectedCourse.name}</h1>
                <p className="text-slate-400 text-sm mb-12 max-w-2xl mx-auto text-center">{selectedCourse.description}</p>

                <h2 className="text-xs font-black mb-10 text-slate-500 uppercase tracking-[0.5em] text-center">Завдання курсу</h2>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-8">
                  {tasks.filter(t => Number(t.course_id) === Number(selectedCourse.id)).sort((a, b) => b.id - a.id).map(task => {
                    const isNew = isNewTask(task);
                    return (
                    <div
                      key={task.id}
                      className={`group relative bg-slate-800/50 rounded-[2.5rem] p-8 border hover:border-amber-500/50 transition-all backdrop-blur-sm shadow-xl flex flex-col justify-between ${
                        isNew ? 'border-amber-500 ring-2 ring-amber-500/40 shadow-amber-500/20' : 'border-slate-700'}`}
                    >
                      {isNew && (
                        <span className="absolute top-5 right-5 bg-amber-500 text-slate-900 text-[10px] font-black px-3 py-1 rounded-full animate-pulse">
                          🆕 Нове
                        </span>
                      )}
                      <div>
                        <div className="text-5xl mb-6 transform group-hover:-rotate-12 transition-transform">📝</div>

                        <h3 className="text-2xl font-black mb-1 group-hover:text-amber-400 transition-colors uppercase italic line-clamp-2 break-words" title={task.title}>
                          {task.title}
                        </h3>

                        <div className="flex flex-col gap-1 mb-4">
                          <span className="text-slate-500 text-[10px] font-black uppercase tracking-widest">
                            {task.language} • Максимальна оцінка: {Number(task.max_score ?? 10)}
                          </span>
                          {task.deadline && (
                            <span className="text-rose-500 text-[10px] font-black uppercase tracking-widest mt-1">
                              ⏰ Дедлайн: {new Date(task.deadline).toLocaleString('uk-UA', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                            </span>
                          )}
                        </div>

                        <p className="text-slate-400 text-sm mb-6 line-clamp-3 bg-slate-900/40 p-4 rounded-2xl border border-slate-700/30">
                          {task.description}
                        </p>
                      </div>

                      <div className="mt-auto pt-2">
                        {(() => {
                          const sub = submissionByTask[task.id];
                          const isExpired = task.deadline && new Date(task.deadline) < new Date();
                          // після підвищення вчителем максимальна оцінка береться з рішення
                          const maxScore = Number(sub?.max_score ?? task.max_score ?? 10);
                          const newComment = hasNewComment(sub);
                          const viewBtn = (label) => (
                            <button
                              onClick={() => { markCommentSeen(sub); setViewingSubmission({ ...sub, task_title: task.title, max_score: maxScore }); }}
                              className={`w-full mt-2 border py-3 rounded-2xl font-black text-xs uppercase tracking-wider transition-all ${
                                newComment
                                  ? 'bg-sky-500/10 border-sky-500/60 text-sky-300 hover:bg-sky-500/20'
                                  : 'bg-slate-900 hover:bg-slate-700 text-slate-300 border-slate-700'}`}>
                              {newComment ? '🆕 ' : ''}{label}{sub.comments_count > 0 ? ` · 💬 ${sub.comments_count}` : ''}
                            </button>
                          );
                          const teacherNote = sub?.last_teacher_comment ? (
                            <div className="w-full mt-2 bg-slate-900/70 border border-amber-500/30 rounded-2xl p-4 text-left">
                              <div className="text-[10px] font-black uppercase tracking-widest text-amber-400 mb-1">💬 Коментар вчителя</div>
                              <p className="text-sm text-slate-300 whitespace-pre-wrap break-words line-clamp-4">{sub.last_teacher_comment}</p>
                            </div>
                          ) : null;

                          if (!sub) {
                            if (isExpired) return (
                              <div className="w-full bg-rose-900/20 text-rose-400 border border-rose-700/50 py-3 rounded-2xl font-black text-xs uppercase tracking-wider text-center">⛔ Дедлайн минув</div>
                            );
                            return (
                              <button onClick={() => { markSeen([task.id]); openTask(task); }}
                                className="w-full bg-amber-500 hover:bg-amber-400 text-slate-900 py-3 rounded-2xl font-black text-xs uppercase tracking-wider shadow-md shadow-amber-500/10 transition-all active:scale-95">
                                Виконати
                              </button>
                            );
                          }

                          if (sub.status === 'returned') return (
                            <>
                              <div className="w-full bg-rose-900/20 text-rose-400 border border-rose-700/50 py-3 rounded-2xl font-black text-xs uppercase tracking-wider text-center">↩️ Повернено на доопрацювання</div>
                              {teacherNote || (
                                <p className="text-[11px] text-slate-500 text-center mt-2">Вчитель не залишив коментаря</p>
                              )}
                              <button onClick={() => { markCommentSeen(sub); openTask(task); }}
                                className="w-full mt-2 bg-amber-500 hover:bg-amber-400 text-slate-900 py-3 rounded-2xl font-black text-xs uppercase tracking-wider transition-all active:scale-95">
                                Виправити
                              </button>
                              {viewBtn('Усі коментарі')}
                            </>
                          );

                          if (sub.status === 'closed') return (
                            <>
                              <div className="w-full bg-emerald-700/20 text-emerald-400 border border-emerald-700/50 py-3 rounded-2xl font-black text-xs uppercase tracking-wider text-center">
                                🏁 Завершено · Оцінка: {sub.score ?? 0} / {maxScore}
                              </div>
                              {teacherNote}
                              {viewBtn('Код і коментарі')}
                            </>
                          );

                          return (
                            <>
                              <div className="w-full bg-emerald-700/20 text-emerald-400 border border-emerald-700/50 py-3 rounded-2xl font-black text-xs uppercase tracking-wider text-center">
                                ✅ Відправлено · очікує перевірки
                              </div>
                              {teacherNote}
                              {viewBtn('Код і коментарі')}
                            </>
                          );
                        })()}
                      </div>
                    </div>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export default Dashboard;
