(function initSoundConfig(global) {
  /**
   * サウンド設定ファイル
   * イベントタイプとサウンドの対応関係を定義
   * 
   * 利用可能なサウンドタイプ:
   * - 'audio': オーディオファイルを再生
   * - 'tone': Web Audio APIでトーンを生成
   */
  const SOUND_CONFIG = {
    // 打刻関連
    status_changed: {
      type: 'audio',
      path: '/sounds/notification.mp3',
      volume: 0.7
    },
    
    // 実績解除
    achievement_unlocked: {
      type: 'audio',
      path: '/sounds/achievement.mp3',
      volume: 0.6
    },

    // カードの紐づけ関連
    student_id_linked: {
      type: 'audio',
      path: '/sounds/success.mp3',
      volume: 0.6
    },

    // カードの紐づけモード開始
    linking_mode_started: {
      type: 'tone',
      frequency: 800,
      duration: 200,
      volume: 0.4
    },

    // カードの紐づけモード終了/タイムアウト
    linking_mode_expired: {
      type: 'tone',
      frequency: 400,
      duration: 400,
      volume: 0.5
    },

    // エラー
    error: {
      type: 'tone',
      frequency: 300,
      duration: 300,
      volume: 0.6
    },

    // 警告
    warning: {
      type: 'tone',
      frequency: 600,
      duration: 150,
      volume: 0.5
    }
  };

  /**
   * SoundManager の初期化ヘルパー
   */
  function initializeSoundManager() {
    const soundManager = new window.DakokuSoundManager();
    
    // 全イベントを登録
    Object.entries(SOUND_CONFIG).forEach(([eventType, config]) => {
      soundManager.registerEventSound(eventType, config);
    });
    
    return soundManager;
  }

  global.DakokuSoundConfig = {
    SOUND_CONFIG,
    initializeSoundManager
  };
})(window);
