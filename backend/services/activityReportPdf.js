const fs = require('fs');
const PDFDocument = require('pdfkit');
const { AppError } = require('../errors/AppError');

const pickPdfFont = () => {
  const candidates = [
    '/usr/src/app/fonts/NotoSansJP-Variable.ttf',
    '/usr/share/fonts/noto/NotoSansCJK-Regular.ttc',
    '/usr/share/fonts/noto/NotoSansJP-Regular.otf',
    '/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc',
    '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc',
    '/usr/share/fonts/opentype/noto/NotoSansCJKJP-Regular.otf',
    '/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc',
    '/usr/share/fonts/truetype/noto/NotoSansJP-Regular.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'
  ];

  return candidates.find((fontPath) => fs.existsSync(fontPath)) || null;
};

const parseDateKeyToUtc = (dateKey) => {
  const matched = String(dateKey || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!matched) {
    return null;
  }
  const year = Number.parseInt(matched[1], 10);
  const month = Number.parseInt(matched[2], 10);
  const day = Number.parseInt(matched[3], 10);
  return new Date(Date.UTC(year, month - 1, day, 0, 0, 0, 0));
};

const formatDateKeyJa = (dateKey) => {
  const matched = String(dateKey || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!matched) {
    return dateKey;
  }
  const year = Number.parseInt(matched[1], 10);
  const month = Number.parseInt(matched[2], 10);
  const day = Number.parseInt(matched[3], 10);
  return `${year}年${month}月${day}日`;
};

