'use strict';

const LEVELS = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 50,
};

function currentLevelValue() {
  const raw = String(process.env.LOG_LEVEL || 'info').toLowerCase();
  return Object.prototype.hasOwnProperty.call(LEVELS, raw) ? LEVELS[raw] : LEVELS.info;
}

function isJsonFormat() {
  return String(process.env.LOG_FORMAT || '').toLowerCase() === 'json';
}

function emit(level, message, meta) {
  if (LEVELS[level] < currentLevelValue()) return;

  const sink =
    level === 'error' ? console.error
      : level === 'warn' ? console.warn
        : console.log;

  if (isJsonFormat()) {
    const entry = {
      timestamp: new Date().toISOString(),
      level,
      message: String(message),
    };
    if (meta !== undefined) entry.meta = meta;
    sink(JSON.stringify(entry));
    return;
  }

  if (meta !== undefined) sink(message, meta);
  else sink(message);
}

const logger = {
  debug: (message, meta) => emit('debug', message, meta),
  info: (message, meta) => emit('info', message, meta),
  warn: (message, meta) => emit('warn', message, meta),
  error: (message, meta) => emit('error', message, meta),
};

module.exports = { logger, LEVELS };
