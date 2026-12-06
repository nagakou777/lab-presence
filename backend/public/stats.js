const esc = window.DakokuShared.escapeHtml;
let liveUpdatesSource = null;
let runtimeConfig = null;
let selectedDate = null;
let monthlyStatsInFlight = null;
let liveRefreshTimer = null;
let soundManager = null;

const TIMETABLE_STATUS_LABELS = {
  IN: '入室',
  AWAY: '一時退出',
  DARKROOM: '暗室'
};

window.DakokuShared.fetchRuntimeConfig().then((config) => {
  if (config.darkroom_label) TIMETABLE_STATUS_LABELS.DARKROOM = config.darkroom_label;
}).catch(() => {});

function initializeStats() {
  soundManager = window.DakokuShared.initSoundManager();
}

function getBusinessDayStartHour(config = {}) {
  return Number(config.business_day_start_hour || 4);
}

function formatHourRangeLabel(startHour) {
  const padded = String(startHour).padStart(2, '0');
  return `${padded}:00-翌${padded}:00`;
}

function getTimeAxisHours(startHour) {
  const hours = [];
  let hour = (startHour + 2) % 24;
  for (let i = 0; i < 8; i += 1) {
    hours.push(hour);
    hour = (hour + 3) % 24;
  }
  return hours;
}

function formatMonthLabel(year, month) {
  return `${year}年${month}月`;
}

function getDataSourceLabel(source) {
  if (source === 'archive') return 'アーカイブのみ';
  if (source === 'mixed') return 'DB + アーカイブ';
  return 'DB';
}

async function fetchJsonOrThrow(url, fallbackMessage) {
  const res = await fetch(url);
  const payload = await res.json();
  if (!res.ok) {
    throw new Error(payload.error || fallbackMessage);
  }
  return payload;
}

function getSelectedYearMonth() {
  const year = Number.parseInt(document.getElementById('stats-year').value, 10);
  const month = Number.parseInt(document.getElementById('stats-month').value, 10);
  return { year, month };
}

function isCurrentSelectedMonth() {
  const { year, month } = getSelectedYearMonth();
  const nowParts = window.DakokuShared.getBusinessMonthParts(runtimeConfig || {});
  return year === nowParts.year && month === nowParts.month;
}

function refreshMonthOptions() {
  const yearSelect = document.getElementById('stats-year');
  const monthSelect = document.getElementById('stats-month');
  const selectedYear = Number.parseInt(yearSelect.value, 10);
  const { year: currentYear, month: currentMonth } = window.DakokuShared.getBusinessMonthParts(runtimeConfig || {});

  Array.from(monthSelect.options).forEach((opt) => {
    const month = Number.parseInt(opt.value, 10);
    const isFuture = selectedYear > currentYear || (selectedYear === currentYear && month > currentMonth);
    opt.disabled = isFuture;
    opt.hidden = isFuture;
  });

  const currentSelectedMonth = Number.parseInt(monthSelect.value, 10);
  const selectedMonthOption = Array.from(monthSelect.options).find((opt) => Number.parseInt(opt.value, 10) === currentSelectedMonth);
  if (!selectedMonthOption || selectedMonthOption.disabled) {
    const firstAvailable = Array.from(monthSelect.options).find((opt) => !opt.disabled);
    if (firstAvailable) {
      firstAvailable.selected = true;
    }
  }
}

