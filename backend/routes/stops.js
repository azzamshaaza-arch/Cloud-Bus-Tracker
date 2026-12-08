const router = require('express').Router();
const c = require('../controllers/stops');
const { requireAuth, requireRole } = require('../middleware/auth');
const admin = [requireAuth, requireRole('admin')];
router.get('/', c.list);

router.post('/', ...admin, c.create); router.patch('/:id', ...admin, c.update); router.delete('/:id', ...admin, c.remove);
module.exports = router;
