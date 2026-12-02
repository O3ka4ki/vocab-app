/**
 * speech.js - 事前生成MP3 + Web Audio API 爆音ブースト & マスタリング再生エンジン
 * (音楽再生中でもクッキリ聴こえるようハイパス＋プレゼンス強調＋コンプレッサー/リミッター搭載)
 * オフライン未キャッシュ時やカスタム単語時は Web Speech API へ自動フォールバック
 */

const BOOST_PRESETS = [
  { level: 1, label: '標準', gain: 1.2, presenceDb: 1.5 },
  { level: 2, label: '大', gain: 2.5, presenceDb: 3.0 },
  { level: 3, label: '音楽', gain: 4.5, presenceDb: 4.5 },
  { level: 4, label: '最大', gain: 7.0, presenceDb: 6.0 }
];

class SpeechService {
  constructor() {
    this.synth = window.speechSynthesis;
    this.voice = null;
    this.enVoice = null;
    this.jaVoice = null;
    this.rate = 0.9;
    this.jaRate = 1.0;
    this.enVolume = 1.0;
    this.jaVolume = 1.0;

    // 英語・日本語の個別設定（初期値はON）
    const legacyMuted = localStorage.getItem('vocab_muted');
    if (legacyMuted !== null) {
      const wasMuted = legacyMuted === 'true';
      this.soundEn = !wasMuted;
      this.soundJa = !wasMuted;
      localStorage.removeItem('vocab_muted');
      localStorage.setItem('vocab_sound_en', String(this.soundEn));
      localStorage.setItem('vocab_sound_ja', String(this.soundJa));
    } else {
      this.soundEn = localStorage.getItem('vocab_sound_en') !== 'false';
      this.soundJa = localStorage.getItem('vocab_sound_ja') !== 'false';
    }

    // 音量ブースト設定 (1:標準, 2:大, 3:音楽[デフォルト], 4:最大)
    const savedBoost = parseInt(localStorage.getItem('vocab_boost_level') || '3', 10);
    this.boostLevel = (savedBoost >= 1 && savedBoost <= 4) ? savedBoost : 3;

    // Web Audio API ノード群
    this.audioCtx = null;
    this.preGainNode = null;
    this.highpassNode = null;
    this.presenceNode = null;
    this.compressorNode = null;
    this.masterGainNode = null;
    this.currentSource = null;

    // メモリ内 AudioBuffer キャッシュ (最大100件 LRU)
    this.bufferCache = new Map();
    this.pendingFetches = new Map();
    this.playRequestId = 0;

    this.currentUtterance = null;
    this.isUnlocked = false;

    this.initVoices();
  }

  get isMuted() {
    return !this.soundEn && !this.soundJa;
  }

  getBoostPreset() {
    return BOOST_PRESETS.find(p => p.level === this.boostLevel) || BOOST_PRESETS[2];
  }

  cycleBoostLevel() {
    this.boostLevel = (this.boostLevel % BOOST_PRESETS.length) + 1;
    localStorage.setItem('vocab_boost_level', String(this.boostLevel));
    this.applyBoostParams();
    return this.getBoostPreset();
  }

  initAudioEngine() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;

    if (!this.audioCtx) {
      this.audioCtx = new AudioCtx();

      // 1. 入力ブーストゲイン
      this.preGainNode = this.audioCtx.createGain();

      // 2. ハイパスフィルタ (120Hz以下をカットし、音楽のベース帯域との濁りを防止)
      this.highpassNode = this.audioCtx.createBiquadFilter();
      this.highpassNode.type = 'highpass';
      this.highpassNode.frequency.value = 120;

      // 3. プレゼンス強調フィルタ (2.8kHz付近を持ち上げ、音楽を突き抜けて声の輪郭を出す)
      this.presenceNode = this.audioCtx.createBiquadFilter();
      this.presenceNode.type = 'peaking';
      this.presenceNode.frequency.value = 2800;
      this.presenceNode.Q.value = 1.1;

      // 4. コンプレッサー／リミッター (音割れを防ぎつつ音圧を極限まで均一化・最大化)
      this.compressorNode = this.audioCtx.createDynamicsCompressor();
      this.compressorNode.threshold.value = -14;
      this.compressorNode.knee.value = 10;
      this.compressorNode.ratio.value = 14;
      this.compressorNode.attack.value = 0.002;
      this.compressorNode.release.value = 0.12;

      // 5. マスターメイクアップゲイン
      this.masterGainNode = this.audioCtx.createGain();
      this.masterGainNode.gain.value = 1.35;

      // チェーン接続
      this.preGainNode.connect(this.highpassNode);
      this.highpassNode.connect(this.presenceNode);
      this.presenceNode.connect(this.compressorNode);
      this.compressorNode.connect(this.masterGainNode);
      this.masterGainNode.connect(this.audioCtx.destination);

      this.applyBoostParams();
    }

