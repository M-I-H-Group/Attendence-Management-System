const attendanceController = require('../controllers/attendanceController');
const recordsTransferController = require('../controllers/recordsTransferController');
const departmentController = require('../controllers/departmentController');
const employeeController = require('../controllers/employeeController');
const holidayController = require('../controllers/holidayController');
const leaveController = require('../controllers/leaveController');
const reportController = require('../controllers/reportController');
const deviceController = require('../controllers/deviceController');
const deviceMappingController = require('../controllers/deviceMappingController');
const settingsController = require('../controllers/settingsController');
const {
  PASSWORD_MAX_LENGTH,
  normalizeUsername,
  findUserByUsername,
  verifyPassword,
  publicUser,
  authUserCount,
  createInitialUser,
  createSession,
  getSessionByToken,
  destroySession,
  markLogin,
  getLoginAttempt,
  saveLoginAttempt,
  clearLoginAttempt,
  cleanupLoginAttempts,
} = require('./authService');

function desktopLimiterConfig() {
  const maxAttempts = Math.min(Math.max(Number.parseInt(process.env.AUTH_LOGIN_MAX_ATTEMPTS || '5', 10) || 5, 3), 20);
  const windowMinutes = Math.min(Math.max(Number.parseInt(process.env.AUTH_LOGIN_WINDOW_MINUTES || '15', 10) || 15, 1), 120);
  return { maxAttempts, windowMs: windowMinutes * 60 * 1000 };
}

function response(status = 200, data = null, headers = {}) {
  return { status, data, headers };
}
function matchPath(path, pattern) {
  const pathParts = String(path || '').split('/').filter(Boolean);
  const patternParts = String(pattern || '').split('/').filter(Boolean);
  if (pathParts.length !== patternParts.length) return null;

  const params = {};
  for (let index = 0; index < patternParts.length; index += 1) {
    const expected = patternParts[index];
    const actual = pathParts[index];
    if (expected.startsWith(':')) {
      params[expected.slice(1)] = decodeURIComponent(actual);
      continue;
    }
    if (expected !== actual) return null;
  }
  return params;
}


function makeControllerResponse(resolve) {
  let statusCode = 200;
  const headers = {};
  let settled = false;

  const finish = (data = null) => {
    if (settled) return;
    settled = true;
    const payload = Buffer.isBuffer(data) ? new Uint8Array(data) : data;
    resolve(response(statusCode, payload, headers));
  };

  return {
    status(code) {
      statusCode = Number(code) || 200;
      return this;
    },
    setHeader(name, value) {
      headers[String(name).toLowerCase()] = value;
      return this;
    },
    json(data) {
      finish(data);
      return this;
    },
    send(data) {
      finish(data);
      return this;
    },
    end() {
      finish(null);
      return this;
    },
  };
}

async function invokeController(handler, {
  query = {},
  params = {},
  body = {},
  user = null,
  auth = null,
} = {}) {
  return new Promise((resolve) => {
    const req = {
      query,
      params,
      body,
      user,
      auth,
      ip: 'desktop',
      socket: { remoteAddress: 'desktop' },
      get(name) {
        if (String(name).toLowerCase() === 'user-agent') return 'AMS Desktop';
        return undefined;
      },
    };

    const res = makeControllerResponse(resolve);
    const next = (error) => {
      if (!error) return;
      resolve(response(error.statusCode || 500, {
        error: error.message || 'Internal desktop API error',
      }));
    };

    Promise.resolve(handler(req, res, next)).catch(next);
  });
}

function desktopAttemptState(key, now = Date.now()) {
  const config = desktopLimiterConfig();
  const current = getLoginAttempt(key);

  if (current && Number(current.blocked_until) > now) {
    return {
      failures: Number(current.failures),
      startedAt: Number(current.started_at),
      blockedUntil: Number(current.blocked_until),
    };
  }

  if (!current || now - Number(current.started_at) >= config.windowMs || Number(current.blocked_until) > 0) {
    const fresh = { failures: 0, startedAt: now, blockedUntil: 0 };
    saveLoginAttempt(key, fresh);
    return fresh;
  }

  return {
    failures: Number(current.failures),
    startedAt: Number(current.started_at),
    blockedUntil: Number(current.blocked_until),
  };
}

function desktopBlockedForMs(key, now = Date.now()) {
  const state = desktopAttemptState(key, now);
  return Math.max(0, state.blockedUntil - now);
}

