import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { API_BASE } from '../config';
import { logout } from '../auth';


// Гнучка перевірка статусу (1 / true / "1")

// FastAPI може повертати detail як рядок, об'єкт або масив помилок валідації
const errText = (err, fallback) => {
  const d = err?.detail;
  if (!d) return fallback;
  if (typeof d === 'string') return d;
  if (Array.isArray(d)) {
    return d.map(x => (x.loc ? `${x.loc.slice(1).join('.')}: ` : '') + (x.msg || JSON.stringify(x))).join('; ');
  }
  return JSON.stringify(d);
};

const isApproved = (u) => u.is_approved === 1 || u.is_approved === true || u.is_approved === '1';

export default function AdminPanel() {
  const navigate = useNavigate();

  const [view, setView] = useState('home'); // 'home' | 'groups' | 'students' | 'teachers'
  const [users, setUsers] = useState([]);
  const [groups, setGroups] = useState([]);
  const [message, setMessage] = useState('');

  // Класи
  const [newGroup, setNewGroup] = useState('');
  const [editingGroup, setEditingGroup] = useState(null); // старе ім'я
  const [editValue, setEditValue] = useState('');

  // Учні
  const [studentSearch, setStudentSearch] = useState('');
  const [classFilter, setClassFilter] = useState('all'); // 'all' | '__none__' | назва класу
  const [editingStudent, setEditingStudent] = useState(null); // id учня, якому змінюють клас
  const [editClass, setEditClass] = useState('');

  useEffect(() => {
    fetchUsers();
    fetchGroups();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const showMessage = (text) => {
    setMessage(text);
    setTimeout(() => setMessage(''), 3000);
  };

  // ---------- Завантаження ----------
  const fetchUsers = async () => {
    try {
      const res = await fetch(`${API_BASE}/api/admin/pending-users`);
      if (!res.ok) throw new Error(res.status);
      const data = await res.json();
      const list = Array.isArray(data) ? data.filter(u => u.role !== 'admin') : [];
      setUsers(list);

    } catch (err) {
      console.error('Помилка завантаження користувачів:', err);
      showMessage('⚠️ Не вдалося завантажити користувачів');
    }
  };

  const fetchGroups = async () => {
    try {
      const res = await fetch(`${API_BASE}/api/admin/groups`);
      if (!res.ok) {
        const e = await res.json().catch(() => ({}));
        showMessage(`⚠️ Помилка сервера (${res.status}): ${errText(e, 'Не вдалося завантажити класи')}`);
        return;
      }
      const data = await res.json();
      if (Array.isArray(data)) {
        setGroups(data.map(g => (typeof g === 'object' ? g.name : g)));
      }
    } catch (err) {
      console.error(err);
      showMessage('⚠️ Не вдалося з’єднатися з сервером бекенду');
    }
  };

  const handleLogout = () => { logout(); navigate('/'); };

  // ---------- Похідні дані ----------
  const students = useMemo(() => users.filter(u => u.role !== 'teacher'), [users]);
  const teachers = useMemo(() => users.filter(u => u.role === 'teacher'), [users]);

  const studentsCountByGroup = useMemo(() => {
    const map = {};
    students.forEach(s => { if (s.group_name) map[s.group_name] = (map[s.group_name] || 0) + 1; });
    return map;
  }, [students]);

  const pendingStudents = students.filter(s => !isApproved(s)).length;
  const pendingTeachers = teachers.filter(t => !isApproved(t)).length;

  // ---------- Класи ----------
  const handleAddGroup = async (e) => {
    e.preventDefault();
    const name = newGroup.trim();
    if (!name) return;
    if (groups.includes(name)) { showMessage('⚠️ Такий клас уже існує'); return; }
    try {
      const res = await fetch(`${API_BASE}/api/admin/groups`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name })
      });
      if (res.ok) {
        setNewGroup('');
        showMessage('✅ Клас додано');
        fetchGroups();
      } else {
        const err = await res.json().catch(() => ({}));
        showMessage(`⚠️ ${errText(err, 'Помилка додавання')}`);
      }
    } catch { showMessage('⚠️ Не вдалося з’єднатися з сервером'); }
  };

  const startEditGroup = (name) => { setEditingGroup(name); setEditValue(name); };
  const cancelEditGroup = () => { setEditingGroup(null); setEditValue(''); };

  const handleRenameGroup = async (oldName) => {
    const name = editValue.trim();
    if (!name || name === oldName) { cancelEditGroup(); return; }
    if (groups.includes(name)) { showMessage('⚠️ Клас з такою назвою вже існує'); return; }
    try {
      const res = await fetch(`${API_BASE}/api/admin/groups/${encodeURIComponent(oldName)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name })
      });
      if (res.ok) {
        showMessage(`✅ Клас перейменовано на "${name}"`);
        if (classFilter === oldName) setClassFilter(name);
        cancelEditGroup();
        fetchGroups();
        fetchUsers();
      } else {
        const err = await res.json().catch(() => ({}));
        showMessage(`⚠️ ${errText(err, 'Не вдалося перейменувати клас')}`);
      }
    } catch { showMessage('⚠️ Помилка з’єднання з сервером'); }
  };

  const handleDeleteGroup = async (name) => {
    if ((studentsCountByGroup[name] || 0) > 0) {
      showMessage('⚠️ Не можна видалити клас, у якому є учні');
      return;
    }
    if (!window.confirm(`Видалити клас "${name}"?`)) return;
    try {
      const res = await fetch(`${API_BASE}/api/admin/groups/${encodeURIComponent(name)}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setGroups(prev => prev.filter(g => g !== name));
        if (classFilter === name) setClassFilter('all');
        showMessage(`✅ Клас "${name}" видалено`);
      } else {
        showMessage(`⚠️ ${errText(data, 'Не вдалося видалити клас')}`);
      }
    } catch { showMessage('⚠️ Помилка з’єднання при видаленні'); }
  };

  // ---------- Користувачі ----------
  const patchUser = (id, patch) =>
    setUsers(prev => prev.map(u => (u.id === id ? { ...u, ...patch } : u)));

  // Підтвердження учня (клас має бути вже призначений)
  const approveStudent = async (user) => {
    if (!user.group_name) {
      showMessage('⚠️ Спочатку призначте учню клас (кнопка «Змінити клас»)');
      return;
    }
    try {
      const res = await fetch(`${API_BASE}/api/admin/approve-user/${user.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ group_name: user.group_name })
      });
      if (res.ok) {
        patchUser(user.id, { is_approved: 1 });
        showMessage('✅ Учня підтверджено');
      } else {
        const err = await res.json().catch(() => ({}));
        showMessage(`⚠️ ${errText(err, 'Не вдалося підтвердити')}`);
      }
    } catch { showMessage('⚠️ Помилка з’єднання з сервером'); }
  };

  const startEditStudent = (user) => { setEditingStudent(user.id); setEditClass(user.group_name || ''); };
  const cancelEditStudent = () => { setEditingStudent(null); setEditClass(''); };

  // Зберігає ТІЛЬКИ клас (статус підтвердження не змінюється)
  const saveStudentClass = async (user) => {
    if (!editClass) { showMessage('⚠️ Оберіть клас'); return; }
    if (editClass === user.group_name) { cancelEditStudent(); return; }
    try {
      const res = await fetch(`${API_BASE}/api/admin/users/${user.id}/group`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ group_name: editClass })
      });
      if (res.ok) {
        patchUser(user.id, { group_name: editClass });
        cancelEditStudent();
        showMessage(`✅ Клас учня "${user.nickname}" змінено на "${editClass}"`);
      } else {
        const err = await res.json().catch(() => ({}));
        showMessage(`⚠️ ${errText(err, 'Не вдалося змінити клас')}`);
      }
    } catch { showMessage('⚠️ Помилка з’єднання з сервером'); }
  };

  const approveTeacher = async (user) => {
    try {
      const res = await fetch(`${API_BASE}/api/admin/approve-user/${user.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ group_name: '' })
      });
      if (res.ok) {
        patchUser(user.id, { is_approved: 1 });
        showMessage('✅ Вчителя підтверджено');
      } else {
        const err = await res.json().catch(() => ({}));
        showMessage(`⚠️ ${errText(err, 'Не вдалося підтвердити')}`);
      }
    } catch { showMessage('⚠️ Помилка з’єднання з сервером'); }
  };

  const deactivateUser = async (user) => {
    if (!window.confirm(`Деактивувати акаунт "${user.nickname}"? Користувач втратить доступ до системи.`)) return;
    try {
      const res = await fetch(`${API_BASE}/api/admin/deactivate-user/${user.id}`, { method: 'POST' });
      if (res.ok) {
        patchUser(user.id, { is_approved: 0 });
        showMessage(`✅ Акаунт "${user.nickname}" деактивовано`);
      } else {
        const err = await res.json().catch(() => ({}));
        showMessage(`⚠️ ${errText(err, 'Не вдалося деактивувати')}`);
      }
    } catch { showMessage('⚠️ Помилка з’єднання з сервером'); }
  };

  // ---------- Дрібні компоненти ----------
  const StatusBadge = ({ user }) =>
    isApproved(user) ? (
      <span className="text-[10px] font-black uppercase tracking-wider text-emerald-400 bg-emerald-950/40 border border-emerald-500/30 px-3 py-1 rounded-full">
        Активний
      </span>
    ) : (
      <span className="text-[10px] font-black uppercase tracking-wider text-rose-400 bg-rose-950/40 border border-rose-500/30 px-3 py-1 rounded-full">
        Не активний
      </span>
    );

  const BackButton = () => (
    <button
      onClick={() => setView('home')}
      className="text-slate-500 text-[10px] font-black uppercase tracking-[0.3em] hover:text-amber-500 transition-colors mb-6"
    >← Назад до головної</button>
  );

  const Toast = () =>
    message ? (
      <div className={`p-3 rounded-xl text-xs font-bold mb-6 text-center border ${
        message.startsWith('✅')
          ? 'bg-emerald-950/40 border-emerald-900 text-emerald-400'
          : 'bg-rose-950/40 border-rose-900 text-rose-400'}`}>
        {message}
      </div>
    ) : null;

  const EmptyState = ({ icon, text }) => (
    <div className="flex flex-col items-center justify-center py-16 text-center">
      <div className="text-5xl mb-3 opacity-30">{icon}</div>
      <p className="text-slate-600 font-black uppercase text-xs tracking-widest">{text}</p>
    </div>
  );

  // ================= ГОЛОВНА =================
  const renderHome = () => {
    const cards = [
      {
        key: 'groups', icon: '🏫', title: 'Класи',
        info: `${groups.length} ${groups.length === 1 ? 'клас' : 'класів'}`,
        badge: 0,
      },
      {
        key: 'students', icon: '🧑‍🎓', title: 'Учні',
        info: `${students.length} у системі`,
        badge: pendingStudents,
      },
      {
        key: 'teachers', icon: '👩‍🏫', title: 'Вчителі',
        info: `${teachers.length} у системі`,
        badge: pendingTeachers,
      },
    ];

    return (
      <div className="animate-fadeIn">
        <div className="flex flex-col items-center justify-center mb-12 mt-6">
          <h1 className="text-3xl md:text-4xl font-black italic tracking-tight uppercase text-center leading-tight">
            Панель <span className="admin-title-accent text-amber-500 ml-4">адміністрування</span>
          </h1>
        </div>

        <h2 className="text-xs font-black mb-10 text-slate-500 uppercase tracking-[0.5em] text-center">Розділи</h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-8">
          {cards.map(c => (
            <div
              key={c.key}
              onClick={() => setView(c.key)}
              className="group relative bg-slate-800/50 rounded-[2.5rem] p-8 border border-slate-700 hover:border-amber-500/50 cursor-pointer transition-all backdrop-blur-sm shadow-xl"
            >
              {c.badge > 0 && (
                <span className="absolute top-6 right-6 bg-rose-500 text-white text-[10px] font-black px-3 py-1 rounded-full">
                  {c.badge} очікує
                </span>
              )}
              <div className="text-5xl mb-6 transform group-hover:-rotate-12 transition-transform">{c.icon}</div>
              <h3 className="text-2xl font-black mb-2 group-hover:text-amber-400 transition-colors uppercase italic">{c.title}</h3>
              <p className="text-slate-400 text-sm">{c.info}</p>
            </div>
          ))}
        </div>
      </div>
    );
  };

  // ================= КЛАСИ =================
  const renderGroups = () => (
    <div className="animate-fadeIn max-w-3xl mx-auto">
      <BackButton />
      <h1 className="text-4xl font-black uppercase text-white italic tracking-tighter mb-8">Класи</h1>
      <Toast />

      <form onSubmit={handleAddGroup} className="bg-slate-800/50 border border-slate-700 rounded-3xl p-5 flex gap-3 mb-8">
        <input
          type="text"
          placeholder="Назва нового класу, напр. 11-А"
          value={newGroup}
          onChange={e => setNewGroup(e.target.value)}
          className="flex-1 bg-slate-900 border border-slate-700 rounded-xl px-4 py-3 text-sm text-white outline-none focus:border-amber-500 transition"
        />
        <button type="submit" className="bg-amber-500 hover:bg-amber-400 text-slate-900 px-6 rounded-xl font-black text-xs uppercase tracking-wider transition-all active:scale-95">
          ＋ Додати
        </button>
      </form>

      {groups.length === 0 ? (
        <EmptyState icon="🏫" text="Класи ще не створені" />
      ) : (
        <div className="space-y-3">
          {groups.map(g => {
            const count = studentsCountByGroup[g] || 0;
            const isEditing = editingGroup === g;
            return (
              <div key={g} className="bg-slate-800/50 border border-slate-700 rounded-2xl p-4 flex items-center gap-4">
                <div className="text-3xl">🏫</div>

                <div className="flex-1 min-w-0">
                  {isEditing ? (
                    <input
                      autoFocus
                      value={editValue}
                      onChange={e => setEditValue(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter') handleRenameGroup(g);
                        if (e.key === 'Escape') cancelEditGroup();
                      }}
                      className="w-full bg-slate-900 border border-amber-500/50 rounded-lg px-3 py-2 text-sm text-white outline-none"
                    />
                  ) : (
                    <>
                      <div className="text-lg font-black uppercase italic text-amber-400 truncate">{g}</div>
                      <div className="text-[11px] text-slate-500 font-bold">
                        {count === 0 ? 'Немає учнів' : `Учнів: ${count}`}
                      </div>
                    </>
                  )}
                </div>

                {isEditing ? (
                  <div className="flex gap-2">
                    <button onClick={() => handleRenameGroup(g)}
                      className="bg-emerald-500 hover:bg-emerald-400 text-slate-900 px-4 py-2 rounded-xl text-xs font-black uppercase">Зберегти</button>
                    <button onClick={cancelEditGroup}
                      className="border border-slate-700 text-slate-400 hover:bg-slate-700/30 px-4 py-2 rounded-xl text-xs font-black uppercase">Скасувати</button>
                  </div>
                ) : (
                  <div className="flex gap-2">
                    <button onClick={() => startEditGroup(g)}
                      className="bg-slate-900/80 border border-slate-700 px-4 py-2 rounded-xl text-xs font-black uppercase text-slate-400 hover:text-amber-500 hover:border-amber-500 transition-all">
                      Редагувати
                    </button>
                    <button
                      onClick={() => handleDeleteGroup(g)}
                      disabled={count > 0}
                      title={count > 0 ? 'Не можна видалити: у класі є учні' : 'Видалити клас'}
                      className={`px-4 py-2 rounded-xl text-xs font-black uppercase border transition-all ${
                        count > 0
                          ? 'bg-slate-900/40 border-slate-800 text-slate-700 cursor-not-allowed'
                          : 'bg-slate-900/80 border-slate-700 text-slate-500 hover:text-rose-500 hover:border-rose-500/50'}`}>
                      Видалити
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  // ================= УЧНІ =================
  const renderStudents = () => {
    const q = studentSearch.trim().toLowerCase();

    const list = students
      .filter(s => {
        if (classFilter === '__none__') return !s.group_name;
        if (classFilter !== 'all') return s.group_name === classFilter;
        return true;
      })
      .filter(s => !q || s.nickname?.toLowerCase().includes(q) || s.email?.toLowerCase().includes(q))
      // сортування за ім'ям у порядку зростання
      .sort((a, b) =>
        (a.nickname || '').localeCompare(b.nickname || '', 'uk', { sensitivity: 'base' })
      );

    return (
      <div className="animate-fadeIn">
        <BackButton />
        <h1 className="text-4xl font-black uppercase text-white italic tracking-tighter mb-8">Учні</h1>
        <Toast />

        {/* Фільтри */}
        <div className="bg-slate-800/50 border border-slate-700 rounded-3xl p-5 flex flex-wrap gap-4 items-end mb-6">
          <div className="flex flex-col min-w-[180px]">
            <label className="text-[9px] font-black uppercase text-slate-400 mb-1 tracking-widest">Клас</label>
            <select
              value={classFilter}
              onChange={e => setClassFilter(e.target.value)}
              className="bg-slate-900 border border-slate-700 rounded-xl px-4 py-2.5 text-xs font-bold uppercase text-white outline-none focus:border-amber-500 cursor-pointer"
            >
              <option value="all">Усі класи</option>
              {groups.map(g => <option key={g} value={g}>{g}</option>)}
              <option value="__none__">Без класу</option>
            </select>
          </div>

          <div className="flex flex-col flex-1 min-w-[200px]">
            <label className="text-[9px] font-black uppercase text-slate-400 mb-1 tracking-widest">Пошук</label>
            <input
              type="text"
              placeholder="За ім’ям або поштою..."
              value={studentSearch}
              onChange={e => setStudentSearch(e.target.value)}
              className="bg-slate-900 border border-slate-700 rounded-xl px-4 py-2.5 text-sm text-white outline-none focus:border-amber-500"
            />
          </div>

          <div className="ml-auto text-right pb-2">
            <span className="text-[10px] text-slate-500 font-black uppercase tracking-wider">
              Знайдено: <span className="text-amber-500">{list.length}</span> з {students.length}
            </span>
          </div>
        </div>

        <div className="bg-slate-800/50 border border-slate-700 rounded-3xl p-6 overflow-x-auto">
          {list.length === 0 ? (
            <EmptyState icon="🧑‍🎓" text={students.length === 0 ? 'Учнів ще немає' : 'Нікого не знайдено'} />
          ) : (
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-700 text-slate-500 text-xs uppercase">
                  <th className="pb-3">Учень</th>
                  <th className="pb-3">Клас</th>
                  <th className="pb-3">Статус</th>
                  <th className="pb-3 text-right">Дії</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-700/60">
                {list.map(user => {
                  const approved = isApproved(user);
                  const isEditing = editingStudent === user.id;
                  return (
                    <tr key={user.id}>
                      <td className="py-4">
                        <div className="font-bold text-white">{user.nickname}</div>
                        <div className="text-xs text-slate-500">{user.email || 'Немає пошти'}</div>
                      </td>

                      {/* Клас: звичайний текст, а в режимі редагування — випадний список */}
                      <td className="py-4">
                        {isEditing ? (
                          <select
                            autoFocus
                            value={editClass}
                            onChange={e => setEditClass(e.target.value)}
                            className="bg-slate-900 border border-amber-500/50 rounded-lg text-xs p-2 text-white outline-none"
                          >
                            <option value="">-- Оберіть клас --</option>
                            {groups.map(g => <option key={g} value={g}>{g}</option>)}
                          </select>
                        ) : user.group_name ? (
                          <span className="text-amber-400 font-bold uppercase text-xs">{user.group_name}</span>
                        ) : (
                          <span className="text-slate-600 text-xs italic">Не призначено</span>
                        )}
                      </td>

                      <td className="py-4"><StatusBadge user={user} /></td>

                      <td className="py-4 text-right">
                        <div className="flex justify-end gap-2">
                          {isEditing ? (
                            <>
                              <button
                                onClick={() => saveStudentClass(user)}
                                className="text-xs font-black px-3 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-900 transition">
                                Зберегти
                              </button>
                              <button
                                onClick={cancelEditStudent}
                                className="text-xs font-black px-3 py-2 rounded-lg border border-slate-700 text-slate-400 hover:bg-slate-700/30 transition">
                                Скасувати
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                onClick={() => startEditStudent(user)}
                                className="text-xs font-black px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-slate-400 hover:text-amber-500 hover:border-amber-500 transition">
                                Змінити клас
                              </button>
                              {approved ? (
                                <button
                                  onClick={() => deactivateUser(user)}
                                  className="text-xs font-black px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-slate-400 hover:text-rose-400 hover:border-rose-500/40 transition">
                                  Деактивувати
                                </button>
                              ) : (
                                <button
                                  onClick={() => approveStudent(user)}
                                  className="text-xs font-black px-3 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-900 transition">
                                  Підтвердити
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    );
  };

  // ================= ВЧИТЕЛІ =================
  const renderTeachers = () => (
    <div className="animate-fadeIn max-w-4xl mx-auto">
      <BackButton />
      <h1 className="text-4xl font-black uppercase text-white italic tracking-tighter mb-8">Вчителі</h1>
      <Toast />

      <div className="bg-slate-800/50 border border-slate-700 rounded-3xl p-6 overflow-x-auto">
        {teachers.length === 0 ? (
          <EmptyState icon="👩‍🏫" text="Вчителів ще немає" />
        ) : (
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-slate-700 text-slate-500 text-xs uppercase">
                <th className="pb-3">Вчитель</th>
                <th className="pb-3">Статус</th>
                <th className="pb-3 text-right">Дії</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-700/60">
              {teachers.map(user => {
                const approved = isApproved(user);
                return (
                  <tr key={user.id}>
                    <td className="py-4">
                      <div className="font-bold text-white">{user.nickname}</div>
                      <div className="text-xs text-slate-500">{user.email || 'Немає пошти'}</div>
                    </td>
                    <td className="py-4"><StatusBadge user={user} /></td>
                    <td className="py-4 text-right">
                      {approved ? (
                        <button
                          onClick={() => deactivateUser(user)}
                          className="text-xs font-black px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-slate-400 hover:text-rose-400 hover:border-rose-500/40 transition">
                          Деактивувати
                        </button>
                      ) : (
                        <button
                          onClick={() => approveTeacher(user)}
                          className="text-xs font-black px-3 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-900 transition">
                          Підтвердити
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );

  // ================= RENDER =================
  return (
    <div className="min-h-screen bg-[#0f172a] text-white font-sans p-4 md:p-8 w-full relative">
      <div className="flex justify-end mb-4">
        <button
          onClick={handleLogout}
          className="bg-slate-800/80 hover:bg-rose-950/40 text-slate-400 hover:text-rose-400 border border-slate-700 hover:border-rose-500/30 px-4 py-2 rounded-xl text-xs font-black uppercase tracking-wider transition-all"
        >Вийти 🚪</button>
      </div>

      <div className="max-w-6xl mx-auto">
        {view === 'home' && renderHome()}
        {view === 'groups' && renderGroups()}
        {view === 'students' && renderStudents()}
        {view === 'teachers' && renderTeachers()}
      </div>
    </div>
  );
}
