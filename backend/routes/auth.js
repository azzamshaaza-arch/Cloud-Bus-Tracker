const router = require('express').Router();
const c = require('../controllers/auth');
const { requireAuth } = require('../middleware/auth');
router.post('/register', c.register); router.post('/login', c.login);
router.post('/logout', requireAuth, c.logout); router.get('/me', requireAuth, c.me);
module.exports = router;
