const express = require('express');
const router = express.Router();
const ctrl = require('../controllers/deviceMappingController');

router.get('/devices/:deviceId/mappings', ctrl.listMappings);
router.post('/devices/:deviceId/mappings', ctrl.createMapping);
router.put('/devices/:deviceId/mappings/:mappingId', ctrl.updateMapping);
router.delete('/device-mappings/:id', ctrl.deleteMapping);
router.get('/devices/:deviceId/unmapped-employees', ctrl.getUnmappedEmployees);
router.get('/devices/:deviceId/device-users', ctrl.getDeviceUsers);
router.post('/devices/:deviceId/users', ctrl.createDeviceUser);
router.put('/devices/:deviceId/users/:deviceUserId', ctrl.updateDeviceUser);
router.delete('/devices/:deviceId/users/:deviceUserId', ctrl.deleteDeviceUser);
router.post('/devices/:deviceId/users/:deviceUserId/link', ctrl.linkDeviceUser);
router.delete('/devices/:deviceId/users/:deviceUserId/link', ctrl.unlinkDeviceUser);
router.post('/devices/:deviceId/users/:deviceUserId/import', ctrl.importSingleDeviceUser);
router.get('/devices/:deviceId/reconciliation', ctrl.reconcileDeviceUsers);
router.get('/devices/:deviceId/import-users/preview', ctrl.previewBulkDeviceUsers);
router.post('/devices/:deviceId/import-users/bulk', ctrl.bulkImportDeviceUsers);
router.post('/devices/:deviceId/import-users', ctrl.importDeviceUsers);
router.post('/devices/:deviceId/sync-employee/:employeeId', ctrl.syncEmployee);
router.post('/devices/:deviceId/sync-all-employees', ctrl.syncAllEmployees);

module.exports = router;
