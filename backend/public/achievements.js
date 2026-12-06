const esc = window.DakokuShared.escapeHtml;
let runtimeConfig = null;
let usersList = [];

async function fetchUsers() {
  const res = await fetch('/api/users');
  const users = await res.json();
  if (!res.ok) {
    throw new Error(users.error || 'ユーザー取得に失敗しました。');
  }
  return users;
}

function refreshMonthOptions(config) {
  const yearSelect = document.getElementById('achievement-year');
  const monthSelect = document.getElementById('achievement-month');
  const selectedYear = Number.parseInt(yearSelect.value, 10);
  const { year: currentYear, month: currentMonth } = window.DakokuShared.getBusinessMonthParts(config);

  Array.from(monthSelect.options).forEach((opt) => {
    const month = Number.parseInt(opt.value, 10);
    const isFuture = selectedYear > currentYear || (selectedYear === currentYear && month > currentMonth);
    opt.disabled = isFuture;
    opt.hidden = isFuture;
  });

  const selectedMonth = Number.parseInt(monthSelect.value, 10);
  const selectedOption = Array.from(monthSelect.options).find((opt) => Number.parseInt(opt.value, 10) === selectedMonth);
  if (!selectedOption || selectedOption.disabled) {
    const firstAvailable = Array.from(monthSelect.options).find((opt) => !opt.disabled);
    if (firstAvailable) {
      firstAvailable.selected = true;
    }
  }
}

function setupMonthSelectors(config) {
  const yearSelect = document.getElementById('achievement-year');
  const monthSelect = document.getElementById('achievement-month');
  const { year: currentYear, month: currentMonth } = window.DakokuShared.getBusinessMonthParts(config);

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

  refreshMonthOptions(config);
}

async function fetchAchievements(userId, year, month) {
  const res = await fetch(`/api/achievements?user_id=${encodeURIComponent(userId)}&year=${encodeURIComponent(year)}&month=${encodeURIComponent(month)}`);
  const payload = await res.json();
  if (!res.ok) {
    throw new Error(payload.error || '実績取得に失敗しました。');
  }
  return payload;
}

function formatUnlockText(unlockedAt) {
  if (!unlockedAt) {
    return '未解除';
  }
  return `解除: ${new Date(unlockedAt).toLocaleString('ja-JP')}`;
}

function renderSection(title, items, periodLabel = '') {
  const section = document.createElement('section');
  section.className = 'achievement-group';

  const sectionTitle = document.createElement('h2');
  sectionTitle.textContent = periodLabel ? `${title} (${periodLabel})` : title;
  section.appendChild(sectionTitle);

  const grid = document.createElement('div');
  grid.className = 'achievement-grid';

  if (!items || items.length === 0) {
    grid.innerHTML = '<p class="log-empty">表示できる実績がありません。</p>';
    section.appendChild(grid);
    return section;
  }

  items.forEach((item) => {
    const card = document.createElement('article');
    card.className = `achievement-card ${item.unlocked_at ? 'achievement-unlocked' : 'achievement-locked'}`;

    const progressText = (item.progress_current !== null && item.progress_target !== null)
      ? `進捗: ${item.progress_current}/${item.progress_target}`
      : '';
    const monthlyCountText = (item.unlocked_count !== null && item.unlocked_count !== undefined)
      ? `累計獲得回数: ${item.unlocked_count}`
      : '';

    card.innerHTML = `
      <h3>${esc(item.name)}</h3>
      <p>${esc(item.description)}</p>
      <p class="achievement-meta">${formatUnlockText(item.unlocked_at)}</p>
      ${monthlyCountText ? `<p class="achievement-meta">${monthlyCountText}</p>` : ''}
      ${progressText ? `<p class="achievement-meta">${progressText}</p>` : ''}
    `;
    grid.appendChild(card);
  });

  section.appendChild(grid);
  return section;
}

function createAchievementTab(label, panelId, active = false) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `achievement-tab${active ? ' is-active' : ''}`;
  button.textContent = label;
  button.dataset.panelId = panelId;
  return button;
}

