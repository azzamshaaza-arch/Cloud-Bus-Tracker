const router = require('express').Router();
const c = require('../controllers/departures');
const { requireAuth, requireRole } = require('../middleware/auth');
router.get('/next', requireAuth, c.next);
router.delete('/:id', requireAuth, requireRole('admin'), c.remove);
module.exports = router;
