const router = require('express').Router();
const c = require('../controllers/announcements');
const { requireAuth, requireRole } = require('../middleware/auth');
const admin = [requireAuth, requireRole('admin')];
router.get('/', c.listActive);
router.get('/all', ...admin, c.listAll);
router.post('/', ...admin, c.create); router.patch('/:id', ...admin, c.update); router.delete('/:id', ...admin, c.remove);
module.exports = router;