function renderAchievements(payload) {
  const root = document.getElementById('achievement-grid');
  root.innerHTML = '';

  const items = Array.isArray(payload.achievements) ? payload.achievements : [];
  const monthlyItems = items.filter((item) => item.scope === 'MONTHLY');
  const permanentItems = items.filter((item) => item.scope === 'PERMANENT');
  const periodLabel = `${payload.target_year}年${payload.target_month}月`;

  const tabBar = document.createElement('div');
  tabBar.className = 'achievement-tab-bar';

  const panels = document.createElement('div');
  panels.className = 'achievement-view-panels';

  const monthlyPanel = document.createElement('section');
  monthlyPanel.className = 'achievement-panel is-active';
  monthlyPanel.id = 'achievement-panel-monthly';
  monthlyPanel.appendChild(renderSection('毎月実績', monthlyItems, periodLabel));

  const permanentPanel = document.createElement('section');
  permanentPanel.className = 'achievement-panel';
  permanentPanel.id = 'achievement-panel-permanent';
  permanentPanel.appendChild(renderSection('永久実績', permanentItems));

  const monthlyTab = createAchievementTab('毎月実績', monthlyPanel.id, true);
  const permanentTab = createAchievementTab('永久実績', permanentPanel.id, false);

  const setActivePanel = (panelId) => {
    [monthlyPanel, permanentPanel].forEach((panel) => {
      panel.classList.toggle('is-active', panel.id === panelId);
    });
    [monthlyTab, permanentTab].forEach((button) => {
      button.classList.toggle('is-active', button.dataset.panelId === panelId);
    });
  };

  monthlyTab.addEventListener('click', () => setActivePanel(monthlyPanel.id));
  permanentTab.addEventListener('click', () => setActivePanel(permanentPanel.id));

  tabBar.appendChild(monthlyTab);
  tabBar.appendChild(permanentTab);
  panels.appendChild(monthlyPanel);
  panels.appendChild(permanentPanel);

  root.appendChild(tabBar);
  root.appendChild(panels);
}

async function loadUserAchievements() {
  const hidden = document.getElementById('achievement-user');
  const year = Number.parseInt(document.getElementById('achievement-year').value, 10);
  const month = Number.parseInt(document.getElementById('achievement-month').value, 10);
  const userId = hidden.value;

  if (!userId) {
    return;
  }

  const root = document.getElementById('achievement-grid');
  root.innerHTML = '<p class="log-empty">読み込み中...</p>';

  try {
    const payload = await fetchAchievements(userId, year, month);
    renderAchievements(payload);
  } catch (err) {
    root.innerHTML = `<p class="error-msg">${esc(err.message)}</p>`;
  }
}

async function init() {
  runtimeConfig = await window.DakokuShared.fetchRuntimeConfig();
  setupMonthSelectors(runtimeConfig);

  const users = await fetchUsers();
  usersList = Array.isArray(users) ? users : [];

  const button = document.getElementById('achievement-user-button');
  const hidden = document.getElementById('achievement-user');
  const modal = document.getElementById('achievement-user-modal');
  const modalClose = document.getElementById('achievement-user-modal-close');
  const list = document.getElementById('achievement-user-list');
  const index = document.getElementById('achievement-user-index');

  function groupByInitial(arr) {
    const map = {};
    arr.forEach((u) => {
      const ch = (u.name && u.name[0]) ? u.name[0].toUpperCase() : '#';
      if (!map[ch]) map[ch] = [];
      map[ch].push(u);
    });
    return Object.keys(map).sort().reduce((acc, k) => { acc[k] = map[k]; return acc; }, {});
  }

  function renderUserModal() {
    list.innerHTML = '';
    index.innerHTML = '';
    const groups = groupByInitial(usersList);
    Object.keys(groups).forEach((letter) => {
      const header = document.createElement('div');
      header.className = 'user-group-header';
      header.id = `group-${letter}`;
      header.textContent = letter;
      list.appendChild(header);

      groups[letter].forEach((u) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'user-choice';
        b.textContent = u.name;
        b.dataset.id = String(u.id);
        b.addEventListener('click', () => {
          button.textContent = u.name;
          hidden.value = String(u.id);
          closeModal();
          loadUserAchievements();
        });
        list.appendChild(b);
      });

      const idxBtn = document.createElement('button');
      idxBtn.type = 'button';
      idxBtn.className = 'user-index-btn';
      idxBtn.textContent = letter;
      idxBtn.addEventListener('click', () => {
        const el = document.getElementById(`group-${letter}`);
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
      index.appendChild(idxBtn);
    });
  }

  function openModal() {
    modal.setAttribute('aria-hidden', 'false');
    modal.style.display = 'block';
    renderUserModal();
  }

  function closeModal() {
    modal.setAttribute('aria-hidden', 'true');
    modal.style.display = 'none';
  }

  button.addEventListener('click', openModal);
  modalClose.addEventListener('click', closeModal);
  modal.addEventListener('click', (e) => { if (e.target === modal) closeModal(); });

  document.getElementById('achievement-refresh').addEventListener('click', loadUserAchievements);
  document.getElementById('achievement-year').addEventListener('change', () => {
    refreshMonthOptions(runtimeConfig || {});
    loadUserAchievements();
  });
  document.getElementById('achievement-month').addEventListener('change', loadUserAchievements);

  document.getElementById('achievement-grid').innerHTML = '<p class="log-empty">ユーザーを検索してください。</p>';
}

init().catch((err) => {
  document.getElementById('achievement-grid').innerHTML = `<p class="error-msg">${esc(err.message)}</p>`;
});
