# Sound Files

このディレクトリは、ステータス変更時などの各種イベントで再生されるサウンドファイルを格納します。

## 利用可能なサウンドファイル

soundConfig.js で参照されている音声ファイル一覧：

| ファイル名 | 用途 | 推奨形式 | 推奨長さ |
|-----------|------|--------|--------|
| `notification.mp3` | ステータス変更時の通知音 | MP3 | 0.3-0.5秒 |
| `achievement.mp3` | 実績解除時の音 | MP3 | 0.5-1.0秒 |
| `success.mp3` | カードの紐づけ成功時の音 | MP3 | 0.3-0.5秒 |

## Web Audio API使用ファイル

以下のイベントはWeb Audio APIで生成されるため、ファイル不要：

- `linking_mode_started`: 周波数 800Hz のトーン
- `linking_mode_expired`: 周波数 400Hz のトーン  
- `error`: 周波数 300Hz のトーン
- `warning`: 周波数 600Hz のトーン

## 設定方法

サウンド設定は `public/soundConfig.js` で管理されています。

新しいイベント音を追加する手順：

1. 音声ファイルを `sounds/` ディレクトリに配置
2. `soundConfig.js` の `SOUND_CONFIG` オブジェクトに以下を追加：

```javascript
event_name: {
  type: 'audio',
  path: '/sounds/your_sound.mp3',
  volume: 0.6  // 0-1の範囲で設定
}
```

3. JavaScriptコードで以下のように使用：

```javascript
soundManager.playEvent('event_name');
```

## 注意事項

- MP3ファイルはブラウザで広くサポートされており推奨
- 長さが長いファイルはユーザー体験を害する可能性があります
- Web Audio APIを使用する場合は音量設定 (0-1) で制御されます
- オートプレイポリシーの制限により、最初のユーザーアクション後に再生が可能になります
