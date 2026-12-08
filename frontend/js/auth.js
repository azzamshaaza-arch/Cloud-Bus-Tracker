const form = document.querySelector('form');
form.addEventListener('submit', async event => {
  event.preventDefault();
  const message = document.getElementById('message'), button = form.querySelector('button');
  const data = Object.fromEntries(new FormData(form)), register = form.id === 'register';
  message.textContent = ''; button.disabled = true;
  try {
    if (register && (!/[a-z]/i.test(data.password) || !/[0-9]/.test(data.password))) throw new Error('Password needs a letter and a digit.');
    const result = await apiRequest('/api/auth/' + (register ? 'register' : 'login'), { method:'POST',body:data });
    if (register) { form.reset(); message.textContent = 'Account created. You can now log in.'; }
    else { sessionStorage.setItem('token',result.token); location.assign('index.html'); }
  } catch(e) { message.textContent = e.message; }
  finally { button.disabled = false; }
});
