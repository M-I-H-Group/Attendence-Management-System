'use strict';

// cPanel / Passenger startup file.
const fs = require('fs');
const os = require('os');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });

// Hosting servers usually run in UTC. Attendance times must be Nepal time.
process.env.TZ = process.env.TZ || 'Asia/Kathmandu';
// Keep the database outside the uploaded code so that updates never replace it.
process.env.AMS_DB_PATH = process.env.AMS_DB_PATH || path.join(os.homedir(), 'ams-data', 'ams.db');

// cPanel may kill the app without a clean shutdown, leaving the writer marker
// behind. Remove it only when its owner on this same server no longer runs.
if (process.env.AMS_CLEAR_STALE_LOCK === 'true') {
  const marker = `${process.env.AMS_DB_PATH}.writer.lock`;
  try {
    const owner = JSON.parse(fs.readFileSync(marker, 'utf8'));
    if (owner.hostname === os.hostname() && Number.isInteger(owner.pid) && owner.pid > 0) {
      try { process.kill(owner.pid, 0); } catch (error) {
        if (error.code === 'ESRCH') {
          fs.unlinkSync(marker);
          console.warn(`[AMS] Removed the lock left by stopped process ${owner.pid}.`);
        }
      }
    }
  } catch (_) { /* no marker, or unreadable: startup will report it */ }
}

require('./src/server');
