const ACHIEVEMENT_CODES = {
  MONTHLY_START_DASH: 'MONTHLY_START_DASH',
  MONTHLY_BEGINNER_VISIT: 'MONTHLY_BEGINNER_VISIT',
  MONTHLY_AWAY_HABIT: 'MONTHLY_AWAY_HABIT',
  WEEKDAY_MASTER: 'WEEKDAY_MASTER',
  MONTHLY_10: 'MONTHLY_10',
  MONTHLY_20: 'MONTHLY_20',
  MONTHLY_MORNING_3: 'MONTHLY_MORNING_3',
  MONTHLY_NIGHT_3: 'MONTHLY_NIGHT_3',
  WEEKEND_MASTER: 'WEEKEND_MASTER',
  STREAK_7: 'STREAK_7',
  THIRTY_DAY_STREAK: 'THIRTY_DAY_STREAK',
  FLUTTER: 'FLUTTER',
  FORGOT_CHECKOUT: 'FORGOT_CHECKOUT',
  CINDERELLA: 'CINDERELLA',
  URASHIMA_TARO: 'URASHIMA_TARO',
  AMANO_IWATO: 'AMANO_IWATO',
  VAMPIRE: 'VAMPIRE',
  MIDDAY_ENTRY: 'MIDDAY_ENTRY',
  MONTHLY_10_X5: 'MONTHLY_10_X5',
  MONTHLY_20_X5: 'MONTHLY_20_X5',
  MONTHLY_MORNING_3_X5: 'MONTHLY_MORNING_3_X5',
  MONTHLY_NIGHT_3_X5: 'MONTHLY_NIGHT_3_X5',
  MONTHLY_START_DASH_X5: 'MONTHLY_START_DASH_X5',
  MONTHLY_BEGINNER_VISIT_X5: 'MONTHLY_BEGINNER_VISIT_X5',
  MONTHLY_AWAY_HABIT_X5: 'MONTHLY_AWAY_HABIT_X5',
  WEEKDAY_MASTER_X5: 'WEEKDAY_MASTER_X5',
  TYPHOON: 'TYPHOON',
  SNOWMAN: 'SNOWMAN',
  HEATWAVE: 'HEATWAVE',
  FULL_HOUSE: 'FULL_HOUSE',
  LONER_10H: 'LONER_10H'
};

const MONTHLY_PROGRESS_ACHIEVEMENTS = [
  { monthlyCode: ACHIEVEMENT_CODES.MONTHLY_10, permanentCode: ACHIEVEMENT_CODES.MONTHLY_10_X5, threshold: 5 },
  { monthlyCode: ACHIEVEMENT_CODES.MONTHLY_20, permanentCode: ACHIEVEMENT_CODES.MONTHLY_20_X5, threshold: 5 },
  { monthlyCode: ACHIEVEMENT_CODES.MONTHLY_MORNING_3, permanentCode: ACHIEVEMENT_CODES.MONTHLY_MORNING_3_X5, threshold: 5 },
  { monthlyCode: ACHIEVEMENT_CODES.MONTHLY_NIGHT_3, permanentCode: ACHIEVEMENT_CODES.MONTHLY_NIGHT_3_X5, threshold: 5 }
];

const MONTHLY_FIVE_TIMES_PERMANENT_ACHIEVEMENTS = [
  { monthlyCode: ACHIEVEMENT_CODES.MONTHLY_START_DASH, permanentCode: ACHIEVEMENT_CODES.MONTHLY_START_DASH_X5 },
  { monthlyCode: ACHIEVEMENT_CODES.MONTHLY_BEGINNER_VISIT, permanentCode: ACHIEVEMENT_CODES.MONTHLY_BEGINNER_VISIT_X5 },
  { monthlyCode: ACHIEVEMENT_CODES.MONTHLY_AWAY_HABIT, permanentCode: ACHIEVEMENT_CODES.MONTHLY_AWAY_HABIT_X5 },
  { monthlyCode: ACHIEVEMENT_CODES.WEEKDAY_MASTER, permanentCode: ACHIEVEMENT_CODES.WEEKDAY_MASTER_X5 }
];

