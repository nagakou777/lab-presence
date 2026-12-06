const esc = window.DakokuShared.escapeHtml;
let runtimeConfig = null;
let adminEventsSource = null;
let linkingModeTimer = null;
let linkingModeDeadline = null;
let soundManager = null;
let announcementState = null;

function getAdminToken() {
  return sessionStorage.getItem('adminToken');
}

function initializeAdmin() {
  soundManager = window.DakokuShared.initSoundManager();
}

function showDashboard() {
  document.getElementById('login-section').classList.add('hidden');
  document.getElementById('admin-dashboard').classList.remove('hidden');
  document.getElementById('logout-btn').classList.remove('hidden');
  document.getElementById('help-link').classList.remove('hidden');
}

function hideDashboard() {
  document.getElementById('login-section').classList.remove('hidden');
  document.getElementById('admin-dashboard').classList.add('hidden');
  document.getElementById('logout-btn').classList.add('hidden');
  document.getElementById('help-link').classList.add('hidden');
}

function closeAdminEvents() {
  if (adminEventsSource) {
    adminEventsSource.close();
    adminEventsSource = null;
  }
}

async function apiRequest(endpoint, method = 'GET', body = null) {
  const token = getAdminToken();
  const headers = {
    'X-Admin-Token': token || ''
  };
  if (body) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(endpoint, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  });

  if (res.status === 403) {
    logout();
    throw new Error('認証に失敗しました。');
  }

  const payload = await res.json();
  if (!res.ok) {
    throw new Error(payload.error || 'APIエラー');
  }
  return payload;
}

async function fetchRuntimeConfig() {
  if (runtimeConfig) {
    return runtimeConfig;
  }
  runtimeConfig = await window.DakokuShared.fetchRuntimeConfig();
  return runtimeConfig;
}

function refreshAchievementMonthOptions(config) {
  const yearSelect = document.getElementById('achievement-year');
  const monthSelect = document.getElementById('achievement-month');
  const selectedYear = Number.parseInt(yearSelect.value, 10);
  const { year: currentYear, month: currentMonth } = window.DakokuShared.getBusinessMonthParts(config || {});
  const retentionMonths = Number.parseInt((config && config.log_retention_months) || 3, 10);
  const cutoff = new Date();
  cutoff.setUTCMonth(cutoff.getUTCMonth() - (Number.isInteger(retentionMonths) && retentionMonths > 0 ? retentionMonths : 3));

  Array.from(monthSelect.options).forEach((opt) => {
    const month = Number.parseInt(opt.value, 10);
    const isFuture = selectedYear > currentYear || (selectedYear === currentYear && month > currentMonth);
    const monthEndUtc = new Date(Date.UTC(selectedYear, month, 1, 0, 0, 0, 0));
    const isTooOld = monthEndUtc <= cutoff;
    const blocked = isFuture || isTooOld;
    opt.disabled = blocked;
    opt.hidden = blocked;
  });

  const currentSelectedMonth = Number.parseInt(monthSelect.value, 10);
  const selectedOption = Array.from(monthSelect.options).find((opt) => Number.parseInt(opt.value, 10) === currentSelectedMonth);
  if (!selectedOption || selectedOption.disabled) {
    const firstAvailable = Array.from(monthSelect.options).find((opt) => !opt.disabled);
    if (firstAvailable) {
      firstAvailable.selected = true;
    }
  }
}

function setupAchievementMonthSelectors(config) {
  const yearSelect = document.getElementById('achievement-year');
  const monthSelect = document.getElementById('achievement-month');
  const { year: currentYear, month: currentMonth } = window.DakokuShared.getBusinessMonthParts(config || {});
  const retentionMonths = Number.parseInt((config && config.log_retention_months) || 3, 10);
  const lookbackYears = Math.max(2, Math.ceil((Number.isInteger(retentionMonths) && retentionMonths > 0 ? retentionMonths : 3) / 12) + 1);

  yearSelect.innerHTML = '';
  for (let y = currentYear - lookbackYears; y <= currentYear + 1; y += 1) {
    const opt = document.createElement('option');
    opt.value = String(y);
    opt.textContent = `${y}年`;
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

  refreshAchievementMonthOptions(config || {});
}

function formatJstDateTime(dateText) {
  const date = new Date(dateText);
  if (Number.isNaN(date.getTime())) {
    return '-';
  }
  return new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false
  }).format(date);
}