function desktopRecordFailure(key, now = Date.now()) {
  const config = desktopLimiterConfig();
  const state = desktopAttemptState(key, now);
  state.failures += 1;
  if (state.failures >= config.maxAttempts) state.blockedUntil = now + config.windowMs;
  saveLoginAttempt(key, state);
  return state;
}

class DesktopApi {
  constructor() {
    this.sessionToken = null;
  }

  currentSession() {
    return this.sessionToken ? getSessionByToken(this.sessionToken) : null;
  }

  async login(body = {}) {
    const username = normalizeUsername(body.username);
    const password = typeof body.password === 'string' ? body.password : '';

    if (!username || !password || password.length > PASSWORD_MAX_LENGTH) {
      return response(400, { error: 'Username and password are required.' });
    }

    const attemptKey = 'desktop-login';
    cleanupLoginAttempts(Date.now() - desktopLimiterConfig().windowMs * 2);
    const blocked = desktopBlockedForMs(attemptKey);
    if (blocked > 0) {
      return response(429, {
        error: 'Too many failed sign-in attempts. Try again later.',
        code: 'AUTH_RATE_LIMITED',
        retry_after_seconds: Math.max(1, Math.ceil(blocked / 1000)),
      });
    }

    const user = findUserByUsername(username);
    const passwordOk = await verifyPassword(password, user?.password_hash || '');
    if (!user || Number(user.is_active) !== 1 || !passwordOk) {
      desktopRecordFailure(attemptKey);
      return response(401, {
        error: 'Invalid username or password.',
        code: 'INVALID_CREDENTIALS',
      });
    }

    clearLoginAttempt(attemptKey);
    markLogin(user.id);
    const session = createSession(user.id, {
      ipAddress: 'desktop',
      userAgent: 'AMS Desktop',
    });
    this.sessionToken = session.token;

    return response(200, {
      user: publicUser(user),
      session: { expires_at: session.expiresAt },
    });
  }

  me() {
    const session = this.currentSession();
    if (!session) {
      this.sessionToken = null;
      return response(401, { error: 'Authentication required.', code: 'AUTH_REQUIRED' });
    }
    return response(200, {
      user: session.user,
      session: { expires_at: session.expiresAt },
    });
  }

  logout() {
    if (this.sessionToken) destroySession(this.sessionToken);
    this.sessionToken = null;
    return response(204, null);
  }

