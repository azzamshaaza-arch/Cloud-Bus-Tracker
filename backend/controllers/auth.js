const service = require('../services/auth');
const limiter = require('../middleware/loginLimiter');
const v = require('../middleware/validate');
const { ApiError } = require('../middleware/errors');
function credentials(req, registration = false) {
  const b = v.body(req);
  v.assert(v.checkText(b.email, 'email', 3, 255));
  const email = b.email.trim().toLowerCase();
  v.assert(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? 'Invalid email.' : null);
  v.assert(v.checkText(b.password, 'password', registration ? 10 : 1, 128));
  if (registration) v.assert(!/[a-z]/i.test(b.password) || !/[0-9]/.test(b.password) ? 'Password needs a letter and a digit.' : null);
  return { email, password: b.password, ...(registration ? { name: v.text(b.name, 'name', 2, 80) } : {}) };
}
exports.register = async (req, res) => res.status(201).json(await service.register(credentials(req, true)));
exports.login = async (req, res) => {
  const { email, password } = credentials(req);
  await limiter.check(req, email);
  const user = await service.verify(email, password);
  if (!user) { await limiter.failure(req, email); throw new ApiError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.'); }
  res.json(await service.session(user));
};
exports.logout = async (req, res) => { await service.logout(req.tokenHash); res.status(204).end(); };
exports.me = (req, res) => res.json(req.user);

exports.credentials = credentials;
