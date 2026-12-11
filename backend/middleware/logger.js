// Shared integration interface; never log request bodies, headers or credentials.
// Only these fields can ever reach CloudWatch (an allow-list, so a mistake elsewhere cannot leak a secret).
const STRING_FIELDS = ['userId', 'resource', 'method', 'action', 'path'];
const NUMBER_FIELDS = ['status', 'durationMs'];
function log(level, event, data = {}) {
  const safe = {};
  for (const k of STRING_FIELDS) if (typeof data[k] === 'string') safe[k] = data[k].slice(0, 120);
  for (const k of NUMBER_FIELDS) if (Number.isFinite(data[k])) safe[k] = data[k];
  console.log(JSON.stringify({ timestamp: new Date().toISOString(), level, event, ...safe }));
}

// Shaza: one JSON line per request -> CloudWatch Logs. Method, path (no query string), status,
// duration and the user (if logged in). Never the body, headers, query values or tokens.
function requestLogger(req, res, next) {
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const durationMs = Math.round(Number(process.hrtime.bigint() - start) / 1e5) / 10;
    const status = res.statusCode;
    log(status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info', 'REQUEST', {
      method: req.method, path: (req.originalUrl || req.url).split('?')[0], status, durationMs, userId: req.user?.userId
    });
  });
  next();
}
module.exports = { log, requestLogger };