    if (this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }

    return this.audioCtx;
  }

  applyBoostParams() {
    if (!this.audioCtx || !this.preGainNode || !this.presenceNode) return;
    const preset = this.getBoostPreset();
    const now = this.audioCtx.currentTime;
    this.preGainNode.gain.setValueAtTime(preset.gain, now);
    this.presenceNode.gain.setValueAtTime(preset.presenceDb, now);
  }

  initVoices() {
    if (!this.synth) return;
    const loadVoices = () => {
      const voices = this.synth.getVoices();
      if (!voices || voices.length === 0) return;

      this.enVoice = voices.find(v => (v.lang.startsWith('en-US') || v.lang.startsWith('en-GB')) && (v.name.includes('Natural') || v.name.includes('Google') || v.name.includes('Samantha') || v.name.includes('Siri')))
                  || voices.find(v => v.lang.startsWith('en'))
                  || null;

      this.jaVoice = voices.find(v => (v.lang.startsWith('ja') || v.lang === 'ja_JP') && (v.name.includes('Natural') || v.name.includes('Google') || v.name.includes('Kyoko') || v.name.includes('Otoya') || v.name.includes('Siri') || v.name.includes('Nanami') || v.name.includes('Haruka') || v.name.includes('Ayumi')))
                  || voices.find(v => v.lang.startsWith('ja') || v.lang === 'ja_JP')
                  || null;

      this.voice = this.enVoice;
    };

    loadVoices();
    if (this.synth.onvoiceschanged !== undefined) {
      this.synth.onvoiceschanged = loadVoices;
    }
  }

  unlock() {
    this.initAudioEngine();
    if (this.isUnlocked) return;
    this.isUnlocked = true;
    try {
      if (this.synth && this.synth.paused) this.synth.resume();
    } catch (e) {}
  }

  stopCurrentAudio() {
    if (this.currentSource) {
      try {
        this.currentSource.stop();
        this.currentSource.disconnect();
      } catch (e) {}
      this.currentSource = null;
    }
    if (this.synth && this.synth.speaking) {
      try {
        this.synth.cancel();
      } catch (e) {}
    }
  }

  setSoundEn(enabled) {
    this.soundEn = enabled;
    localStorage.setItem('vocab_sound_en', String(enabled));
    if (!enabled) this.stopCurrentAudio();
  }

  setSoundJa(enabled) {
    this.soundJa = enabled;
    localStorage.setItem('vocab_sound_ja', String(enabled));
    if (!enabled) this.stopCurrentAudio();
  }

  toggleSoundEn() {
    this.setSoundEn(!this.soundEn);
    return this.soundEn;
  }

  toggleSoundJa() {
    this.setSoundJa(!this.soundJa);
    return this.soundJa;
  }

  getAudioUrl(langPrefix, wordId) {
    return `./audio/${langPrefix}/${wordId}.mp3`;
  }

  async loadAudioBuffer(langPrefix, wordId) {
    if (!wordId) return null;
    const key = `${langPrefix}_${wordId}`;
    if (this.bufferCache.has(key)) {
      // LRU refresh
      const buf = this.bufferCache.get(key);
      this.bufferCache.delete(key);
      this.bufferCache.set(key, buf);
      return buf;
    }

    if (this.pendingFetches.has(key)) {
      return this.pendingFetches.get(key);
    }

    const ctx = this.initAudioEngine();
    if (!ctx) return null;

    const promise = (async () => {
      try {
        const resp = await fetch(this.getAudioUrl(langPrefix, wordId));
        if (!resp.ok) return null;
        const arrayBuf = await resp.arrayBuffer();
        const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
        this.bufferCache.set(key, decoded);
        if (this.bufferCache.size > 100) {
          const oldestKey = this.bufferCache.keys().next().value;
          this.bufferCache.delete(oldestKey);
        }
        return decoded;
      } catch (e) {
        return null;
      } finally {
        this.pendingFetches.delete(key);
      }
    })();

    this.pendingFetches.set(key, promise);
    return promise;
  }

  /**
   * 次の単語の英語・日本語MP3をバックグラウンドで先読みデコード（ゼロ遅延再生用）
   */
  prefetchWord(wordId) {
    if (!wordId) return;
    if (this.soundEn) this.loadAudioBuffer('en', wordId);
    if (this.soundJa) this.loadAudioBuffer('ja', wordId);
  }

  async playBoostedAudio(langPrefix, wordId, fallbackText, fallbackLang) {
    const reqId = ++this.playRequestId;
    this.unlock();
    this.stopCurrentAudio();

    if (wordId) {
      const buffer = await this.loadAudioBuffer(langPrefix, wordId);
      // 読み込み中に次の単語へ進んでいた場合は再生しない
      if (reqId !== this.playRequestId) return;

      if (buffer && this.audioCtx && this.preGainNode) {
        try {
          if (this.audioCtx.state === 'suspended') {
            await this.audioCtx.resume();
          }
          if (reqId !== this.playRequestId) return;

          const source = this.audioCtx.createBufferSource();
          source.buffer = buffer;
          source.connect(this.preGainNode);
          source.onended = () => {
            if (this.currentSource === source) {
              this.currentSource = null;
            }
          };
          this.currentSource = source;
          source.start(0);
          return;
        } catch (e) {
          // 再生失敗時はフォールバックへ
        }
      }
    }

    if (reqId !== this.playRequestId) return;
    this.speakFallbackTTS(fallbackText, fallbackLang);
  }

  speakEnglish(text, force = false, wordId = null) {
    if (!force && !this.soundEn) return;
    this.playBoostedAudio('en', wordId, text, 'en-US');
  }

  speakJapanese(text, force = false, wordId = null) {
    if (!force && !this.soundJa) return;
    let cleanText = text || '';
    cleanText = cleanText.replace(/[\[［【\(（](?:名|動|形|副|前|接|他|自|間|代|他動詞|自動詞|名詞|動詞|形容詞|副詞|前置詞|接続詞)[\]］】\)）]\s*/g, '');
    cleanText = cleanText.replace(/[／/]/g, '、').replace(/[;；]/g, '、');
    this.playBoostedAudio('ja', wordId, cleanText, 'ja-JP');
  }

  speakFallbackTTS(text, lang = 'en-US') {
    if (!this.synth || !text) return;

    try {
      if (this.synth.paused) {
        this.synth.resume();
      }
    } catch (e) {}

    const utter = new SpeechSynthesisUtterance(text);
    if (!this.enVoice && !this.jaVoice) {
      this.initVoices();
    }

    if (lang.startsWith('ja')) {
      utter.lang = 'ja-JP';
      if (this.jaVoice) utter.voice = this.jaVoice;
      utter.rate = this.jaRate;
      utter.pitch = 1.0;
      utter.volume = 1.0;
    } else {
      utter.lang = 'en-US';
      if (this.enVoice) utter.voice = this.enVoice;
      utter.rate = this.rate;
      utter.pitch = 1.0;
      utter.volume = 1.0;
    }

    this.currentUtterance = utter;
    utter.onend = () => {
      if (this.currentUtterance === utter) this.currentUtterance = null;
    };
    utter.onerror = () => {
      if (this.currentUtterance === utter) this.currentUtterance = null;
    };

    if (this.synth.speaking) {
      try {
        this.synth.cancel();
      } catch (e) {}
      setTimeout(() => {
        try {
          this.synth.speak(utter);
        } catch (e) {}
      }, 15);
    } else {
      try {
        this.synth.speak(utter);
      } catch (e) {}
    }
  }
}

export const speechService = new SpeechService();
