function getAdminToken() {
  return sessionStorage.getItem('adminToken');
}

function toJstDateTime(isoString) {
  if (!isoString) {
    return '-';
  }
  const date = new Date(isoString);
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

function showError(message) {
  const errorElement = document.getElementById('help-doc-error');
  errorElement.textContent = message;
  errorElement.classList.remove('hidden');
}

function hideError() {
  const errorElement = document.getElementById('help-doc-error');
  errorElement.textContent = '';
  errorElement.classList.add('hidden');
}

async function apiRequest(endpoint) {
  const token = getAdminToken();
  if (!token) {
    window.location.href = '/admin';
    return null;
  }

  const response = await fetch(endpoint, {
    headers: {
      'X-Admin-Token': token
    }
  });

  if (response.status === 403) {
    sessionStorage.removeItem('adminToken');
    window.location.href = '/admin';
    return null;
  }

  const payload = await response.json();
  if (!response.ok) {
    throw new Error(payload.error || 'APIエラー');
  }

  return payload;
}

async function loadDocList() {
  const select = document.getElementById('help-doc-select');
  const payload = await apiRequest('/api/admin/help/docs');
  if (!payload) {
    return [];
  }

  const docs = Array.isArray(payload.docs) ? payload.docs : [];
  select.innerHTML = '';

  docs.forEach((doc) => {
    const opt = document.createElement('option');
    opt.value = doc.id;
    opt.textContent = `${doc.title} (${doc.file_name})`;
    select.appendChild(opt);
  });

  if (docs.length === 0) {
    const content = document.getElementById('help-doc-content');
    content.textContent = '参照可能なドキュメントが見つかりません。';
  }

  return docs;
}

async function loadDocContent() {
  const select = document.getElementById('help-doc-select');
  const docId = select.value;
  const content = document.getElementById('help-doc-content');
  const meta = document.getElementById('help-doc-meta');

  if (!docId) {
    content.textContent = 'ドキュメントを選択してください。';
    meta.textContent = '';
    return;
  }

  hideError();
  content.textContent = '読み込み中...';

  try {
    const doc = await apiRequest(`/api/admin/help/docs/${encodeURIComponent(docId)}`);
    if (!doc) {
      return;
    }

    content.textContent = doc.content;
    meta.textContent = `表示ファイル: ${doc.file_name} / 更新日時: ${toJstDateTime(doc.updated_at)}`;
  } catch (err) {
    showError(err.message);
    content.textContent = '読み込みに失敗しました。';
  }
}

async function bootstrapHelpPage() {
  const docs = await loadDocList();
  if (!docs.length) {
    return;
  }
  await loadDocContent();
}

const reloadBtn = document.getElementById('help-doc-reload-btn');
reloadBtn.addEventListener('click', loadDocContent);

const select = document.getElementById('help-doc-select');
select.addEventListener('change', loadDocContent);

bootstrapHelpPage().catch((err) => {
  showError(err.message);
});
