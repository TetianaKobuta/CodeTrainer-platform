// frontend/myapp/tailwind.config.js
/** @type {import('tailwindcss').Config} */
module.exports = {
  // Це ключова частина: вона вказує Tailwind, де шукати класи у твоїх React-файлах
  content: [
    "./src/**/*.{js,jsx,ts,tsx}",
  ],
  theme: {
    extend: {},
  },
  plugins: [],
}