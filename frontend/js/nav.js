document.addEventListener('DOMContentLoaded', async () => {
  const nav = document.querySelector('nav');
  const link = (label, href) => { const a = document.createElement('a'); a.textContent = label; a.href = href; nav.append(a); };
  link('Campus Bus Tracker', 'index.html'); link('Routes','index.html');
  if (!sessionStorage.getItem('token')) { link('Log in','login.html'); link('Register','register.html'); return; }
  try {
    const user = await apiRequest('/api/auth/me');
    if (user.role === 'admin') link('Manage routes & stops','admin.html');
    const name = document.createElement('span'); name.textContent = user.name; nav.append(name);
    const button = document.createElement('button'); button.textContent = 'Log out';
    button.addEventListener('click', async () => {
      button.disabled = true;
      try { await apiRequest('/api/auth/logout', { method:'POST',body:{} }); sessionStorage.removeItem('token'); location.assign('index.html'); }
      catch(e) { button.disabled = false; document.getElementById('message').textContent = e.message; }
    }); nav.append(button);
  } catch(e) {
    if (e.status === 401) sessionStorage.removeItem('token');
    link('Log in','login.html'); document.getElementById('message').textContent = e.message;
  }
});
