const fs = require('fs/promises');
const path = require('path');
const zlib = require('zlib');

const archiveCountCache = new Map();

const getCountsIndexFilePath = (archiveFilePath) => archiveFilePath.replace(/\.csv\.gz$/, '.counts.json');

const incrementNestedCount = (target, userId, achievementCode) => {
  const userKey = String(userId);
  const userBucket = target[userKey] || {};
  userBucket[achievementCode] = (userBucket[achievementCode] || 0) + 1;
  target[userKey] = userBucket;
};

const buildCountsIndexFromRows = (rows) => {
  const countsByUser = {};
  rows.forEach((row) => {
    incrementNestedCount(countsByUser, row.user_id, row.achievement_code);
  });
  return countsByUser;
};

const buildCountsIndexFromCsvText = (csvText) => {
  const countsByUser = {};
  const lines = csvText.split('\n').filter((line) => line.length > 0);
  if (lines.length <= 1) {
    return countsByUser;
  }

  for (let i = 1; i < lines.length; i += 1) {
    const values = parseCsvLine(lines[i]);
    if (values.length < 6) {
      continue;
    }
    const rowUserId = Number.parseInt(values[1], 10);
    const rowAchievementCode = values[2];
    if (!Number.isInteger(rowUserId) || !rowAchievementCode) {
      continue;
    }
    incrementNestedCount(countsByUser, rowUserId, rowAchievementCode);
  }

  return countsByUser;
};

const getCachedArchiveCounts = async (archiveFilePath) => {
  let stat;
  try {
    stat = await fs.stat(archiveFilePath);
  } catch (_err) {
    return {};
  }

  const cache = archiveCountCache.get(archiveFilePath);
  if (cache && cache.mtimeMs === stat.mtimeMs && cache.size === stat.size) {
    return cache.countsByUser;
  }

  const countsIndexPath = getCountsIndexFilePath(archiveFilePath);
  let countsByUser = null;
  try {
    const indexText = await fs.readFile(countsIndexPath, 'utf8');
    const parsed = JSON.parse(indexText);
    if (parsed && typeof parsed === 'object') {
      countsByUser = parsed;
    }
  } catch (_err) {
    // Fallback to CSV scan when index is missing or broken.
  }

  if (!countsByUser) {
    try {
      const buffer = await fs.readFile(archiveFilePath);
      const csvText = await inflateGzipBuffer(buffer);
      countsByUser = buildCountsIndexFromCsvText(csvText);
      await fs.writeFile(countsIndexPath, `${JSON.stringify(countsByUser)}\n`, 'utf8');
    } catch (_err) {
      countsByUser = {};
    }
  }

  archiveCountCache.set(archiveFilePath, {
    mtimeMs: stat.mtimeMs,
    size: stat.size,
    countsByUser
  });

  return countsByUser;
};

