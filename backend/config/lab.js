// 場所ごとに違う、秘密ではない値（画面の題・場所の名前・暗室の表示・天気の緯度経度）。
// 読む順：LAB_CONFIG_PATH → /usr/src/app/site-config/lab.json → 同じフォルダの lab.example.json（見本）。
// 値を足したいときは、config/lab.example.json と下の DEFAULTS の両方に足す。
const fs = require('fs');
const path = require('path');

const DEFAULTS = Object.freeze({
  app_title: '在室管理システム',
  place_name: '部屋',
  darkroom_label: '暗室',
  weather: { lat: null, lon: null }
});

const candidatePaths = () => [
  process.env.LAB_CONFIG_PATH,
  '/usr/src/app/site-config/lab.json',
  path.resolve(__dirname, '../../config/lab.json'),
  '/usr/src/app/site-config/lab.example.json',
  path.resolve(__dirname, '../../config/lab.example.json')
].filter(Boolean);

const toNumberOrNull = (value) => {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

const loadLabConfig = ({ paths = candidatePaths(), env = process.env, logger = console } = {}) => {
  let raw = {};
  let source = null;
  for (const p of paths) {
    if (fs.existsSync(p) && fs.statSync(p).isFile()) {
      raw = JSON.parse(fs.readFileSync(p, 'utf8'));
      source = p;
      break;
    }
  }
  if (!source) {
    logger.warn?.('lab.json が見つからないので、既定の値を使います（config/lab.example.json を参照）');
  } else if (path.basename(source) === 'lab.example.json') {
    logger.warn?.(`config/lab.json が無いので、見本 ${source} を使います`);
  }
  const weather = raw.weather || {};
  return Object.freeze({
    app_title: String(raw.app_title || DEFAULTS.app_title),
    place_name: String(raw.place_name || DEFAULTS.place_name),
    darkroom_label: String(raw.darkroom_label || DEFAULTS.darkroom_label),
    // lab.json に無ければ、別名の .env の LAB_LAT・LAB_LON を使う。
    weather: Object.freeze({
      lat: toNumberOrNull(weather.lat) ?? toNumberOrNull(env.LAB_LAT),
      lon: toNumberOrNull(weather.lon) ?? toNumberOrNull(env.LAB_LON)
    }),
    source
  });
};

let cached = null;
const getLabConfig = () => {
  if (!cached) {
    cached = loadLabConfig();
  }
  return cached;
};

// 実績の説明の {place} を場所の名前に置き換える。
const fillPlace = (text, labConfig = getLabConfig()) => String(text).split('{place}').join(labConfig.place_name);

module.exports = { loadLabConfig, getLabConfig, fillPlace, DEFAULTS };
