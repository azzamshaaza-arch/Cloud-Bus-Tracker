document.addEventListener('DOMContentLoaded', async () => {
  const nav = document.querySelector('nav');
  const link = (label, href) => { const a = document.createElement('a'); a.textContent = label; a.href = href; nav.append(a); };
  showAnnouncements(nav);
  link('Campus Bus Tracker', 'index.html'); link('Routes','index.html'); link('Timetables','timetables.html');
  if (!sessionStorage.getItem('token')) { link('Log in','login.html'); link('Register','register.html'); return; }
  try {
    const user = await apiRequest('/api/auth/me');
    link('My favorites','favorites.html');   // Shaza: Service 3, any logged-in user
    if (user.role === 'admin') { link('Admin','admin.html'); link('Security','monitor.html'); }   // Shaza: security monitor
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

// Aya: active delay / cancellation notices under the nav on every page. Text only (textContent), never HTML.
async function showAnnouncements(nav) {
  const box = document.createElement('div'); box.className = 'banner'; box.setAttribute('role', 'status'); nav.after(box);
  let hidden = []; try { hidden = JSON.parse(sessionStorage.getItem('hiddenNotices')) || []; } catch { /* ignore */ }
  try {
    for (const a of (await apiRequest('/api/announcements')).filter(a => !hidden.includes(a.announcementId)).slice(0, 5)) {
      const row = document.createElement('div'), badge = document.createElement('span'), text = document.createElement('span'), close = document.createElement('button');
      row.className = 'notice ' + a.type; badge.className = 'badge ' + a.type; badge.textContent = a.type; text.textContent = a.message;
      close.type = 'button'; close.textContent = '×'; close.setAttribute('aria-label', 'Hide this notice');
      close.addEventListener('click', () => { row.remove(); try { sessionStorage.setItem('hiddenNotices', JSON.stringify([...hidden, a.announcementId])); } catch { /* ignore */ } });
      row.append(badge, text, close); box.append(row);
    }
  } catch { /* the banner is extra: never break the page */ }
}
