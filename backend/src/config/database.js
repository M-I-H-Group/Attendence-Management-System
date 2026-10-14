const initSqlJs = require('sql.js');
const path = require('path');
const fs = require('fs');

const defaultDataDir = path.join(__dirname, '../../data');
const dbPath = process.env.AMS_DB_PATH
  ? path.resolve(process.env.AMS_DB_PATH)
  : path.join(defaultDataDir, 'ams.db');
const dataDir = path.dirname(dbPath);
const tempDbPath = `${dbPath}.tmp`;
const backupDbPath = `${dbPath}.bak`;
if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

function writeDurableFile(filePath, buffer) {
  const fd = fs.openSync(filePath, 'w');
  try {
    fs.writeFileSync(fd, buffer);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

function recoverDatabaseFile() {
  if (fs.existsSync(dbPath)) return;

  if (fs.existsSync(tempDbPath)) {
    fs.renameSync(tempDbPath, dbPath);
    return;
  }

  if (fs.existsSync(backupDbPath)) {
    fs.copyFileSync(backupDbPath, dbPath);
  }
}

function replaceDatabaseFile(buffer) {
  writeDurableFile(tempDbPath, buffer);

  if (fs.existsSync(backupDbPath)) fs.rmSync(backupDbPath, { force: true });
  if (fs.existsSync(dbPath)) fs.renameSync(dbPath, backupDbPath);

  try {
    fs.renameSync(tempDbPath, dbPath);
  } catch (error) {
    if (!fs.existsSync(dbPath) && fs.existsSync(backupDbPath)) {
      fs.renameSync(backupDbPath, dbPath);
    }
    throw error;
  }
}

// Wrapper around sql.js that provides a better-sqlite3 compatible API
class DatabaseWrapper {
  constructor(sqlDb) {
    this._db = sqlDb;
    this._dirty = false;
    this._transactionDepth = 0;
  }

  _persistIfCommitted() {
    if (this._transactionDepth === 0) this.save();
  }

  prepare(sql) {
    return {
      all: (...params) => {
        try {
          const stmt = this._db.prepare(sql);
          if (params.length > 0) stmt.bind(params);
          const rows = [];
          while (stmt.step()) {
            rows.push(stmt.getAsObject());
          }
          stmt.free();
          return rows;
        } catch (err) {
          throw err;
        }
      },
      get: (...params) => {
        try {
          const stmt = this._db.prepare(sql);
          if (params.length > 0) stmt.bind(params);
          let row = null;
          if (stmt.step()) row = stmt.getAsObject();
          stmt.free();
          return row || undefined;
        } catch (err) {
          throw err;
        }
      },
      run: (...params) => {
        try {
          this._db.run(sql, params);
          const changes = this._db.getRowsModified();
          // Get last insert rowid
          let lastInsertRowid = 0;
          try {
            const result = this._db.exec('SELECT last_insert_rowid() as id');
            if (result.length > 0 && result[0].values.length > 0) {
              lastInsertRowid = result[0].values[0][0];
            }
          } catch (_) {}
          this._dirty = true;
          this._persistIfCommitted();
          return { changes, lastInsertRowid };
        } catch (err) {
          throw err;
        }
      },
    };
  }

  exec(sql) {
    const statement = String(sql || '').trim();
    const isBegin = /^BEGIN(?:\s|;|$)/i.test(statement);
    const isCommit = /^COMMIT(?:\s|;|$)/i.test(statement);
    const isRollback = /^ROLLBACK(?:\s|;|$)/i.test(statement);

    this._db.run(sql);

    if (isBegin) {
      this._transactionDepth += 1;
      return;
    }

    if (isRollback) {
      this._transactionDepth = Math.max(0, this._transactionDepth - 1);
      // Rollback reverts all in-transaction changes; nothing new to persist.
      // Pre-existing dirty state (from before BEGIN) is still picked up by
      // the autosave timer, so we don't touch _dirty here.
      return;
    }

    this._dirty = true;

    if (isCommit) {
      this._transactionDepth = Math.max(0, this._transactionDepth - 1);
      this._persistIfCommitted();
      return;
    }

    this._persistIfCommitted();
  }

  pragma(str) {
    try {
      this._db.run(`PRAGMA ${str}`);
    } catch (_) {}
  }

  save() {
    if (!this._dirty) return;
    const data = this._db.export();
    const buffer = Buffer.from(data);
    replaceDatabaseFile(buffer);
    this._dirty = false;
  }

  getRowsModified() {
    return this._db.getRowsModified();
  }
}

let wrapper = null;
let autosaveTimer = null;

function startAutosaveTimer() {
  if (autosaveTimer) return;
  autosaveTimer = setInterval(() => {
    if (wrapper) wrapper.save();
  }, 3000);

  // Autosave is a background safety net. It must never keep a CLI process,
  // test worker, or graceful shutdown alive by itself.
  autosaveTimer.unref?.();
}

async function initDatabase() {
  recoverDatabaseFile();
  const SQL = await initSqlJs();
  let sqlDb;
  if (fs.existsSync(dbPath)) {
    const fileBuffer = fs.readFileSync(dbPath);
    sqlDb = new SQL.Database(fileBuffer);
  } else {
    sqlDb = new SQL.Database();
  }
  wrapper = new DatabaseWrapper(sqlDb);
  wrapper.pragma('journal_mode = WAL');
  wrapper.pragma('foreign_keys = ON');
  wrapper.save();
  startAutosaveTimer();
  console.log(`SQLite connected to ${dbPath}`);
  return wrapper;
}

function getDb() {
  return wrapper;
}

function saveDatabase() {
  if (wrapper) wrapper.save();
}

function testConnection() {
  if (!wrapper) return false;
  try {
    wrapper.prepare('SELECT 1').get();
    return true;
  } catch (err) {
    console.error('SQLite connection failed:', err.message);
    return false;
  }
}

process.on('exit', () => { if (wrapper) wrapper.save(); });
process.on('SIGINT', () => { if (wrapper) wrapper.save(); process.exit(0); });
process.on('SIGTERM', () => { if (wrapper) wrapper.save(); process.exit(0); });

module.exports = { initDatabase, getDb, saveDatabase, testConnection, getDatabasePath: () => dbPath };
