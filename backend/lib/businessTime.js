const {
  JST_OFFSET_HOURS,
  BUSINESS_DAY_START_HOUR,
  BUSINESS_DAY_BOUNDARY_OFFSET_HOURS
} = require('../config/runtime');

const HOUR_MS = 60 * 60 * 1000;

// status_logs.created_at などは DATETIME（秒まで）で、ミリ秒付きの時刻を入れると MySQL が秒に丸める。
// 丸めで「今入れた行」が `created_at < now` に入ったり `<= now` から外れたりしないよう、
// 打刻の時刻は書き込む前に秒に切り捨てる。
const truncateToSecond = (date = new Date()) => new Date(Math.floor(date.getTime() / 1000) * 1000);

const getBusinessJstParts = (date = new Date()) => {
  const jstDate = new Date(date.getTime() + (JST_OFFSET_HOURS * HOUR_MS));
  if (jstDate.getUTCHours() < BUSINESS_DAY_START_HOUR) {
    jstDate.setUTCDate(jstDate.getUTCDate() - 1);
  }
  return {
    year: jstDate.getUTCFullYear(),
    month: jstDate.getUTCMonth() + 1,
    day: jstDate.getUTCDate(),
    hour: jstDate.getUTCHours()
  };
};

const getBusinessDateKey = (date = new Date()) => {
  const { year, month, day } = getBusinessJstParts(date);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
};

const getMonthRangeUtc = (year, month) => {
  const startUtc = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0, 0) - (BUSINESS_DAY_BOUNDARY_OFFSET_HOURS * HOUR_MS));
  const endUtc = new Date(Date.UTC(year, month, 1, 0, 0, 0, 0) - (BUSINESS_DAY_BOUNDARY_OFFSET_HOURS * HOUR_MS));
  return { startUtc, endUtc };
};

const getBusinessDayRangeUtc = (year, month, day) => {
  const startUtc = new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0) - (BUSINESS_DAY_BOUNDARY_OFFSET_HOURS * HOUR_MS));
  const endUtc = new Date(Date.UTC(year, month - 1, day + 1, 0, 0, 0, 0) - (BUSINESS_DAY_BOUNDARY_OFFSET_HOURS * HOUR_MS));
  return { startUtc, endUtc };
};

const parseIsoDateParts = (dateText) => {
  if (typeof dateText !== 'string') {
    return null;
  }

  const matched = dateText.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!matched) {
    return null;
  }

  const year = Number.parseInt(matched[1], 10);
  const month = Number.parseInt(matched[2], 10);
  const day = Number.parseInt(matched[3], 10);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day) || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }

  return { year, month, day };
};

const isCurrentJstMonth = (year, month, now = new Date()) => {
  const jstNow = getBusinessJstParts(now);
  return jstNow.year === year && jstNow.month === month;
};

module.exports = {
  HOUR_MS,
  truncateToSecond,
  getBusinessJstParts,
  getBusinessDateKey,
  getMonthRangeUtc,
  getBusinessDayRangeUtc,
  parseIsoDateParts,
  isCurrentJstMonth
};
