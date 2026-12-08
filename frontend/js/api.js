window.apiRequest = async function(path, options = {}) {
  const headers = new Headers(options.headers || {});
  const token = sessionStorage.getItem('token');
  if (token) headers.set('Authorization', 'Bearer ' + token);
  if (options.body !== undefined) headers.set('Content-Type','application/json');
  let response;
  try { response = await fetch(window.API_URL + path, { ...options, headers, body: options.body === undefined ? undefined : JSON.stringify(options.body) }); }
  catch { throw new Error('Cannot reach the API. Please try again.'); }
  const data = response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401 && !['/api/auth/login','/api/auth/register'].includes(path)) {
      sessionStorage.removeItem('token'); location.assign('login.html');
    }
    const error = new Error(data?.error?.message || 'Request failed (' + response.status + ').');
    error.status = response.status; error.code = data?.error?.code; throw error;
  }
  return data;
};
