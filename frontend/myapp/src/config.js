// Адреса бекенду.
// Локально - http://127.0.0.1:8000.
// На сервері задається змінною REACT_APP_API_URL під час збірки (npm run build),
// наприклад REACT_APP_API_URL=https://codetrainer-api.example.com
export const API_BASE = (process.env.REACT_APP_API_URL || "http://127.0.0.1:8000").replace(/\/$/, "");
