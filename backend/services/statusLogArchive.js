const fs = require('fs/promises');
const path = require('path');
const zlib = require('zlib');

const archiveRowsCache = new Map();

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

const toMonthTag = (date) => {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
};

const parseMonthTag = (monthTag) => {
  const matched = monthTag.match(/^(\d{4})-(\d{2})$/);
  if (!matched) {
    return null;
  }
  const year = Number.parseInt(matched[1], 10);
  const month = Number.parseInt(matched[2], 10);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    return null;
  }
  return { year, month };
};

const enumerateMonthTagsBetween = (startUtc, endUtcExclusive) => {
  const tags = [];
  const cursor = new Date(Date.UTC(startUtc.getUTCFullYear(), startUtc.getUTCMonth(), 1, 0, 0, 0, 0));
  const endCursor = new Date(Date.UTC(endUtcExclusive.getUTCFullYear(), endUtcExclusive.getUTCMonth(), 1, 0, 0, 0, 0));

  while (cursor <= endCursor) {
    tags.push(toMonthTag(cursor));
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  return tags;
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

const parseArchivedCsvText = (csvText) => {
  const lines = csvText.split('\n').filter((line) => line.length > 0);
  if (lines.length <= 1) {
    return [];
  }

  const dataLines = lines.slice(1);
  return dataLines.map((line) => {
    const [idText, userIdText, status, actionBy, createdAtText, deletedAtText] = parseCsvLine(line);
    return {
      id: Number.parseInt(idText, 10),
      user_id: Number.parseInt(userIdText, 10),
      status,
      action_by: actionBy,
      created_at: new Date(createdAtText),
      deleted_at: deletedAtText ? new Date(deletedAtText) : null
    };
  }).filter((row) => Number.isInteger(row.id) && Number.isInteger(row.user_id) && !Number.isNaN(row.created_at.getTime()));
};

const getCachedArchivedRows = async (archiveFilePath) => {
  let stat;
  try {
    stat = await fs.stat(archiveFilePath);
  } catch (_err) {
    return null;
  }

  const cache = archiveRowsCache.get(archiveFilePath);
  if (cache && cache.mtimeMs === stat.mtimeMs && cache.size === stat.size) {
    return cache.rows;
  }

  try {
    const buffer = await fs.readFile(archiveFilePath);
    const csvText = await inflateGzipBuffer(buffer);
    const rows = parseArchivedCsvText(csvText);
    archiveRowsCache.set(archiveFilePath, {
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      rows
    });
    return rows;
  } catch (_err) {
    return null;
  }
};

const readArchivedStatusLogsInRange = async ({
  archiveDir,
  startUtc,
  endUtc,
  userId = null,
  includeDeleted = false
}) => {
  const monthTags = enumerateMonthTagsBetween(startUtc, endUtc);
  const rows = [];
  const usedFiles = [];

  for (const monthTag of monthTags) {
    const parsedMonth = parseMonthTag(monthTag);
    if (!parsedMonth) {
      continue;
    }

    const archiveFilePath = path.join(archiveDir, `status_logs_${monthTag}.csv.gz`);
    const parsedRows = await getCachedArchivedRows(archiveFilePath);
    if (!parsedRows) {
      continue;
    }

    const monthRows = parsedRows.filter((row) => {
      if (userId !== null && row.user_id !== userId) {
        return false;
      }
      if (!includeDeleted && row.deleted_at) {
        return false;
      }
      return row.created_at >= startUtc && row.created_at < endUtc;
    });

    if (monthRows.length > 0) {
      rows.push(...monthRows);
      usedFiles.push(archiveFilePath);
    }
  }

  return {
    rows,
    usedFiles
  };
};

const archiveStatusLogsBefore = async (connection, cutoffDate, archiveDir) => {
  await fs.mkdir(archiveDir, { recursive: true });

  // ファイル status_logs_YYYY-MM は「UTC の YYYY-MM 月」の行を持つ（読み出し側 readArchivedStatusLogsInRange も
  // UTC の月でファイルを選ぶ）。月の選び方（日本時間）と範囲（UTC）がずれると、1日 0〜9時の行と月末の行が
  // どのファイルにも入らずに消える。また、既にファイルがある月を飛ばすと、前回の cutoff より後の行が足されない。
  // そのため UTC の月ごとに取り、ファイルがあれば中身と合わせて（id で重複を除いて）書き直す。
  const [[minRow]] = await connection.query(
    'SELECT MIN(created_at) AS min_created_at FROM status_logs WHERE created_at < ?',
    [cutoffDate]
  );

  let archivedFiles = 0;
  let archivedRows = 0;

  if (!minRow || !minRow.min_created_at) {
    return { archivedFiles, archivedRows };
  }

  const firstCreatedAt = new Date(minRow.min_created_at);
  const monthStarts = [];
  for (
    let cursor = new Date(Date.UTC(firstCreatedAt.getUTCFullYear(), firstCreatedAt.getUTCMonth(), 1, 0, 0, 0, 0));
    cursor < cutoffDate;
    cursor = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1, 0, 0, 0, 0))
  ) {
    monthStarts.push(cursor);
  }

  for (const monthStart of monthStarts) {
    const monthEnd = new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() + 1, 1, 0, 0, 0, 0));

    const monthTag = toMonthTag(monthStart);
    const archiveFilePath = path.join(archiveDir, `status_logs_${monthTag}.csv.gz`);
    const metaFilePath = path.join(archiveDir, `status_logs_${monthTag}.meta.json`);

    const [dbRows] = await connection.query(
      `
        SELECT id, user_id, status, action_by, created_at, deleted_at
        FROM status_logs
        WHERE created_at >= ?
          AND created_at < ?
          AND created_at < ?
        ORDER BY id ASC
      `,
      [monthStart, monthEnd, cutoffDate]
    );

    if (dbRows.length === 0) {
      continue;
    }

    // 既存のファイルがあれば、その行を残したまま DB の行を足す（同じ id は DB 側で上書き）。
    const existingRows = (await getCachedArchivedRows(archiveFilePath)) || [];
    const rowsById = new Map(existingRows.map((row) => [row.id, row]));
    dbRows.forEach((row) => rowsById.set(Number(row.id), row));
    const rows = Array.from(rowsById.values()).sort((left, right) => Number(left.id) - Number(right.id));

    const header = 'id,user_id,status,action_by,created_at,deleted_at';
    const lines = rows.map((row) => (
      [
        csvEscape(row.id),
        csvEscape(row.user_id),
        csvEscape(row.status),
        csvEscape(row.action_by),
        csvEscape(row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at),
        csvEscape(row.deleted_at instanceof Date ? row.deleted_at.toISOString() : row.deleted_at)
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

    const tmpArchivePath = `${archiveFilePath}.tmp`;
    await fs.writeFile(tmpArchivePath, gzBuffer);
    await fs.rename(tmpArchivePath, archiveFilePath);

    const meta = {
      month: monthTag,
      row_count: rows.length,
      min_id: rows[0].id,
      max_id: rows[rows.length - 1].id,
      cutoff_utc: cutoffDate.toISOString(),
      generated_at_utc: new Date().toISOString(),
      format: 'csv.gz',
      columns: ['id', 'user_id', 'status', 'action_by', 'created_at', 'deleted_at']
    };
    await fs.writeFile(metaFilePath, `${JSON.stringify(meta, null, 2)}\n`, 'utf8');

    archivedFiles += 1;
    archivedRows += dbRows.length;
    console.log(`[archive] wrote ${archiveFilePath} (${dbRows.length} rows from DB, ${rows.length} rows in file)`);
  }

  return {
    archivedFiles,
    archivedRows
  };
};

module.exports = {
  archiveStatusLogsBefore,
  readArchivedStatusLogsInRange
};