async function initYearMonthSelectors() {
  runtimeConfig = await window.DakokuShared.fetchRuntimeConfig();
  const yearSelect = document.getElementById('stats-year');
  const monthSelect = document.getElementById('stats-month');
  const { year: currentYear, month: currentMonth, day: currentDay } = window.DakokuShared.getBusinessDateParts(runtimeConfig);

  selectedDate = `${currentYear}-${String(currentMonth).padStart(2, '0')}-${String(currentDay).padStart(2, '0')}`;

  yearSelect.innerHTML = '';
  for (let y = currentYear - 2; y <= currentYear + 1; y += 1) {
    const opt = document.createElement('option');
    opt.value = String(y);
    opt.textContent = `${y}年`;
    if (y > currentYear) {
      opt.disabled = true;
      opt.hidden = true;
    }
    if (y === currentYear) {
      opt.selected = true;
    }
    yearSelect.appendChild(opt);
  }

  monthSelect.innerHTML = '';
  for (let m = 1; m <= 12; m += 1) {
    const opt = document.createElement('option');
    opt.value = String(m);
    opt.textContent = `${m}月`;
    if (m === currentMonth) {
      opt.selected = true;
    }
    monthSelect.appendChild(opt);
  }

  refreshMonthOptions();
  yearSelect.addEventListener('change', refreshMonthOptions);
}

