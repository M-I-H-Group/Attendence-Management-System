// Bikram Sambat (BS) <-> Gregorian (AD) date conversion.
// Algorithm and calendar data ported from the well-tested `bikram-sambat-js`
// package (Puncoz Nepal), which uses the official Nepali calendar month-length
// tables. Supported range: BS 1970-2100 (AD ~1913-2043).

const BS_MIN_YEAR = 1970;
const BS_MAX_YEAR = 2100;

// Each BS month can contain either of two lengths depending on the year. The
// per-year sequence is encoded in MONTH_REFERENCES below.
const BS_MONTH_TOTAL_DAYS = [
  [30, 31],
  [31, 32],
  [31, 32],
  [31, 32],
  [31, 32],
  [30, 31],
  [29, 30],
  [29, 30],
  [29, 30],
  [29, 30],
  [29, 30],
  [30, 31],
];

// Run-length encoded month-length pattern per BS month (index 0-11).
const MONTH_REFERENCES = [
  [0, 1, 1, 22, 1, 3, 1, 1, 1, 3, 1, 22, 1, 3, 1, 3, 1, 22, 1, 3, 1, 19, 1, 3, 1, 1, 3, 1, 2, 2, 1, 3, 1],
  [1, 2, 2, 2, 2, 2, 2, 1, 3, 1, 3, 1, 2, 2, 2, 3, 2, 2, 2, 1, 3, 1, 3, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 3, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 3, 1, 2, 2, 2, 2, 2, 1, 1, 1, 2, 2, 2, 2, 2, 1, 3, 1, 1, 2],
  [0, 1, 2, 1, 3, 1, 3, 1, 2, 2, 2, 2, 2, 2, 2, 2, 3, 2, 2, 2, 2, 2, 2, 2, 2, 1, 3, 1, 3, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 3, 1, 3, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 3, 1, 3, 1, 1, 1, 1, 2, 2, 2, 2, 2, 1, 3, 1, 1, 2],
  [1, 2, 1, 3, 1, 3, 1, 3, 1, 3, 1, 3, 1, 3, 1, 3, 1, 3, 1, 3, 1, 3, 1, 3, 1, 3, 1, 3, 1, 2, 2, 2, 1, 3, 1, 3, 1, 3, 1, 3, 1, 3, 1, 2, 2, 2, 1, 3, 1, 3, 1, 3, 1, 3, 1, 3, 1, 3, 2, 2, 1, 3, 1, 2, 2, 2, 1, 2],
  [59, 1, 26, 1, 28, 1, 2, 1, 12],
  [0, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 3, 1, 3, 1, 3, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 3, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 3, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 5, 1, 1, 2, 2, 1, 3, 1, 2, 1, 2],
  [0, 12, 1, 3, 1, 3, 1, 5, 1, 11, 1, 3, 1, 3, 1, 18, 1, 3, 1, 3, 1, 18, 1, 3, 1, 3, 1, 27, 1, 2],
  [1, 2, 2, 2, 2, 1, 2, 2, 2, 2, 2, 2, 2, 3, 1, 3, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 2, 2, 2, 15, 2, 4],
  [0, 1, 2, 2, 2, 2, 1, 3, 1, 3, 1, 3, 1, 2, 2, 2, 3, 2, 2, 2, 1, 3, 1, 3, 1, 3, 1, 2, 2, 2, 2, 2, 2, 2, 1, 3, 1, 3, 1, 3, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2, 1, 3, 1, 3, 1, 2, 2, 2, 15, 2, 4],
  [1, 1, 3, 1, 3, 1, 14, 1, 3, 1, 1, 1, 3, 1, 14, 1, 3, 1, 3, 1, 3, 1, 18, 1, 3, 1, 3, 1, 3, 1, 14, 1, 3, 15, 1, 2, 1, 1],
  [0, 1, 1, 3, 1, 3, 1, 10, 1, 3, 1, 3, 1, 1, 1, 3, 1, 3, 1, 10, 1, 3, 1, 3, 1, 3, 1, 3, 1, 14, 1, 3, 1, 3, 1, 3, 1, 3, 1, 10, 1, 20, 1, 1, 1],
  [1, 2, 2, 1, 3, 1, 3, 1, 3, 1, 2, 2, 2, 2, 2, 3, 2, 2, 2, 2, 2, 1, 3, 1, 3, 1, 3, 1, 2, 2, 2, 2, 2, 2, 2, 1, 3, 1, 3, 1, 3, 1, 3, 1, 2, 2, 2, 2, 2, 2, 2, 1, 3, 1, 3, 1, 20, 3],
];

const BS_MONTH_NAMES = ['Baisakh', 'Jestha', 'Ashadh', 'Shrawan', 'Bhadra', 'Ashwin', 'Kartik', 'Mangsir', 'Poush', 'Magh', 'Falgun', 'Chaitra'];

