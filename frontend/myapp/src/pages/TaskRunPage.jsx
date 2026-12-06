import React, { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import TaskSolver from './TaskSolver';
import { API_BASE } from '../config';

// Курс видно учню, якщо: він приєднався за кодом, або курс для його класу,
// або курс відкритий для всіх і без коду доступу (так само, як на сторінці курсів).
async function canOpenCourse(courseId, nickname) {
  const group = localStorage.getItem('group_name') || '';
  const [byGroup, enrolled] = await Promise.all([
    group && group !== 'Не визначено'
      ? fetch(`${API_BASE}/api/courses/by-group/${encodeURIComponent(group)}`).then(r => r.json()).catch(() => [])
      : fetch(`${API_BASE}/api/courses`).then(r => r.json()).then(cs => cs.filter(c => !(c.group_code || '').trim())).catch(() => []),
    fetch(`${API_BASE}/api/courses/enrolled/${encodeURIComponent(nickname)}`).then(r => r.json()).catch(() => []),
  ]);
  const id = Number(courseId);
  if ((Array.isArray(enrolled) ? enrolled : []).some(c => Number(c.id) === id)) return true;
  const course = (Array.isArray(byGroup) ? byGroup : []).find(c => Number(c.id) === id);
  if (!course) return false;
  const groups = (course.group_code || '').split(',').map(g => g.trim()).filter(Boolean);
  return groups.includes(group) || !(course.join_code || '').trim();
}

// /tasks/:taskId/run — сторінка, де учень розв'язує завдання
function TaskRunPage() {
  const { taskId } = useParams();
  const navigate = useNavigate();
  const [task, setTask] = useState(null);
  const [submission, setSubmission] = useState(undefined); // undefined = ще завантажується
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetch(`${API_BASE}/api/tasks/${taskId}`);
        if (!res.ok) throw new Error(res.status === 404 ? 'Завдання не знайдено' : `Помилка сервера (${res.status})`);
        const data = await res.json();
        const nickname = localStorage.getItem('nickname') || '';
        // учень може відкрити лише завдання зі своїх курсів (навіть за прямим посиланням)
        if (localStorage.getItem('role') === 'student' && !(await canOpenCourse(data.course_id, nickname))) {
          throw new Error('У вас немає доступу до цього завдання');
        }
        const subsRes = await fetch(`${API_BASE}/api/submissions/student/${encodeURIComponent(nickname)}`);
        const subs = await subsRes.json().catch(() => []);
        if (cancelled) return;
        setTask(data);
        setSubmission((Array.isArray(subs) ? subs : []).find(s => Number(s.task_id) === Number(taskId)) || null);
      } catch (e) {
        if (!cancelled) setError(e.message || "Помилка з'єднання з сервером");
      }
    };
    load();
    return () => { cancelled = true; };
  }, [taskId]);

  const backToCourse = () => navigate(task ? `/courses/${task.course_id}` : '/courses');

  const message = (icon, text) => (
    <div className="min-h-screen bg-[#0f172a] flex flex-col items-center justify-center gap-6 text-center px-4">
      <div className="text-6xl">{icon}</div>
      <p className="text-slate-300 font-black uppercase tracking-widest text-sm">{text}</p>
      <button onClick={backToCourse}
        className="bg-slate-800 text-amber-500 px-6 py-2 rounded-xl font-bold border border-amber-500/20 hover:bg-slate-700 transition-all uppercase text-xs">
        ← До курсу
      </button>
    </div>
  );

  if (error) return message('⚠️', error);
  if (!task || submission === undefined) {
    return (
      <div className="min-h-screen bg-[#0f172a] flex items-center justify-center">
        <div className="text-amber-500 font-black uppercase animate-pulse tracking-widest">Завантаження завдання...</div>
      </div>
    );
  }
  if (!submission && task.deadline && new Date(task.deadline) < new Date()) {
    return message('⛔', 'Дедлайн цього завдання минув');
  }

  return (
    <TaskSolver
      predefinedTask={task}
      initialCode={submission?.code || ''}
      submission={submission}
      onBack={backToCourse}
    />
  );
}

export default TaskRunPage;