const DEFAULT_ACHIEVEMENTS = [
  { code: ACHIEVEMENT_CODES.MONTHLY_START_DASH, scope: 'MONTHLY', name: 'スタートダッシュ', description: '毎月1日から3日までの期間の1回以上入室', is_badge: false, is_hidden: false },
  { code: ACHIEVEMENT_CODES.MONTHLY_BEGINNER_VISIT, scope: 'MONTHLY', name: 'ビギナー来室バッジ', description: '当月の5日来室日', is_badge: true, is_hidden: false },
  { code: ACHIEVEMENT_CODES.MONTHLY_AWAY_HABIT, scope: 'MONTHLY', name: '離席常習犯', description: '当月の一時退出警告', is_badge: false, is_hidden: false },
  { code: ACHIEVEMENT_CODES.WEEKDAY_MASTER, scope: 'MONTHLY', name: '平日コンプリート', description: '当月の平日全日来室', is_badge: false, is_hidden: false },
  { code: ACHIEVEMENT_CODES.MONTHLY_10, scope: 'MONTHLY', name: 'ブロンズ来室バッジ', description: '当月の10日来室日', is_badge: true, is_hidden: false },
  { code: ACHIEVEMENT_CODES.MONTHLY_20, scope: 'MONTHLY', name: 'シルバー来室バッジ', description: '当月の20日来室日', is_badge: true, is_hidden: false },
  { code: ACHIEVEMENT_CODES.MONTHLY_MORNING_3, scope: 'MONTHLY', name: '朝活マスター', description: '当月の06:00-08:00入室日3日', is_badge: false, is_hidden: false },
  { code: ACHIEVEMENT_CODES.MONTHLY_NIGHT_3, scope: 'MONTHLY', name: '夜活マスター', description: '当月の21:00以降入室日3日', is_badge: false, is_hidden: false },
  { code: ACHIEVEMENT_CODES.WEEKEND_MASTER, scope: 'PERMANENT', name: '土日制覇', description: '当月の全土日入室', is_badge: false, is_hidden: true },
  { code: ACHIEVEMENT_CODES.STREAK_7, scope: 'PERMANENT', name: '連続来室7日', description: '7日連続来室', is_badge: false, is_hidden: true },
  { code: ACHIEVEMENT_CODES.THIRTY_DAY_STREAK, scope: 'PERMANENT', name: '連続来室30日', description: '30日連続来室', is_badge: false, is_hidden: false },
  { code: ACHIEVEMENT_CODES.FLUTTER, scope: 'PERMANENT', name: '反復横跳び', description: '1時間以内のINとAWAY 3往復', is_badge: false, is_hidden: true },
  { code: ACHIEVEMENT_CODES.FORGOT_CHECKOUT, scope: 'PERMANENT', name: '忘れ物？', description: 'INから5分以内のOUT', is_badge: false, is_hidden: false },
  { code: ACHIEVEMENT_CODES.CINDERELLA, scope: 'PERMANENT', name: 'シンデレラ', description: '23:55から23:59の間のステータス変更', is_badge: false, is_hidden: false },
  { code: ACHIEVEMENT_CODES.URASHIMA_TARO, scope: 'PERMANENT', name: '浦島太郎', description: '前回INから30日以上経過後の再IN', is_badge: false, is_hidden: false },
  { code: ACHIEVEMENT_CODES.AMANO_IWATO, scope: 'PERMANENT', name: '天の岩戸', description: 'ANECHOIC 6時間以上連続滞在後のINまたはOUT', is_badge: false, is_hidden: false },
  { code: ACHIEVEMENT_CODES.VAMPIRE, scope: 'PERMANENT', name: '吸血鬼', description: '深夜0時から早朝6時までのみの滞在日', is_badge: false, is_hidden: false },
  { code: ACHIEVEMENT_CODES.MIDDAY_ENTRY, scope: 'PERMANENT', name: '昼活', description: '10:00-13:59の入室', is_badge: false, is_hidden: false },
  { code: ACHIEVEMENT_CODES.MONTHLY_10_X5, scope: 'PERMANENT', name: '継続王', description: '来室10日バッジ通算5回獲得', is_badge: false, is_hidden: true },
  { code: ACHIEVEMENT_CODES.MONTHLY_20_X5, scope: 'PERMANENT', name: '継続王 銀', description: '来室20日バッジ通算5回獲得', is_badge: false, is_hidden: true },
  { code: ACHIEVEMENT_CODES.MONTHLY_MORNING_3_X5, scope: 'PERMANENT', name: '朝活継続王', description: '朝活マスター通算5回獲得', is_badge: false, is_hidden: true },
  { code: ACHIEVEMENT_CODES.MONTHLY_NIGHT_3_X5, scope: 'PERMANENT', name: '夜活継続王', description: '夜活マスター通算5回獲得', is_badge: false, is_hidden: true },
  { code: ACHIEVEMENT_CODES.MONTHLY_START_DASH_X5, scope: 'PERMANENT', name: 'スタートダッシュ継続王', description: 'スタートダッシュを通算5回獲得', is_badge: false, is_hidden: true },
  { code: ACHIEVEMENT_CODES.MONTHLY_BEGINNER_VISIT_X5, scope: 'PERMANENT', name: 'ビギナー来室継続王', description: 'ビギナー来室バッジを通算5回獲得', is_badge: false, is_hidden: true },
  { code: ACHIEVEMENT_CODES.MONTHLY_AWAY_HABIT_X5, scope: 'PERMANENT', name: '離席常習継続王', description: '離席常習犯を通算5回獲得', is_badge: false, is_hidden: true },
  { code: ACHIEVEMENT_CODES.WEEKDAY_MASTER_X5, scope: 'PERMANENT', name: '平日コンプリート継続王', description: '平日コンプリートを通算5回獲得', is_badge: false, is_hidden: true },
  { code: ACHIEVEMENT_CODES.TYPHOON, scope: 'PERMANENT', name: '台風の目', description: '悪天候の中、{place}に到達', is_badge: false, is_hidden: false },
  { code: ACHIEVEMENT_CODES.SNOWMAN, scope: 'PERMANENT', name: '雪男', description: '氷点下の中、{place}に到達', is_badge: false, is_hidden: false },
  { code: ACHIEVEMENT_CODES.HEATWAVE, scope: 'PERMANENT', name: '猛暑日', description: '気温30度以上の中で{place}に到達', is_badge: false, is_hidden: false },
  { code: ACHIEVEMENT_CODES.FULL_HOUSE, scope: 'PERMANENT', name: '満員御礼', description: 'アクティブメンバー8割以上の同時滞在', is_badge: false, is_hidden: false },
  { code: ACHIEVEMENT_CODES.LONER_10H, scope: 'PERMANENT', name: 'ぼっち', description: '10時間連続で一人きりで{place}に滞在', is_badge: false, is_hidden: false }
];

module.exports = {
  ACHIEVEMENT_CODES,
  DEFAULT_ACHIEVEMENTS,
  MONTHLY_PROGRESS_ACHIEVEMENTS,
  MONTHLY_FIVE_TIMES_PERMANENT_ACHIEVEMENTS
};
