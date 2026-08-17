// ---------------------------------------------------------------------------
// Hardcoded login gate for the admin ABM. Not real security — just a UI gate
// so the editor isn't the first thing anyone opening the app sees/touches.
// ---------------------------------------------------------------------------
const ADMIN_USERNAME = 'admin';
const ADMIN_PASSWORD = 'cartas2026';
const AUTH_STORAGE_KEY = 'cartas-admin-session';

const loginOverlay = document.getElementById('loginOverlay');
const loginForm = document.getElementById('loginForm');
const loginUserInput = document.getElementById('loginUserInput');
const loginPassInput = document.getElementById('loginPassInput');
const loginError = document.getElementById('loginError');
const logoutBtn = document.getElementById('logoutBtn');

function isAdminLoggedIn() {
  return localStorage.getItem(AUTH_STORAGE_KEY) === 'true';
}

if (isAdminLoggedIn()) {
  loginOverlay.hidden = true;
}

loginForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const user = loginUserInput.value.trim();
  const pass = loginPassInput.value;
  if (user === ADMIN_USERNAME && pass === ADMIN_PASSWORD) {
    localStorage.setItem(AUTH_STORAGE_KEY, 'true');
    loginError.textContent = '';
    loginForm.reset();
    loginOverlay.hidden = true;
  } else {
    loginError.textContent = 'Usuario o contraseña incorrectos';
  }
});

logoutBtn.addEventListener('click', () => {
  localStorage.removeItem(AUTH_STORAGE_KEY);
  loginOverlay.hidden = false;
});
