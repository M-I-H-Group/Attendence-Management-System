const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/settingsController');

router.get('/settings', ctrl.getSettings);
router.put('/settings', ctrl.updateSettings);

module.exports = router;