const buildDateRangeKeys = (startKey, endKey) => {
  const start = parseDateKeyToUtc(startKey);
  const end = parseDateKeyToUtc(endKey);
  if (!start || !end || start > end) {
    return [];
  }

  const keys = [];
  const cursor = new Date(start);
  while (cursor <= end) {
    const year = cursor.getUTCFullYear();
    const month = String(cursor.getUTCMonth() + 1).padStart(2, '0');
    const day = String(cursor.getUTCDate()).padStart(2, '0');
    keys.push(`${year}-${month}-${day}`);
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return keys;
};

const formatPercent = (value) => `${Math.round(value * 10) / 10}%`;

const countVisitsByYear = (visitDateKeys) => {
  const map = new Map();
  visitDateKeys.forEach((dayKey) => {
    const year = dayKey.slice(0, 4);
    map.set(year, (map.get(year) || 0) + 1);
  });
  return Array.from(map.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([year, count]) => ({ year, count }));
};

const computeLongestStreak = (visitDateKeys) => {
  if (!Array.isArray(visitDateKeys) || visitDateKeys.length === 0) {
    return 0;
  }

  let longest = 1;
  let current = 1;
  for (let i = 1; i < visitDateKeys.length; i += 1) {
    const prev = parseDateKeyToUtc(visitDateKeys[i - 1]);
    const curr = parseDateKeyToUtc(visitDateKeys[i]);
    if (!prev || !curr) {
      current = 1;
      continue;
    }
    const diffDays = Math.round((curr.getTime() - prev.getTime()) / (24 * 60 * 60 * 1000));
    if (diffDays === 1) {
      current += 1;
      longest = Math.max(longest, current);
    } else if (diffDays > 1) {
      current = 1;
    }
  }

  return longest;
};

const resolveHeatDotLayout = ({ width, height, totalDays }) => {
  const gap = 0.5;
  const cellCandidates = [9.5, 8.0, 7.0, 6.0, 5.0, 4.2, 3.5, 2.8, 2.2, 1.8, 1.4, 1.1, 0.9];

  let chosen = null;
  for (const cell of cellCandidates) {
    const columns = Math.max(1, Math.floor((width + gap) / (cell + gap)));
    const rowCapacity = Math.max(1, Math.floor((height + gap) / (cell + gap)));
    const neededRows = Math.ceil(Math.max(totalDays, 1) / columns);
    if (neededRows <= rowCapacity) {
      chosen = { cell, columns, rowCapacity, neededRows, gap };
      break;
    }
  }

  if (!chosen) {
    const cell = 0.9;
    const columns = Math.max(1, Math.floor((width + gap) / (cell + gap)));
    const rowCapacity = Math.max(1, Math.floor((height + gap) / (cell + gap)));
    chosen = { cell, columns, rowCapacity, neededRows: Math.ceil(Math.max(totalDays, 1) / columns), gap };
  }

  return {
    ...chosen,
    maxCells: chosen.columns * chosen.rowCapacity
  };
};

const drawVisitHeatDots = ({ doc, x, y, width, height, dayKeys, visitedSet }) => {
  if (!Array.isArray(dayKeys) || dayKeys.length === 0) {
    doc.fontSize(10).fillColor('#666666').text('打刻データがありません。', x, y);
    return;
  }

  const layout = resolveHeatDotLayout({ width, height, totalDays: dayKeys.length });
  const maxCells = layout.maxCells;
  const drawKeys = dayKeys.slice(0, maxCells);

  drawKeys.forEach((dayKey, idx) => {
    const col = idx % layout.columns;
    const row = Math.floor(idx / layout.columns);
    const px = x + col * (layout.cell + layout.gap);
    const py = y + row * (layout.cell + layout.gap);
    if (visitedSet.has(dayKey)) {
      doc.rect(px, py, layout.cell, layout.cell).fill('#2e9f44');
    } else {
      doc.rect(px, py, layout.cell, layout.cell).fill('#d8dde1');
    }
  });

  if (drawKeys.length < dayKeys.length) {
    doc.fontSize(9).fillColor('#8b1e1e').text(
      `注記: 期間が長いため ${dayKeys.length - drawKeys.length} 日分を省略しています。`,
      x,
      y + height + 3,
      { width }
    );
  }
};

const createActivityReportPdf = ({
  userName,
  visitDateKeys,
  permanentAchievementCount,
  permanentAchievementNames,
  monthlyAchievementCount,
  generatedAt = new Date()
}) => new Promise((resolve, reject) => {
  const doc = new PDFDocument({ size: 'A4', margin: 40 });
  const chunks = [];

  doc.on('data', (chunk) => chunks.push(chunk));
  doc.on('error', reject);
  doc.on('end', () => resolve(Buffer.concat(chunks)));

  const font = pickPdfFont();
  if (!font) {
    reject(new AppError('日本語フォントが見つからないためPDFを生成できません。', 500));
    return;
  }
  doc.font(font);

  const pageWidth = doc.page.width;
  const pageHeight = doc.page.height;
  const margin = 40;
  const contentWidth = pageWidth - (margin * 2);
  const sectionGap = 12;

  const firstVisit = visitDateKeys.length > 0 ? visitDateKeys[0] : null;
  const lastVisit = visitDateKeys.length > 0 ? visitDateKeys[visitDateKeys.length - 1] : null;
  const allTimelineKeys = firstVisit && lastVisit ? buildDateRangeKeys(firstVisit, lastVisit) : [];
  const visitedSet = new Set(visitDateKeys);
  const yearSummaries = countVisitsByYear(visitDateKeys);
  const timelineDays = allTimelineKeys.length;
  const attendanceRate = timelineDays > 0 ? (visitDateKeys.length / timelineDays) * 100 : 0;
  const longestStreak = computeLongestStreak(visitDateKeys);

  const drawInfoCard = ({ x, y, w, h, label, value, valueColor = '#111827' }) => {
    doc.roundedRect(x, y, w, h, 7).fillAndStroke('#f8fafc', '#d9e2ec');
    doc.fillColor('#475569').fontSize(9).text(label, x + 10, y + 9, { width: w - 20 });
    doc.fillColor(valueColor).fontSize(15).text(value, x + 10, y + 23, { width: w - 20 });
  };

  const headerHeight = 56;
  doc.roundedRect(margin, margin, contentWidth, headerHeight, 12).fill('#0f3d2e');
  doc.fillColor('#ffffff').fontSize(18).text('在室活動レポート', margin + 16, margin + 12, { width: contentWidth - 32 });
  doc.fillColor('#d5f1e1').fontSize(10).text('全期間の来室履歴・実績サマリー', margin + 16, margin + 35, { width: contentWidth - 32 });

  const userMetaY = margin + headerHeight + 8;
  doc.fillColor('#0f172a').fontSize(12).text(`ユーザー: ${userName}`, margin, userMetaY, { width: contentWidth * 0.6 });
  doc.fillColor('#475569').fontSize(10).text(
    `出力日時: ${generatedAt.toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, ' UTC')}`,
    margin + contentWidth * 0.45,
    userMetaY + 2,
    { width: contentWidth * 0.55, align: 'right' }
  );

  const cardY = userMetaY + 22;
  const cardGap = 8;
  const cardWidth = (contentWidth - (cardGap * 3)) / 4;
  const cardHeight = 54;
  drawInfoCard({ x: margin, y: cardY, w: cardWidth, h: cardHeight, label: '来室日数', value: `${visitDateKeys.length}日` });
  drawInfoCard({ x: margin + cardWidth + cardGap, y: cardY, w: cardWidth, h: cardHeight, label: '対象期間', value: `${timelineDays}日` });
  drawInfoCard({
    x: margin + ((cardWidth + cardGap) * 2),
    y: cardY,
    w: cardWidth,
    h: cardHeight,
    label: '来室率',
    value: formatPercent(attendanceRate),
    valueColor: '#0f766e'
  });
  drawInfoCard({
    x: margin + ((cardWidth + cardGap) * 3),
    y: cardY,
    w: cardWidth,
    h: cardHeight,
    label: '最長連続来室',
    value: `${longestStreak}日`,
    valueColor: '#7c2d12'
  });

  const detailBoxY = cardY + cardHeight + sectionGap;
  const detailBoxHeight = 102;
  doc.roundedRect(margin, detailBoxY, contentWidth, detailBoxHeight, 9).fillAndStroke('#f8fafc', '#d8dde5');

  const periodText = firstVisit ? `${formatDateKeyJa(firstVisit)} 〜 ${formatDateKeyJa(lastVisit)}` : 'データなし';
  doc.fillColor('#1f2937').fontSize(10).text(`期間: ${periodText}`, margin + 12, detailBoxY + 11, { width: contentWidth - 24 });
  doc.fillColor('#1f2937').fontSize(10).text(
    `実績件数: 永久 ${permanentAchievementCount}件 / 毎月 ${monthlyAchievementCount}件`,
    margin + 12,
    detailBoxY + 27,
    { width: contentWidth - 24 }
  );

  const yearLines = yearSummaries.length > 0
    ? yearSummaries.map((item) => `${item.year}年: ${item.count}日`).join(' / ')
    : 'なし';
  doc.fillColor('#334155').fontSize(10).text(`年別来室日数: ${yearLines}`, margin + 12, detailBoxY + 43, { width: contentWidth - 24 });

  const permanentNamesText = Array.isArray(permanentAchievementNames) && permanentAchievementNames.length > 0
    ? permanentAchievementNames.join('、')
    : 'なし';
  doc.fillColor('#334155').fontSize(9.5).text(`永久実績: ${permanentNamesText}`, margin + 12, detailBoxY + 59, {
    width: contentWidth - 24,
    height: 32,
    lineGap: 1,
    ellipsis: true
  });

  const mapTitleY = detailBoxY + detailBoxHeight + sectionGap;
  doc.fillColor('#0f172a').fontSize(11).text('来室ドットマップ', margin, mapTitleY);

  const legendY = mapTitleY + 14;
  doc.rect(margin, legendY, 10, 10).fill('#2e9f44');
  doc.fillColor('#1f2933').fontSize(10).text('来室あり', margin + 14, legendY - 1);
  doc.rect(margin + 88, legendY, 10, 10).fill('#d8dde1');
  doc.fillColor('#1f2933').fontSize(10).text('来室なし', margin + 102, legendY - 1);

  const mapMetaY = legendY + 14;
  const layoutPreview = resolveHeatDotLayout({ width: contentWidth, height: pageHeight - (mapMetaY + 12) - margin - 8, totalDays: allTimelineKeys.length });
  doc.fillColor('#64748b').fontSize(9).text(
    `表示解像度: ${layoutPreview.columns}列 × ${layoutPreview.rowCapacity}行（最大 ${layoutPreview.maxCells}日）`,
    margin,
    mapMetaY,
    { width: contentWidth, align: 'right' }
  );

  const gridY = mapMetaY + 12;
  const gridHeight = pageHeight - gridY - margin - 8;
  drawVisitHeatDots({
    doc,
    x: margin,
    y: gridY,
    width: contentWidth,
    height: gridHeight,
    dayKeys: allTimelineKeys,
    visitedSet
  });

  doc.end();
});

module.exports = {
  createActivityReportPdf
};
