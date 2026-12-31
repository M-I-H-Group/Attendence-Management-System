// Copies an AMS SQLite database into an EMPTY Supabase database that already has
// supabase/schema.sql applied. Run from the repository root:
//   npm --prefix backend install && npm install --no-save pg
//   DATABASE_URL=... node scripts/supabase/copy-data.js backend/data/ams.db
// Use the direct or session-mode connection string (port 5432).
const fs = require('fs');
const path = require('path');
const { createRequire } = require('module');

const backendRequire = createRequire(path.join(__dirname, '../../backend/package.json'));

function order(tables, references) {
  const sorted = [];
  const seen = new Set();
  const visit = (name) => {
    if (seen.has(name)) return;
    seen.add(name);
    (references[name] || []).forEach(visit);
    sorted.push(name);
  };
  tables.forEach(visit);
  return sorted;
}

/** `client` needs only query(text, params). Everything is one transaction. */
async function copyData(dbFile, client) {
  const initSqlJs = backendRequire('sql.js');
  const SQL = await initSqlJs();
  const db = new SQL.Database(fs.readFileSync(dbFile));
  const rows = (sql) => {
    const statement = db.prepare(sql);
    const list = [];
    while (statement.step()) list.push(statement.getAsObject());
    statement.free();
    return list;
  };
  const tables = rows("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").map((t) => t.name);
  const references = Object.fromEntries(tables.map((name) => [name,
    rows(`PRAGMA foreign_key_list(${name})`).map((key) => key.table).filter((other) => other !== name)]));
  const report = [];

  await client.query('BEGIN');
  try {
    for (const table of order(tables, references)) {
      const existing = await client.query(`SELECT COUNT(*)::int AS n FROM ${table}`);
      if (existing.rows[0].n) throw new Error(`Table ${table} is not empty. Copy only into a new database.`);
      const source = rows(`SELECT * FROM ${table}`);
      for (const row of source) {
        const columns = Object.keys(row);
        await client.query(
          `INSERT INTO ${table} (${columns.map((c) => `"${c}"`).join(', ')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`,
          columns.map((c) => row[c])
        );
      }
      const copied = (await client.query(`SELECT COUNT(*)::int AS n FROM ${table}`)).rows[0].n;
      if (copied !== source.length) throw new Error(`${table}: ${source.length} rows in SQLite, ${copied} copied.`);
      // Continue numbering after the highest copied id.
      if (rows(`PRAGMA table_info(${table})`).some((c) => c.name === 'id' && c.pk && /int/i.test(c.type))) {
        await client.query(`SELECT setval(pg_get_serial_sequence('${table}', 'id'), COALESCE((SELECT MAX(id) FROM ${table}), 0) + 1, false)`);
      }
      report.push([table, copied]);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    db.close();
  }
  return report;
}

async function main() {
  const [dbFile] = process.argv.slice(2);
  if (!dbFile || !process.env.DATABASE_URL) {
    throw new Error('Usage: DATABASE_URL=... node scripts/supabase/copy-data.js <path to ams.db>');
  }
  const { Client } = require('pg');
  const client = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  await client.connect();
  try {
    console.table(await copyData(dbFile, client));
  } finally {
    await client.end();
  }
}

module.exports = { copyData };
if (require.main === module) main().catch((error) => { console.error(error.message); process.exit(1); });
