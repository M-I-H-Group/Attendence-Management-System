const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/employeeController');

router.get('/employees', ctrl.listEmployees);
router.get('/employees/:id', ctrl.getEmployee);
router.post('/employees', ctrl.createEmployee);
router.put('/employees/:id', ctrl.updateEmployee);
router.post('/employees/:id/push-to-devices', ctrl.pushEmployeeToDevices);
// Compatibility for old installed clients: explicit refusal, never a user deletion.
router.delete('/employees/:id', (_req, res) => res.status(405).json({
  code: 'EMPLOYEE_DELETE_REMOVED',
  error: 'Deleting or archiving employees is not supported. No AMS or K40 user was removed.',
}));

module.exports = router;
