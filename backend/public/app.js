let selectedUserId = null;
let liveUpdatesSource = null;
let runtimeConfig = null;
let soundManager = null;
let announcementTimer = null;
let announcementState = null;

const DEFAULT_RUNTIME_CONFIG = window.DakokuShared.DEFAULT_RUNTIME_CONFIG;

function initializeApp() {
  soundManager = window.DakokuShared.initSoundManager();
}

function getWarningLabels(config = DEFAULT_RUNTIME_CONFIG) {
  const overstayHours = Number(config.overstay_warning_hours || DEFAULT_RUNTIME_CONFIG.overstay_warning_hours);
  const awayHours = Number(config.away_warning_hours || DEFAULT_RUNTIME_CONFIG.away_warning_hours);
  const businessDayStartHour = Number(config.business_day_start_hour || DEFAULT_RUNTIME_CONFIG.business_day_start_hour);

  return {
    OVERSTAY_EXTENDED: `${overstayHours}時間経過`,
    AWAY_EXTENDED: `離席${awayHours}時間経過`,
    LATE_NIGHT: `深夜作業中 (00:00-${String(businessDayStartHour).padStart(2, '0')}:00)`,
    FORGOT_CHECKOUT: '自動退出済',
    REMOTE_CHECKOUT_REQUEST: '退出申請'
  };
}

function clearAnnouncementTimer() {
  if (announcementTimer) {
    clearInterval(announcementTimer);
    announcementTimer = null;
  }
}

function parseJstDeadline(dateText) {
  if (typeof dateText !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateText)) {
    return null;
  }

  return new Date(`${dateText}T23:59:59.999+09:00`);
}

function formatRemainingTime(remainingMs) {
  const totalSeconds = Math.max(0, Math.floor(remainingMs / 1000));
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);

  if (days > 0) {
    return `${days}日 ${hours}時間 ${minutes}分`;
  }
  if (hours > 0) {
    return `${hours}時間 ${minutes}分`;
  }
  return `${minutes}分`;
}

function hideAnnouncementBanner() {
  clearAnnouncementTimer();
  announcementState = null;
  const banner = document.getElementById('site-announcement');
  if (banner) {
    banner.classList.add('hidden');
  }
}

function updateAnnouncementBanner() {
  if (!announcementState) {
    hideAnnouncementBanner();
    return;
  }
  const banner = document.getElementById('site-announcement');
  const listEl = document.getElementById('announcement-list');
  if (!banner || !listEl) {
    return;
  }
  const announcements = Array.isArray(announcementState.announcements) ? announcementState.announcements.slice(0,3) : [];
  if (announcements.length === 0) {
    hideAnnouncementBanner();
    return;
  }

  listEl.innerHTML = '';
  let anyVisible = false;
  announcements.forEach((ann) => {
    const deadline = parseJstDeadline(ann.deadline_date);
    if (!deadline) return;
    const remainingMs = deadline.getTime() - Date.now();
    if (remainingMs <= 0) return;

    anyVisible = true;
    const item = document.createElement('div');
    item.className = 'announcement-item';
    const msgEl = document.createElement('div');
    msgEl.className = 'announcement-text';
    msgEl.textContent = ann.message || '';
    const cdEl = document.createElement('div');
    cdEl.className = 'announcement-countdown';
    // 残り1週間以内なら見た目を変える
    if (remainingMs <= 7 * 24 * 60 * 60 * 1000) {
      cdEl.classList.add('near-deadline');
    }
    cdEl.textContent = `締切まであと ${formatRemainingTime(remainingMs)}`;
    item.appendChild(msgEl);
    item.appendChild(cdEl);
    listEl.appendChild(item);
  });

  if (!anyVisible) {
    hideAnnouncementBanner();
    return;
  }

  banner.classList.remove('hidden');
}

function renderAnnouncementBanner(announcement) {
  announcementState = announcement || null;
  updateAnnouncementBanner();
  clearAnnouncementTimer();

  if (announcementState && announcementState.message && announcementState.deadline_date) {
    announcementTimer = setInterval(updateAnnouncementBanner, 1000);
  }
}

const STATUS_LABELS = {
  IN: '入室',
  AWAY: '一時退出',
  DARKROOM: '暗室',
  OUT: '退出'
};

const BADGE_LABELS = {
  MONTHLY_START_DASH: 'スタートダッシュ',
  MONTHLY_BEGINNER_VISIT: 'ビギナー来室',
  MONTHLY_10: '10日',
  MONTHLY_20: '20日'
};

async function fetchRuntimeConfig() {
  try {
    runtimeConfig = await window.DakokuShared.fetchRuntimeConfig();
    if (runtimeConfig.darkroom_label) STATUS_LABELS.DARKROOM = runtimeConfig.darkroom_label;
  } catch (err) {
    console.error('Failed to fetch runtime-config', err);
    runtimeConfig = { ...DEFAULT_RUNTIME_CONFIG };
  }
}

async function fetchUsers() {
  try {
    const usersRes = await fetch('/api/users');
    const users = await usersRes.json();
    renderUsers(users);
  } catch (err) {
    console.error('Failed to fetch users', err);
  }
}