function restoreSelection(selectElement, value) {
  if (!selectElement || !value) {
    return;
  }
  const target = Array.from(selectElement.options).find((opt) => opt.value === value);
  if (target && !target.disabled) {
    selectElement.value = value;
  }
}

function clearLinkingModeTimer() {
  if (linkingModeTimer) {
    clearInterval(linkingModeTimer);
    linkingModeTimer = null;
  }
}

function closeLinkingModeModal() {
  clearLinkingModeTimer();
  linkingModeDeadline = null;
  const modal = document.getElementById('linking-mode-modal');
  if (modal) {
    modal.classList.add('hidden');
  }
}

function updateLinkingCountdown() {
  const countdown = document.getElementById('linking-mode-countdown');
  if (!countdown || !linkingModeDeadline) {
    return;
  }

  const remainsMs = Math.max(0, linkingModeDeadline.getTime() - Date.now());
  const remainsSec = Math.ceil(remainsMs / 1000);
  countdown.textContent = `残り ${remainsSec} 秒`;
}

function showLinkingModeModal({ userName, expiresAt, message = '' }) {
  const modal = document.getElementById('linking-mode-modal');
  const target = document.getElementById('linking-mode-target');
  const messageEl = document.getElementById('linking-mode-message');
  if (!modal || !target || !messageEl) {
    return;
  }

  target.textContent = `${userName} さんのカードをリーダーにかざしてください。`;
  messageEl.textContent = message;
  linkingModeDeadline = expiresAt instanceof Date ? expiresAt : null;
  updateLinkingCountdown();
  clearLinkingModeTimer();
  if (linkingModeDeadline) {
    linkingModeTimer = setInterval(updateLinkingCountdown, 500);
  }
  modal.classList.remove('hidden');
}

function showLinkingModeMessage(message, isError = false) {
  const messageEl = document.getElementById('linking-mode-message');
  if (!messageEl) {
    return;
  }
  messageEl.classList.toggle('error-msg', isError);
  messageEl.textContent = message;
}

function connectAdminEvents() {
  if (!window.EventSource) {
    return;
  }
  closeAdminEvents();

  adminEventsSource = new EventSource('/api/events/stream');

  adminEventsSource.addEventListener('users_changed', () => {
    refreshDashboardData().catch(() => {});
  });

  adminEventsSource.addEventListener('announcement_changed', () => {
    loadAnnouncementSettings().catch(() => {});
  });

  adminEventsSource.addEventListener('linking_mode_changed', (event) => {
    try {
      const data = JSON.parse(event.data);
      if (data.action === 'started') {
        const expiresAt = data.expires_at ? new Date(data.expires_at) : null;
        showLinkingModeModal({
          userName: data.user_name || `ID:${data.user_id}`,
          expiresAt
        });
        // リンク開始時のサウンド
        if (soundManager) {
          soundManager.playEvent('linking_mode_started').catch(err => console.error('Sound play error:', err));
        }
      } else if (data.action === 'canceled') {
        showLinkingModeMessage('紐づけモードをキャンセルしました。', false);
        setTimeout(closeLinkingModeModal, 900);
      } else if (data.action === 'expired') {
        showLinkingModeMessage('タイムアウトしました。', true);
        setTimeout(closeLinkingModeModal, 1200);
        // タイムアウト時のサウンド
        if (soundManager) {
          soundManager.playEvent('linking_mode_expired').catch(err => console.error('Sound play error:', err));
        }
      }
    } catch (err) {
      console.error('linking_mode_changed parse error', err);
    }
  });

  adminEventsSource.addEventListener('student_id_linked', (event) => {
    try {
      const data = JSON.parse(event.data);
      showLinkingModeMessage(`${data.user_name} さんのカードを登録しました。`, false);
      setTimeout(closeLinkingModeModal, 1300);
      // カードの紐づけ成功時のサウンド
      if (soundManager) {
        soundManager.playEvent('student_id_linked').catch(err => console.error('Sound play error:', err));
      }
    } catch (err) {
      console.error('student_id_linked parse error', err);
    }
    refreshDashboardData().catch(() => {});
  });
}