function split(dateStr) {
  const parts = String(dateStr).replace(/\//g, '-').split('-').map((d) => Math.floor(Number(d)));
  return { year: parts[0], month: parts[1], day: parts[2] };
}

function zeroPad(n) {
  return n > 9 ? String(n) : '0' + n;
}

function format(date) {
  return `${date.year}-${zeroPad(date.month)}-${zeroPad(date.day)}`;
}

function daysInBsMonth(bsYear, bsMonth) {
  const totalYears = bsYear + 1 - BS_MIN_YEAR;
  const monthData = MONTH_REFERENCES[bsMonth - 1];
  let yearCount = 0;
  for (let i = 0; i < monthData.length; i++) {
    if (monthData[i] === 0) continue;
    const index = i % 2;
    yearCount += monthData[i];
    if (totalYears <= yearCount) {
      const pair = BS_MONTH_TOTAL_DAYS[bsMonth - 1];
      if ((bsYear === 2085 && bsMonth === 5) || (bsYear === 2088 && bsMonth === 5)) return pair[index] - 2;
      if (bsYear === 2081 && bsMonth === 2) return pair[index + 1];
      if (bsYear === 2081 && bsMonth === 3) return pair[index - 1];
      if (bsYear === 2081 && bsMonth === 11) return pair[index] - 1;
      if (bsYear === 2081 && bsMonth === 12) return pair[index] + 1;
      return pair[index];
    }
  }
  return 0;
}

function totalMonthDaysSince(bsMonth, diffInYear) {
  if (diffInYear <= 0) return 0;
  const monthData = MONTH_REFERENCES[bsMonth - 1];
  const pair = BS_MONTH_TOTAL_DAYS[bsMonth - 1];
  let monthTotal = 0;
  let yearCount = 0;
  for (let i = 0; i < monthData.length; i++) {
    const item = monthData[i];
    if (item === 0) continue;
    const index = i % 2;
    if (diffInYear > yearCount + item) {
      yearCount += item;
      monthTotal += pair[index] * item;
    } else {
      monthTotal += pair[index] * (diffInYear - yearCount);
      break;
    }
  }
  return monthTotal;
}

function totalDaysSince(bsYear, bsMonth, bsDay) {
  const diffInYears = bsYear - BS_MIN_YEAR;
  let totalDays = 0;
  for (let i = 1; i <= 12; i++) {
    totalDays += totalMonthDaysSince(i, i < bsMonth ? diffInYears + 1 : diffInYears);
  }
  if (bsYear > 2085 && bsYear < 2088) totalDays += bsDay - 2;
  else if (bsYear === 2085 && bsMonth > 5) totalDays += bsDay - 2;
  else if (bsYear === 2081 && bsMonth === 3) totalDays += bsDay + 1;
  else if (bsYear === 2081 && bsMonth === 12) totalDays += bsDay - 1;
  else if (bsYear > 2088) totalDays += bsDay - 4;
  else if (bsYear === 2088 && bsMonth > 5) totalDays += bsDay - 4;
  else totalDays += bsDay;
  return totalDays;
}

// BS date "YYYY-MM-DD" -> AD date "YYYY-MM-DD"
function bsToAd(bsDateStr) {
  const { year, month, day } = split(bsDateStr);
  // Effective anchor: 1970-01-01 BS = 1913-04-13 AD. Month index is 0-based,
  // so April 12 is `new Date(1913, 3, 12)`; adding totalDaysSince lands on
  // April 13 for the reference date.
  const reference = new Date(1913, 3, 12);
  reference.setDate(reference.getDate() + totalDaysSince(year, month, day));
  return format({ year: reference.getFullYear(), month: reference.getMonth() + 1, day: reference.getDate() });
}

function toDateObj(input) {
  if (input instanceof Date) return input;
  const str = String(input);
  const t = str.indexOf('T');
  const datePart = (t > -1 ? str.slice(0, t) : str).split(' ')[0];
  return new Date(datePart + 'T00:00:00');
}

// AD date (Date object or "YYYY-MM-DD" or ISO string) -> BS date "YYYY-MM-DD"
function adToBs(input) {
  const d = toDateObj(input);
  const adYear = d.getFullYear();
  const adMonth = d.getMonth() + 1;
  const adDay = d.getDate();

  let bsYear = adYear + 57;
  let bsMonth = (adMonth + 9) % 12 || 12;
  let bsDay = 1;

  if (adMonth < 4) {
    bsYear -= 1;
  } else if (adMonth === 4) {
    const bsNewYearAd = bsToAd(format({ year: bsYear, month: 1, day: 1 }));
    if (adDay < Number(bsNewYearAd.split('-')[2])) bsYear -= 1;
  }

  const bsFirstDayOfMonthAd = bsToAd(format({ year: bsYear, month: bsMonth, day: 1 }));
  const bsFirstDayNum = Number(bsFirstDayOfMonthAd.split('-')[2]);

  if (adDay >= 1 && adDay < bsFirstDayNum) {
    bsMonth = bsMonth !== 1 ? bsMonth - 1 : 12;
    const daysInPrev = daysInBsMonth(bsYear, bsMonth);
    bsDay = daysInPrev - (bsFirstDayNum - adDay) + 1;
  } else {
    bsDay = adDay - bsFirstDayNum + 1;
  }

  return format({ year: bsYear, month: bsMonth, day: bsDay });
}

function addDays(adDateStr, n) {
  const { year, month, day } = split(adDateStr);
  const dt = new Date(year, month - 1, day + n);
  return format({ year: dt.getFullYear(), month: dt.getMonth() + 1, day: dt.getDate() });
}

function todayAd() {
  const d = new Date();
  return format({ year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() });
}

// AD range (inclusive) that a given BS month covers, plus its day count and the
// AD start of the following BS month.
function bsMonthRange(bsYear, bsMonth) {
  const startAd = bsToAd(format({ year: bsYear, month: bsMonth, day: 1 }));
  const days = daysInBsMonth(bsYear, bsMonth);
  return {
    startAd,
    endAd: addDays(startAd, days - 1),
    days,
    nextMonthStartAd: addDays(startAd, days),
  };
}

function bsMonthName(month) {
  return BS_MONTH_NAMES[month - 1] || '';
}

module.exports = {
  BS_MIN_YEAR,
  BS_MAX_YEAR,
  BS_MONTH_NAMES,
  adToBs,
  bsToAd,
  addDays,
  todayAd,
  bsMonthRange,
  bsMonthName,
  daysInBsMonth,
};
