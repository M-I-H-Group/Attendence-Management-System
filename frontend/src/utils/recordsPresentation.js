// Presentation-only helpers: backend policies and raw API values remain authoritative.
export function attendanceSourceLabel(source) {
  switch (String(source || '').toLowerCase()) {
    case 'device': return 'Device';
    case 'manual': return 'Manual';
    case 'import':
    case 'imported': return 'Imported';
    case 'override':
    case 'corrected': return 'Corrected';
    default: return 'Unknown';
  }
}

export function getLastThreeMonthsRange(today) {
  const date = new Date(today + 'T12:00:00');
  if (Number.isNaN(date.getTime())) throw new Error('Invalid local date');
  const day = date.getDate();
  date.setDate(1);
  date.setMonth(date.getMonth() - 3);
  const lastDay = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  date.setDate(Math.min(day, lastDay));
  return {
    from: [date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')].join('-'),
    to: today,
  };
}

export function isLastThreeMonthsPreset(period, from, to, today) {
  if (period !== 'custom') return false;
  const selected = getLastThreeMonthsRange(today);
  return selected.from === from && selected.to === to;
}