function setAnnouncementStatus(message, isError = false) {
  const statusEl = document.getElementById('site-announcement-status');
  if (!statusEl) {
    return;
  }

  statusEl.textContent = message;
  statusEl.classList.toggle('error-msg', isError);
}

function renderAnnouncementSettings(announcement) {
  announcementState = announcement || null;
  const msg1 = document.getElementById('site-announcement-message-1');
  const msg2 = document.getElementById('site-announcement-message-2');
  const msg3 = document.getElementById('site-announcement-message-3');
  const deadlineEl1 = document.getElementById('site-announcement-deadline-1');
  const deadlineEl2 = document.getElementById('site-announcement-deadline-2');
  const deadlineEl3 = document.getElementById('site-announcement-deadline-3');
  if (!msg1 || !msg2 || !msg3 || !deadlineEl1 || !deadlineEl2 || !deadlineEl3) {
    return;
  }

  // Normalize announcements into array of { message, deadline_date }
  let messages = [];
  if (announcement) {
    if (Array.isArray(announcement.announcements)) {
      messages = announcement.announcements.slice(0, 3).map((it) => ({
        message: typeof it?.message === 'string' ? it.message : String(it || ''),
        deadline_date: typeof it?.deadline_date === 'string' ? it.deadline_date : null
      }));
    } else if (typeof announcement.message === 'string') {
      try {
        const parsed = JSON.parse(announcement.message);
        if (Array.isArray(parsed)) {
          messages = parsed.slice(0, 3).map((it) => {
            if (typeof it === 'string') return { message: it, deadline_date: null };
            return { message: typeof it?.message === 'string' ? it.message : String(it || ''), deadline_date: typeof it?.deadline_date === 'string' ? it.deadline_date : null };
          });
        } else if (typeof parsed === 'string' && parsed.trim() !== '') {
          messages = [{ message: parsed.trim(), deadline_date: null }];
        }
      } catch (err) {
        if (announcement.message.trim() !== '') {
          messages = [{ message: announcement.message.trim(), deadline_date: null }];
        }
      }
    }
  }

  msg1.value = messages[0]?.message || '';
  msg2.value = messages[1]?.message || '';
  msg3.value = messages[2]?.message || '';
  deadlineEl1.value = messages[0]?.deadline_date || '';
  deadlineEl2.value = messages[1]?.deadline_date || '';
  deadlineEl3.value = messages[2]?.deadline_date || '';
  setAnnouncementStatus(messages.length > 0
    ? `現在表示中: ${messages.map((m) => m.message).filter(Boolean).join(' / ')}`
    : 'お知らせは未設定です。');
}

async function loadAnnouncementSettings() {
  const payload = await apiRequest('/api/admin/site-announcement');
  renderAnnouncementSettings(payload);
}

async function saveAnnouncementSettings() {
  const slots = [1,2,3].map((i) => ({
    message: document.getElementById(`site-announcement-message-${i}`).value.trim(),
    deadline_date: document.getElementById(`site-announcement-deadline-${i}`).value || null
  })).filter((s) => s.message && s.message !== '');

  if (slots.length === 0) {
    setAnnouncementStatus('最低1件のテキストを入力してください。', true);
    return;
  }

  try {
    const result = await apiRequest('/api/admin/site-announcement', 'PUT', {
      announcements: slots.slice(0,3)
    });
    renderAnnouncementSettings(result.announcement);
    setAnnouncementStatus('お知らせを保存しました。');
  } catch (err) {
    setAnnouncementStatus(err.message, true);
  }
}

async function clearAnnouncementSettings() {
  if (!confirm('お知らせをクリアしますか？')) {
    return;
  }

  try {
    const result = await apiRequest('/api/admin/site-announcement', 'DELETE');
    renderAnnouncementSettings(result.announcement);
    setAnnouncementStatus('お知らせをクリアしました。');
  } catch (err) {
    setAnnouncementStatus(err.message, true);
  }
}

