import React from 'react';
import CoursesManager from './CoursesManager';

function TeacherPanel({ view = null }) {
  return (
    <div className="min-h-screen bg-slate-900 text-white p-4 md:p-8 font-sans text-left">
      {/* Змінено max-w-6xl на max-w-[95%] для підтримки широких таблиць та форм */}
      <div className="md:max-w-[95%] mx-auto w-full">
        {/* Тепер CoursesManager сам вирішує, що показувати: список курсів, налаштування чи журнал */}
        <div className="animate-fadeIn w-full">
          <CoursesManager view={view} />
        </div>
      </div>
    </div>
  );
}

export default TeacherPanel;