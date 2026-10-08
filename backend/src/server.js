require('dotenv').config();
process.env.NODE_ENV = process.env.NODE_ENV || 'development';

const http = require('http');
const fs = require('fs');
const path = require('path');
const express = require('express');
const { Server } = require('socket.io');
const configureCors = require('./config/cors');
const healthRoutes = require('./routes/health');
const departmentRoutes = require('./routes/departments');
const employeeRoutes = require('./routes/employees');
const attendanceRoutes = require('./routes/attendance');
const holidayRoutes = require('./routes/holidays');
const leaveRoutes = require('./routes/leaves');
const deviceRoutes = require('./routes/devices');
const reportRoutes = require('./routes/reports');
const settingsRoutes = require('./routes/settings');
const deviceMappingRoutes = require('./routes/deviceMappings');
const authRoutes = require('./routes/auth');
const { initDatabase, getDb, testConnection } = require('./config/database');
const { warmUpSettings } = require('./services/settings');
const { setSocketIO, startAutoSync } = require('./services/device/syncService');
const connectionManager = require('./services/device/connectionManager');
const bridgeHub = require('./services/device/bridgeHub');
const securityHeaders = require('./middlewares/securityHeaders');
const { authenticate, authenticateSocket, enforceTrustedOrigin } = require('./middlewares/auth');
const { bootstrapInitialUser } = require('./services/authService');

const app = express();
const server = http.createServer(app);
const PORT = process.env.PORT || 5001;

app.disable('x-powered-by');
if (process.env.TRUST_PROXY) {
  const trustProxy = Number(process.env.TRUST_PROXY);
  app.set('trust proxy', Number.isFinite(trustProxy) ? trustProxy : process.env.TRUST_PROXY);
}

// Baseline HTTP hardening and CORS.
app.use(securityHeaders);
const corsMiddleware = configureCors();
app.use(corsMiddleware);
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// Socket.IO uses the same authenticated session cookie as the HTTP API.
const socketOrigins = configureCors.configuredOrigins();

const io = new Server(server, {
  cors: {
    origin: socketOrigins,
    methods: ['GET', 'POST'],
    credentials: true,
  },
});

io.use(authenticateSocket);

io.on('connection', (socket) => {
  console.log(`Socket connected: id=${socket.id} user=${socket.data.user?.username || 'unknown'}`);
  socket.join('company');

  const expiresAt = Date.parse(socket.data.auth?.expiresAt || '');
  const expiryTimer = Number.isFinite(expiresAt)
    ? setTimeout(() => socket.disconnect(true), Math.max(1, expiresAt - Date.now()))
    : null;
  expiryTimer?.unref?.();

  socket.on('disconnect', () => {
    if (expiryTimer) clearTimeout(expiryTimer);
    console.log(`Socket disconnected: id=${socket.id}`);
  });
});

setSocketIO(io);
connectionManager.setSocketIO(io);

if (String(process.env.DEVICE_TRANSPORT || 'direct').toLowerCase() === 'bridge') {
  bridgeHub.attach(server);
  console.log(`Device transport: bridge (${process.env.BRIDGE_PATH || '/device-bridge'})`);
} else {
  console.log('Device transport: direct');
}

// Public API routes.
app.use('/api', healthRoutes);
app.use('/api', authRoutes);

// All normal AMS business APIs require a valid authenticated session. Mutating
// browser requests must also originate from the configured frontend origin.
app.use('/api', authenticate, enforceTrustedOrigin, (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});
app.use('/api', departmentRoutes);
app.use('/api', employeeRoutes);
app.use('/api', attendanceRoutes);
app.use('/api', holidayRoutes);
app.use('/api', leaveRoutes);
app.use('/api', deviceRoutes);
app.use('/api', reportRoutes);
app.use('/api', settingsRoutes);
app.use('/api', deviceMappingRoutes);

