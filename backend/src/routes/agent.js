'use strict';

// Punch intake for the office agent (src/officeAgent.js). Mounted BEFORE the
// login middleware: it has its own secret and can do nothing except add punches.
const crypto = require('crypto');
const express = require('express');
const router = express.Router();
const { receivePunches, receiveUsers } = require('../services/agent/agentIntake');

const MAX_BATCH = 500;

function requireAgentToken(req, res, next) {
  const expected = String(process.env.AGENT_TOKEN || '');
  if (expected.length < 32) return res.status(404).json({ error: 'Not found.' });
  const given = String(req.get('authorization') || '').replace(/^Bearer /, '');
  const digest = (value) => crypto.createHash('sha256').update(value).digest();
  if (!crypto.timingSafeEqual(digest(given), digest(expected))) {
    return res.status(401).json({ error: 'Wrong agent token.' });
  }
  return next();
}

router.post('/punches', requireAgentToken, async (req, res, next) => {
  try {
    const { device_id: deviceId, logs } = req.body || {};
    if (!Number.isInteger(deviceId) || deviceId < 1 || !Array.isArray(logs) || logs.length > MAX_BATCH
      || logs.some((log) => !log || typeof log !== 'object' || Array.isArray(log))) {
      return res.status(400).json({ error: `Send device_id and up to ${MAX_BATCH} logs.` });
    }
    res.setHeader('Cache-Control', 'no-store');
    const result = await receivePunches(deviceId, logs);
    require('../services/push/admsService').markAgent(deviceId);
    return res.json(result);
  } catch (error) {
    return next(error);
  }
});

router.post('/users', requireAgentToken, (req, res, next) => {
  try {
    const { device_id: deviceId, users } = req.body || {};
    if (!Number.isInteger(deviceId) || deviceId < 1 || !Array.isArray(users) || users.length > 3000) {
      return res.status(400).json({ error: 'Send device_id and up to 3000 users.' });
    }
    return res.json(receiveUsers(deviceId, users));
  } catch (error) {
    return next(error);
  }
});

module.exports = router;
