// Shared integration interface; never log request bodies, headers or credentials.
function log(level, event, data = {}) {
  const safe = Object.fromEntries(['userId', 'resource', 'method', 'action'].filter(k => typeof data[k] === 'string').map(k => [k, data[k]]));
  console.log(JSON.stringify({ timestamp: new Date().toISOString(), level, event, ...safe }));
}
module.exports = { log };
