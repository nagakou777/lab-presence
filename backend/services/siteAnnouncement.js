const normalizeAnnouncementRow = (row) => {
  const raw = typeof row?.message === 'string' ? row.message : '';
  let announcements = [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      announcements = parsed.map((it) => ({
        message: typeof it?.message === 'string' ? it.message : String(it || ''),
        deadline_date: typeof it?.deadline_date === 'string' && it.deadline_date.trim() !== '' ? it.deadline_date.trim() : null
      }));
    } else if (typeof raw === 'string' && raw.trim() !== '') {
      announcements = [{ message: raw.trim(), deadline_date: null }];
    }
  } catch (err) {
    if (typeof raw === 'string' && raw.trim() !== '') {
      announcements = [{ message: raw.trim(), deadline_date: null }];
    }
  }

  return {
    announcements,
    updated_at: row?.updated_at instanceof Date ? row.updated_at.toISOString() : null
  };
};

const ensureSiteAnnouncementTable = async (pool) => {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS site_announcements (
      id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
      message TEXT NOT NULL,
      deadline_date VARCHAR(10) NULL,
      created_at DATETIME NOT NULL,
      updated_at DATETIME NOT NULL
    )
  `);

  await pool.query(
    `
      INSERT IGNORE INTO site_announcements (id, message, deadline_date, created_at, updated_at)
      VALUES (1, '', NULL, NOW(), NOW())
    `
  );
};

const getSiteAnnouncement = async (pool) => {
  const [rows] = await pool.query('SELECT message, updated_at FROM site_announcements WHERE id = 1 LIMIT 1');
  if (rows.length === 0) {
    return normalizeAnnouncementRow({});
  }
  return normalizeAnnouncementRow(rows[0]);
};

const upsertSiteAnnouncement = async (pool, { announcements, now = new Date() }) => {
  const messagePayload = JSON.stringify(Array.isArray(announcements) ? announcements.slice(0, 10) : []);
  await pool.query(
    `
      INSERT INTO site_announcements (id, message, deadline_date, created_at, updated_at)
      VALUES (1, ?, NULL, ?, ?)
      ON DUPLICATE KEY UPDATE
        message = VALUES(message),
        deadline_date = VALUES(deadline_date),
        updated_at = VALUES(updated_at)
    `,
    [messagePayload, now, now]
  );

  return getSiteAnnouncement(pool);
};

module.exports = {
  ensureSiteAnnouncementTable,
  getSiteAnnouncement,
  upsertSiteAnnouncement
};