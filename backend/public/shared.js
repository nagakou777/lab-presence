(function initDakokuShared(global) {
  const DEFAULT_RUNTIME_CONFIG = Object.freeze({
    jst_offset_hours: 9,
    business_day_start_hour: 4,
    overstay_warning_hours: 15,
    away_warning_hours: 6,
    log_retention_months: 3,
    audit_log_retention_months: 6
  });

  let runtimeConfigCache = null;

  async function fetchRuntimeConfig(options = {}) {
    const force = Boolean(options.force);
    if (runtimeConfigCache && !force) {
      return runtimeConfigCache;
    }

    const res = await fetch('/api/runtime-config');
    const payload = await res.json();
    if (!res.ok) {
      throw new Error(payload.error || '設定取得に失敗しました。');
    }

    runtimeConfigCache = { ...DEFAULT_RUNTIME_CONFIG, ...payload };
    return runtimeConfigCache;
  }

  function getBusinessDateParts(config = DEFAULT_RUNTIME_CONFIG, date = null) {
    if (!date) {
      const serverYear = Number.parseInt(config.current_business_year, 10);
      const serverMonth = Number.parseInt(config.current_business_month, 10);
      const serverDay = Number.parseInt(config.current_business_day, 10);
      if (Number.isInteger(serverYear) && Number.isInteger(serverMonth) && Number.isInteger(serverDay)) {
        return {
          year: serverYear,
          month: serverMonth,
          day: serverDay
        };
      }
      date = new Date();
    }

    const jstOffsetHours = Number(config.jst_offset_hours || DEFAULT_RUNTIME_CONFIG.jst_offset_hours);
    const businessDayStartHour = Number(config.business_day_start_hour || DEFAULT_RUNTIME_CONFIG.business_day_start_hour);
    const shifted = new Date(date.getTime() + (jstOffsetHours * 60 * 60 * 1000));
    if (shifted.getUTCHours() < businessDayStartHour) {
      shifted.setUTCDate(shifted.getUTCDate() - 1);
    }
    return {
      year: shifted.getUTCFullYear(),
      month: shifted.getUTCMonth() + 1,
      day: shifted.getUTCDate()
    };
  }

  function getBusinessMonthParts(config = DEFAULT_RUNTIME_CONFIG, date = null) {
    const { year, month } = getBusinessDateParts(config, date);
    return { year, month };
  }

  /**
   * グローバル SoundManager インスタンスを初期化
   * soundManager.js と soundConfig.js の読み込み後に呼び出す
   */
  function initSoundManager() {
    if (!window.DakokuSoundConfig || !window.DakokuSoundManager) {
      console.warn('SoundManager is not available. Load soundManager.js and soundConfig.js first.');
      return null;
    }
    return window.DakokuSoundConfig.initializeSoundManager();
  }

  // 画面に文字を埋め込むときは必ず通す（名前・お知らせ・エラーに < や & があっても HTML にならないように）。
  function escapeHtml(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // 場所ごとの文言（config/lab.json）を画面に入れる。
  // data-lab="app_title" などの要素に値を入れ、タブの題は「<body data-page-title> - app_title」にする。
  function applyLabLabels(config) {
    if (!config || !config.app_title) {
      return;
    }
    document.querySelectorAll('[data-lab]').forEach((el) => {
      const value = config[el.dataset.lab];
      if (value) {
        el.textContent = value;
      }
    });
    const pageTitle = document.body && document.body.dataset.pageTitle;
    document.title = pageTitle ? `${pageTitle} - ${config.app_title}` : config.app_title;
  }

  document.addEventListener('DOMContentLoaded', () => {
    fetchRuntimeConfig().then(applyLabLabels).catch(() => {});
  });

  global.DakokuShared = {
    DEFAULT_RUNTIME_CONFIG,
    applyLabLabels,
    escapeHtml,
    fetchRuntimeConfig,
    getBusinessDateParts,
    getBusinessMonthParts,
    initSoundManager
  };
})(window);