  async request({ method = 'GET', url = '', params = {}, data = {} } = {}) {
    const verb = String(method || 'GET').toUpperCase();
    const path = String(url || '').split('?')[0];

    if (verb === 'GET' && path === '/desktop/setup-status') {
      return response(200, { required: authUserCount() === 0 });
    }
    if (verb === 'POST' && path === '/desktop/setup-admin') {
      if (authUserCount() > 0) {
        return response(409, {
          error: 'Desktop authentication is already initialized.',
          code: 'AUTH_ALREADY_INITIALIZED',
        });
      }

      try {
        const user = await createInitialUser(data.username || 'admin', data.password);
        markLogin(user.id);
        const session = createSession(user.id, {
          ipAddress: 'desktop',
          userAgent: 'AMS Desktop',
        });
        this.sessionToken = session.token;
        return response(201, {
          user,
          session: { expires_at: session.expiresAt },
        });
      } catch (error) {
        return response(400, {
          error: error.message || 'Unable to create the Desktop administrator.',
          code: error.code || 'DESKTOP_SETUP_FAILED',
        });
      }
    }

    if (verb === 'POST' && path === '/auth/login') return this.login(data);
    if (verb === 'GET' && path === '/auth/me') return this.me();
    if (verb === 'POST' && path === '/auth/logout') return this.logout();
    if (verb === 'GET' && path === '/health') {
      return response(200, { status: 'ok', runtime: 'desktop-portless' });
    }

    const session = this.currentSession();
    if (!session) {
      this.sessionToken = null;
      return response(401, { error: 'Authentication required.', code: 'AUTH_REQUIRED' });
    }

    const context = {
      query: params || {},
      body: data || {},
      user: session.user,
      auth: {
        sessionId: session.sessionId,
        expiresAt: session.expiresAt,
      },
    };

    // Secure AMS Records transfer. The same controller, session actor and
    // password re-confirmation are used in both Web and Desktop.
    if (path === '/records-transfer/export' && verb === 'POST') {
      return invokeController(recordsTransferController.exportRecords, context);
    }
    if (path === '/records-transfer/preview' && verb === 'POST') {
      return invokeController(recordsTransferController.preview, context);
    }
    if (path === '/records-transfer/trust' && verb === 'POST') {
      return invokeController(recordsTransferController.trustSource, context);
    }
    if (path === '/records-transfer/import' && verb === 'POST') {
      return invokeController(recordsTransferController.importRecords, context);
    }
    if (path === '/records-transfer/imports' && verb === 'GET') {
      return invokeController(recordsTransferController.listImports, context);
    }

    // Departments
    if (verb === 'GET' && path === '/departments') {
      return invokeController(departmentController.listDepartments, context);
    }
    let routeParams = matchPath(path, '/departments/:id');
    if (routeParams) {
      const routed = { ...context, params: routeParams };
      if (verb === 'GET') return invokeController(departmentController.getDepartment, routed);
      if (verb === 'PUT') return invokeController(departmentController.updateDepartment, routed);
      if (verb === 'DELETE') return invokeController(departmentController.deleteDepartment, routed);
    }
    if (verb === 'POST' && path === '/departments') {
      return invokeController(departmentController.createDepartment, context);
    }

    // Employees
    if (verb === 'GET' && path === '/employees') {
      return invokeController(employeeController.listEmployees, context);
    }
    if (verb === 'POST' && path === '/employees') {
      return invokeController(employeeController.createEmployee, context);
    }
    routeParams = matchPath(path, '/employees/:id/push-to-devices');
    if (routeParams && verb === 'POST') {
      return invokeController(employeeController.pushEmployeeToDevices, { ...context, params: routeParams });
    }
    routeParams = matchPath(path, '/employees/:id');
    if (routeParams) {
      const routed = { ...context, params: routeParams };
      if (verb === 'GET') return invokeController(employeeController.getEmployee, routed);
      if (verb === 'PUT') return invokeController(employeeController.updateEmployee, routed);
      if (verb === 'DELETE') return invokeController(employeeController.deleteEmployee, routed);
    }

    // Holidays
    if (verb === 'GET' && path === '/holidays') {
      return invokeController(holidayController.listHolidays, context);
    }
    if (verb === 'POST' && path === '/holidays') {
      return invokeController(holidayController.createHoliday, context);
    }
    routeParams = matchPath(path, '/holidays/:id');
    if (routeParams) {
      const routed = { ...context, params: routeParams };
      if (verb === 'PUT') return invokeController(holidayController.updateHoliday, routed);
      if (verb === 'DELETE') return invokeController(holidayController.deleteHoliday, routed);
    }

    // Attendance-driven leave views
    if (verb === 'GET' && path === '/leaves') {
      return invokeController(leaveController.listLeaves, context);
    }
    if (verb === 'GET' && path === '/leaves/sandwich-details') {
      return invokeController(leaveController.sandwichDetails, context);
    }

    // Reports and exports. Export controllers return text or Uint8Array over IPC.
    if (verb === 'GET' && path === '/reports/monthly-summary') {
      return invokeController(reportController.getMonthlySummary, context);
    }
    if (verb === 'GET' && path === '/reports/export-attendance') {
      return invokeController(reportController.exportAttendance, context);
    }
    if (verb === 'GET' && path === '/reports/export-formatted-attendance') {
      return invokeController(reportController.exportFormattedAttendance, context);
    }
    if (verb === 'GET' && path === '/reports/export-monthly') {
      return invokeController(reportController.exportMonthlySummary, context);
    }

    // Settings writes are needed by the formatted Records table.
    if (verb === 'PUT' && path === '/settings') {
      return invokeController(settingsController.updateSettings, context);
    }

    // Immutable record history is available through Desktop's same auth context.
    routeParams = matchPath(path, '/attendance/history/record/:id');
    if (routeParams && verb === 'GET') {
      return invokeController(attendanceController.getAttendanceRecordHistory,
        { ...context, params: routeParams });
    }
    routeParams = matchPath(path, '/attendance/history/employee/:employee_id/:date');
    if (routeParams && verb === 'GET') {
      return invokeController(attendanceController.getAttendanceEmployeeDayHistory,
        { ...context, params: routeParams });
    }

    // Attendance / Records
    if (verb === 'GET' && path === '/attendance/formatted') {
      return invokeController(attendanceController.getFormattedAttendanceTable, context);
    }
    if (verb === 'PUT' && path === '/attendance/formatted/selection') {
      return invokeController(attendanceController.putFormattedAttendanceSelection, context);
    }
    if (verb === 'GET' && path === '/attendance/day-status') {
      return invokeController(attendanceController.listDayStatuses, context);
    }
    if (verb === 'PUT' && path === '/attendance/day-status') {
      return invokeController(attendanceController.setDayStatus, context);
    }
    if (verb === 'GET' && path === '/attendance/punctuality-summary') {
      return invokeController(attendanceController.getPunctualitySummary, context);
    }
    if (verb === 'POST' && path === '/attendance') {
      return invokeController(attendanceController.addAttendance, context);
    }
    if (verb === 'POST' && path === '/attendance/bulk-mark') {
      return invokeController(attendanceController.bulkMarkAttendance, context);
    }
    if (verb === 'POST' && path === '/attendance/bulk-delete') {
      return invokeController(attendanceController.bulkDeleteAttendance, context);
    }
    routeParams = matchPath(path, '/attendance/:id');
    if (routeParams) {
      const routed = { ...context, params: routeParams };
      if (verb === 'PUT') return invokeController(attendanceController.updateAttendance, routed);
      if (verb === 'DELETE') return invokeController(attendanceController.deleteAttendance, routed);
    }

    if (verb === 'GET' && path === '/attendance/stats') {
      return invokeController(attendanceController.getDailyStats, context);
    }
    if (verb === 'GET' && path === '/attendance/summary') {
      return invokeController(attendanceController.getDailySummary, context);
    }
    if (verb === 'GET' && path === '/attendance') {
      return invokeController(attendanceController.listAttendance, context);
    }
    if (verb === 'GET' && path === '/settings') {
      return invokeController(settingsController.getSettings, context);
    }
    // Device users, mappings and reconciliation.
    routeParams = matchPath(path, '/devices/:deviceId/mappings');
    if (routeParams) {
      const routed = { ...context, params: routeParams };
      if (verb === 'GET') return invokeController(deviceMappingController.listMappings, routed);
      if (verb === 'POST') return invokeController(deviceMappingController.createMapping, routed);
    }

    routeParams = matchPath(path, '/devices/:deviceId/mappings/:mappingId');
    if (routeParams && verb === 'PUT') {
      return invokeController(deviceMappingController.updateMapping, { ...context, params: routeParams });
    }

    routeParams = matchPath(path, '/device-mappings/:id');
    if (routeParams && verb === 'DELETE') {
      return invokeController(deviceMappingController.deleteMapping, { ...context, params: routeParams });
    }

    routeParams = matchPath(path, '/devices/:deviceId/unmapped-employees');
    if (routeParams && verb === 'GET') {
      return invokeController(deviceMappingController.getUnmappedEmployees, { ...context, params: routeParams });
    }

    routeParams = matchPath(path, '/devices/:deviceId/device-users');
    if (routeParams && verb === 'GET') {
      return invokeController(deviceMappingController.getDeviceUsers, { ...context, params: routeParams });
    }

    routeParams = matchPath(path, '/devices/:deviceId/reconciliation');
    if (routeParams && verb === 'GET') {
      return invokeController(deviceMappingController.reconcileDeviceUsers, { ...context, params: routeParams });
    }

    routeParams = matchPath(path, '/devices/:deviceId/users/:deviceUserId/link');
    if (routeParams) {
      const routed = { ...context, params: routeParams };
      if (verb === 'POST') return invokeController(deviceMappingController.linkDeviceUser, routed);
      if (verb === 'DELETE') return invokeController(deviceMappingController.unlinkDeviceUser, routed);
    }

    routeParams = matchPath(path, '/devices/:deviceId/users/:deviceUserId/import');
    if (routeParams && verb === 'POST') {
      return invokeController(deviceMappingController.importSingleDeviceUser, { ...context, params: routeParams });
    }

    routeParams = matchPath(path, '/devices/:deviceId/users/:deviceUserId');
    if (routeParams) {
      const routed = { ...context, params: routeParams };
      if (verb === 'PUT') return invokeController(deviceMappingController.updateDeviceUser, routed);
      if (verb === 'DELETE') return invokeController(deviceMappingController.deleteDeviceUser, routed);
    }

    routeParams = matchPath(path, '/devices/:deviceId/users');
    if (routeParams && verb === 'POST') {
      return invokeController(deviceMappingController.createDeviceUser, { ...context, params: routeParams });
    }

    routeParams = matchPath(path, '/devices/:deviceId/import-users');
    if (routeParams && verb === 'POST') {
      return invokeController(deviceMappingController.importDeviceUsers, { ...context, params: routeParams });
    }

    routeParams = matchPath(path, '/devices/:deviceId/sync-employee/:employeeId');
    if (routeParams && verb === 'POST') {
      return invokeController(deviceMappingController.syncEmployee, { ...context, params: routeParams });
    }

    routeParams = matchPath(path, '/devices/:deviceId/sync-all-employees');
    if (routeParams && verb === 'POST') {
      return invokeController(deviceMappingController.syncAllEmployees, { ...context, params: routeParams });
    }

    // Device management. These remain local/direct in Desktop.
    if (verb === 'GET' && path === '/devices') {
      return invokeController(deviceController.listDevices, context);
    }
    if (verb === 'POST' && path === '/device-data-transfer/preview') {
      return invokeController(deviceController.previewDeviceData, context);
    }
    if (verb === 'POST' && path === '/device-data-transfer/import') {
      return invokeController(deviceController.importDeviceData, context);
    }
    if (verb === 'GET' && path === '/device-data-transfer/imports') {
      return invokeController(deviceController.listDeviceDataImports, context);
    }
    if (verb === 'GET' && path === '/devices/bridge/status') {
      return invokeController(deviceController.bridgeStatus, context);
    }
    if (verb === 'POST' && path === '/devices/test-connection') {
      return invokeController(deviceController.testDeviceConnection, context);
    }
    if (verb === 'POST' && path === '/devices') {
      return invokeController(deviceController.createDevice, context);
    }

    routeParams = matchPath(path, '/devices/:id/test-connection');
    if (routeParams && verb === 'POST') {
      return invokeController(deviceController.testSavedDeviceConnection, { ...context, params: routeParams });
    }
    routeParams = matchPath(path, '/devices/:id/connect');
    if (routeParams && verb === 'POST') {
      return invokeController(deviceController.connectDevice, { ...context, params: routeParams });
    }
    routeParams = matchPath(path, '/devices/:id/disconnect');
    if (routeParams && verb === 'POST') {
      return invokeController(deviceController.disconnectDevice, { ...context, params: routeParams });
    }
    routeParams = matchPath(path, '/devices/:id/pull-logs');
    if (routeParams && verb === 'GET') {
      return invokeController(deviceController.pullLogsFromDevice, { ...context, params: routeParams });
    }
    routeParams = matchPath(path, '/devices/:id/data-transfer/export');
    if (routeParams && verb === 'POST') {
      return invokeController(deviceController.exportDeviceData, { ...context, params: routeParams });
    }
    routeParams = matchPath(path, '/devices/:id/status');
    if (routeParams && verb === 'GET') {
      return invokeController(deviceController.deviceStatus, { ...context, params: routeParams });
    }
    routeParams = matchPath(path, '/devices/:id/info');
    if (routeParams && verb === 'GET') {
      return invokeController(deviceController.deviceInfo, { ...context, params: routeParams });
    }
    routeParams = matchPath(path, '/devices/:id/sync-to-db');
    if (routeParams && verb === 'POST') {
      return invokeController(deviceController.syncLogsToDatabase, { ...context, params: routeParams });
    }
    routeParams = matchPath(path, '/devices/:id/sync-status');
    if (routeParams && verb === 'GET') {
      return invokeController(deviceController.getAutoSyncStatus, { ...context, params: routeParams });
    }
    routeParams = matchPath(path, '/devices/:id/auto-sync');
    if (routeParams && verb === 'POST') {
      return invokeController(deviceController.toggleAutoSync, { ...context, params: routeParams });
    }
    routeParams = matchPath(path, '/devices/:id');
    if (routeParams) {
      const routed = { ...context, params: routeParams };
      if (verb === 'PUT') return invokeController(deviceController.updateDevice, routed);
      if (verb === 'DELETE') return invokeController(deviceController.deleteDevice, routed);
    }

    return response(501, {
      error: 'This AMS feature has not been migrated to the portless Desktop transport yet.',
      code: 'DESKTOP_API_NOT_IMPLEMENTED',
      method: verb,
      path,
    });
  }
}

module.exports = {
  DesktopApi,
  invokeController,
  matchPath,
};
