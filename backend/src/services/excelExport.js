const ExcelJS = require('exceljs');

const EXCEL_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
// XML 1.0 forbids these control characters even inside otherwise valid text.
// Old biometric terminals sometimes emit them in user names and device notes.
const INVALID_XML_CHARACTERS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

function safeExcelCell(value) {
  if (value == null) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? value : '';
  if (typeof value === 'boolean' || value instanceof Date) return value;
  let text = String(value).replace(INVALID_XML_CHARACTERS, '');
  // Never interpret user/device-provided strings as formulas or links.
  if (/^[\s]*[=+@]/.test(text)) text = "'" + text;
  return text;
}

function requireExcelFormat(format) {
  if (format && format !== 'xlsx') {
    const error = new Error('Only Excel (.xlsx) export is supported.');
    error.statusCode = 400;
    throw error;
  }
}

async function sendExcelWorkbook(res, workbook, filename) {
  if (!/^[a-zA-Z0-9_-]+$/.test(filename)) {
    throw new Error('Invalid Excel export filename.');
  }
  if (!workbook.worksheets?.length) {
    throw new Error('Excel export has no worksheets.');
  }
  const raw = await workbook.xlsx.writeBuffer();
  const buffer = Buffer.from(raw);
  if (buffer.length < 100 || buffer[0] !== 0x50 || buffer[1] !== 0x4b ||
      buffer[2] !== 0x03 || buffer[3] !== 0x04) {
    throw new Error('Generated Excel workbook is incomplete or invalid.');
  }
  res.setHeader('Content-Type', EXCEL_MIME);
  res.setHeader('Content-Disposition', `attachment; filename="${filename}.xlsx"`);
  res.setHeader('Content-Length', String(buffer.length));
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(buffer);
}

module.exports = { EXCEL_MIME, ExcelJS, safeExcelCell, requireExcelFormat, sendExcelWorkbook };
