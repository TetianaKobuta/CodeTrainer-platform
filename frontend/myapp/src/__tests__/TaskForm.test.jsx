import { render, screen, fireEvent, within } from '@testing-library/react';
import TaskForm, { buildHeader, paramError, valueError } from '../components/TaskForm';

const AB = [{ name: 'a', type: 'int' }, { name: 'b', type: 'int' }];

// ---------- buildHeader: має збігатися із заголовком, який генерує сервер ----------
describe('buildHeader', () => {
  test('Python з параметрами', () => {
    expect(buildHeader('python', AB, 'Добуток', 'Виведіть a*b')).toBe(
      '# Завдання: Добуток\n# Виведіть a*b\n\nimport sys\n\na = int(sys.argv[1])\nb = int(sys.argv[2])');
  });

  test('без параметрів немає import sys', () => {
    expect(buildHeader('python', [], 'Hello', 'Виведіть Hello')).toBe('# Завдання: Hello\n# Виведіть Hello');
  });

  test('JavaScript', () => {
    const header = buildHeader('javascript', [{ name: 'nums', type: 'list' }, { name: 'w', type: 'str' }], 'T', '');
    expect(header).not.toMatch(/import/);
    expect(header).toContain('const nums = process.argv[2].split(/\\s+/).filter(Boolean).map(Number);');
    expect(header).toContain('const w = process.argv[3];');
  });

  test('довга умова скорочується до трьох рядків', () => {
    const header = buildHeader('python', [], 'T', 'a\nb\nc\nd\ne');
    expect(header.split('\n')).toEqual(['# Завдання: T', '# a', '# b', '# c', '# …']);
  });
});

// ---------- перевірка параметрів і значень ----------
describe('paramError', () => {
  test.each(['a', 'numbers', '_x', 'x1'])('коректна назва %s', (name) => {
    expect(paramError({ name }, 0, [{ name }])).toBeNull();
  });
  test.each(['1a', 'a-b', '', 'змінна'])('некоректна назва «%s»', (name) => {
    expect(paramError({ name }, 0, [{ name }])).toMatch(/латиницею/);
  });
  test.each(['sys', 'print', 'for', 'process'])('зарезервована назва %s', (name) => {
    expect(paramError({ name }, 0, [{ name }])).toMatch(/не можна/);
  });
  test('повтор назви', () => {
    const all = [{ name: 'a' }, { name: 'a' }];
    expect(paramError(all[1], 1, all)).toMatch(/повторюється/);
  });
});

describe('valueError', () => {
  test.each([
    ['int', '5', null], ['int', '-5', null], ['int', '2.5', 'ціле число'], ['int', '', 'ціле число'],
    ['float', '2.5', null], ['float', 'abc', 'число'], ['float', '', 'число'],
    ['list', '1 2 3', null], ['list', '', null], ['list', '1 x', 'цілі числа через пробіл'],
    ['str', 'будь-що', null], ['str', '', null],
  ])('%s «%s» -> %s', (type, value, error) => {
    expect(valueError({ type }, value)).toBe(error);
  });
});

// ---------- форма ----------
function fillTitleAndDescription() {
  const form = screen.getByRole('button', { name: 'Опублікувати завдання' }).closest('form');
  fireEvent.change(form.querySelectorAll('input')[0], { target: { value: 'Добуток' } });
  fireEvent.change(form.querySelectorAll('textarea')[0], { target: { value: 'Виведіть a*b' } });
  return form;
}

