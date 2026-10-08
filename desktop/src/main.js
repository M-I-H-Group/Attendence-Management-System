const { app, BrowserWindow, dialog, ipcMain, protocol, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

const APP_NAME = 'AMS Desktop';
const {
  ensureDesktopDataLayout,
  createDatabaseBackup,
  needsVersionBackup,
  recordDesktopVersion,
  queueDatabaseImport,
  applyPendingDatabaseImport,
} = require('./dataSafety');

let mainWindow = null;
let desktopApi = null;
let desktopLayout = null;

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'ams',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
]);

function repoPath(...parts) {
  return path.resolve(__dirname, '..', '..', ...parts);
}

function appBundlePath(...parts) {
  return app.isPackaged
    ? path.join(app.getAppPath(), ...parts)
    : repoPath(...parts);
}

function backendSrcPath(...parts) {
  return app.isPackaged
    ? appBundlePath('runtime', 'backend', 'src', ...parts)
    : repoPath('backend', 'src', ...parts);
}

function requireBackend(...parts) {
  return require(backendSrcPath(...parts));
}

function frontendDistPath() {
  if (app.isPackaged) return appBundlePath('runtime', 'frontend');
  return repoPath('frontend', 'dist');
}

function loadDesktopEnvironment() {
  if (app.isPackaged) return;

  const backendPackage = repoPath('backend', 'package.json');
  const backendRequire = createRequire(backendPackage);
  const dotenv = backendRequire('dotenv');
  dotenv.config({ path: repoPath('backend', '.env') });
}

function configureStableUserDataPath() {
  if (!app.isPackaged) return;
  const appDataRoot = process.env.APPDATA || app.getPath('appData');
  app.setPath('userData', path.join(appDataRoot, 'MIH Group', 'AMS'));
}

function configureDesktopStorage() {
  if (app.isPackaged) {
    desktopLayout = ensureDesktopDataLayout(app.getPath('userData'));
    process.env.AMS_DB_PATH = desktopLayout.dbPath;
    return;
  }

  process.env.AMS_DB_PATH = process.env.AMS_DB_PATH || repoPath('backend', 'data', 'ams.db');
}

function resolveFrontendFile(requestUrl) {
  const url = new URL(requestUrl);
  const dist = frontendDistPath();
  const rawPath = decodeURIComponent(url.pathname || '/');
  const safeRelative = rawPath
    .replace(/^\/+/, '')
    .replace(/\\/g, '/');

  const distRoot = path.resolve(dist);
  const candidate = path.resolve(distRoot, safeRelative || 'index.html');
  const relative = path.relative(distRoot, candidate);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    return path.join(distRoot, 'index.html');
  }

  if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
    return candidate;
  }

  return path.join(dist, 'index.html');
}

function contentTypeFor(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return ({
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.ico': 'image/x-icon',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
  })[ext] || 'application/octet-stream';
}

async function registerAppProtocol() {
  protocol.handle('ams', async (request) => {
    const filePath = resolveFrontendFile(request.url);
    if (!fs.existsSync(filePath)) {
      return new Response('AMS frontend build is missing. Run npm run build first.', {
        status: 503,
        headers: { 'content-type': 'text/plain; charset=utf-8' },
      });
    }

    const body = fs.readFileSync(filePath);
    const immutableAsset = filePath.includes(`${path.sep}assets${path.sep}`);
    return new Response(body, {
      status: 200,
      headers: {
        'content-type': contentTypeFor(filePath),
        'cache-control': immutableAsset ? 'public, max-age=31536000, immutable' : 'no-cache',
      },
    });
  });
}

