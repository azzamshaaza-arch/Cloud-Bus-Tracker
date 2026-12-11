const router = require('express').Router();
const c = require('../controllers/timetables');
const { requireAuth, requireRole } = require('../middleware/auth');
const admin = [requireAuth, requireRole('admin')]; // enforced in the API, not by hiding buttons
router.get('/', requireAuth, c.list);
router.post('/', ...admin, c.create); router.patch('/:id', ...admin, c.update); router.delete('/:id', ...admin, c.remove);
router.post('/:id/departures', ...admin, c.addDepartures);
module.exports = router;