function mountFrontend() {
  if (String(process.env.SERVE_FRONTEND || 'false').toLowerCase() !== 'true') {
    app.get('/', (req, res) => {
      res.json({ message: 'MIH Group Pvt Ltd - Attendance Management System' });
    });
    return;
  }

  const configuredPath = process.env.FRONTEND_DIST_PATH;
  const frontendDist = configuredPath
    ? path.resolve(configuredPath)
    : path.resolve(__dirname, '../../frontend/dist');
  const indexFile = path.join(frontendDist, 'index.html');

  if (!fs.existsSync(indexFile)) {
    console.warn(`Frontend serving enabled but index.html was not found at ${indexFile}`);
    app.get('/', (req, res) => {
      res.status(503).json({
        error: 'Frontend build is missing.',
        hint: 'Run npm run build before starting with SERVE_FRONTEND=true.',
      });
    });
    return;
  }

  app.use(express.static(frontendDist, {
    index: false,
    setHeaders(res, filePath) {
      if (filePath.includes(`${path.sep}assets${path.sep}`)) {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      }
    },
  }));

  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/socket.io') || req.path === (process.env.BRIDGE_PATH || '/device-bridge')) {
      return next();
    }
    return res.sendFile(indexFile);
  });

  console.log(`Serving frontend from ${frontendDist}`);
}

mountFrontend();