async function initializeRuntime() {
  loadDesktopEnvironment();
  configureDesktopStorage();
  process.env.NODE_ENV = app.isPackaged ? 'production' : (process.env.NODE_ENV || 'development');
  process.env.DEVICE_TRANSPORT = 'direct';

  if (desktopLayout) {
    applyPendingDatabaseImport({
      dbPath: desktopLayout.dbPath,
      backupsDir: desktopLayout.backupsDir,
      pendingImportPath: desktopLayout.pendingImportPath,
    });

    createDatabaseBackup({
      dbPath: desktopLayout.dbPath,
      backupsDir: desktopLayout.backupsDir,
      force: needsVersionBackup(desktopLayout.versionStatePath, app.getVersion()),
      retain: 20,
    });
  }

  const { initDatabase, getDb, testConnection } = requireBackend('config', 'database');
  const { runMigrations } = requireBackend('services', 'migrations');
  const {
    ensureAuthSchema,
    authUserCount,
    bootstrapInitialUser,
  } = requireBackend('services', 'authService');
  const { warmUpSettings } = requireBackend('services', 'settings');
  const { DesktopApi } = requireBackend('services', 'desktopApi');

  await initDatabase();
  if (!testConnection()) throw new Error('AMS Desktop could not open the local database.');

  runMigrations();
  ensureAuthSchema();

  // Development can keep the existing .env bootstrap behavior. A packaged
  // first run with no users is handled interactively by the Desktop login UI.
  if (authUserCount() === 0 && process.env.AUTH_ADMIN_PASSWORD) {
    await bootstrapInitialUser();
  }

  // Keep a direct reference alive so database initialization is complete before
  // the first IPC request is accepted.
  if (!getDb()) throw new Error('AMS Desktop database initialization did not complete.');
  warmUpSettings();

  if (desktopLayout) {
    recordDesktopVersion(desktopLayout.versionStatePath, app.getVersion());
  }

  desktopApi = new DesktopApi();
}

function registerIpc() {
  ipcMain.handle('ams:request', async (_event, request) => {
    if (!desktopApi) {
      return {
        status: 503,
        data: { error: 'AMS Desktop runtime is still starting.' },
        headers: {},
      };
    }
    return desktopApi.request(request);
  });

  ipcMain.handle('ams:runtime', () => ({
    desktop: true,
    portless: true,
    databasePath: process.env.AMS_DB_PATH || null,
    backupDirectory: desktopLayout?.backupsDir || null,
    deviceTransport: 'direct',
  }));

  ipcMain.handle('ams:import-database', async () => {
    if (!app.isPackaged || !desktopLayout) {
      return { ok: false, error: 'Database import is available in the installed Desktop application.' };
    }

    const { authUserCount } = requireBackend('services', 'authService');
    if (authUserCount() > 0) {
      return { ok: false, error: 'Database import is only available during first-run setup.' };
    }

    const selection = await dialog.showOpenDialog(mainWindow, {
      title: 'Import existing AMS database',
      properties: ['openFile'],
      filters: [
        { name: 'AMS Database', extensions: ['db'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    });

    if (selection.canceled || !selection.filePaths?.[0]) {
      return { ok: false, canceled: true };
    }

    try {
      queueDatabaseImport({
        sourcePath: selection.filePaths[0],
        pendingImportPath: desktopLayout.pendingImportPath,
      });

      setTimeout(() => {
        app.relaunch();
        app.exit(0);
      }, 250);

      return { ok: true, restarting: true };
    } catch (error) {
      return { ok: false, error: error.message || 'Database import failed.' };
    }
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    title: APP_NAME,
    width: 1440,
    height: 900,
    minWidth: 1080,
    minHeight: 680,
    show: false,
    backgroundColor: '#f8fafc',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.removeMenu();
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) {
      shell.openExternal(url).catch((error) => {
        console.warn('[AMS Desktop] Unable to open external link:', error.message);
      });
    }
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('ams://app')) event.preventDefault();
  });

  mainWindow.once('ready-to-show', () => mainWindow?.show());
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  return mainWindow.loadURL('ams://app/');
}

configureStableUserDataPath();

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  app.whenReady().then(async () => {
    await registerAppProtocol();
    registerIpc();
    await initializeRuntime();
    await createWindow();
  }).catch((error) => {
    console.error('[AMS Desktop] startup failed:', error);
    app.quit();
  });

  app.on('activate', () => {
    if (mainWindow) mainWindow.show();
  });

  app.on('window-all-closed', () => {
    app.quit();
  });
}
