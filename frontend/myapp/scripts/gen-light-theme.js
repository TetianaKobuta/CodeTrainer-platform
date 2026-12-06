/*
 * Генерує src/theme-light.css — світлу тему для CodeTrainer.
 *
 * Сторінки написані з темними класами Tailwind (bg-gray-900, text-white, ...).
 * Скрипт знаходить у src/ усі кольорові класи і для кожного темного кольору
 * створює світлий відповідник, який діє, коли на <html> є клас "theme-light":
 *
 *   .theme-light .bg-gray-900 { background-color: #f1f5f9 }
 *   .theme-light .text-amber-400 { color: #b45309 }   (контрастніший відтінок)
 *
 * Запуск (після додавання нових кольорів у код):  npm run theme
 */
const fs = require('fs');
const path = require('path');
const colors = require('tailwindcss/colors');

const SRC = path.join(__dirname, '..', 'src');
const OUT = path.join(SRC, 'theme-light.css');

const NEUTRALS = new Set(['gray', 'slate', 'zinc', 'neutral', 'stone']);

// Нейтральні (сірі) кольори: темні -> світлі
const NEUTRAL_MAP = {
  bg:     { 950: '#f8fafc', 900: '#f1f5f9', 800: '#ffffff', 700: '#e2e8f0', 600: '#cbd5e1' },
  text:   { 100: '#0f172a', 200: '#1e293b', 300: '#334155', 400: '#475569', 500: '#64748b', 600: '#64748b', 700: '#94a3b8' },
  border: { 950: '#e2e8f0', 900: '#e2e8f0', 800: '#e2e8f0', 700: '#cbd5e1', 600: '#cbd5e1' },
};

// Довільні кольори (редактор коду, консоль)
const HEX_MAP = {
  bg: {
    '#0f172a': '#f1f5f9', '#1e1e1e': '#ffffff', '#252526': '#f3f4f6', '#1f1f20': '#f8fafc',
    '#1b1b1b': '#f5f5f5', '#1a1a1a': '#f1f5f9', '#141414': '#f8fafc', '#0d0d0d': '#ffffff',
    '#333': '#e5e7eb', '#2a2a2a': '#e5e7eb', '#3a3a3a': '#d1d5db', '#4a4a4a': '#cbd5e1',
  },
  border: {
    '#333': '#d1d5db', '#2a2a2a': '#e5e7eb', '#3a3a3a': '#d1d5db', '#4a4a4a': '#94a3b8', '#252526': '#e5e7eb',
  },
  text: {},
};

// Кольорові фони, на яких білий текст лишається білим (кнопки, бейджі)
const SOLID_ACCENTS = ['blue', 'green', 'emerald', 'amber', 'rose', 'red', 'sky', 'indigo', 'orange',
  'purple', 'teal', 'cyan', 'yellow', 'lime', 'pink', 'violet', 'fuchsia'];

const VARIANTS = {
  hover: ':hover', focus: ':focus', 'focus-within': ':focus-within', disabled: ':disabled',
  active: ':active', placeholder: '::placeholder',
};

const PROPS = {
  bg: 'background-color', text: 'color', border: 'border-color',
  'border-t': 'border-top-color', 'border-b': 'border-bottom-color', 'border-l': 'border-left-color',
  'border-r': 'border-right-color', 'border-x': 'border-left-color', 'border-y': 'border-top-color',
  ring: '--tw-ring-color', divide: 'border-color', placeholder: 'color',
  fill: 'fill', stroke: 'stroke',   // SVG (графіки)
};

// ---------- збір класів ----------
function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(d => {
    const p = path.join(dir, d.name);
    if (d.isDirectory()) return walk(p);
    return /\.(jsx?|tsx?)$/.test(d.name) ? [p] : [];
  });
}

const TOKEN = /(?:^|[\s"'`{(])((?:(?:hover|focus|focus-within|placeholder|group-hover|disabled|active):)*)(bg|text|border(?:-[tblrxy])?|ring|divide|placeholder|fill|stroke)-(\[#[0-9a-fA-F]{3,6}\]|white|black|[a-z]+-\d{2,3})(?:\/(\d{1,3}))?(?=$|[\s"'`})])/g;

const found = new Map();
for (const file of walk(SRC)) {
  const text = fs.readFileSync(file, 'utf8');
  for (const m of text.matchAll(TOKEN)) {
    const [, variants, prop, color, alpha] = m;
    const cls = `${variants}${prop}-${color}${alpha ? '/' + alpha : ''}`;
    found.set(cls, { variants: variants.split(':').filter(Boolean), prop, color, alpha: alpha ? Number(alpha) : null });
  }
}

// ---------- кольори ----------
function hexToRgb(hex) {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map(c => c + c).join('');
  return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16));
}
const withAlpha = (hex, alpha) => (alpha == null ? hex : `rgb(${hexToRgb(hex).join(' ')} / ${alpha / 100})`);