const csvEscape = (value) => {
  if (value === null || value === undefined) {
    return '';
  }
  const str = String(value);
  if (/[",\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
};

const archiveMonthlyAchievementsBefore = async (connection, cutoffDate, archiveDir) => {
  await fs.mkdir(archiveDir, { recursive: true });

  const [monthRows] = await connection.query(
    `
      SELECT DISTINCT target_year, target_month
      FROM monthly_achievement_logs
      WHERE STR_TO_DATE(CONCAT(target_year, '-', LPAD(target_month, 2, '0'), '-01'), '%Y-%m-%d') < DATE_FORMAT(?, '%Y-%m-01')
      ORDER BY target_year ASC, target_month ASC
    `,
    [cutoffDate]
  );

  let archivedFiles = 0;
  let archivedRows = 0;

  for (const monthRow of monthRows) {
    const monthTag = `${monthRow.target_year}-${String(monthRow.target_month).padStart(2, '0')}`;
    const archiveFilePath = path.join(archiveDir, `monthly_achievements_${monthTag}.csv.gz`);
    const metaFilePath = path.join(archiveDir, `monthly_achievements_${monthTag}.meta.json`);
    const countIndexPath = path.join(archiveDir, `monthly_achievements_${monthTag}.counts.json`);

    try {
      await fs.access(archiveFilePath);
      console.log(`[achievement-archive] skip existing archive: ${archiveFilePath}`);
      continue;
    } catch (_err) {
      // File does not exist, proceed.
    }

    const [rows] = await connection.query(
      `
        SELECT
          mal.id,
          mal.user_id,
          a.code AS achievement_code,
          mal.target_year,
          mal.target_month,
          mal.unlocked_at
        FROM monthly_achievement_logs mal
        INNER JOIN achievements a ON a.id = mal.achievement_id
        WHERE mal.target_year = ?
          AND mal.target_month = ?
        ORDER BY mal.id ASC
      `,
      [monthRow.target_year, monthRow.target_month]
    );

    if (rows.length === 0) {
      continue;
    }

    const header = 'id,user_id,achievement_code,target_year,target_month,unlocked_at';
    const lines = rows.map((row) => (
      [
        csvEscape(row.id),
        csvEscape(row.user_id),
        csvEscape(row.achievement_code),
        csvEscape(row.target_year),
        csvEscape(row.target_month),
        csvEscape(row.unlocked_at instanceof Date ? row.unlocked_at.toISOString() : row.unlocked_at)
      ].join(',')
    ));

    const csvText = `${header}\n${lines.join('\n')}\n`;
    const gzBuffer = await new Promise((resolve, reject) => {
      zlib.gzip(Buffer.from(csvText, 'utf8'), { level: zlib.constants.Z_BEST_COMPRESSION }, (err, result) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(result);
      });
    });

    const tmpPath = `${archiveFilePath}.tmp`;
    await fs.writeFile(tmpPath, gzBuffer);
    await fs.rename(tmpPath, archiveFilePath);

    const meta = {
      month: monthTag,
      row_count: rows.length,
      min_id: rows[0].id,
      max_id: rows[rows.length - 1].id,
      cutoff_utc: cutoffDate.toISOString(),
      generated_at_utc: new Date().toISOString(),
      format: 'csv.gz',
      columns: ['id', 'user_id', 'achievement_code', 'target_year', 'target_month', 'unlocked_at']
    };
    await fs.writeFile(metaFilePath, `${JSON.stringify(meta, null, 2)}\n`, 'utf8');

    const countsByUser = buildCountsIndexFromRows(rows);
    await fs.writeFile(countIndexPath, `${JSON.stringify(countsByUser)}\n`, 'utf8');

    try {
      const stat = await fs.stat(archiveFilePath);
      archiveCountCache.set(archiveFilePath, {
        mtimeMs: stat.mtimeMs,
        size: stat.size,
        countsByUser
      });
    } catch (_err) {
      // Cache is best-effort.
    }

    archivedFiles += 1;
    archivedRows += rows.length;
    console.log(`[achievement-archive] created ${archiveFilePath} (${rows.length} rows)`);
  }

  return {
    archivedFiles,
    archivedRows
  };
};

const inflateGzipBuffer = (buffer) => new Promise((resolve, reject) => {
  zlib.gunzip(buffer, (err, result) => {
    if (err) {
      reject(err);
      return;
    }
    resolve(result.toString('utf8'));
  });
});

const parseCsvLine = (line) => {
  const values = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
      continue;
    }

    if (ch === ',') {
      values.push(current);
      current = '';
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
      continue;
    }

    current += ch;
  }

  values.push(current);
  return values;
};

const getArchivedMonthlyAchievementCounts = async ({ archiveDir, userId, achievementCodes }) => {
  const codeSet = new Set(Array.isArray(achievementCodes) ? achievementCodes : []);
  const counts = new Map(Array.from(codeSet, (code) => [code, 0]));

  if (codeSet.size === 0) {
    return counts;
  }

  let dirEntries;
  try {
    dirEntries = await fs.readdir(archiveDir);
  } catch (_err) {
    return counts;
  }

  const archiveFiles = dirEntries.filter((name) => name.startsWith('monthly_achievements_') && name.endsWith('.csv.gz'));

  const userKey = String(userId);
  for (const fileName of archiveFiles) {
    const filePath = path.join(archiveDir, fileName);
    const countsByUser = await getCachedArchiveCounts(filePath);
    const userCounts = countsByUser[userKey] || {};
    codeSet.forEach((code) => {
      const add = Number.parseInt(userCounts[code] || 0, 10);
      if (add > 0) {
        counts.set(code, (counts.get(code) || 0) + add);
      }
    });
  }

  return counts;
};

const getArchivedMonthlyAchievementCount = async ({ archiveDir, userId, achievementCode }) => {
  const counts = await getArchivedMonthlyAchievementCounts({
    archiveDir,
    userId,
    achievementCodes: [achievementCode]
  });
  return counts.get(achievementCode) || 0;
};

module.exports = {
  archiveMonthlyAchievementsBefore,
  getArchivedMonthlyAchievementCount,
  getArchivedMonthlyAchievementCounts
};