async function fetchAnnouncement() {
  try {
    const res = await fetch('/api/site-announcement');
    const announcement = await res.json();
    if (!res.ok) {
      throw new Error(announcement.error || 'お知らせの取得に失敗しました。');
    }
    renderAnnouncementBanner(announcement);
  } catch (err) {
    console.error('Failed to fetch announcement', err);
    hideAnnouncementBanner();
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
    fetchUsers();
  };

  liveUpdatesSource.addEventListener('status_changed', (event) => {
    // サウンドを再生
    if (soundManager) {
      soundManager.playEvent('status_changed').catch(err => console.error('Sound play error:', err));
    }
    refresh();
  });

  liveUpdatesSource.addEventListener('achievement_unlocked', (event) => {
    try {
      const data = JSON.parse(event.data);
      showToast(`実績解除: ${data.achievement.name}`);
      
      // サウンドを再生
      if (soundManager) {
        soundManager.playEvent('achievement_unlocked').catch(err => console.error('Sound play error:', err));
      }
    } catch (err) {
      console.error('achievement_unlocked parse error', err);
    }
    refresh();
  });

  liveUpdatesSource.addEventListener('users_changed', refresh);
  liveUpdatesSource.addEventListener('stats_changed', refresh);
  liveUpdatesSource.addEventListener('announcement_changed', () => {
    fetchAnnouncement();
  });
}

function renderUsers(users) {
  const grid = document.getElementById('user-grid');
  const warningLabels = getWarningLabels(runtimeConfig || DEFAULT_RUNTIME_CONFIG);
  grid.innerHTML = '';

  users.forEach((user) => {
    const card = document.createElement('div');
    card.className = `user-card status-${user.current_status}`;
    card.onclick = () => openModal(user.id, user.name);

    if (Array.isArray(user.earned_badges) && user.earned_badges.length > 0) {
      const badgeRow = document.createElement('div');
      badgeRow.className = 'nameplate-badges';
      user.earned_badges.forEach((badgeCode) => {
        const badge = document.createElement('span');
        badge.className = 'nameplate-badge';
        badge.textContent = BADGE_LABELS[badgeCode] || badgeCode;
        badgeRow.appendChild(badge);
      });
      card.appendChild(badgeRow);
    }

    const nameEl = document.createElement('h3');
    nameEl.className = 'user-name';
    nameEl.textContent = user.name;
    card.appendChild(nameEl);

    const statusTextEl = document.createElement('p');
    statusTextEl.className = 'status-text';
    statusTextEl.textContent = `現在: ${STATUS_LABELS[user.current_status] || user.current_status}`;
    card.appendChild(statusTextEl);

    const monthlyTextEl = document.createElement('p');
    monthlyTextEl.className = 'monthly-text';
    monthlyTextEl.textContent = `今月来室日数: ${user.monthly_visit_days || 0}日`;
    card.appendChild(monthlyTextEl);

    if (user.warnings && user.warnings.length > 0) {
      const badgeContainer = document.createElement('div');
      badgeContainer.className = 'badge-container';
      user.warnings.forEach((warning) => {
        const badge = document.createElement('span');
        badge.className = 'badge';
        badge.textContent = warningLabels[warning] || warning;
        badgeContainer.appendChild(badge);
      });
      card.appendChild(badgeContainer);
    }

    grid.appendChild(card);
  });
}

function openModal(userId, userName) {
  selectedUserId = userId;
  document.getElementById('modal-user-name').textContent = userName;
  document.getElementById('modal-error').textContent = '';
  document.getElementById('status-modal').classList.remove('hidden');
}

function closeModal() {
  selectedUserId = null;
  document.getElementById('status-modal').classList.add('hidden');
}

function showToast(message) {
  const container = document.getElementById('toast-container');
  if (!container) {
    return;
  }

  const toast = document.createElement('div');
  toast.className = 'achievement-toast';
  toast.textContent = message;
  container.appendChild(toast);

  setTimeout(() => {
    toast.classList.add('is-hiding');
  }, 2800);

  setTimeout(() => {
    toast.remove();
  }, 3500);
}

async function updateStatus(newStatus) {
  try {
    const res = await fetch('/api/status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        user_id: selectedUserId,
        new_status: newStatus
      })
    });

    const data = await res.json();
    if (res.ok) {
      closeModal();
      if (data.is_last_person) {
        showLastPersonModal();
      }
      fetchUsers();
    } else {
      const errorMsg = data.details ? `${data.error} (${data.details})` : (data.error || 'エラーが発生しました。');
      document.getElementById('modal-error').textContent = errorMsg;
    }
  } catch (err) {
    document.getElementById('modal-error').textContent = '通信エラーが発生しました。';
  }
}

async function showLastPersonModal() {
  const modal = document.getElementById('last-person-modal');
  if (!modal) return;

  // QR の URL（LAST_PERSON_QR_URL）が無ければ、問い合わせない（戸締まりの声かけだけ出す）
  if (runtimeConfig?.integrations?.last_person_qr) {
    try {
      const res = await fetch('/api/qrcode/door-check');
      const data = await res.json();
      if (res.ok && data.qrcode) {
        const qrcodeImage = document.getElementById('qrcode-image');
        if (qrcodeImage) {
          qrcodeImage.src = data.qrcode;
        }
        document.getElementById('qrcode-container')?.classList.remove('hidden');
      }
    } catch (err) {
      console.error('Failed to load QRCode:', err);
    }
  }

  modal.classList.remove('hidden');
}

function closeLastPersonModal() {
  const modal = document.getElementById('last-person-modal');
  if (modal) {
    modal.classList.add('hidden');
  }
}

fetchRuntimeConfig()
  .then(() => {
    fetchAnnouncement();
    fetchUsers();
    connectLiveUpdates();
  });