function renderStatsTable(payload) {
  const wrap = document.getElementById('stats-table-wrap');
  const stats = Array.isArray(payload.stats) ? payload.stats : [];

  if (stats.length === 0) {
    wrap.innerHTML = '<p class="log-empty">表示できるデータがありません。</p>';
    return;
  }

  const table = document.createElement('table');
  table.className = 'logs-table';
  table.innerHTML = `
    <thead>
      <tr>
        <th>順位</th>
        <th>名前</th>
        <th>月次実績</th>
        <th>獲得数</th>
      </tr>
    </thead>
    <tbody></tbody>
  `;

  const tbody = table.querySelector('tbody');
  stats.forEach((row, index) => {
    const monthlyAchievements = Array.isArray(row.monthly_achievements) ? row.monthly_achievements : [];
    const achievementLabel = monthlyAchievements.length > 0
      ? monthlyAchievements.map((item) => item.name).join(' / ')
      : '-';

    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${index + 1}</td>
      <td>${esc(row.name)}</td>
      <td>${esc(achievementLabel)}</td>
      <td>${Number(row.monthly_achievement_count) || 0}</td>
    `;
    tbody.appendChild(tr);
  });

  wrap.innerHTML = '';
  wrap.appendChild(table);
}

function getCalendarDensityClass(uniqueUsers, maxUsers) {
  if (maxUsers <= 0 || uniqueUsers <= 0) {
    return 'calendar-day-empty';
  }

  const ratio = uniqueUsers / maxUsers;
  if (ratio >= 0.75) return 'calendar-day-strong';
  if (ratio >= 0.45) return 'calendar-day-medium';
  return 'calendar-day-light';
}

function renderCalendar(payload) {
  const wrap = document.getElementById('stats-calendar-wrap');
  const days = Array.isArray(payload.days) ? payload.days : [];
  const monthLabel = formatMonthLabel(payload.year, payload.month);
  const maxUsers = Math.max(0, ...days.map((day) => Number(day.unique_users) || 0));
  const firstDayOfWeek = new Date(payload.year, payload.month - 1, 1).getDay();
  const weekdayLabels = ['日', '月', '火', '水', '木', '金', '土'];

  const calendar = document.createElement('section');
  calendar.className = 'calendar-panel';
  calendar.innerHTML = `
    <div class="calendar-panel-header">
      <h2>月別カレンダー</h2>
      <p>${monthLabel} の日別運用状況</p>
    </div>
    <div class="calendar-legend">
      <span class="calendar-legend-item calendar-day-empty">少</span>
      <span class="calendar-legend-item calendar-day-light">中</span>
      <span class="calendar-legend-item calendar-day-medium">多</span>
      <span class="calendar-legend-item calendar-day-strong">密</span>
    </div>
    <div class="calendar-grid"></div>
  `;

  const grid = calendar.querySelector('.calendar-grid');
  weekdayLabels.forEach((label) => {
    const weekday = document.createElement('div');
    weekday.className = 'calendar-weekday';
    weekday.textContent = label;
    grid.appendChild(weekday);
  });

  for (let i = 0; i < firstDayOfWeek; i += 1) {
    const empty = document.createElement('div');
    empty.className = 'calendar-pad';
    grid.appendChild(empty);
  }

  days.forEach((day) => {
    const statusCounts = day.status_counts || { IN: 0, AWAY: 0, DARKROOM: 0, OUT: 0 };
    const cell = document.createElement('button');
    cell.type = 'button';
    const densityClass = getCalendarDensityClass(Number(day.unique_users) || 0, maxUsers);
    cell.className = `calendar-day ${densityClass}`;
    cell.innerHTML = `
      <div class="calendar-day-header">
        <strong>${day.day}</strong>
        <span>${Number(day.unique_users) || 0}人</span>
      </div>
      <div class="calendar-day-body">
        <span>打刻 ${Number(day.status_changes) || 0}件</span>
        <span>IN ${Number(statusCounts.IN) || 0} / AWAY ${Number(statusCounts.AWAY) || 0} / ${esc(TIMETABLE_STATUS_LABELS.DARKROOM)} ${Number(statusCounts.DARKROOM) || 0}</span>
      </div>
    `;
    cell.addEventListener('click', () => {
      selectedDate = day.date;
      fetchTimetable(selectedDate);
      // タブを「日別詳細」に自動切り替え
      switchTab('timetable-tab');
    });
    grid.appendChild(cell);
  });

  wrap.innerHTML = '';
  wrap.appendChild(calendar);
}

function minutesFromRangeStart(isoText, rangeStartText) {
  const diffMs = new Date(isoText).getTime() - new Date(rangeStartText).getTime();
  return Math.max(0, Math.floor(diffMs / (60 * 1000)));
}

function renderTimetable(payload) {
  const wrap = document.getElementById('stats-timetable-wrap');
  const meta = document.getElementById('timetable-meta');
  const dateDisplay = document.getElementById('timetable-date-display');
  const rows = Array.isArray(payload.rows) ? payload.rows : [];
  const businessDayStartHour = getBusinessDayStartHour(runtimeConfig || {});

  const sourceLabel = getDataSourceLabel(payload.data_source);
  meta.textContent = `${payload.date} (${formatHourRangeLabel(businessDayStartHour)}) のタイムテーブル / データ元: ${sourceLabel}`;
  if (dateDisplay) {
    dateDisplay.textContent = payload.date;
  }

  if (rows.length === 0) {
    wrap.innerHTML = '<p class="log-empty">表示データがありません。</p>';
    setupTimetableNav();
    return;
  }

  const root = document.createElement('div');
  root.className = 'timetable-root';

  // 凡例を追加
  const legend = document.createElement('div');
  legend.className = 'timetable-legend';
  legend.innerHTML = `
    <div class="legend-title">色の説明：</div>
    <div class="legend-items">
      <div class="legend-item">
        <div class="legend-color" style="background-color: #4caf50;"></div>
        <span>入室（IN）</span>
      </div>
      <div class="legend-item">
        <div class="legend-color" style="background-color: #f0b429;"></div>
        <span>一時退出（AWAY）</span>
      </div>
      <div class="legend-item">
        <div class="legend-color" style="background-color: #7e57c2;"></div>
        <span>${esc(TIMETABLE_STATUS_LABELS.DARKROOM)}</span>
      </div>
    </div>
  `;
  root.appendChild(legend);

  // 時間軸ヘッダーを追加
  const timeAxisRow = document.createElement('div');
  timeAxisRow.className = 'timetable-row timetable-axis-row';

  const timeAxisName = document.createElement('div');
  timeAxisName.className = 'timetable-name';
  timeAxisName.textContent = '時刻';
  timeAxisRow.appendChild(timeAxisName);

  const timeAxisLane = document.createElement('div');
  timeAxisLane.className = 'timetable-lane timetable-axis';

  // 時間軸表示: 業務開始時刻を基準に 3時間刻み
  const baseHour = businessDayStartHour;
  const hours = getTimeAxisHours(baseHour);
  hours.forEach((hour) => {
    const displayHour = hour === 0 ? '00' : String(hour).padStart(2, '0');
    let offsetMinutes = (hour - baseHour + 24) % 24 * 60;
    if (hour < baseHour) {
      offsetMinutes = (24 - baseHour + hour) * 60;
    }

    const timeLabel = document.createElement('div');
    timeLabel.className = 'timetable-time-label';
    timeLabel.textContent = `${displayHour}時`;
    timeLabel.style.left = `${(offsetMinutes / 1440) * 100}%`;
    timeAxisLane.appendChild(timeLabel);
  });

  timeAxisRow.appendChild(timeAxisLane);
  root.appendChild(timeAxisRow);

  // ユーザーのタイムテーブル行
  rows.forEach((row, index) => {
    const line = document.createElement('div');
    line.className = `timetable-row timetable-person-row ${index % 2 === 0 ? 'timetable-person-row-even' : 'timetable-person-row-odd'}`;

    const name = document.createElement('div');
    name.className = 'timetable-name';
    name.textContent = row.user_name;

    const lane = document.createElement('div');
    lane.className = 'timetable-lane';

    (row.segments || []).forEach((segment) => {
      const startMin = minutesFromRangeStart(segment.start_at, payload.range_start_utc);
      const endMin = minutesFromRangeStart(segment.end_at, payload.range_start_utc);
      const widthMin = Math.max(1, endMin - startMin);
      const bar = document.createElement('div');
      bar.className = `timetable-bar timetable-${segment.status.toLowerCase()}`;
      bar.style.left = `${(startMin / 1440) * 100}%`;
      bar.style.width = `${(widthMin / 1440) * 100}%`;
      bar.title = `${TIMETABLE_STATUS_LABELS[segment.status] || segment.status}`;
      lane.appendChild(bar);
    });

    line.appendChild(name);
    line.appendChild(lane);
    root.appendChild(line);
  });

  wrap.innerHTML = '';
  wrap.appendChild(root);

  // ナビゲーションボタンのセットアップ
  setupTimetableNav();
}

function switchTab(tabId) {
  const tabBtns = document.querySelectorAll('.stats-tab-btn');
  const tabContents = document.querySelectorAll('.stats-tab-content');

  tabBtns.forEach((btn) => {
    if (btn.getAttribute('data-tab') === tabId) {
      btn.classList.add('active');
    } else {
      btn.classList.remove('active');
    }
  });

  tabContents.forEach((content) => {
    const contentId = content.id;
    if (contentId === tabId) {
      content.classList.add('active');
    } else {
      content.classList.remove('active');
    }
  });
}

function getNextDate(dateString) {
  const date = new Date(dateString + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().split('T')[0];
}

function getPreviousDate(dateString) {
  const date = new Date(dateString + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().split('T')[0];
}

function setupTimetableNav() {
  const prevBtn = document.getElementById('timetable-prev-btn');
  const nextBtn = document.getElementById('timetable-next-btn');

  if (prevBtn) {
    prevBtn.onclick = async () => {
      if (!selectedDate) return;
      const newDate = getPreviousDate(selectedDate);
      selectedDate = newDate;
      await fetchTimetable(newDate);
    };
  }

  if (nextBtn) {
    nextBtn.onclick = async () => {
      if (!selectedDate) return;
      const newDate = getNextDate(selectedDate);
      selectedDate = newDate;
      await fetchTimetable(newDate);
    };
  }
}

function connectLiveUpdates() {
  if (!window.EventSource) {
    return;
  }

  if (liveUpdatesSource) {
    liveUpdatesSource.close();
  }

  liveUpdatesSource = new EventSource('/api/events/stream');
  const refresh = () => {
    // 過去月表示中は高コスト再集計を抑制し、当月のみ自動追従する。
    if (!isCurrentSelectedMonth()) {
      return;
    }
    if (liveRefreshTimer) {
      clearTimeout(liveRefreshTimer);
    }
    liveRefreshTimer = setTimeout(() => {
      fetchMonthlyStats({ withTimetable: true });
    }, 200);
  };

  liveUpdatesSource.addEventListener('status_changed', (event) => {
    // サウンドを再生
    if (soundManager) {
      soundManager.playEvent('status_changed').catch(err => console.error('Sound play error:', err));
    }
    refresh();
  });
  
  liveUpdatesSource.addEventListener('users_changed', refresh);
  liveUpdatesSource.addEventListener('stats_changed', refresh);
}

async function fetchTimetable(date) {
  const wrap = document.getElementById('stats-timetable-wrap');
  wrap.innerHTML = '<p class="log-empty">読み込み中...</p>';
  try {
    const payload = await fetchJsonOrThrow(
      `/api/stats/timetable?date=${encodeURIComponent(date)}`,
      'タイムテーブル取得に失敗しました。'
    );
    renderTimetable(payload);
  } catch (err) {
    wrap.innerHTML = `<p class="error-msg">${esc(err.message)}</p>`;
  }
}

async function fetchMonthlyStats(options = {}) {
  if (monthlyStatsInFlight) {
    return monthlyStatsInFlight;
  }

  const { withTimetable = false } = options;
  const { year, month } = getSelectedYearMonth();
  const meta = document.getElementById('stats-meta');

  meta.textContent = `${formatMonthLabel(year, month)} の表示中`;

  monthlyStatsInFlight = (async () => {
    try {
      const [monthlyData, calendarData] = await Promise.all([
        fetchJsonOrThrow(`/api/stats/monthly?year=${year}&month=${month}`, '統計データの取得に失敗しました。'),
        fetchJsonOrThrow(`/api/stats/calendar?year=${year}&month=${month}`, 'カレンダーデータの取得に失敗しました。')
      ]);

      const calendarSourceLabel = getDataSourceLabel(calendarData.data_source);
      meta.textContent = `対象: ${monthlyData.year}年${monthlyData.month}月 / ${monthlyData.is_current_month ? '当月リアルタイム集計' : '過去月確定集計'} / 日次データ元: ${calendarSourceLabel}`;
      renderCalendar(calendarData);
      renderStatsTable(monthlyData);

      if (withTimetable && calendarData.days && calendarData.days.length > 0) {
        const firstDay = calendarData.days[0];
        if (firstDay && firstDay.date) {
          selectedDate = firstDay.date;
          await fetchTimetable(firstDay.date);
        }
      }
    } catch (err) {
      document.getElementById('stats-calendar-wrap').innerHTML = `<p class="error-msg">${esc(err.message)}</p>`;
      document.getElementById('stats-table-wrap').innerHTML = '';
      throw err;
    } finally {
      monthlyStatsInFlight = null;
    }
  })();

  return monthlyStatsInFlight;
}

initYearMonthSelectors()
  .then(() => {
    connectLiveUpdates();
    document.getElementById('stats-year').addEventListener('change', () => fetchMonthlyStats({ withTimetable: true }));
    document.getElementById('stats-month').addEventListener('change', () => fetchMonthlyStats({ withTimetable: true }));

    // タブ切り替え機能
    const tabBtns = document.querySelectorAll('.stats-tab-btn');
    const tabContents = document.querySelectorAll('.stats-tab-content');

    tabBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const tabId = btn.getAttribute('data-tab');

        tabBtns.forEach((b) => b.classList.remove('active'));
        tabContents.forEach((c) => c.classList.remove('active'));

        btn.classList.add('active');
        document.getElementById(tabId).classList.add('active');
      });
    });

    return fetchMonthlyStats({ withTimetable: true });
  })
  .catch((err) => {
    document.getElementById('stats-calendar-wrap').innerHTML = `<p class="error-msg">${esc(err.message)}</p>`;
  });