// SQLite schema creation
function runMigrations() {
  getDb().pragma('journal_mode = WAL');
  getDb().pragma('foreign_keys = ON');

  getDb().exec(`
    CREATE TABLE IF NOT EXISTS departments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      code TEXT NOT NULL UNIQUE,
      description TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS employees (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id TEXT NOT NULL UNIQUE,
      first_name TEXT NOT NULL,
      last_name TEXT NOT NULL,
      email TEXT,
      phone TEXT,
      department_id INTEGER,
      designation TEXT,
      device_id TEXT,
      device_enroll_id TEXT,
      device_display_name TEXT,
      hire_date TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      archived_at TEXT,
      shift_start TEXT,
      shift_end TEXT,
      grace_period_minutes INTEGER,
      late_threshold_minutes INTEGER,
      working_hours_full_day REAL,
      working_hours_half_day REAL,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (department_id) REFERENCES departments(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS attendance_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL,
      check_time TEXT NOT NULL,
      check_type TEXT NOT NULL DEFAULT 'check_in' CHECK(check_type IN ('check_in', 'check_out')),
      is_overtime INTEGER NOT NULL DEFAULT 0,
      device_id INTEGER,
      device_ip TEXT,
      device_model TEXT,
      device_serial TEXT,
      device_sn TEXT,
      ingest_key TEXT,
      source TEXT NOT NULL DEFAULT 'device' CHECK(source IN ('device', 'manual', 'import', 'override')),
      notes TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_check_time ON attendance_records(check_time);
    CREATE INDEX IF NOT EXISTS idx_employee_check_time ON attendance_records(employee_id, check_time);
    CREATE INDEX IF NOT EXISTS idx_emp_time_type ON attendance_records(employee_id, check_time, check_type);

    CREATE TABLE IF NOT EXISTS raw_device_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ingest_key TEXT NOT NULL UNIQUE,
      device_id INTEGER,
      device_name TEXT,
      device_ip TEXT,
      enroll_id TEXT,
      device_record_id TEXT,
      raw_state TEXT,
      verify_mode TEXT,
      raw_check_time TEXT,
      normalized_check_time TEXT,
      check_type TEXT,
      is_overtime INTEGER,
      ingest_status TEXT NOT NULL DEFAULT 'pending'
        CHECK(ingest_status IN ('pending', 'imported', 'duplicate', 'unmatched', 'unknown_state', 'error')),
      employee_id INTEGER,
      attendance_record_id INTEGER,
      error_message TEXT,
      raw_payload TEXT,
      seen_count INTEGER NOT NULL DEFAULT 1,
      first_seen_at TEXT DEFAULT (datetime('now')),
      last_seen_at TEXT DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_raw_device_events_status
      ON raw_device_events(ingest_status, last_seen_at);
    CREATE INDEX IF NOT EXISTS idx_raw_device_events_device_time
      ON raw_device_events(device_id, normalized_check_time);

    CREATE TABLE IF NOT EXISTS attendance_audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      attendance_record_id INTEGER NOT NULL,
      employee_id INTEGER NOT NULL,
      action TEXT NOT NULL CHECK(action IN ('update', 'delete')),
      reason TEXT NOT NULL,
      before_json TEXT NOT NULL,
      after_json TEXT,
      metadata_json TEXT,
      actor_user_id INTEGER,
      actor_username TEXT,
      actor_session_id INTEGER,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_attendance_audit_record ON attendance_audit_log(attendance_record_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_attendance_audit_employee ON attendance_audit_log(employee_id, created_at);

    CREATE TRIGGER IF NOT EXISTS trg_attendance_audit_no_update
    BEFORE UPDATE ON attendance_audit_log
    BEGIN
      SELECT RAISE(ABORT, 'attendance audit log is immutable');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_attendance_audit_no_delete
    BEFORE DELETE ON attendance_audit_log
    BEGIN
      SELECT RAISE(ABORT, 'attendance audit log is immutable');
    END;

    CREATE TABLE IF NOT EXISTS holidays (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      date TEXT NOT NULL,
      description TEXT,
      is_recurring INTEGER NOT NULL DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS leave_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL,
      leave_type TEXT NOT NULL DEFAULT 'casual',
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      reason TEXT,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected')),
      is_sandwich INTEGER NOT NULL DEFAULT 0,
      sandwich_block_start TEXT,
      sandwich_block_end TEXT,
      auto_generated INTEGER NOT NULL DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_status_dates ON leave_requests(status, start_date, end_date);
    CREATE INDEX IF NOT EXISTS idx_auto_generated ON leave_requests(auto_generated);

    CREATE TABLE IF NOT EXISTS attendance_slot_selections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL,
      date TEXT NOT NULL,
      check_in_record_id INTEGER NOT NULL DEFAULT -1,
      out1_record_id INTEGER NOT NULL DEFAULT -1,
      in2_record_id INTEGER NOT NULL DEFAULT -1,
      out2_record_id INTEGER NOT NULL DEFAULT -1,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE,
      UNIQUE(employee_id, date)
    );

    CREATE INDEX IF NOT EXISTS idx_attendance_slot_selection_date
      ON attendance_slot_selections(date, employee_id);

    CREATE TABLE IF NOT EXISTS attendance_day_status (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL,
      date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'absent' CHECK(status IN ('present', 'absent', 'half_day', 'official_duty', 'work_from_home', 'training', 'business_trip', 'leave')),
      note TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE,
      UNIQUE(employee_id, date)
    );

    CREATE TABLE IF NOT EXISTS device_configs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      ip_address TEXT NOT NULL,
      port INTEGER NOT NULL DEFAULT 4370,
      model TEXT DEFAULT 'ZKTeco K40 Pro',
      location TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      auto_sync_enabled INTEGER NOT NULL DEFAULT 1,
      last_sync_at TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS device_user_mapping (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      device_id INTEGER NOT NULL,
      employee_id INTEGER NOT NULL,
      device_user_id INTEGER NOT NULL,
      device_user_name TEXT,
      direction INTEGER DEFAULT 0,
      sync_status TEXT DEFAULT 'pending' CHECK(sync_status IN ('pending', 'synced', 'failed')),
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (device_id) REFERENCES device_configs(id) ON DELETE CASCADE,
      FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE,
      UNIQUE(device_id, employee_id),
      UNIQUE(device_id, device_user_id)
    );

    CREATE TABLE IF NOT EXISTS system_settings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      setting_key TEXT NOT NULL UNIQUE,
      setting_value TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sync_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      device_id INTEGER NOT NULL,
      log_type TEXT NOT NULL DEFAULT 'info' CHECK(log_type IN ('connection', 'sync', 'error', 'info')),
      message TEXT NOT NULL,
      details TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (device_id) REFERENCES device_configs(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_device_created ON sync_logs(device_id, created_at);

    CREATE TABLE IF NOT EXISTS sync_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      device_id INTEGER NOT NULL,
      action TEXT NOT NULL CHECK(action IN ('sync_attendance', 'sync_employees', 'restart', 'clear_data')),
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'running', 'completed', 'failed')),
      priority INTEGER NOT NULL DEFAULT 0,
      retry_count INTEGER NOT NULL DEFAULT 0,
      max_retries INTEGER NOT NULL DEFAULT 3,
      error_message TEXT,
      started_at TEXT,
      completed_at TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      FOREIGN KEY (device_id) REFERENCES device_configs(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_status_priority ON sync_queue(status, priority, created_at);
  `);

  const ensureColumn = (tableName, columnName, definition) => {
    const columns = getDb().prepare(`PRAGMA table_info(${tableName})`).all();
    if (!columns.some((column) => column.name === columnName)) {
      getDb().exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definition}`);
    }
  };

  // Backward-compatible upgrades for databases created before Phase A.
  ensureColumn('employees', 'archived_at', 'TEXT');
  ensureColumn('device_configs', 'auto_sync_enabled', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('attendance_records', 'device_id', 'INTEGER');
  ensureColumn('attendance_records', 'device_model', 'TEXT');
  ensureColumn('attendance_records', 'device_serial', 'TEXT');
  ensureColumn('attendance_records', 'ingest_key', 'TEXT');
  ensureColumn('attendance_audit_log', 'actor_user_id', 'INTEGER');
  ensureColumn('attendance_audit_log', 'actor_username', 'TEXT');
  ensureColumn('attendance_audit_log', 'actor_session_id', 'INTEGER');
  getDb().exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_attendance_ingest_key
      ON attendance_records(ingest_key)
      WHERE ingest_key IS NOT NULL;
  `);

  // Seed default settings if empty
  const count = getDb().prepare('SELECT COUNT(*) as cnt FROM system_settings').get();
  if (count.cnt === 0) {
    const { DEFAULT_SETTINGS } = require('./services/settings');
    const database = getDb();
    const insert = database.prepare(
      'INSERT OR IGNORE INTO system_settings (setting_key, setting_value) VALUES (?, ?)'
    );

    database.exec('BEGIN');
    try {
      for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
        insert.run(key, String(value));
      }
      database.exec('COMMIT');
    } catch (error) {
      try { database.exec('ROLLBACK'); } catch (_) {}
      throw error;
    }

    console.log('Default settings seeded');
  }

  console.log('Database tables ready');
}