async function saveAnnouncementSlot(index) {
  const messageEl = document.getElementById(`site-announcement-message-${index}`);
  const deadlineEl = document.getElementById(`site-announcement-deadline-${index}`);
  if (!messageEl) return;
  const message = messageEl.value.trim();
  const deadline = deadlineEl ? (deadlineEl.value || null) : null;
  if (!message) {
    setAnnouncementStatus('テキストを入力してください。', true);
    return;
  }

  try {
    const result = await apiRequest(`/api/admin/site-announcement/${index}`, 'PUT', {
      message,
      deadline_date: deadline
    });
    renderAnnouncementSettings(result.announcement);
    setAnnouncementStatus('お知らせを保存しました。');
  } catch (err) {
    setAnnouncementStatus(err.message, true);
  }
}

async function clearAnnouncementSlot(index) {
  if (!confirm('このお知らせをクリアしますか？')) return;
  try {
    const result = await apiRequest(`/api/admin/site-announcement/${index}`, 'DELETE');
    renderAnnouncementSettings(result.announcement);
    setAnnouncementStatus('お知らせをクリアしました。');
  } catch (err) {
    setAnnouncementStatus(err.message, true);
  }
}

function setUserSelectOptions(users) {
  const select = document.getElementById('log-search-user');
  if (!select) {
    return;
  }

  select.innerHTML = '<option value="">ユーザーを選択</option>';
  users
    .filter((user) => user.is_active)
    .forEach((user) => {
      const opt = document.createElement('option');
      opt.value = String(user.id);
      opt.textContent = `${esc(user.name)} (ID:${user.id})`;
      select.appendChild(opt);
    });
}

function setAchievementUserSelectOptions(users) {
  const select = document.getElementById('achievement-user');
  if (!select) {
    return;
  }

  const currentValue = select.value;
  select.innerHTML = '<option value="">-- ユーザーを選択してください --</option>';
  users
    .filter((user) => user.is_active)
    .forEach((user) => {
      const opt = document.createElement('option');
      opt.value = String(user.id);
      opt.textContent = user.name;
      select.appendChild(opt);
    });

  restoreSelection(select, currentValue);
}

function setActivityReportUserSelectOptions(users) {
  const select = document.getElementById('activity-report-user');
  if (!select) {
    return;
  }

  const currentValue = select.value;
  select.innerHTML = '<option value="">-- ユーザーを選択してください --</option>';
  users
    .filter((user) => user.is_active)
    .forEach((user) => {
      const opt = document.createElement('option');
      opt.value = String(user.id);
      opt.textContent = `${esc(user.name)} (ID:${user.id})`;
      select.appendChild(opt);
    });

  restoreSelection(select, currentValue);
}

