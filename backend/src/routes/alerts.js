const express = require('express');
const alerts = require('../services/alerts/emailAlerts');
const { parseId } = require('../utils/validate');

const router = express.Router();

const handle = (work) => async (req, res) => {
  try {
    res.json(await work(req));
  } catch (error) {
    if (!error.statusCode) console.error('Email alert request failed:', error.message);
    res.status(error.statusCode || 500).json({ error: error.statusCode ? error.message : 'Internal server error' });
  }
};

router.get('/alerts/settings', handle(() => alerts.getSettings()));
router.put('/alerts/settings', handle((req) => alerts.saveSettings(req.body)));
router.post('/alerts/test', handle((req) => alerts.sendTest(req.body?.to)));
router.get('/alerts/log', handle(() => ({ emails: alerts.recentLog() })));
router.post('/alerts/log/:id/retry', handle(async (req) => {
  alerts.retry(parseId(req.params.id));
  return { message: 'Queued again' };
}));

module.exports = router;
