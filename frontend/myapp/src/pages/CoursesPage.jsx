import React from 'react';
import { getUser } from '../auth';
import TeacherPanel from './TeacherPanel';
import Dashboard from './Dashboard';

// /courses і /courses/:id — одна адреса для всіх ролей:
// вчитель і адмін бачать керування курсами, учень — свої курси та завдання.
function CoursesPage({ view = null }) {
  const user = getUser();
  if (user?.role === 'teacher' || user?.role === 'admin') return <TeacherPanel view={view} />;
  return <Dashboard />;
}

export default CoursesPage;