function renderAdminUsersTable(users) {
  const tbody = document.querySelector('#admin-user-table tbody');
  tbody.innerHTML = '';

  users.forEach((user) => {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td>${user.id}</td>
      <td>${esc(user.name)}</td>
      <td>${esc(user.student_id || '-')}</td>
      <td>${esc(user.current_status)}</td>
      <td>${user.is_active ? '在籍' : '無効化済'}</td>
      <td class="admin-actions"></td>
    `;

    if (user.is_active) {
      const actionsTd = tr.querySelector('.admin-actions');

      const editBtn = document.createElement('button');
      editBtn.textContent = '編集';
      editBtn.addEventListener('click', () => editUser(user));

      const linkBtn = document.createElement('button');
      linkBtn.textContent = 'カードを紐づける';
      linkBtn.addEventListener('click', () => startLinkingMode(user));

      const deactivateBtn = document.createElement('button');
      deactivateBtn.textContent = '無効化';
      deactivateBtn.addEventListener('click', () => deactivateUser(user.id));

      actionsTd.appendChild(editBtn);
      // カードリーダーの設定（CARD_READER_TOKEN）が無ければ、紐づけのボタンは出さない
      if (runtimeConfig?.integrations?.card_reader) {
        actionsTd.appendChild(linkBtn);
      }
      actionsTd.appendChild(deactivateBtn);
    }

    tbody.appendChild(tr);
  });
}

async function refreshDashboardData() {
  const previousLogUser = document.getElementById('log-search-user').value;
  const users = await apiRequest('/api/admin/users');
  renderAdminUsersTable(users);
  setUserSelectOptions(users);
  setAchievementUserSelectOptions(users);
  setActivityReportUserSelectOptions(users);
  restoreSelection(document.getElementById('log-search-user'), previousLogUser);
}

async function bootstrapDashboard() {
  await fetchRuntimeConfig();
  setupAchievementMonthSelectors(runtimeConfig || {});
  await loadAnnouncementSettings();
  await refreshDashboardData();
  showDashboard();
  connectAdminEvents();
  await loadUserAchievements();
}

async function login() {
  const password = document.getElementById('admin-password').value;
  if (!password) {
    document.getElementById('login-error').textContent = 'パスワードを入力してください。';
    return;
  }

  sessionStorage.setItem('adminToken', password);
  try {
    await bootstrapDashboard();
    document.getElementById('login-error').textContent = '';
  } catch (err) {
    document.getElementById('login-error').textContent = err.message;
    sessionStorage.removeItem('adminToken');
    hideDashboard();
  }
}

async function loginWithStoredToken() {
  try {
    await bootstrapDashboard();
    document.getElementById('login-error').textContent = '';
  } catch (err) {
    logout();
    document.getElementById('login-error').textContent = err.message;
  }
}

function logout() {
  sessionStorage.removeItem('adminToken');
  closeAdminEvents();
  closeLinkingModeModal();
  hideDashboard();
  document.getElementById('admin-password').value = '';
}

async function addUser() {
  const name = document.getElementById('new-user-name').value;
  const studentIdRaw = document.getElementById('new-user-student-id').value;
  const studentId = studentIdRaw.trim() === '' ? null : studentIdRaw.trim();
  if (!name) {
    alert('名前を入力してください。');
    return;
  }

  try {
    await apiRequest('/api/admin/users', 'POST', { name, student_id: studentId });
    document.getElementById('new-user-name').value = '';
    document.getElementById('new-user-student-id').value = '';
    await refreshDashboardData();
  } catch (err) {
    alert(err.message);
  }
}

async function editUser(user) {
  const newName = window.prompt('名前を入力してください。', user.name || '');
  if (newName === null) {
    return;
  }
  const trimmedName = newName.trim();
  if (trimmedName === '') {
    alert('名前を入力してください。');
    return;
  }

  const studentPromptDefault = user.student_id || '';
  const newStudentId = window.prompt('カードID（学籍番号など。未設定にする場合は空欄）', studentPromptDefault);
  if (newStudentId === null) {
    return;
  }

  const payload = {
    name: trimmedName,
    student_id: newStudentId.trim() === '' ? null : newStudentId.trim()
  };

  try {
    await apiRequest(`/api/admin/users/${user.id}`, 'PUT', payload);
    await refreshDashboardData();
  } catch (err) {
    alert(err.message);
  }
}

async function startLinkingMode(user) {
  try {
    const payload = await apiRequest(`/api/admin/users/${user.id}/linking-mode`, 'POST');
    showLinkingModeModal({
      userName: user.name,
      expiresAt: payload.expires_at ? new Date(payload.expires_at) : null
    });
  } catch (err) {
    alert(err.message);
  }
}

async function cancelLinkingMode() {
  try {
    await apiRequest('/api/admin/linking-mode', 'DELETE');
    closeLinkingModeModal();
  } catch (err) {
    alert(err.message);
  }
}

async function deactivateUser(id) {
  if (!confirm('本当にこのユーザーを無効化（卒業処理）しますか？')) {
    return;
  }

  try {
    await apiRequest(`/api/admin/users/${id}/deactivate`, 'PUT');
    await refreshDashboardData();
  } catch (err) {
    alert(err.message);
  }
}

async function searchStatusLogs() {
  const date = document.getElementById('log-search-date').value;
  const userId = document.getElementById('log-search-user').value;
  const resultWrap = document.getElementById('admin-log-search-result');

  if (!date || !userId) {
    resultWrap.innerHTML = '<p class="error-msg">日付とユーザーを選択してください。</p>';
    return;
  }

  resultWrap.innerHTML = '<p class="log-empty">検索中...</p>';

  try {
    const payload = await apiRequest(`/api/admin/status-logs?date=${encodeURIComponent(date)}&user_id=${encodeURIComponent(userId)}`);
    const logs = Array.isArray(payload.logs) ? payload.logs : [];

    if (logs.length === 0) {
      resultWrap.innerHTML = '<p class="log-empty">対象ログはありません。</p>';
      return;
    }

    const table = document.createElement('table');
    table.className = 'logs-table';
    table.innerHTML = `
      <thead>
        <tr>
          <th>ID</th>
          <th>時刻(JST)</th>
          <th>ステータス</th>
          <th>記録元</th>
          <th>状態</th>
          <th>操作</th>
        </tr>
      </thead>
      <tbody></tbody>
    `;

    const tbody = table.querySelector('tbody');
    logs.forEach((log) => {
      const tr = document.createElement('tr');
      const isInvalid = Boolean(log.deleted_at);
      tr.innerHTML = `
        <td>${log.id}</td>
        <td>${formatJstDateTime(log.created_at)}</td>
        <td>${esc(log.status)}</td>
        <td>${esc(log.action_by)}</td>
        <td>${isInvalid ? '無効化済' : '有効'}</td>
        <td class="daily-log-action"></td>
      `;

      const actionCell = tr.querySelector('.daily-log-action');
      if (!isInvalid) {
        const invalidateBtn = document.createElement('button');
        invalidateBtn.className = 'btn-log-delete';
        invalidateBtn.textContent = '無効化';
        invalidateBtn.addEventListener('click', async () => {
          if (!window.confirm(`打刻ID ${log.id} を無効化します。よろしいですか？`)) {
            return;
          }

          try {
            invalidateBtn.disabled = true;
            await apiRequest(`/api/admin/status-logs/${log.id}`, 'DELETE');
            await searchStatusLogs();
          } catch (err) {
            alert(err.message);
            invalidateBtn.disabled = false;
          }
        });
        actionCell.appendChild(invalidateBtn);
      } else {
        actionCell.textContent = '-';
      }

      tbody.appendChild(tr);
    });

    resultWrap.innerHTML = '';
    resultWrap.appendChild(table);
  } catch (err) {
    resultWrap.innerHTML = `<p class="error-msg">${esc(err.message)}</p>`;
  }
}

async function downloadActivityReportPdf() {
  const userId = document.getElementById('activity-report-user').value;
  if (!userId) {
    alert('ユーザーを選択してください。');
    return;
  }

  const button = document.getElementById('activity-report-download-btn');
  const originalLabel = button ? button.textContent : '';

  try {
    if (button) {
      button.disabled = true;
      button.textContent = '生成中...';
    }

    const res = await fetch(`/api/admin/users/${encodeURIComponent(userId)}/activity-report.pdf`, {
      method: 'GET',
      headers: {
        'X-Admin-Token': getAdminToken() || ''
      }
    });

    if (res.status === 403) {
      logout();
      throw new Error('認証に失敗しました。');
    }

    if (!res.ok) {
      let errorMessage = 'PDF出力に失敗しました。';
      try {
        const errorPayload = await res.json();
        errorMessage = errorPayload.error || errorMessage;
      } catch (_err) {
        // noop
      }
      throw new Error(errorMessage);
    }

    const blob = await res.blob();
    const fallbackName = `activity_report_user_${userId}.pdf`;
    const contentDisposition = res.headers.get('Content-Disposition') || '';
    const fileNameMatch = contentDisposition.match(/filename="?([^";]+)"?/i);
    const fileName = fileNameMatch && fileNameMatch[1] ? fileNameMatch[1] : fallbackName;

    const url = window.URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.URL.revokeObjectURL(url);
  } catch (err) {
    alert(err.message);
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = originalLabel;
    }
  }
}

async function loadUserAchievements() {
  const userId = document.getElementById('achievement-user').value;
  const year = Number.parseInt(document.getElementById('achievement-year').value, 10);
  const month = Number.parseInt(document.getElementById('achievement-month').value, 10);
  const wrap = document.getElementById('achievement-management');

  if (!userId) {
    wrap.innerHTML = '<p class="log-empty">ユーザーを選択してください。</p>';
    return;
  }

  wrap.innerHTML = '<p class="log-empty">読み込み中...</p>';

  try {
    const data = await fetch(`/api/achievements?user_id=${encodeURIComponent(userId)}&year=${encodeURIComponent(year)}&month=${encodeURIComponent(month)}`);
    const payload = await data.json();
    if (!data.ok) {
      throw new Error(payload.error || '実績取得に失敗しました');
    }

    const achievements = Array.isArray(payload.achievements) ? payload.achievements : [];

    if (achievements.length === 0) {
      wrap.innerHTML = '<p class="log-empty">実績がありません。</p>';
      return;
    }

    const table = document.createElement('table');
    table.className = 'admin-table';
    const thead = document.createElement('thead');
    thead.innerHTML = `
      <tr>
        <th>実績コード</th>
        <th>実績名</th>
        <th>種別</th>
        <th>状態</th>
        <th>対象月</th>
        <th>操作</th>
      </tr>
    `;
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    achievements.forEach((achievement) => {
      const tr = document.createElement('tr');
      const isUnlocked = achievement.unlocked_at !== null && achievement.unlocked_at !== undefined;
      const isMonthly = achievement.scope === 'MONTHLY';
      const monthlyCount = Number(achievement.unlocked_count || 0);
      const statusText = isUnlocked
        ? '解除済'
        : (isMonthly && monthlyCount > 0 ? `未解除（他月で${monthlyCount}回）` : '未解除');

      tr.innerHTML = `
        <td>${esc(achievement.code)}</td>
        <td>${esc(achievement.name)}</td>
        <td>${isMonthly ? '毎月実績' : '永久実績'}</td>
        <td>${statusText}</td>
        <td>${isMonthly ? `${year}年${month}月` : '-'}</td>
        <td class="daily-log-action"></td>
      `;

      const actionCell = tr.querySelector('.daily-log-action');
      if (isUnlocked) {
        const revokeBtn = document.createElement('button');
        revokeBtn.className = 'btn-log-delete';
        revokeBtn.textContent = '無効化';
        revokeBtn.addEventListener('click', async () => {
          const targetLabel = isMonthly ? `${year}年${month}月の` : '';
          if (!window.confirm(`「${targetLabel}${esc(achievement.name)}」を無効化します。よろしいですか？`)) {
            return;
          }

          try {
            revokeBtn.disabled = true;
            await apiRequest('/api/admin/achievements/revoke', 'POST', {
              user_id: Number(userId),
              achievement_code: achievement.code,
              target_year: year,
              target_month: month
            });
            await loadUserAchievements();
          } catch (err) {
            alert(err.message);
            revokeBtn.disabled = false;
          }
        });
        actionCell.appendChild(revokeBtn);
      } else {
        actionCell.textContent = '-';
      }

      tbody.appendChild(tr);
    });

    table.appendChild(tbody);
    wrap.innerHTML = '';
    wrap.appendChild(table);
  } catch (err) {
    wrap.innerHTML = `<p class="error-msg">${esc(err.message)}</p>`;
  }
}

const searchBtn = document.getElementById('log-search-btn');
if (searchBtn) {
  searchBtn.addEventListener('click', searchStatusLogs);
}

const activityReportDownloadBtn = document.getElementById('activity-report-download-btn');
if (activityReportDownloadBtn) {
  activityReportDownloadBtn.addEventListener('click', downloadActivityReportPdf);
}

const achievementLoadBtn = document.getElementById('achievement-load-btn');
if (achievementLoadBtn) {
  achievementLoadBtn.addEventListener('click', loadUserAchievements);
  document.getElementById('achievement-user').addEventListener('change', loadUserAchievements);
  document.getElementById('achievement-year').addEventListener('change', () => {
    refreshAchievementMonthOptions(runtimeConfig || {});
    loadUserAchievements();
  });
  document.getElementById('achievement-month').addEventListener('change', loadUserAchievements);
}

const announcementSaveBtn = document.getElementById('site-announcement-save-btn');
if (announcementSaveBtn) {
  announcementSaveBtn.addEventListener('click', saveAnnouncementSettings);
}

const announcementClearBtn = document.getElementById('site-announcement-clear-btn');
if (announcementClearBtn) {
  announcementClearBtn.addEventListener('click', clearAnnouncementSettings);
}

const linkingModeCancelBtn = document.getElementById('linking-mode-cancel-btn');
if (linkingModeCancelBtn) {
  linkingModeCancelBtn.addEventListener('click', cancelLinkingMode);
}

if (getAdminToken()) {
  loginWithStoredToken().catch(() => {});
}