function autoConnectDevices() {
  try {
    const rows = getDb().prepare('SELECT id FROM device_configs WHERE is_active = 1 AND auto_sync_enabled = 1').all();
    if (rows.length === 0) {
      console.log('No active devices to auto-connect');
      return;
    }
    console.log(`Auto-connecting ${rows.length} active device(s)...`);
    for (const d of rows) {
      connectionManager
        .connect(d.id)
        .then(() => startAutoSync(d.id))
        .catch(err => console.warn(`Auto-connect device=${d.id} failed:`, err.message));
    }
  } catch (err) {
    console.error('Auto-connect devices error:', err.message);
  }
}

async function shutdown(signal) {
  console.log(`\nReceived ${signal}, shutting down gracefully...`);
  try {
    await connectionManager.shutdown();
    if (String(process.env.DEVICE_TRANSPORT || 'direct').toLowerCase() === 'bridge') {
      await bridgeHub.shutdown();
    }
  } catch (err) {
    console.error('Shutdown error:', err.message);
  }
  server.close(() => {
    console.log('HTTP server closed');
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

function listenHttpServer() {
  return new Promise((resolve, reject) => {
    const onListening = () => {
      server.off('error', onError);
      resolve();
    };

    const onError = (error) => {
      server.off('listening', onListening);
      if (error?.code === 'EADDRINUSE') {
        const friendly = new Error(
          `Port ${PORT} is already in use. Another AMS backend (or another app) is already running. Stop that process or set a different PORT.`
        );
        friendly.code = 'EADDRINUSE';
        reject(friendly);
        return;
      }
      reject(error);
    };

    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(PORT);
  });
}

async function startServer() {
  await initDatabase();
  const dbConnected = testConnection();
  if (dbConnected) {
    runMigrations();
    await bootstrapInitialUser();
    warmUpSettings();
  } else {
    console.warn('Starting server without database connection');
  }

  await listenHttpServer();

  console.log(`Server running on http://localhost:${PORT}`);
  console.log(`Health check: http://localhost:${PORT}/api/health`);
  console.log('Company: MIH Group Pvt Ltd');

  if (dbConnected) startDailySandwichSync();
  autoConnectDevices();
}

let sandwichSyncRunning = false;
function startDailySandwichSync() {
  const { syncOrg } = require('./services/sandwichSync');
  let firstRun = true;
  const run = async () => {
    if (sandwichSyncRunning) return;
    sandwichSyncRunning = true;
    try {
      await syncOrg();
      if (firstRun) console.log('Sandwich leave data backfilled');
    } catch (err) {
      console.warn('Periodic sandwich sync failed:', err.message);
    } finally {
      sandwichSyncRunning = false;
      firstRun = false;
    }
  };
  const intervalMs = 6 * 60 * 60 * 1000;
  setInterval(run, intervalMs).unref();
  run();
}

startServer().catch((error) => {
  console.error('Server startup failed:', error.message);
  process.exitCode = 1;
});
