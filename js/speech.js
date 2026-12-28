/**
 * speech.js - 事前生成MP3 + Web Audio API 爆音ブースト & マスタリング再生エンジン
 * (音楽再生中でもクッキリ聴こえるようハイパス＋プレゼンス強調＋コンプレッサー/リミッター搭載)
 * 全体ブースト(50%〜800%)・英語/日本語の個別バランスをスライダーで無段階調整可能
 * オフライン未キャッシュ時やカスタム単語時は Web Speech API へ自動フォールバック
 */

const LEGACY_BOOST_MAP = { 1: 1.2, 2: 2.5, 3: 4.5, 4: 7.0 };

// リアルタイム Microsoft Edge TTS 中継 (Cloudflare Workers: 英語Aria / 日本語Nanami)
const EDGE_TTS_WORKER_URL = 'https://vocab-tts.ka4kima96.workers.dev/';

// PC側でMicrosoft音声を再生成・差し替えしたファイルのキャッシュバスト版数
const AUDIO_OVERRIDE_VERSIONS = {
  ja_614: 2, ja_1140: 2, ja_1215: 2, ja_1226: 2, ja_1232: 2, ja_1233: 2, ja_1234: 2,
  en_1246: 2, ja_1246: 2, en_1251: 2, ja_1252: 2, en_1253: 2, en_1271: 2, ja_1274: 2,
  ja_1289: 2, en_1293: 2, ja_1296: 2, en_1325: 2, en_1329: 2, en_1336: 2, ja_1345: 2,
  ja_1352: 2, en_1359: 2, en_1360: 2, en_1370: 2, en_1388: 2, ja_1390: 2, ja_1394: 2,
  ja_1411: 2, ja_1413: 2, ja_1417: 2, ja_1419: 2, en_1430: 2, ja_1436: 2, ja_1437: 2,
  ja_1438: 2, ja_1450: 2, ja_1451: 2, ja_1454: 2, ja_1455: 2, ja_1470: 2, ja_1520: 2,
  ja_1522: 2, en_1524: 2
};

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

    // 英語・日本語の個別ON/OFF設定（初期値はON）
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

    // 全体音量ブースト倍率 (0.5 〜 8.0 / デフォルト 4.5 = 450%)
    const savedGain = parseFloat(localStorage.getItem('vocab_boost_gain'));
    if (!Number.isNaN(savedGain) && savedGain >= 0.5 && savedGain <= 8.0) {
      this.masterBoost = savedGain;
    } else {
      const legacyLevel = parseInt(localStorage.getItem('vocab_boost_level') || '3', 10);
      this.masterBoost = LEGACY_BOOST_MAP[legacyLevel] || 4.5;
    }

    // 英語・日本語の個別音量バランス (0.5 〜 1.5 / デフォルト 1.0 = 100%)
    const savedEnBal = parseFloat(localStorage.getItem('vocab_en_balance'));
    this.enBalance = (!Number.isNaN(savedEnBal) && savedEnBal >= 0.5 && savedEnBal <= 1.5) ? savedEnBal : 1.0;

    const savedJaBal = parseFloat(localStorage.getItem('vocab_ja_balance'));
    this.jaBalance = (!Number.isNaN(savedJaBal) && savedJaBal >= 0.5 && savedJaBal <= 1.5) ? savedJaBal : 1.0;

    // 再生速度 (0.7 〜 1.6 / デフォルト 1.0)
    const savedRate = parseFloat(localStorage.getItem('vocab_playback_rate'));
    this.playbackRate = (!Number.isNaN(savedRate) && savedRate >= 0.7 && savedRate <= 1.6) ? savedRate : 1.0;

    // Web Audio API ノード群
    this.audioCtx = null;
    this.preGainNode = null;
    this.highpassNode = null;
    this.presenceNode = null;
    this.compressorNode = null;
    this.masterGainNode = null;
    this.currentSource = null;

    // メモリ内 AudioBuffer / Raw ArrayBuffer キャッシュ (最大100件 LRU)
    this.bufferCache = new Map();
    this.rawArrayBufferCache = new Map();
    this.pendingFetches = new Map();
    this.dynamicAudioVersions = {};
    this.playRequestId = 0;
    this.needsAudioReset = false;

    this.currentUtterance = null;
    this.isUnlocked = false;

    this.initVoices();
  }

  get isMuted() {
    return !this.soundEn && !this.soundJa;
  }

  getAudioSettings() {
    return {
      masterBoost: this.masterBoost,
      masterPercent: Math.round(this.masterBoost * 100),
      enBalance: this.enBalance,
      enPercent: Math.round(this.enBalance * 100),
      jaBalance: this.jaBalance,
      jaPercent: Math.round(this.jaBalance * 100),
      playbackRate: this.playbackRate
    };
  }

  setPlaybackRate(rate) {
    const clamped = Math.min(1.6, Math.max(0.7, Number(rate) || 1.0));
    this.playbackRate = Math.round(clamped * 100) / 100;
    localStorage.setItem('vocab_playback_rate', String(this.playbackRate));
    return this.getAudioSettings();
  }

  setMasterBoost(gain) {
    const clamped = Math.min(8.0, Math.max(0.5, Number(gain) || 4.5));
    this.masterBoost = Math.round(clamped * 100) / 100;
    localStorage.setItem('vocab_boost_gain', String(this.masterBoost));
    this.applyBoostParams('en');
    return this.getAudioSettings();
  }

  setEnBalance(val) {
    const clamped = Math.min(1.5, Math.max(0.5, Number(val) || 1.0));
    this.enBalance = Math.round(clamped * 100) / 100;
    localStorage.setItem('vocab_en_balance', String(this.enBalance));
    this.applyBoostParams('en');
    return this.getAudioSettings();
  }

  setJaBalance(val) {
    const clamped = Math.min(1.5, Math.max(0.5, Number(val) || 1.0));
    this.jaBalance = Math.round(clamped * 100) / 100;
    localStorage.setItem('vocab_ja_balance', String(this.jaBalance));
    this.applyBoostParams('ja');
    return this.getAudioSettings();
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

      this.applyBoostParams('en');
    }

    if (this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }

    return this.audioCtx;
  }

  applyBoostParams(langPrefix = 'en') {
    if (!this.audioCtx || !this.preGainNode || !this.presenceNode) return;
    const balance = langPrefix === 'ja' ? this.jaBalance : this.enBalance;
    const totalGain = this.masterBoost * balance;
    // ブースト倍率に応じて声の輪郭(2.8kHz)を 1.0dB 〜 6.5dB の範囲で自動調整
    const presenceDb = Math.min(6.5, Math.max(1.0, 1.0 + (this.masterBoost - 1.0) * 0.85));
    const now = this.audioCtx.currentTime;
    this.preGainNode.gain.setValueAtTime(totalGain, now);
    this.presenceNode.gain.setValueAtTime(presenceDb, now);
    if (this.masterGainNode) {
      this.masterGainNode.gain.setValueAtTime(1.35, now);
    }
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
        this.currentSource.onended = null;
        this.currentSource.stop();
        this.currentSource.disconnect();
      } catch (e) {}
      this.currentSource = null;
    }
    if (this.fallbackSafetyTimer) {
      clearTimeout(this.fallbackSafetyTimer);
      this.fallbackSafetyTimer = null;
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

  markNeedsReset() {
    this.needsAudioReset = true;
  }

  async resetAudioEngine() {
    this.needsAudioReset = false;
    this.stopCurrentAudio();
    this.bufferCache.clear();
    if (this.audioCtx) {
      const oldCtx = this.audioCtx;
      this.audioCtx = null;
      this.preGainNode = null;
      this.highpassNode = null;
      this.presenceNode = null;
      this.compressorNode = null;
      this.masterGainNode = null;
      try {
        await oldCtx.close();
      } catch (e) {}
    }
    return this.initAudioEngine();
  }

  async loadCustomAudioVersions() {
    try {
      const resp = await fetch(`./audio/custom_versions.json?t=${Date.now()}`, { cache: 'no-store' });
      if (!resp.ok) return this.dynamicAudioVersions;
      const data = await resp.json();
      if (data && typeof data === 'object') {
        for (const [k, v] of Object.entries(data)) {
          if (this.dynamicAudioVersions[k] !== v) {
            this.bufferCache.delete(k);
            this.rawArrayBufferCache.delete(k);
          }
        }
        this.dynamicAudioVersions = data;
      }
    } catch (e) {}
    return this.dynamicAudioVersions;
  }

  getAudioVersion(langPrefix, wordId) {
    const key = `${langPrefix}_${wordId}`;
    return Number(this.dynamicAudioVersions[key] || AUDIO_OVERRIDE_VERSIONS[key] || 0);
  }

  hasPrebakedAudio(langPrefix, wordId) {
    if (!wordId) return false;
    if (wordId <= 1643) return true;
    return Boolean(this.dynamicAudioVersions[`${langPrefix}_${wordId}`]);
  }

  getAudioUrl(langPrefix, wordId) {
    const ov = this.getAudioVersion(langPrefix, wordId);
    return ov ? `./audio/${langPrefix}/${wordId}.mp3?v=${ov}` : `./audio/${langPrefix}/${wordId}.mp3`;
  }

  cacheRawArrayBuffer(key, arrayBuf) {
    this.rawArrayBufferCache.set(key, arrayBuf);
    if (this.rawArrayBufferCache.size > 120) {
      const oldestKey = this.rawArrayBufferCache.keys().next().value;
      this.rawArrayBufferCache.delete(oldestKey);
    }
  }

  cacheDecodedBuffer(key, decoded) {
    this.bufferCache.set(key, decoded);
    if (this.bufferCache.size > 100) {
      const oldestKey = this.bufferCache.keys().next().value;
      this.bufferCache.delete(oldestKey);
    }
  }

  async loadAudioBuffer(langPrefix, wordId) {
    if (!wordId) return null;
    const key = `${langPrefix}_${wordId}`;
    if (this.bufferCache.has(key)) {
      const buf = this.bufferCache.get(key);
      this.bufferCache.delete(key);
      this.bufferCache.set(key, buf);
      return buf;
    }

    const ctx = this.initAudioEngine();
    if (!ctx) return null;

    if (this.rawArrayBufferCache.has(key)) {
      try {
        const raw = this.rawArrayBufferCache.get(key);
        const decoded = this.trimSilence(ctx, await ctx.decodeAudioData(raw.slice(0)));
        this.cacheDecodedBuffer(key, decoded);
        return decoded;
      } catch (e) {
        this.rawArrayBufferCache.delete(key);
      }
    }

    if (this.pendingFetches.has(key)) {
      return this.pendingFetches.get(key);
    }

    const promise = (async () => {
      try {
        const resp = await fetch(this.getAudioUrl(langPrefix, wordId));
        if (!resp.ok) return null;
        const arrayBuf = await resp.arrayBuffer();
        this.cacheRawArrayBuffer(key, arrayBuf);
        const activeCtx = this.initAudioEngine();
        if (!activeCtx) return null;
        const decoded = await activeCtx.decodeAudioData(arrayBuf.slice(0));
        this.cacheDecodedBuffer(key, decoded);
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
   * 編集後の読み方やカスタム単語用の動的MP3取得（Web Audio API 大音量ブースト再生用）
   * - 日本語: VOICEVOX API (ACAO: *) からMP3取得 → Cache API & メモリに保存
   * - 英語(単一語): Free Dictionary API (ACAO: *) からネイティブMP3取得
   */
  async loadDynamicAudioBuffer(langPrefix, text) {
    const clean = (text || '').trim();
    if (!clean) return null;
    const key = `dyn_${langPrefix}_${clean.toLowerCase()}`;

    if (this.bufferCache.has(key)) {
      const buf = this.bufferCache.get(key);
      this.bufferCache.delete(key);
      this.bufferCache.set(key, buf);
      return buf;
    }

    const ctx = this.initAudioEngine();
    if (!ctx) return null;

    if (this.rawArrayBufferCache.has(key)) {
      try {
        const raw = this.rawArrayBufferCache.get(key);
        const decoded = this.trimSilence(ctx, await ctx.decodeAudioData(raw.slice(0)));
        this.cacheDecodedBuffer(key, decoded);
        return decoded;
      } catch (e) {
        this.rawArrayBufferCache.delete(key);
      }
    }

    const cacheKeyUrl = `https://vocab-dyn-audio.local/edge-v1/${langPrefix}/${encodeURIComponent(clean.toLowerCase())}`;
    if (this.pendingFetches.has(key)) {
      return this.pendingFetches.get(key);
    }

    const fetchWithTimeout = async (url, timeoutMs = 4500) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        return await fetch(url, { signal: controller.signal });
      } finally {
        clearTimeout(timer);
      }
    };

    const promise = (async () => {
      try {
        // 1. まずローカルの Cache API を確認（2回目以降は完全0ms＆オフライン再生）
        if ('caches' in window) {
          try {
            const cache = await caches.open('vocab-audio-v1');
            const cachedResp = await cache.match(cacheKeyUrl);
            if (cachedResp) {
              const arrayBuf = await cachedResp.arrayBuffer();
              this.cacheRawArrayBuffer(key, arrayBuf);
              const activeCtx = this.initAudioEngine();
              if (!activeCtx) return null;
              const decoded = this.trimSilence(activeCtx, await activeCtx.decodeAudioData(arrayBuf.slice(0)));
              this.cacheDecodedBuffer(key, decoded);
              return decoded;
            }
          } catch (e) {}
        }

        let arrayBuf = null;

        // 2. 最優先: Cloudflare Worker 経由で本物の Microsoft 音声 (Aria / Nanami) をリアルタイム取得
        if (EDGE_TTS_WORKER_URL) {
          try {
            const workerUrl = `${EDGE_TTS_WORKER_URL}?lang=${langPrefix}&text=${encodeURIComponent(clean)}`;
            const audioResp = await fetchWithTimeout(workerUrl, 5000);
            if (audioResp.ok) {
              const buf = await audioResp.arrayBuffer();
              if (buf && buf.byteLength >= 200) {
                arrayBuf = buf;
              }
            }
          } catch (e) {}
        }

        // 3. フォールバック: Google TTS via allorigins
        if (!arrayBuf) {
          try {
            const gttsUrl = `https://translate.googleapis.com/translate_tts?ie=UTF-8&client=gtx&tl=${langPrefix}&q=${encodeURIComponent(clean)}`;
            const proxyUrl = `https://api.allorigins.win/raw?url=${encodeURIComponent(gttsUrl)}`;
            const audioResp = await fetchWithTimeout(proxyUrl, 3800);
            if (audioResp.ok) {
              const buf = await audioResp.arrayBuffer();
              if (buf && buf.byteLength >= 200) {
                arrayBuf = buf;
              }
            }
          } catch (e) {}
        }

        // 3. フォールバック: 日本語はVOICEVOX、英語単一語は辞書MP3を試行
        if (!arrayBuf) {
          let mp3Url = null;
          if (langPrefix === 'ja') {
            try {
              const apiUrl = `https://api.tts.quest/v3/voicevox/synthesis?text=${encodeURIComponent(clean)}&speaker=8`;
              const metaResp = await fetchWithTimeout(apiUrl, 2800);
              if (metaResp.ok) {
                const meta = await metaResp.json();
                mp3Url = (meta && meta.success) ? (meta.mp3StreamingUrl || meta.mp3DownloadUrl) : null;
              }
            } catch (e) {}
          } else if (langPrefix === 'en' && /^[a-zA-Z'-]+$/.test(clean)) {
            try {
              const dictUrl = `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(clean.toLowerCase())}`;
              const dictResp = await fetchWithTimeout(dictUrl, 2200);
              if (dictResp.ok) {
                const entries = await dictResp.json();
                if (Array.isArray(entries)) {
                  for (const ent of entries) {
                    for (const ph of (ent.phonetics || [])) {
                      if (ph && ph.audio && ph.audio.startsWith('http')) {
                        mp3Url = ph.audio;
                        break;
                      }
                    }
                    if (mp3Url) break;
                  }
                }
              }
            } catch (e) {}
          }

          if (mp3Url) {
            const audioResp = await fetchWithTimeout(mp3Url, 3200);
            if (audioResp.ok) {
              const buf = await audioResp.arrayBuffer();
              if (buf && buf.byteLength >= 200) {
                arrayBuf = buf;
              }
            }
          }
        }

        if (!arrayBuf) return null;

        if ('caches' in window) {
          try {
            const cache = await caches.open('vocab-audio-v1');
            await cache.put(cacheKeyUrl, new Response(arrayBuf.slice(0), { headers: { 'Content-Type': 'audio/mpeg' } }));
          } catch (e) {}
        }

        this.cacheRawArrayBuffer(key, arrayBuf);
        const activeCtx = this.initAudioEngine();
        if (!activeCtx) return null;
        const decoded = this.trimSilence(activeCtx, await activeCtx.decodeAudioData(arrayBuf.slice(0)));
        this.cacheDecodedBuffer(key, decoded);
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
   * 動的TTS音声の先頭・末尾の余分な無音をカットしてテンポを揃える
   */
  trimSilence(ctx, buffer, threshold = 0.008) {
    if (!ctx || !buffer || buffer.length < 256) return buffer;
    try {
      const channels = buffer.numberOfChannels;
      const len = buffer.length;
      const sr = buffer.sampleRate;
      let start = len;
      let end = 0;

      for (let c = 0; c < channels; c++) {
        const data = buffer.getChannelData(c);
        for (let i = 0; i < len; i++) {
          if (Math.abs(data[i]) >= threshold) {
            if (i < start) start = i;
            break;
          }
        }
        for (let i = len - 1; i >= 0; i--) {
          if (Math.abs(data[i]) >= threshold) {
            if (i > end) end = i;
            break;
          }
        }
      }

      if (start >= end) return buffer;
      const padStart = Math.floor(sr * 0.015);
      const padEnd = Math.floor(sr * 0.03);
      const cutStart = Math.max(0, start - padStart);
      const cutEnd = Math.min(len, end + padEnd);
      const newLen = cutEnd - cutStart;
      if (newLen <= 256 || newLen >= len - Math.floor(sr * 0.03)) return buffer;

      const trimmed = ctx.createBuffer(channels, newLen, sr);
      for (let c = 0; c < channels; c++) {
        trimmed.copyToChannel(buffer.getChannelData(c).subarray(cutStart, cutEnd), c);
      }
      return trimmed;
    } catch (e) {
      return buffer;
    }
  }

  prefetchDynamicText(langPrefix, text) {
    if (!text || !text.trim()) return;
    if (langPrefix === 'en' && !this.soundEn) return;
    if (langPrefix === 'ja' && !this.soundJa) return;
    this.loadDynamicAudioBuffer(langPrefix, text);
  }

  prefetchWord(wordId) {
    if (!wordId) return;
    if (this.soundEn && this.hasPrebakedAudio('en', wordId)) this.loadAudioBuffer('en', wordId);
    if (this.soundJa && this.hasPrebakedAudio('ja', wordId)) this.loadAudioBuffer('ja', wordId);
  }

  async playDecodedBuffer(buffer, langPrefix, reqId, fireComplete, isDynamic = false) {
    if (!buffer || !this.audioCtx || !this.preGainNode) return false;
    try {
      if (this.audioCtx.state === 'suspended') {
        await this.audioCtx.resume();
      }
      if (reqId !== this.playRequestId) return true;

      this.applyBoostParams(langPrefix);

      const source = this.audioCtx.createBufferSource();
      source.buffer = buffer;
      // Microsoft Edge TTS Worker により元の1,643語と同一音声・同一速度になったため等倍再生
      source.playbackRate.value = Math.min(2.0, this.playbackRate);
      source.connect(this.preGainNode);
      source.onended = () => {
        if (this.currentSource === source) {
          this.currentSource = null;
        }
        fireComplete();
      };
      this.currentSource = source;
      source.start(0);
      return true;
    } catch (e) {
      return false;
    }
  }

  async playBoostedAudio(langPrefix, wordId, fallbackText, fallbackLang, onComplete = null) {
    const reqId = ++this.playRequestId;
    this.unlock();
    this.stopCurrentAudio();

    if (this.needsAudioReset) {
      await this.resetAudioEngine();
      if (reqId !== this.playRequestId) return;
    }

    const fireComplete = () => {
      if (onComplete && reqId === this.playRequestId) {
        const cb = onComplete;
        onComplete = null;
        cb();
      }
    };

    // 1. 事前生成MP3 (ビルトイン 1〜1643 または GitHub Actions 自動生成済みカスタム音声)
    if (this.hasPrebakedAudio(langPrefix, wordId)) {
      const buffer = await this.loadAudioBuffer(langPrefix, wordId);
      if (reqId !== this.playRequestId) return;
      if (await this.playDecodedBuffer(buffer, langPrefix, reqId, fireComplete, false)) {
        return;
      }
    } else if (fallbackText) {
      // 2. 編集した読み方やカスタム単語: 動的MP3取得 → Web Audio API 大音量ブースト＋テンポ補正再生
      const dynBuffer = await this.loadDynamicAudioBuffer(langPrefix, fallbackText);
      if (reqId !== this.playRequestId) return;
      if (await this.playDecodedBuffer(dynBuffer, langPrefix, reqId, fireComplete, true)) {
        return;
      }
    }

    if (reqId !== this.playRequestId) return;
    this.needsAudioReset = true;
    this.speakFallbackTTS(fallbackText, fallbackLang, reqId, fireComplete);
  }

  speakEnglish(text, force = false, wordId = null, onComplete = null) {
    if (!force && !this.soundEn) {
      if (onComplete) onComplete();
      return;
    }
    this.playBoostedAudio('en', wordId, text, 'en-US', onComplete);
  }

  speakJapanese(text, force = false, wordId = null, onComplete = null) {
    if (!force && !this.soundJa) {
      if (onComplete) onComplete();
      return;
    }
    let cleanText = text || '';
    cleanText = cleanText.replace(/[\[［【\(（](?:名|動|形|副|前|接|他|自|間|代|他動詞|自動詞|名詞|動詞|形容詞|副詞|前置詞|接続詞)[\]］】\)）]\s*/g, '');
    cleanText = cleanText.replace(/[／/]/g, '、').replace(/[;；]/g, '、');
    this.playBoostedAudio('ja', wordId, cleanText, 'ja-JP', onComplete);
  }

  /**
   * 1周・テスト完了時の軽い効果音（派手すぎないシンプルな2音チャイム）
   */
  playCompleteChime() {
    if (this.isMuted) return;
    const ctx = this.initAudioEngine();
    if (!ctx) return;

    try {
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }

      const now = ctx.currentTime;
      // 音楽併用時でも聞き取れるよう控えめにブースト連動（耳を痛めない上限に抑える）
      const peakGain = Math.min(0.45, Math.max(0.16, 0.14 + this.masterBoost * 0.045));
      const dest = this.compressorNode || ctx.destination;

      const playTone = (freq, startOffset, duration) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + startOffset);

        gain.gain.setValueAtTime(0.0001, now + startOffset);
        gain.gain.linearRampToValueAtTime(peakGain, now + startOffset + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);

        osc.connect(gain);
        gain.connect(dest);
        osc.start(now + startOffset);
        osc.stop(now + startOffset + duration + 0.02);
      };

      // さりげない「ポロン」の2音（D5 -> A5）
      playTone(587.33, 0, 0.14);
      playTone(880.0, 0.09, 0.2);
    } catch (e) {}
  }

  speakFallbackTTS(text, lang = 'en-US', reqId = this.playRequestId, onComplete = null) {
    if (!this.synth || !text) {
      if (onComplete) onComplete();
      return;
    }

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
      utter.rate = Math.min(2.0, Math.max(0.5, this.jaRate * this.playbackRate));
      utter.pitch = 1.0;
      utter.volume = Math.min(1.0, this.masterBoost * this.jaBalance);
    } else {
      utter.lang = 'en-US';
      if (this.enVoice) utter.voice = this.enVoice;
      utter.rate = Math.min(2.0, Math.max(0.5, this.rate * this.playbackRate));
      utter.pitch = 1.0;
      utter.volume = Math.min(1.0, this.masterBoost * this.enBalance);
    }

    const done = () => {
      if (this.fallbackSafetyTimer) {
        clearTimeout(this.fallbackSafetyTimer);
        this.fallbackSafetyTimer = null;
      }
      if (this.currentUtterance === utter) this.currentUtterance = null;
      if (onComplete && reqId === this.playRequestId) {
        const cb = onComplete;
        onComplete = null;
        cb();
      }
    };

    // 一部モバイルブラウザで onend が発火しない場合のセーフティタイマー
    const maxWaitMs = Math.min(6000, Math.max(2200, text.length * 260));
    this.fallbackSafetyTimer = setTimeout(done, maxWaitMs);

    this.currentUtterance = utter;
    utter.onend = done;
    utter.onerror = done;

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