function original(color) {
  if (color.startsWith('[')) return color.slice(1, -1);
  if (color === 'white') return '#ffffff';
  if (color === 'black') return '#000000';
  const [name, shade] = color.split('-');
  return colors[name]?.[shade] || null;
}

// Світлий відповідник або null (колір лишається як є)
function lightColor(kind, color, alpha) {
  if (color.startsWith('[')) return HEX_MAP[kind]?.[color.slice(1, -1).toLowerCase()] || null;
  if (color === 'white' || color === 'black') {
    // напівпрозорий чорний фон (блоки коду) -> ледь помітна сіра підкладка; затемнення модалок лишаємо
    if (kind === 'bg' && color === 'black' && alpha != null && alpha < 60) return 'rgb(15 23 42 / 0.06)';
    return null;
  }
  const [name, shadeStr] = color.split('-');
  const shade = Number(shadeStr);
  if (!colors[name]?.[shade]) return null;
  if (NEUTRALS.has(name)) return NEUTRAL_MAP[kind]?.[shade] || null;
  // кольорові: світлий текст -> насичений темний (контраст на світлому фоні)
  if (kind === 'text' && shade <= 600) return colors[name][700];
  // темні кольорові підкладки -> світлі
  if (kind === 'bg' && shade >= 800) return colors[name][100];
  if (kind === 'border' && shade >= 800) return colors[name][200];
  return null;
}

// ---------- CSS ----------
const esc = (cls) => cls.replace(/([:/\[\]#.%()])/g, '\\$1');
const kindOf = (prop) => (prop === 'bg' ? 'bg' : ['text', 'placeholder', 'fill'].includes(prop) ? 'text' : 'border');

const base = [];
const variantRules = [];

for (const [cls, { variants, prop, color, alpha }] of [...found.entries()].sort()) {
  const cssProp = PROPS[prop];
  if (!cssProp) continue;
  const light = lightColor(kindOf(prop), color, alpha);
  const value = light ? (light.startsWith('rgb') ? light : withAlpha(light, alpha)) : null;

  const groupHover = variants.includes('group-hover');
  const pseudo = variants.filter(v => VARIANTS[v]).map(v => VARIANTS[v]).join('');
  let selector = `.theme-light ${groupHover ? '.group:hover ' : ''}.${esc(cls)}${pseudo}`;
  if (prop === 'divide') selector += ' > :not([hidden]) ~ :not([hidden])';
  if (prop === 'placeholder') selector += '::placeholder';

  if (variants.length === 0) {
    if (cls === 'text-white') {
      // білий текст лишається білим лише на кольорових кнопках і бейджах
      const keep = SOLID_ACCENTS.map(c => `:not([class*="bg-${c}-"])`).join('');
      base.push(`.theme-light .text-white${keep} { color: #0f172a; }`);
    } else if (value) {
      base.push(`${selector} { ${cssProp}: ${value}; }`);
    }
  } else {
    // Стани (hover, focus, ...) виводимо завжди, навіть без зміни кольору: інакше
    // світлі заміни базових класів перекрили б їх (у них та сама специфічність).
    const orig = original(color);
    const v = value || (orig && withAlpha(orig, alpha));
    if (v) variantRules.push(`${selector} { ${cssProp}: ${v}; }`);
  }
}

const css = `/* Згенеровано scripts/gen-light-theme.js — не редагуйте вручну, запускайте: npm run theme */

html.theme-light { color-scheme: light; }
html.theme-light body { background-color: #f1f5f9; color: #0f172a; }
html:not(.theme-light) body { background-color: #0f172a; }

/* базові кольори */
${base.join('\n')}

/* стани: hover, focus, ... */
${variantRules.join('\n')}
`;

fs.writeFileSync(OUT, css);
console.log(`theme-light.css: ${base.length} базових правил, ${variantRules.length} правил для станів`);
