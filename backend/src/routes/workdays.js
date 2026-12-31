const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/workdayController');

router.get('/workdays', ctrl.getDate);
router.get('/workdays/range', ctrl.getRange);
router.get('/workdays/needs-fix', ctrl.getNeedsFix);
router.get('/workdays/monthly', ctrl.getMonthly);
router.get('/workdays/monthly/export', ctrl.exportMonthly);
router.get('/workdays/:employeeId/:date', ctrl.getDay);
router.post('/workdays/:employeeId/:date/preview', ctrl.previewDay);
router.put('/workdays/:employeeId/:date', ctrl.saveDay);

module.exports = router;
