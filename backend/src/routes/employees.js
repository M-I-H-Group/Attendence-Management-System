const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/employeeController');

router.get('/employees', ctrl.listEmployees);
router.get('/employees/:id', ctrl.getEmployee);
router.post('/employees', ctrl.createEmployee);
router.put('/employees/:id', ctrl.updateEmployee);
router.post('/employees/:id/push-to-devices', ctrl.pushEmployeeToDevices);
router.delete('/employees/:id', ctrl.deleteEmployee);

module.exports = router;
