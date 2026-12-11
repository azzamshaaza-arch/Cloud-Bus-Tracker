// Shaza: Service 3. Every route needs a logged-in user (students and admins, always only their own).
const router = require('express').Router();
const c = require('../controllers/favorites');
const { requireAuth } = require('../middleware/auth');
router.use(requireAuth);
router.get('/', c.list);
router.get('/search', c.search);
router.post('/', c.add);
router.delete('/:stopId', c.remove);
module.exports = router;
