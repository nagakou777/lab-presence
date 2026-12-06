(function initSoundManager(global) {
  /**
   * スケーラブルなサウンド管理システム
   * 複数のイベントタイプに対応し、設定によってサウンドを管理
   */
  class SoundManager {
    constructor(config = {}) {
      this.soundConfig = config;
      this.audioCache = new Map();
      this.enabled = this.loadSettings().enabled;
      this.volume = this.loadSettings().volume;
      this.eventSoundMap = new Map();
      
      // ブラウザのオートプレイポリシー対応
      this.audioContext = null;
      this.initAudioContext();
    }

    /**
     * AudioContext の初期化（ブラウザのオートプレイ制限回避）
     */
    initAudioContext() {
      try {
        if (!window.AudioContext && !window.webkitAudioContext) {
          console.warn('AudioContext is not supported');
          return;
        }
        const ContextClass = window.AudioContext || window.webkitAudioContext;
        this.audioContext = new ContextClass();
      } catch (err) {
        console.error('Failed to initialize AudioContext:', err);
      }
    }

    /**
     * イベントとサウンドの対応関係を登録
     * @param {string} eventType - イベントタイプ（例: 'status_changed', 'achievement_unlocked'）
     * @param {string|object} soundConfig - サウンド設定 { path, volume, type }
     */
    registerEventSound(eventType, soundConfig) {
      if (typeof soundConfig === 'string') {
        soundConfig = { path: soundConfig, volume: 1.0, type: 'audio' };
      }
      this.eventSoundMap.set(eventType, soundConfig);
    }

    /**
     * 設定からサウンドを再生
     * @param {string} eventType - イベントタイプ
     * @param {object} options - オプション { overrideVolume, force }
     */
    async playEvent(eventType, options = {}) {
      if (!this.enabled && !options.force) {
        return;
      }

      const soundConfig = this.eventSoundMap.get(eventType);
      if (!soundConfig) {
        console.warn(`No sound configuration for event: ${eventType}`);
        return;
      }

      const volume = options.overrideVolume !== undefined ? options.overrideVolume : soundConfig.volume * this.volume;

      if (soundConfig.type === 'audio') {
        await this.playAudioFile(soundConfig.path, volume);
      } else if (soundConfig.type === 'tone') {
        this.playTone(soundConfig.frequency, soundConfig.duration || 200, volume);
      }
    }

    /**
     * オーディオファイルを再生
     * @param {string} path - ファイルパス
     * @param {number} volume - 音量（0-1）
     */
    async playAudioFile(path, volume) {
      try {
        let audio = this.audioCache.get(path);
        
        if (!audio) {
          audio = new Audio(path);
          audio.crossOrigin = 'anonymous';
          this.audioCache.set(path, audio);
        } else {
          // 既存の Audio は currentTime をリセット
          audio.currentTime = 0;
        }

        audio.volume = Math.max(0, Math.min(1, volume));
        
        // 再生中の場合は停止して再開
        if (!audio.paused) {
          audio.pause();
          audio.currentTime = 0;
        }

        const playPromise = audio.play();
        if (playPromise !== undefined) {
          await playPromise.catch(err => {
            console.error('Audio play failed:', err);
          });
        }
      } catch (err) {
        console.error('Failed to play audio:', err);
      }
    }

    /**
     * シンプルなトーン音を生成して再生（Web Audio API）
     * @param {number} frequency - 周波数（Hz）
     * @param {number} duration - 再生時間（ミリ秒）
     * @param {number} volume - 音量（0-1）
     */
    playTone(frequency, duration, volume) {
      if (!this.audioContext) {
        console.warn('AudioContext is not available');
        return;
      }

      try {
        const now = this.audioContext.currentTime;
        const endTime = now + (duration / 1000);

        const oscillator = this.audioContext.createOscillator();
        const gain = this.audioContext.createGain();

        oscillator.type = 'sine';
        oscillator.frequency.value = frequency;
        gain.gain.setValueAtTime(volume, now);
        gain.gain.exponentialRampToValueAtTime(0.01, endTime);

        oscillator.connect(gain);
        gain.connect(this.audioContext.destination);

        oscillator.start(now);
        oscillator.stop(endTime);
      } catch (err) {
        console.error('Failed to play tone:', err);
      }
    }

    /**
     * サウンドのオン/オフを切り替え
     */
    toggleEnabled() {
      this.enabled = !this.enabled;
      this.saveSettings();
      return this.enabled;
    }

    /**
     * 音量を設定（0-1）
     */
    setVolume(vol) {
      this.volume = Math.max(0, Math.min(1, vol));
      this.saveSettings();
    }

    /**
     * 設定を取得
     */
    getSettings() {
      return {
        enabled: this.enabled,
        volume: this.volume
      };
    }

    /**
     * 設定をローカルストレージから復元
     */
    loadSettings() {
      try {
        const saved = JSON.parse(localStorage.getItem('dakokuSoundSettings') || '{}');
        return {
          enabled: saved.enabled !== false, // デフォルトは有効
          volume: saved.volume !== undefined ? saved.volume : 0.5
        };
      } catch (err) {
        console.error('Failed to load sound settings:', err);
        return { enabled: true, volume: 0.5 };
      }
    }

    /**
     * 設定をローカルストレージに保存
     */
    saveSettings() {
      try {
        localStorage.setItem('dakokuSoundSettings', JSON.stringify({
          enabled: this.enabled,
          volume: this.volume
        }));
      } catch (err) {
        console.error('Failed to save sound settings:', err);
      }
    }

    /**
     * テスト用：指定ボリュームでイベント音を再生
     */
    async testEventSound(eventType, volume = 0.3) {
      const original = this.volume;
      this.volume = volume;
      try {
        await this.playEvent(eventType, { force: true });
      } finally {
        this.volume = original;
      }
    }
  }

  global.DakokuSoundManager = SoundManager;
})(window);
