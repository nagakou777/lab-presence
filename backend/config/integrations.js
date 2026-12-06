// 任意の連携が「設定されているか」の判定は、すべてここ（1か所）で行う。
// 設定が空の連携は、処理・定期のループ・画面のボタンを最初から動かさない（呼ぶ側はこの関数で分ける）。
// 連携を足す・判定を変えたいときは、この関数を直す。
const { getLabConfig } = require('./lab');

const has = (value) => typeof value === 'string' && value.trim().length > 0;

const getIntegrations = (env = process.env, labConfig = getLabConfig()) => ({
  // カードリーダーでの打刻（POST /api/status/by-card）と、管理画面の「カードを紐づける」
  cardReader: has(env.CARD_READER_TOKEN),
  // 在室の変化の通知
  webhook: has(env.WEBHOOK_URL),
  // 遠隔の退出（外のキューを数分おきに見に行く）
  remoteCheckout: has(env.REMOTE_CHECKOUT_URL) || has(env.GAS_WEBHOOK_URL) || has(env.DOOR_CHECK_URL),
  // 最後の人に見せる QR
  lastPersonQr: has(env.LAST_PERSON_QR_URL) || has(env.DOOR_CHECK_URL),
  // 天気の実績（API キーと緯度経度がそろったとき）
  weather: has(env.OPENWEATHER_API_KEY) && labConfig.weather.lat !== null && labConfig.weather.lon !== null
});

module.exports = { getIntegrations };