describe('TaskForm', () => {
  test('без параметрів і тестів показує підказки', () => {
    render(<TaskForm initialData={null} courseId={1} onSubmit={jest.fn()} />);
    expect(screen.getByText('Без параметрів програма не залежить від аргументів командного рядка.')).toBeInTheDocument();
    expect(screen.getByText("Без тестів розв'язок завдання не перевіряється автоматично.")).toBeInTheDocument();
  });

  test('кнопки «+ Параметр» і «+ Тест» додають поля', () => {
    render(<TaskForm initialData={null} courseId={1} onSubmit={jest.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '+ Параметр' }));
    fireEvent.click(screen.getByRole('button', { name: '+ Параметр' }));
    fireEvent.click(screen.getByRole('button', { name: '+ Тест' }));
    const row = screen.getAllByRole('row')[1];
    expect(within(row).getAllByRole('textbox')).toHaveLength(3); // a, b, результат
    expect(screen.getByText(/a = int\(sys.argv\[1\]\)/)).toBeInTheDocument();
  });

  test('неправильне значення блокує збереження', () => {
    render(<TaskForm initialData={null} courseId={1} onSubmit={jest.fn()} />);
    fillTitleAndDescription();
    fireEvent.click(screen.getByRole('button', { name: '+ Параметр' }));
    fireEvent.click(screen.getByRole('button', { name: '+ Тест' }));
    const [value, expected] = within(screen.getAllByRole('row')[1]).getAllByRole('textbox');
    fireEvent.change(value, { target: { value: 'x' } });
    fireEvent.change(expected, { target: { value: '1' } });
    expect(screen.getByText(/Тест 1: a — потрібне ціле число/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Опублікувати завдання' })).toBeDisabled();
  });

  test('надсилає параметри й тести', () => {
    const onSubmit = jest.fn();
    render(<TaskForm initialData={null} courseId={7} onSubmit={onSubmit} />);
    const form = fillTitleAndDescription();
    fireEvent.click(screen.getByRole('button', { name: '+ Параметр' }));
    fireEvent.click(screen.getByRole('button', { name: '+ Тест' }));
    const [value, expected] = within(screen.getAllByRole('row')[1]).getAllByRole('textbox');
    fireEvent.change(value, { target: { value: '4' } });
    fireEvent.change(expected, { target: { value: '16' } });
    fireEvent.submit(form);
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({
      course_id: 7, title: 'Добуток', task_type: 'argv', language: 'python',
      params: [{ name: 'a', type: 'int' }],
      tests: [{ args: ['4'], expected: '16' }],
      deadline: null,
    }));
  });

  test('видалення параметра прибирає його значення з усіх тестів', () => {
    const onSubmit = jest.fn();
    render(<TaskForm initialData={{ id: 1, title: 'T', description: 'd', language: 'python', params: AB,
      tests: [{ args: ['2', '4'], expected: '8' }] }} courseId={1} onSubmit={onSubmit} />);
    fireEvent.click(screen.getAllByTitle('Видалити параметр')[0]);
    fireEvent.submit(screen.getByRole('button', { name: 'Зберегти зміни' }).closest('form'));
    expect(onSubmit.mock.calls[0][0].params).toEqual([{ name: 'b', type: 'int' }]);
    expect(onSubmit.mock.calls[0][0].tests).toEqual([{ args: ['4'], expected: '8' }]);
  });

  test('тести без параметрів отримують параметри arg1, arg2', () => {
    render(<TaskForm initialData={{ id: 1, title: 'T', description: 'd', task_type: 'argv',
      tests: [{ args: ['2', '4'], expected: '8' }] }} courseId={1} onSubmit={jest.fn()} />);
    expect(screen.getByDisplayValue('arg1')).toBeInTheDocument();
    expect(screen.getByDisplayValue('arg2')).toBeInTheDocument();
  });

  test('завдання зі стандартним введенням зберігається у своєму форматі', () => {
    const onSubmit = jest.fn();
    render(<TaskForm initialData={{ id: 1, title: 'T', description: 'd', task_type: 'script',
      expected_output: '30', input_data: '10\n20' }} courseId={1} onSubmit={onSubmit} />);
    expect(screen.getByText(/старому форматі/)).toBeInTheDocument();
    fireEvent.submit(screen.getByRole('button', { name: 'Зберегти зміни' }).closest('form'));
    expect(onSubmit.mock.calls[0][0]).toEqual(expect.objectContaining({
      task_type: 'script', expected_output: '30', params: null, tests: null }));
  });
});
