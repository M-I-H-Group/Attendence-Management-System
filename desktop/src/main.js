const { app, BrowserWindow, ipcMain, protocol } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

const APP_NAME = 'AMS Desktop';
let mainWindow = null;
let desktopApi = null;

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

function frontendDistPath() {
  if (app.isPackaged) return path.join(process.resourcesPath, 'frontend-dist');
  return repoPath('frontend', 'dist');
}

function loadDesktopEnvironment() {
  if (app.isPackaged) return;

  const backendPackage = repoPath('backend', 'package.json');
  const backendRequire = createRequire(backendPackage);
  const dotenv = backendRequire('dotenv');
  dotenv.config({ path: repoPath('backend', '.env') });
}

function configureDatabasePath() {
  if (process.env.AMS_DB_PATH) return;

  if (app.isPackaged) {
    const dataDir = path.join(app.getPath('userData'), 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    process.env.AMS_DB_PATH = path.join(dataDir, 'ams.db');
    return;
  }

  process.env.AMS_DB_PATH = repoPath('backend', 'data', 'ams.db');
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
  configureDatabasePath();
  process.env.NODE_ENV = process.env.NODE_ENV || 'development';
  process.env.DEVICE_TRANSPORT = 'direct';

  const { initDatabase, testConnection } = require('../../backend/src/config/database');
  const { runMigrations } = require('../../backend/src/services/migrations');
  const { bootstrapInitialUser } = require('../../backend/src/services/authService');
  const { warmUpSettings } = require('../../backend/src/services/settings');
  const { DesktopApi } = require('../../backend/src/services/desktopApi');

  await initDatabase();
  if (!testConnection()) throw new Error('AMS Desktop could not open the local database.');

  runMigrations();
  await bootstrapInitialUser();
  warmUpSettings();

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
    deviceTransport: 'direct',
  }));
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
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('ams://app')) event.preventDefault();
  });

  mainWindow.once('ready-to-show', () => mainWindow?.show());
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  return mainWindow.loadURL('ams://app/');
}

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
