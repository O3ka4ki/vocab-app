import { db } from './db.js';
import { engine, AppMode, RETENTION_CONFIG, SPEED_CONFIG } from './engine.js';
import { SwipeController } from './swipe.js';
import { speechService } from './speech.js';
import { parseCSV, cleanMeaningTag } from './importer.js';

const DATA_VERSION = 22;
const MERGED_PACK_VERSION = 2; // 1: 金の熟語 351語, 2: TOEIC単語世界一(1〜4) 108語 非破壊追加パック
const AUDIO_SYNC_VERSION = 2;  // 1: 編集7語, 2: 金の熟語OCR誤字36語の表記＆Microsoft音声MP3反映
const BUILTIN_WORD_MAX_ID = 1643;

function escapeHTML(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

class VocabSwipeApp {
  constructor() {
    this.allWords = [];
    this.deck = null;
    this.queue = [];
    this.currentIndex = 0;
    this.isRevealed = false;
    this.currentMode = null;
    this.currentRoundResults = {};
    this.dayStudyRoundFailed = [];
    this.timerInterval = null;
    this.history = [];
    this.isPocketMode = false;
    this.wakeLock = null;
    this.hasBackGuard = false;
    this.unlockHoldTimer = null;
    this.vibrationEnabled = localStorage.getItem('vocab_vibration_enabled') !== 'false';
    this.speedPhaseTimer = null;
    this.isSpeedPaused = false;
    this.speedPhase = 'idle';
    this.speedToken = 0;
    this.morningBaseWordIds = [];
    this.dayStudyFailedPoolIds = null;

    window.app = this;
    this.initElements();
    this.bindEvents();
    this.setupBackGestureGuard();
  }

  initElements() {
    // Views & Tabs
    this.tabBtnStudy = document.getElementById('tab-btn-study');
    this.tabBtnProgress = document.getElementById('tab-btn-progress');
    this.viewStudy = document.getElementById('view-study');
    this.viewProgress = document.getElementById('view-progress');
    this.studyProgressContainer = document.getElementById('study-progress-container');

    // Dashboard Elements
    this.dashPercentage = document.getElementById('dash-percentage');
    this.dashProgressFill = document.getElementById('dash-progress-fill');
    this.dashInstantCount = document.getElementById('dash-instant-count');
    this.dashMasteredCount = document.getElementById('dash-mastered-count');
    this.dashTotalCount = document.getElementById('dash-total-count');
    this.statCountInstant = document.getElementById('stat-count-instant');
    this.statCountMastered = document.getElementById('stat-count-mastered');
    this.statCountLearning = document.getElementById('stat-count-learning');
    this.statCountUnseen = document.getElementById('stat-count-unseen');
    this.dashCarryoverCount = document.getElementById('dash-carryover-count');
    this.btnStartSpeedTest = document.getElementById('btn-start-speed-test');
    this.btnStartConfirmTest = document.getElementById('btn-start-confirm-test');
    this.retention3dSummary = document.getElementById('retention-3d-summary');
    this.retention7dSummary = document.getElementById('retention-7d-summary');
    this.btnStartRetention3d = document.getElementById('btn-start-retention-3d');
    this.btnStartRetention7d = document.getElementById('btn-start-retention-7d');
    this.btnExportBackup = document.getElementById('btn-export-backup');
    this.btnImportBackup = document.getElementById('btn-import-backup');
    this.inputImportBackup = document.getElementById('input-import-backup');
    this.ghTokenStatus = document.getElementById('gh-token-status');
    this.inputGhToken = document.getElementById('input-gh-token');
    this.btnSaveGhToken = document.getElementById('btn-save-gh-token');
    this.btnClearGhToken = document.getElementById('btn-clear-gh-token');
    this.btnCloudSyncAll = document.getElementById('btn-cloud-sync-all');

    // Add Custom Word Modal Elements
    this.btnAddWord = document.getElementById('btn-add-word');
    this.addWordModal = document.getElementById('add-word-modal');
    this.addWordModalCloseBtn = document.getElementById('add-word-modal-close-btn');
    this.addWordForm = document.getElementById('add-word-form');
    this.inputNewWord = document.getElementById('input-new-word');
    this.inputNewMeaning = document.getElementById('input-new-meaning');
    this.inputNewExample = document.getElementById('input-new-example');
    this.addWordFeedback = document.getElementById('add-word-feedback');
    this.recentCustomSection = document.getElementById('recent-custom-section');
    this.recentCustomCount = document.getElementById('recent-custom-count');
    this.recentCustomList = document.getElementById('recent-custom-list');

    // Header Streak Badge
    this.headerStreakText = document.getElementById('header-streak-text');

    // Stacked Progress Segments & Legends
    this.dashSegInstant = document.getElementById('dash-seg-instant');
    this.dashSegMastered = document.getElementById('dash-seg-mastered');
    this.dashSegLearned = document.getElementById('dash-seg-learned');
    this.dashSegLearning = document.getElementById('dash-seg-learning');
    this.dashLegendInstant = document.getElementById('dash-legend-instant');
    this.dashLegendMastered = document.getElementById('dash-legend-mastered');
    this.dashLegendLearned = document.getElementById('dash-legend-learned');
    this.dashLegendLearning = document.getElementById('dash-legend-learning');
    this.dashLegendUnseen = document.getElementById('dash-legend-unseen');
    this.statCountLearned = document.getElementById('stat-count-learned');
    this.btnStartScreening = document.getElementById('btn-start-screening');
    this.stampPass = document.querySelector('.stamp-pass');
    this.stampFail = document.querySelector('.stamp-fail');
    this.cardHint = document.querySelector('.card-bottom-hint');

    // Header Timer Badge & Individual Sound Toggles (EN / JA)
    this.btnSoundEn = document.getElementById('btn-sound-en');
    this.soundIconEn = document.getElementById('sound-icon-en');
    this.btnSoundJa = document.getElementById('btn-sound-ja');
    this.soundIconJa = document.getElementById('sound-icon-ja');
    this.btnSoundBoost = document.getElementById('btn-sound-boost');
    this.soundBoostLabel = document.getElementById('sound-boost-label');
    this.audioModal = document.getElementById('audio-modal');
    this.audioModalCloseBtn = document.getElementById('audio-modal-close-btn');
    this.audioMasterSlider = document.getElementById('audio-master-slider');
    this.audioMasterVal = document.getElementById('audio-master-val');
    this.audioRateSlider = document.getElementById('audio-rate-slider');
    this.audioRateVal = document.getElementById('audio-rate-val');
    this.audioEnSlider = document.getElementById('audio-en-slider');
    this.audioEnVal = document.getElementById('audio-en-val');
    this.audioJaSlider = document.getElementById('audio-ja-slider');
    this.audioJaVal = document.getElementById('audio-ja-val');
    this.btnAudioTestEn = document.getElementById('btn-audio-test-en');
    this.btnAudioTestJa = document.getElementById('btn-audio-test-ja');
    this.btnVibrateToggle = document.getElementById('btn-vibrate-toggle');
    this.vibrateStateVal = document.getElementById('vibrate-state-val');
    this.btnVibrateTest = document.getElementById('btn-vibrate-test');
    this.vibrateTestStatus = document.getElementById('vibrate-test-status');
    this.headerTimerBadge = document.getElementById('header-timer-badge');
    this.headerTimerText = document.getElementById('header-timer-text');

    // Card Elements
    this.card = document.getElementById('swipe-card');
    this.cardNum = document.getElementById('card-num');
    this.btnSpeedPause = document.getElementById('btn-speed-pause');
    this.speedBarWrap = document.getElementById('speed-bar-wrap');
    this.speedBarFill = document.getElementById('speed-bar-fill');
    this.speedPhaseLabel = document.getElementById('speed-phase-label');
    this.wordText = document.getElementById('word-text');
    this.phoneticText = document.getElementById('phonetic-text');
    this.meaningContainer = document.getElementById('meaning-container');
    this.meaningText = document.getElementById('meaning-text');
    this.exampleBox = document.getElementById('example-box');
    this.btnAudio = document.getElementById('btn-audio');
    this.zoneAudioIcon = document.getElementById('zone-audio-icon');

    this.progressBar = document.getElementById('progress-bar');
    this.modeBadge = document.getElementById('mode-badge');

    // Pocket Mode Elements
    this.btnPocketMode = document.getElementById('btn-pocket-mode');
    this.pocketUnlockBar = document.getElementById('pocket-unlock-bar');
    this.pocketUnlockFill = document.getElementById('pocket-unlock-fill');
    this.pocketUnlockText = document.getElementById('pocket-unlock-text');

    this.btnUndo = document.getElementById('btn-undo');
    this.deckCountBar = document.getElementById('deck-count-bar');
    this.btnCountM10 = document.getElementById('btn-count-m10');
    this.btnCountM5 = document.getElementById('btn-count-m5');
    this.btnCountReset = document.getElementById('btn-count-reset');
    this.btnCountP5 = document.getElementById('btn-count-p5');
    this.btnCountP10 = document.getElementById('btn-count-p10');
    this.deckCountCurrent = document.getElementById('deck-count-current');
    this.deckCountMeta = document.getElementById('deck-count-meta');
    this.btnEditCard = document.getElementById('btn-edit-card');
    this.editWordModal = document.getElementById('edit-word-modal');
    this.editWordModalCloseBtn = document.getElementById('edit-word-modal-close-btn');
    this.editWordForm = document.getElementById('edit-word-form');
    this.inputEditWord = document.getElementById('input-edit-word');
    this.inputEditReadEn = document.getElementById('input-edit-read-en');
    this.inputEditMeaning = document.getElementById('input-edit-meaning');
    this.inputEditReadJa = document.getElementById('input-edit-read-ja');
    this.inputEditPhonetic = document.getElementById('input-edit-phonetic');
    this.inputEditExample = document.getElementById('input-edit-example');
    this.btnEditPreviewEn = document.getElementById('btn-edit-preview-en');
    this.btnEditPreviewJa = document.getElementById('btn-edit-preview-ja');
    this.btnFail = document.getElementById('btn-fail');
    this.btnPass = document.getElementById('btn-pass');
    this.btnFlip = document.getElementById('btn-flip');

    // Complete Overlay Elements
    this.completeOverlay = document.getElementById('complete-overlay');
    this.completeIcon = document.getElementById('complete-icon');
    this.completeTitle = document.getElementById('complete-title');
    this.completeDesc = document.getElementById('complete-desc');
    this.wrongWordsSection = document.getElementById('wrong-words-section');
    this.wrongWordsCount = document.getElementById('wrong-words-count');
    this.wrongWordsList = document.getElementById('wrong-words-list');
    this.timerIndicator = document.getElementById('timer-indicator');
    this.timerCountdown = document.getElementById('timer-countdown');
    this.btnNextSession = document.getElementById('btn-next-session');
    this.btnResetFull = document.getElementById('btn-reset-full');

    // Swipe Controller (第5引数でスワイプ確定時の同期コンテキスト内でバイブを発火させる)
    this.swipe = new SwipeController(
      this.card,
      () => this.handleAnswer(false),
      () => this.handleAnswer(true),
      () => this.toggleMeaning(),
      (dir) => {
        if (dir === 'left') {
          this.vibrate(110);
        }
      }
    );
  }

  updateSoundUI() {
    const soundEn = speechService.soundEn;
    const soundJa = speechService.soundJa;

    if (this.btnSoundEn) {
      this.btnSoundEn.classList.toggle('off', !soundEn);
      this.btnSoundEn.title = soundEn ? '英語自動音声: ON (タップでOFF)' : '英語自動音声: OFF (タップでON)';
    }
    if (this.soundIconEn) {
      this.soundIconEn.textContent = '';
    }

    if (this.btnSoundJa) {
      this.btnSoundJa.classList.toggle('off', !soundJa);
      this.btnSoundJa.title = soundJa ? '日本語めくり音声: ON (タップでOFF)' : '日本語めくり音声: OFF (タップでON)';
    }
    if (this.soundIconJa) {
      this.soundIconJa.textContent = '';
    }

    if (this.btnAudio) {
      this.btnAudio.classList.toggle('muted', !soundEn);
      this.btnAudio.title = '英語の発音をもう一度聞く (タップで再生)';
    }
    if (this.zoneAudioIcon) {
      this.zoneAudioIcon.style.opacity = soundEn ? '1' : '0.45';
    }
    if (this.btnSoundBoost && this.soundBoostLabel) {
      const s = speechService.getAudioSettings();
      this.soundBoostLabel.textContent = `${s.masterPercent}%`;
      this.btnSoundBoost.classList.toggle('boost-max', s.masterPercent >= 600);
      this.btnSoundBoost.classList.toggle('boost-low', s.masterPercent <= 150);
      this.btnSoundBoost.title = `音量ブースト: ${s.masterPercent}% (タップでスライダー調整)`;

      if (this.audioMasterSlider) this.audioMasterSlider.value = String(s.masterPercent);
      if (this.audioMasterVal) this.audioMasterVal.textContent = `${s.masterPercent}%`;
      if (this.audioRateSlider) this.audioRateSlider.value = String(Math.round(s.playbackRate * 100));
      if (this.audioRateVal) this.audioRateVal.textContent = `${s.playbackRate.toFixed(2)}x`;
      if (this.audioEnSlider) this.audioEnSlider.value = String(s.enPercent);
      if (this.audioEnVal) this.audioEnVal.textContent = `${s.enPercent}%`;
      if (this.audioJaSlider) this.audioJaSlider.value = String(s.jaPercent);
      if (this.audioJaVal) this.audioJaVal.textContent = `${s.jaPercent}%`;

      document.querySelectorAll('.audio-preset-btn[data-boost]').forEach(btn => {
        btn.classList.toggle('active', Number(btn.dataset.boost) === s.masterPercent);
      });
      document.querySelectorAll('.audio-rate-preset-btn[data-rate]').forEach(btn => {
        btn.classList.toggle('active', Math.abs(Number(btn.dataset.rate) - s.playbackRate) < 0.01);
      });
    }

    if (this.vibrateStateVal) {
      this.vibrateStateVal.textContent = this.vibrationEnabled ? 'ON' : 'OFF';
      this.vibrateStateVal.style.color = this.vibrationEnabled ? '#34d399' : '#94a3b8';
    }
    if (this.btnVibrateToggle) {
      this.btnVibrateToggle.textContent = this.vibrationEnabled ? 'OFFにする' : 'ONにする';
    }
  }

  vibrate(pattern, force = false) {
    if (!force && !this.vibrationEnabled) return false;
    try {
      if (navigator && typeof navigator.vibrate === 'function') {
        return !!navigator.vibrate(pattern);
      }
    } catch (e) {}
    return false;
  }

  ensureBackGuard() {
    if (this.hasBackGuard) return;
    try {
      window.history.pushState({ vocabBackGuard: true }, '', window.location.href);
      this.hasBackGuard = true;
    } catch (e) {}
  }

  setupBackGestureGuard() {
    this.ensureBackGuard();

    // 初回操作後にも確実に履歴ガードを有効化（一部ブラウザのユーザー操作要件対策）
    const armOnInteraction = () => {
      this.ensureBackGuard();
      this.reassertFullscreenIfPocket();
    };
    window.addEventListener('pointerdown', armOnInteraction, { passive: true });

    // デバイスの「戻る」操作（左端スワイプ／Android戻るボタン）を前の単語に戻る＆誤離脱防止に割り当て
    window.addEventListener('popstate', () => {
      this.hasBackGuard = false;
      this.ensureBackGuard();

      // モーダルが開いていれば閉じる
      if (this.modeModal && this.modeModal.classList.contains('open')) {
        this.modeModal.classList.remove('open');
        return;
      }
      if (this.audioModal && this.audioModal.classList.contains('open')) {
        this.audioModal.classList.remove('open');
        return;
      }
      if (this.addWordModal && this.addWordModal.classList.contains('open')) {
        this.addWordModal.classList.remove('open');
        return;
      }

      // 全体進捗画面にいる場合は学習画面へ戻す（ポケットモード中は学習画面のまま）
      if (this.viewProgress && this.viewProgress.style.display === 'block') {
        this.switchView('study');
        return;
      }

      // 学習画面にいる場合は「前の単語に戻る」を実行
      if (this.currentIndex > 0) {
        this.handleUndo();
      }
    });

    // ポケットモード中の意図しないタブ閉じ・遷移を防止
    window.addEventListener('beforeunload', (e) => {
      if (this.isPocketMode) {
        e.preventDefault();
        e.returnValue = '';
      }
    });

    // 画面復帰時にポケットモードなら Wake Lock を再取得 / 非表示時は高速タイマー一時停止
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden' && this.currentMode === AppMode.SPEED_TEST) {
        this.pauseSpeedMode(true);
      } else if (document.visibilityState === 'visible' && this.isPocketMode) {
        this.requestWakeLock();
      }
    });
  }

  async requestWakeLock() {
    try {
      if ('wakeLock' in navigator && !this.wakeLock) {
        this.wakeLock = await navigator.wakeLock.request('screen');
        this.wakeLock.addEventListener('release', () => {
          this.wakeLock = null;
        });
      }
    } catch (e) {}
  }

  async releaseWakeLock() {
    try {
      if (this.wakeLock) {
        await this.wakeLock.release();
        this.wakeLock = null;
      }
    } catch (e) {}
  }

  async requestImmersiveFullscreen() {
    try {
      const el = document.documentElement;
      if (!document.fullscreenElement && el.requestFullscreen) {
        await el.requestFullscreen({ navigationUI: 'hide' });
      } else if (!document.webkitFullscreenElement && el.webkitRequestFullscreen) {
        el.webkitRequestFullscreen();
      }
    } catch (e) {}
  }

  reassertFullscreenIfPocket() {
    if (!this.isPocketMode) return;
    if (!document.fullscreenElement && !document.webkitFullscreenElement) {
      this.requestImmersiveFullscreen();
    }
    if (!this.wakeLock) {
      this.requestWakeLock();
    }
  }

  async enterPocketMode() {
    this.isPocketMode = true;
    this.switchView('study');
    document.body.classList.add('pocket-mode');
    this.updateUndoButtonState();
    this.ensureBackGuard();
    await this.requestImmersiveFullscreen();
    await this.requestWakeLock();
  }

  async exitPocketMode() {
    this.isPocketMode = false;
    document.body.classList.remove('pocket-mode');
    this.updateUndoButtonState();
    this.vibrate(80);
    await this.releaseWakeLock();
    try {
      if (document.fullscreenElement && document.exitFullscreen) {
        await document.exitFullscreen();
      } else if (document.webkitFullscreenElement && document.webkitExitFullscreen) {
        document.webkitExitFullscreen();
      }
    } catch (e) {}
  }

  async updateStreakUI() {
    const streak = (await db.getState('streak_count', 0)) || 0;
    if (this.headerStreakText) {
      this.headerStreakText.textContent = `${streak}日連続`;
    }
  }

  async recordStreakSuccess() {
    const today = engine.getLogicalDate();
    const lastDate = await db.getState('last_streak_date', null);
    let streak = (await db.getState('streak_count', 0)) || 0;

    if (lastDate !== today) {
      const yesterday = engine.getYesterdayLogicalDate();
      if (lastDate === yesterday) {
        streak += 1;
      } else {
        streak = 1;
      }
      await db.setState('streak_count', streak);
      await db.setState('last_streak_date', today);
      await this.updateStreakUI();
    }
    return streak;
  }

  async start() {
    await db.init();
    
    const savedVer = await db.getState('data_version', 1);
    if (savedVer < DATA_VERSION) {
      await db.clearAllWords();
      const logicalDate = engine.getLogicalDate();
      await db.setState(`deck_${logicalDate}`, null);
      await db.setState('carryover_ids', []);
      await db.setState('day_study_started_at', null);
      await db.setState('day_study_round_failed_ids', null);
      await db.setState('day_study_current_index', 0);
      await db.setState('day_study_round_results', {});
      await this.loadInitialSampleWords(); // 新しい単語リストのみを登録
      await db.setState('data_version', DATA_VERSION);
    } else {
      this.allWords = await db.getAllWords();
      if (this.allWords.length === 0) {
        await this.loadInitialSampleWords();
        await db.setState('data_version', DATA_VERSION);
        await db.setState('merged_pack_version', MERGED_PACK_VERSION);
      } else {
        // 既存の学習履歴を一切消さずに、追加パックだけを非破壊マージ
        const savedPackVer = await db.getState('merged_pack_version', 0);
        if (savedPackVer < MERGED_PACK_VERSION) {
          await this.mergeNewBuiltinWords();
          await db.setState('merged_pack_version', MERGED_PACK_VERSION);
        }

        // PC側でMicrosoft音声MP3へ焼き込み済みの編集単語を非破壊同期（学習履歴は一切維持）
        const savedAudioSyncVer = await db.getState('audio_sync_version', 0);
        if (savedAudioSyncVer < AUDIO_SYNC_VERSION) {
          await this.syncBakedAudioOverrides();
          await db.setState('audio_sync_version', AUDIO_SYNC_VERSION);
        }
      }
    }

    // クラウド自動生成されたMicrosoft音声MP3の最新バージョンを確認＆自動切替
    await speechService.loadCustomAudioVersions();
    await this.reconcileCloudMicrosoftAudio();
    this.updateGitHubTokenUI();

    // 初めに開く画面はどの時間帯でも常に「日中スキマ学習」
    this.currentMode = AppMode.DAY_STUDY;
    await this.setupDeck();
    this.updateDashboardStats();
    this.updateSoundUI();
    await this.updateStreakUI();
    this.startTimerLoop();
  }

  async setupDeck() {
    const logicalDate = engine.getLogicalDate();
    const wordMap = new Map(this.allWords.map(w => [w.id, w]));
    this.currentRoundResults = {};
    this.history = [];

    if (this.currentMode === AppMode.DAY_STUDY) {
      // ☀️ 日中スキマ学習 (学習中のみ・未着手は含まない・前回設定数を記憶)
      const existingDeck = await db.getState(`deck_${logicalDate}`, null);
      const carryovers = await db.getState('carryover_ids', []);
      const learningMax = this.allWords.filter(w => w && w.status === 'learning').length;
      const dayLimit = this.getPreferredLimitForMode(AppMode.DAY_STUDY, engine.DAILY_LIMIT, Math.max(1, learningMax));

      this.deck = engine.generateDailyDeck(this.allWords, carryovers, existingDeck, dayLimit);
      await db.setState(`deck_${logicalDate}`, this.deck);
      await db.setState('last_day_study_deck', this.deck); // 直近学習デッキとして確実に保存！
      await db.setState('last_logical_date', logicalDate);

      // 30分経過チェック
      const startedAt = await db.getState('day_study_started_at', null);
      if (startedAt && (Date.now() - startedAt >= 30 * 60 * 1000)) {
        await db.setState('day_study_started_at', null);
        await db.setState('day_study_round_failed_ids', null);
        await db.setState('day_study_current_index', 0);
        await db.setState('day_study_round_results', {});
      }

      // 途中保存された間違えた単語リストがあれば優先して再開（学習中のみ）
      this.dayStudyFailedPoolIds = null;
      const savedFailedIds = await db.getState('day_study_round_failed_ids', null);
      if (savedFailedIds && savedFailedIds.length > 0) {
        const validFailedIds = savedFailedIds.filter(id => {
          const w = wordMap.get(id);
          return w && w.status === 'learning';
        });
        if (validFailedIds.length > 0) {
          this.dayStudyFailedPoolIds = [...validFailedIds];
          this.queue = validFailedIds.map(id => wordMap.get(id)).filter(Boolean);
        } else {
          await db.setState('day_study_round_failed_ids', null);
          const validIds = (this.deck.wordIds || []).slice(0, dayLimit);
          this.queue = validIds.map(id => wordMap.get(id)).filter(Boolean);
        }
      } else {
        const validIds = (this.deck.wordIds || []).slice(0, dayLimit);
        this.queue = validIds.map(id => wordMap.get(id)).filter(Boolean);
      }

      // 途中の進行状況（インデックス＆解答）の復元
      this.currentIndex = await db.getState('day_study_current_index', 0);
      this.currentRoundResults = await db.getState('day_study_round_results', {});
      if (this.currentIndex >= this.queue.length) {
        this.currentIndex = 0;
      }
    } else if (this.currentMode === AppMode.MORNING_TEST) {
      // 🌅 翌朝の復習テスト: 前日の日中スキマ学習からのみ出題（抜き打ち・水増し無し）
      let morningDeck = await db.getState(`morning_deck_${logicalDate}`, null);
      const yesterdayDate = engine.getYesterdayLogicalDate();
      const yesterdayDeck = await db.getState(`deck_${yesterdayDate}`, null)
                         || await db.getState('last_day_study_deck', null)
                         || await db.getState(`deck_${logicalDate}`, null);

      const isNotUnseen = (id) => {
        const w = wordMap.get(id);
        return w && w.status && w.status !== 'unseen' && w.status !== 'new';
      };

      const rawSourceIds = (yesterdayDeck && yesterdayDeck.wordIds && yesterdayDeck.wordIds.length > 0)
        ? yesterdayDeck.wordIds
        : (morningDeck && morningDeck.wordIds ? morningDeck.wordIds : []);
      this.morningBaseWordIds = [...new Set(rawSourceIds.filter(isNotUnseen))];

      if (!morningDeck) {
        const morningLimit = this.morningBaseWordIds.length > 0
          ? this.getPreferredLimitForMode(AppMode.MORNING_TEST, this.morningBaseWordIds.length, this.morningBaseWordIds.length)
          : null;
        morningDeck = engine.generateMorningDeck(this.allWords, yesterdayDeck, null, morningLimit);
        await db.setState(`morning_deck_${logicalDate}`, morningDeck);
      } else {
        morningDeck.wordIds = (morningDeck.wordIds || []).filter(isNotUnseen);
      }

      this.deck = morningDeck;
      this.queue = (this.deck.wordIds || []).map(id => wordMap.get(id)).filter(Boolean);
      this.currentIndex = await db.getState('morning_test_current_index', 0);
      this.currentRoundResults = this.deck.morningResults || {};
      if (this.currentIndex >= this.queue.length) {
        this.currentIndex = 0;
      }
    } else if (this.currentMode === AppMode.RETENTION_3D || this.currentMode === AppMode.RETENTION_7D) {
      const stage = this.currentMode === AppMode.RETENTION_3D ? 0 : 1;
      const stats = engine.getRetentionStats(this.allWords);
      const maxReady = stage === 0 ? stats.stage0ReadyCount : stats.stage1ReadyCount;
      const limit = this.getPreferredLimitForMode(this.currentMode, RETENTION_CONFIG.TEST_LIMIT, Math.max(1, maxReady));
      this.deck = engine.generateRetentionTestDeck(this.allWords, stage, limit);
      this.queue = (this.deck.wordIds || []).map(id => wordMap.get(id)).filter(Boolean);
      this.currentIndex = 0;
    } else if (this.currentMode === AppMode.SPEED_TEST) {
      const maxMastered = this.allWords.filter(w => w.status === 'mastered').length;
      const limit = this.getPreferredLimitForMode(AppMode.SPEED_TEST, SPEED_CONFIG.TEST_LIMIT, Math.max(1, maxMastered));
      this.deck = engine.generateSpeedTestDeck(this.allWords, limit);
      this.queue = (this.deck.wordIds || []).map(id => wordMap.get(id)).filter(Boolean);
      this.currentIndex = 0;
      this.isSpeedPaused = false;
    } else {
      const maxConfirm = this.allWords.filter(w => w.status === 'mastered' || w.status === 'instant').length;
      const limit = this.getPreferredLimitForMode(AppMode.CONFIRMATION_TEST, 100, Math.max(1, maxConfirm));
      this.deck = engine.generateConfirmationTestDeck(this.allWords, limit);
      this.queue = (this.deck.wordIds || []).map(id => wordMap.get(id)).filter(Boolean);
      this.currentIndex = 0;
    }

    this.clearSpeedTimers();
    this.updateModeUI();
    this.showCurrentWord();
  }

  async startRetentionTest(stage = 0) {
    this.allWords = await db.getAllWords();
    const stats = engine.getRetentionStats(this.allWords);
    const is3d = stage === 0;
    const readyCount = is3d ? stats.stage0ReadyCount : stats.stage1ReadyCount;
    const totalCount = is3d ? stats.stage0Total : stats.stage1Total;
    const minRem = is3d ? stats.stage0MinRemaining : stats.stage1MinRemaining;
    const label = is3d ? '3日後' : '7日後';

    if (readyCount === 0) {
      if (totalCount > 0 && minRem !== null) {
        alert(`${label}定着テストの対象単語がまだ解禁されていません。\n（待機中: ${totalCount}語 / 最短あと${minRem}日で対象になります）`);
      } else {
        alert(`${label}定着テスト待ちの単語がまだありません。`);
      }
      return;
    }

    this.currentMode = is3d ? AppMode.RETENTION_3D : AppMode.RETENTION_7D;
    const limit = this.getPreferredLimitForMode(this.currentMode, RETENTION_CONFIG.TEST_LIMIT, readyCount);
    this.deck = engine.generateRetentionTestDeck(this.allWords, stage, limit);
    this.history = [];
    this.currentRoundResults = {};

    const wordMap = new Map(this.allWords.map(w => [w.id, w]));
    this.queue = this.deck.wordIds.map(id => wordMap.get(id)).filter(Boolean);

    this.switchView('study');
    this.updateModeUI();
    this.currentIndex = 0;
    this.showCurrentWord(true);
  }

  async startSpeedTest() {
    this.allWords = await db.getAllWords();
    const pool = this.allWords.filter(w => w.status === 'mastered');
    if (pool.length === 0) {
      alert('高速即答モードの対象となる【暗記済み】の単語がありません。');
      return;
    }
    this.clearSpeedTimers();
    this.isSpeedPaused = false;
    this.currentMode = AppMode.SPEED_TEST;
    const limit = this.getPreferredLimitForMode(AppMode.SPEED_TEST, SPEED_CONFIG.TEST_LIMIT, pool.length);
    this.deck = engine.generateSpeedTestDeck(this.allWords, limit);
    this.history = [];
    this.currentRoundResults = {};

    const wordMap = new Map(this.allWords.map(w => [w.id, w]));
    this.queue = this.deck.wordIds.map(id => wordMap.get(id)).filter(Boolean);

    this.switchView('study');
    this.updateModeUI();
    this.currentIndex = 0;
    this.showCurrentWord(true);
  }

  async startConfirmationTest() {
    this.allWords = await db.getAllWords();
    const pool = this.allWords.filter(w => w.status === 'mastered' || w.status === 'instant');
    if (pool.length === 0) {
      alert('まだ暗記済みの単語がありません。まずは日々の学習と3日後・7日後定着テストで単語を暗記済みにしましょう！');
      return;
    }
    this.clearSpeedTimers();
    const testCount = this.getPreferredLimitForMode(AppMode.CONFIRMATION_TEST, 100, pool.length);
    this.currentMode = AppMode.CONFIRMATION_TEST;
    this.deck = engine.generateConfirmationTestDeck(this.allWords, testCount);
    this.history = [];
    this.currentRoundResults = {};

    const wordMap = new Map(this.allWords.map(w => [w.id, w]));
    this.queue = this.deck.wordIds.map(id => wordMap.get(id)).filter(Boolean);

    this.switchView('study');
    this.updateModeUI();
    this.currentIndex = 0;
    this.showCurrentWord(true);
  }

  async startScreeningMode() {
    const pool = this.allWords.filter(w => !w.status || w.status === 'unseen' || w.status === 'new');
    if (pool.length === 0) {
      alert('すべての単語のスクリーニングが完了しています！\n（未着手の単語はありません）');
      return;
    }

    this.currentMode = AppMode.SCREENING;
    const limit = this.getPreferredLimitForMode(AppMode.SCREENING, pool.length, pool.length);
    const sliced = pool.slice(0, limit);
    this.deck = {
      date: engine.getLogicalDate(),
      mode: AppMode.SCREENING,
      wordIds: sliced.map(w => w.id),
      results: {}
    };
    this.history = [];
    this.queue = sliced;
    this.currentIndex = 0;
    this.currentRoundResults = {};

    this.switchView('study');
    this.updateModeUI();
    this.showCurrentWord(true);
  }

  /**
   * モード別の前回問題数を localStorage に保存・取得
   */
  getSavedModeCount(mode) {
    if (!mode) return null;
    try {
      const raw = localStorage.getItem('vocab_mode_count_prefs');
      if (!raw) return null;
      const prefs = JSON.parse(raw);
      const val = Number(prefs && prefs[mode]);
      return Number.isFinite(val) && val >= 1 ? Math.round(val) : null;
    } catch (e) {
      return null;
    }
  }

  setSavedModeCount(mode, count) {
    if (!mode) return;
    try {
      const raw = localStorage.getItem('vocab_mode_count_prefs');
      const prefs = raw ? JSON.parse(raw) : {};
      if (count === null || count === undefined) {
        delete prefs[mode];
      } else {
        prefs[mode] = Math.max(1, Math.round(Number(count)));
      }
      localStorage.setItem('vocab_mode_count_prefs', JSON.stringify(prefs));
    } catch (e) {}
  }

  getPreferredLimitForMode(mode, defaultLimit, maxAvailable) {
    const safeMax = Math.max(1, Number(maxAvailable) || 1);
    const saved = this.getSavedModeCount(mode);
    if (saved !== null) {
      return Math.max(1, Math.min(safeMax, saved));
    }
    return Math.max(1, Math.min(safeMax, Number(defaultLimit) || safeMax));
  }

  getSpeakTextEn(item) {
    if (!item) return '';
    return (item.readEn && item.readEn.trim()) ? item.readEn.trim() : (item.word || '');
  }

  getSpeakTextJa(item) {
    if (!item) return '';
    return (item.readJa && item.readJa.trim()) ? item.readJa.trim() : (item.meaning || '');
  }

  getAudioId(item, lang = 'en') {
    if (!item) return null;
    if (lang === 'en' && (item.useEditedTtsEn || (item.readEn && item.readEn.trim()))) return null;
    if (lang === 'ja' && (item.useEditedTtsJa || (item.readJa && item.readJa.trim()))) return null;
    return item.id || null;
  }

  /**
   * 現在のモードにおける「標準問題数」と「最大出題可能数」を取得
   */
  getCurrentModeCountInfo() {
    const words = this.allWords || [];
    if (this.currentMode === AppMode.DAY_STUDY) {
      if (this.dayStudyFailedPoolIds && this.dayStudyFailedPoolIds.length > 0) {
        const max = this.dayStudyFailedPoolIds.length;
        return { defaultCount: max, maxAvailable: max };
      }
      const eligible = words.filter(w => w && w.status === 'learning');
      const max = eligible.length;
      return { defaultCount: Math.min(engine.DAILY_LIMIT, max), maxAvailable: max };
    }
    if (this.currentMode === AppMode.MORNING_TEST) {
      const baseLen = (this.morningBaseWordIds && this.morningBaseWordIds.length > 0)
        ? this.morningBaseWordIds.length
        : (this.queue ? this.queue.length : 0);
      return { defaultCount: Math.min(engine.DAILY_LIMIT, baseLen), maxAvailable: baseLen };
    }
    if (this.currentMode === AppMode.RETENTION_3D) {
      const stats = engine.getRetentionStats(words);
      const max = stats.stage0ReadyCount;
      return { defaultCount: Math.min(RETENTION_CONFIG.TEST_LIMIT, max), maxAvailable: max };
    }
    if (this.currentMode === AppMode.RETENTION_7D) {
      const stats = engine.getRetentionStats(words);
      const max = stats.stage1ReadyCount;
      return { defaultCount: Math.min(RETENTION_CONFIG.TEST_LIMIT, max), maxAvailable: max };
    }
    if (this.currentMode === AppMode.SPEED_TEST) {
      const max = words.filter(w => w.status === 'mastered').length;
      return { defaultCount: Math.min(SPEED_CONFIG.TEST_LIMIT, max), maxAvailable: max };
    }
    if (this.currentMode === AppMode.CONFIRMATION_TEST) {
      const max = words.filter(w => w.status === 'mastered' || w.status === 'instant').length;
      return { defaultCount: Math.min(100, max), maxAvailable: max };
    }
    if (this.currentMode === AppMode.SCREENING) {
      const max = words.filter(w => !w.status || w.status === 'unseen' || w.status === 'new').length;
      return { defaultCount: max, maxAvailable: max };
    }
    const qLen = this.queue ? this.queue.length : 0;
    return { defaultCount: qLen, maxAvailable: qLen };
  }

  updateUndoButtonState() {
    const qLen = this.queue ? this.queue.length : 0;
    const info = this.getCurrentModeCountInfo();
    const canShowCountBar = !this.isPocketMode
      && qLen > 0
      && this.currentIndex === 0
      && this.history.length === 0
      && info.maxAvailable > 0;

    if (this.deckCountBar && this.btnUndo) {
      if (canShowCountBar) {
        this.btnUndo.style.display = 'none';
        this.deckCountBar.style.display = 'flex';
        if (this.deckCountCurrent) this.deckCountCurrent.textContent = String(qLen);
        if (this.deckCountMeta) {
          this.deckCountMeta.textContent = `標準${info.defaultCount} / 最大${info.maxAvailable}`;
        }
        if (this.btnCountReset) {
          this.btnCountReset.classList.toggle('is-custom', qLen !== info.defaultCount);
        }
        if (this.btnCountM10) this.btnCountM10.disabled = qLen <= 1;
        if (this.btnCountM5) this.btnCountM5.disabled = qLen <= 1;
        if (this.btnCountP5) this.btnCountP5.disabled = qLen >= info.maxAvailable;
        if (this.btnCountP10) this.btnCountP10.disabled = qLen >= info.maxAvailable;
        return;
      }

      this.deckCountBar.style.display = 'none';
      this.btnUndo.style.display = 'flex';
    }

    if (this.btnUndo) {
      this.btnUndo.disabled = this.currentIndex <= 0;
    }
  }

  /**
   * 長押し中の問題数プレビュー表示を即座に更新（音声連打を防止）
   */
  renderCountAdjustPreview(previewCount) {
    const info = this.getCurrentModeCountInfo();
    const clamped = Math.max(1, Math.min(info.maxAvailable, Math.round(previewCount)));
    if (this.deckCountCurrent) this.deckCountCurrent.textContent = String(clamped);
    if (this.cardNum) this.cardNum.textContent = `1 / ${clamped}`;
    if (this.btnCountReset) {
      this.btnCountReset.classList.toggle('is-custom', clamped !== info.defaultCount);
    }
    if (this.btnCountM10) this.btnCountM10.disabled = clamped <= 1;
    if (this.btnCountM5) this.btnCountM5.disabled = clamped <= 1;
    if (this.btnCountP5) this.btnCountP5.disabled = clamped >= info.maxAvailable;
    if (this.btnCountP10) this.btnCountP10.disabled = clamped >= info.maxAvailable;
    return clamped;
  }

  /**
   * 1枚目のカード上部から全モード共通で問題数を動的に変更する
   */
  async adjustSessionQuestionCount(targetCount, isResetToDefault = false) {
    if (this.currentIndex !== 0 || this.history.length > 0) return;
    const info = this.getCurrentModeCountInfo();
    if (info.maxAvailable <= 0) return;

    const clamped = Math.max(1, Math.min(info.maxAvailable, Math.round(targetCount)));
    if (isResetToDefault) {
      this.setSavedModeCount(this.currentMode, null);
    } else {
      this.setSavedModeCount(this.currentMode, clamped);
    }
    if (this.queue && clamped === this.queue.length) {
      this.updateUndoButtonState();
      return;
    }

    this.clearSpeedTimers();
    const logicalDate = engine.getLogicalDate();
    const wordMap = new Map(this.allWords.map(w => [w.id, w]));

    if (this.currentMode === AppMode.DAY_STUDY) {
      if (this.dayStudyFailedPoolIds && this.dayStudyFailedPoolIds.length > 0) {
        const slicedIds = this.dayStudyFailedPoolIds.slice(0, clamped);
        this.queue = slicedIds.map(id => wordMap.get(id)).filter(Boolean);
      } else {
        const carryovers = await db.getState('carryover_ids', []);
        this.deck = engine.generateDailyDeck(this.allWords, carryovers, null, clamped);
        await db.setState(`deck_${logicalDate}`, this.deck);
        await db.setState('last_day_study_deck', this.deck);
        this.queue = (this.deck.wordIds || []).map(id => wordMap.get(id)).filter(Boolean);
      }
      await db.setState('day_study_current_index', 0);
      await db.setState('day_study_round_results', {});
    } else if (this.currentMode === AppMode.MORNING_TEST) {
      const baseIds = [...(this.morningBaseWordIds || [])];
      engine.shuffle(baseIds);
      const selectedIds = baseIds.slice(0, clamped);
      this.deck = {
        date: logicalDate,
        mode: AppMode.MORNING_TEST,
        wordIds: selectedIds,
        reviewWordIds: [],
        morningResults: {}
      };
      await db.setState(`morning_deck_${logicalDate}`, this.deck);
      await db.setState('morning_test_current_index', 0);
      this.queue = selectedIds.map(id => wordMap.get(id)).filter(Boolean);
    } else if (this.currentMode === AppMode.RETENTION_3D) {
      this.deck = engine.generateRetentionTestDeck(this.allWords, 0, clamped);
      this.queue = (this.deck.wordIds || []).map(id => wordMap.get(id)).filter(Boolean);
    } else if (this.currentMode === AppMode.RETENTION_7D) {
      this.deck = engine.generateRetentionTestDeck(this.allWords, 1, clamped);
      this.queue = (this.deck.wordIds || []).map(id => wordMap.get(id)).filter(Boolean);
    } else if (this.currentMode === AppMode.SPEED_TEST) {
      this.isSpeedPaused = false;
      this.deck = engine.generateSpeedTestDeck(this.allWords, clamped);
      this.queue = (this.deck.wordIds || []).map(id => wordMap.get(id)).filter(Boolean);
    } else if (this.currentMode === AppMode.CONFIRMATION_TEST) {
      this.deck = engine.generateConfirmationTestDeck(this.allWords, clamped);
      this.queue = (this.deck.wordIds || []).map(id => wordMap.get(id)).filter(Boolean);
    } else if (this.currentMode === AppMode.SCREENING) {
      const pool = this.allWords.filter(w => !w.status || w.status === 'unseen' || w.status === 'new');
      const sliced = pool.slice(0, clamped);
      this.deck = {
        date: logicalDate,
        mode: AppMode.SCREENING,
        wordIds: sliced.map(w => w.id),
        results: {}
      };
      this.queue = sliced;
    }

    this.currentIndex = 0;
    this.history = [];
    this.currentRoundResults = {};
    this.updateModeUI();
    this.showCurrentWord(true);
  }

  updateModeUI() {
    const count = this.queue ? this.queue.length : 0;
    const labels = {
      [AppMode.DAY_STUDY]: `日中(${count})`,
      [AppMode.MORNING_TEST]: `朝(${count})`,
      [AppMode.RETENTION_3D]: `3日(${count})`,
      [AppMode.RETENTION_7D]: `7日(${count})`,
      [AppMode.SPEED_TEST]: `高速(${count})`,
      [AppMode.CONFIRMATION_TEST]: `確認(${count})`,
      [AppMode.SCREENING]: '仕分け'
    };
    this.modeBadge.textContent = (labels[this.currentMode] || '学習') + ' ▾';

    const isSpeed = this.currentMode === AppMode.SPEED_TEST;
    if (this.btnSpeedPause) {
      this.btnSpeedPause.style.display = isSpeed ? 'inline-flex' : 'none';
      this.updateSpeedPauseButtonUI();
    }
    if (this.speedBarWrap) {
      this.speedBarWrap.style.display = isSpeed ? 'flex' : 'none';
    }

    if (this.currentMode === AppMode.SCREENING) {
      if (this.stampPass) this.stampPass.textContent = '◯ 知ってる (習得済みへ)';
      if (this.stampFail) this.stampFail.textContent = '✕ 知らない (学習デッキへ)';
      if (this.cardHint) this.cardHint.textContent = 'タップで意味表示 ｜ 左: 知らない ｜ 右: 知ってる';
    } else if (isSpeed) {
      if (this.stampPass) this.stampPass.textContent = '◯ 即答 (昇格)';
      if (this.stampFail) this.stampFail.textContent = '✕ 忘れた (学習中へ)';
      if (this.cardHint) this.cardHint.textContent = '0.5秒自動めくり ｜ 右: 即答 ｜ 左: やり直し ｜ 放置: 維持';
    } else {
      if (this.stampPass) this.stampPass.textContent = '◯ 分かる';
      if (this.stampFail) this.stampFail.textContent = '✕ 分からない';
      if (this.cardHint) this.cardHint.textContent = 'タップで意味表示 ｜ 左: 分からない ｜ 右: 分かる';
    }

    this.updateTimerDisplay();
  }

  clearSpeedTimers() {
    this.speedToken++;
    if (this.speedPhaseTimer) {
      clearTimeout(this.speedPhaseTimer);
      this.speedPhaseTimer = null;
    }
    this.speedPhase = 'idle';
  }

  updateSpeedPauseButtonUI() {
    if (!this.btnSpeedPause) return;
    this.btnSpeedPause.classList.toggle('paused', this.isSpeedPaused);
    this.btnSpeedPause.textContent = this.isSpeedPaused ? '再開' : '一時停止';
  }

  pauseSpeedMode(silent = false) {
    if (this.currentMode !== AppMode.SPEED_TEST) return;
    this.isSpeedPaused = true;
    this.clearSpeedTimers();
    this.updateSpeedPauseButtonUI();
    if (this.speedBarFill) {
      this.speedBarFill.style.transition = 'none';
    }
    if (this.speedPhaseLabel && !silent) {
      this.speedPhaseLabel.textContent = '一時停止中（再開 またはスワイプ）';
    }
  }

  toggleSpeedPause() {
    if (this.currentMode !== AppMode.SPEED_TEST) return;
    if (this.isSpeedPaused) {
      this.isSpeedPaused = false;
      this.updateSpeedPauseButtonUI();
      if (this.isRevealed) {
        this.startSpeedJudgeCountdown();
      } else {
        this.startSpeedThinkCountdown();
      }
    } else {
      this.pauseSpeedMode(false);
    }
  }

  setSpeedBarFull(isJudgePhase) {
    if (!this.speedBarFill) return;
    this.speedBarFill.classList.toggle('phase-judge', isJudgePhase);
    this.speedBarFill.style.transition = 'none';
    this.speedBarFill.style.transform = 'scaleX(1)';
  }

  animateSpeedBar(durationMs, isJudgePhase) {
    if (!this.speedBarFill) return;
    this.speedBarFill.classList.toggle('phase-judge', isJudgePhase);
    this.speedBarFill.style.transition = 'none';
    this.speedBarFill.style.transform = 'scaleX(1)';
    void this.speedBarFill.offsetWidth;
    this.speedBarFill.style.transition = `transform ${durationMs}ms linear`;
    this.speedBarFill.style.transform = 'scaleX(0)';
  }

  /**
   * 💎 高速即答モード: 英語再生 ➔ 読み終わり後に 1.5秒カウントダウン ➔ 自動めくり
   */
  startSpeedCardCycle(item) {
    this.clearSpeedTimers();
    if (this.currentMode !== AppMode.SPEED_TEST || this.isSpeedPaused) return;
    if (this.viewStudy && this.viewStudy.style.display === 'none') return;
    if (!item || this.currentIndex >= this.queue.length) return;

    const token = this.speedToken;
    this.speedPhase = 'think';
    this.setSpeedBarFull(false);
    if (this.speedPhaseLabel) {
      this.speedPhaseLabel.textContent = '英語再生中...（分かれば即右スワイプ）';
    }

    speechService.speakEnglish(this.getSpeakTextEn(item), false, this.getAudioId(item, 'en'), () => {
      if (token !== this.speedToken || this.currentMode !== AppMode.SPEED_TEST || this.isSpeedPaused) return;
      this.startSpeedThinkCountdown();
    });
  }

  startSpeedThinkCountdown() {
    this.clearSpeedTimers();
    if (this.currentMode !== AppMode.SPEED_TEST || this.isSpeedPaused) return;
    if (this.currentIndex >= this.queue.length || this.queue.length === 0) return;

    const token = this.speedToken;
    this.speedPhase = 'think';
    if (this.speedPhaseLabel) {
      this.speedPhaseLabel.textContent = '0.5秒で自動めくり（分かれば即右スワイプ）';
    }
    this.animateSpeedBar(SPEED_CONFIG.THINK_MS, false);

    this.speedPhaseTimer = setTimeout(() => {
      this.speedPhaseTimer = null;
      if (token !== this.speedToken || this.currentMode !== AppMode.SPEED_TEST || this.isSpeedPaused) return;
      if (this.currentIndex >= this.queue.length) return;

      // 0.5秒経過で自動めくり ➔ 日本語再生 ➔ 読み終わり後に 0.7秒判定猶予へ
      this.revealAndStartSpeedJudge();
    }, SPEED_CONFIG.THINK_MS);
  }

  revealAndStartSpeedJudge() {
    this.clearSpeedTimers();
    if (this.currentMode !== AppMode.SPEED_TEST || this.isSpeedPaused) return;
    if (this.currentIndex >= this.queue.length || this.queue.length === 0) return;

    const token = this.speedToken;
    const item = this.queue[this.currentIndex];
    this.isRevealed = true;
    this.meaningContainer.style.display = 'flex';
    this.speedPhase = 'judge';
    this.setSpeedBarFull(true);
    if (this.speedPhaseLabel) {
      this.speedPhaseLabel.textContent = '日本語再生中...（スワイプで判定）';
    }

    if (item && (item.readJa || item.meaning)) {
      speechService.speakJapanese(this.getSpeakTextJa(item), false, this.getAudioId(item, 'ja'), () => {
        if (token !== this.speedToken || this.currentMode !== AppMode.SPEED_TEST || this.isSpeedPaused) return;
        this.startSpeedJudgeCountdown();
      });
    } else {
      this.startSpeedJudgeCountdown();
    }
  }

  startSpeedJudgeCountdown() {
    this.clearSpeedTimers();
    if (this.currentMode !== AppMode.SPEED_TEST || this.isSpeedPaused) return;
    if (this.currentIndex >= this.queue.length || this.queue.length === 0) return;

    const token = this.speedToken;
    this.speedPhase = 'judge';
    if (this.speedPhaseLabel) {
      this.speedPhaseLabel.textContent = '0.7秒以内にスワイプ（放置→暗記済み維持）';
    }
    this.animateSpeedBar(SPEED_CONFIG.JUDGE_MS, true);

    this.speedPhaseTimer = setTimeout(() => {
      this.speedPhaseTimer = null;
      if (token !== this.speedToken || this.currentMode !== AppMode.SPEED_TEST || this.isSpeedPaused) return;
      this.handleSpeedTimeout();
    }, SPEED_CONFIG.JUDGE_MS);
  }

  async handleSpeedTimeout() {
    if (this.currentMode !== AppMode.SPEED_TEST) return;
    if (this.currentIndex >= this.queue.length) return;
    const currentItem = this.queue[this.currentIndex];

    this.history.push({
      index: this.currentIndex,
      item: currentItem,
      prevStatus: currentItem.status,
      prevLearnedStage: currentItem.learnedStage,
      prevLearnedAt: currentItem.learnedAt,
      prevMasteredAt: currentItem.masteredAt,
      prevInstantAt: currentItem.instantAt,
      prevLastTestedAt: currentItem.lastTestedAt,
      prevCurrentRoundResult: this.currentRoundResults[currentItem.id],
      prevDeckResult: this.deck.results ? this.deck.results[currentItem.id] : undefined,
      isPass: null,
      isTimeout: true
    });

    if (!this.deck.results) this.deck.results = {};
    this.deck.results[currentItem.id] = 'timeout';
    this.currentRoundResults[currentItem.id] = 'timeout';

    // 暗記済みのまま据え置き（確認日時のみ更新して次回別の単語が回るように）
    currentItem.lastTestedAt = Date.now();
    this.currentIndex++;

    if (this.currentIndex >= this.queue.length) {
      await db.saveWord(currentItem);
      this.showCurrentWord(true);
      return;
    }

    this.showCurrentWord(true);
    db.saveWord(currentItem);
  }

  async updateDashboardStats() {
    this.allWords = await db.getAllWords();
    const carryovers = await db.getState('carryover_ids', []);

    let instant = 0;
    let mastered = 0;
    let learned = 0;
    let learning = 0;
    let unseen = 0;

    for (const w of this.allWords) {
      if (w.status === 'instant') instant++;
      else if (w.status === 'mastered') mastered++;
      else if (w.status === 'learned' || w.status === 'weekly_pending') learned++;
      else if (w.status === 'learning' || carryovers.includes(w.id)) learning++;
      else unseen++;
    }

    const total = this.allWords.length;
    const percentage = total > 0 ? Math.round(((instant + mastered + learned) / total) * 100) : 0;

    if (this.dashPercentage) this.dashPercentage.textContent = `${percentage}%`;
    if (this.dashInstantCount) this.dashInstantCount.textContent = instant;
    if (this.dashMasteredCount) this.dashMasteredCount.textContent = mastered;
    if (this.dashTotalCount) this.dashTotalCount.textContent = total;

    // 5色スタックドプログレスバーの更新
    if (this.dashSegInstant && total > 0) {
      this.dashSegInstant.style.width = `${(instant / total) * 100}%`;
    }
    if (this.dashSegMastered && total > 0) {
      this.dashSegMastered.style.width = `${(mastered / total) * 100}%`;
    }
    if (this.dashSegLearned && total > 0) {
      this.dashSegLearned.style.width = `${(learned / total) * 100}%`;
    }
    if (this.dashSegLearning && total > 0) {
      this.dashSegLearning.style.width = `${(learning / total) * 100}%`;
    }

    // 凡例数値
    if (this.dashLegendInstant) this.dashLegendInstant.textContent = instant;
    if (this.dashLegendMastered) this.dashLegendMastered.textContent = mastered;
    if (this.dashLegendLearned) this.dashLegendLearned.textContent = learned;
    if (this.dashLegendLearning) this.dashLegendLearning.textContent = learning;
    if (this.dashLegendUnseen) this.dashLegendUnseen.textContent = unseen;

    // 5分割カード数値
    if (this.statCountInstant) this.statCountInstant.textContent = instant;
    if (this.statCountMastered) this.statCountMastered.textContent = mastered;
    if (this.statCountLearned) this.statCountLearned.textContent = learned;
    if (this.statCountLearning) this.statCountLearning.textContent = learning;
    if (this.statCountUnseen) this.statCountUnseen.textContent = unseen;
    if (this.dashCarryoverCount) this.dashCarryoverCount.textContent = `${carryovers.length} 語`;

    // 定着テストボタン（3日後・7日後）の状態更新
    const retention = engine.getRetentionStats(this.allWords);
    if (this.retention3dSummary) {
      this.retention3dSummary.textContent = `${retention.stage0Total}語 (受験可 ${retention.stage0ReadyCount}語)`;
    }
    if (this.retention7dSummary) {
      this.retention7dSummary.textContent = `${retention.stage1Total}語 (受験可 ${retention.stage1ReadyCount}語)`;
    }

    if (this.btnStartRetention3d) {
      if (retention.stage0ReadyCount > 0) {
        const cnt = Math.min(retention.stage0ReadyCount, RETENTION_CONFIG.TEST_LIMIT);
        this.btnStartRetention3d.disabled = false;
        this.btnStartRetention3d.innerHTML = `3日後テストを開始（${cnt}問 / 対象${retention.stage0ReadyCount}語）`;
      } else if (retention.stage0Total > 0 && retention.stage0MinRemaining !== null) {
        this.btnStartRetention3d.disabled = true;
        this.btnStartRetention3d.innerHTML = `3日後テスト（最短あと${retention.stage0MinRemaining}日 / 待機${retention.stage0Total}語）`;
      } else {
        this.btnStartRetention3d.disabled = true;
        this.btnStartRetention3d.innerHTML = '3日後テスト待ちの単語なし (0語)';
      }
    }

    if (this.btnStartRetention7d) {
      if (retention.stage1ReadyCount > 0) {
        const cnt = Math.min(retention.stage1ReadyCount, RETENTION_CONFIG.TEST_LIMIT);
        this.btnStartRetention7d.disabled = false;
        this.btnStartRetention7d.innerHTML = `7日後テストを開始（${cnt}問 / 対象${retention.stage1ReadyCount}語）`;
      } else if (retention.stage1Total > 0 && retention.stage1MinRemaining !== null) {
        this.btnStartRetention7d.disabled = true;
        this.btnStartRetention7d.innerHTML = `7日後テスト（最短あと${retention.stage1MinRemaining}日 / 待機${retention.stage1Total}語）`;
      } else {
        this.btnStartRetention7d.disabled = true;
        this.btnStartRetention7d.innerHTML = '7日後テスト待ちの単語なし (0語)';
      }
    }

    // 高速即答モードボタンの状態更新 (👑 暗記済みが対象)
    if (this.btnStartSpeedTest) {
      if (mastered === 0) {
        this.btnStartSpeedTest.disabled = true;
        this.btnStartSpeedTest.innerHTML = '対象の暗記済み単語なし (0語)';
      } else {
        const cnt = Math.min(mastered, SPEED_CONFIG.TEST_LIMIT);
        this.btnStartSpeedTest.disabled = false;
        this.btnStartSpeedTest.innerHTML = `高速即答モード（${cnt}問 / 残${mastered}語）を開始`;
      }
    }

    // 確認テストボタンの状態更新 (👑 暗記済み + 💎 即答済みが対象)
    const confirmPoolCount = mastered + instant;
    if (confirmPoolCount === 0) {
      this.btnStartConfirmTest.disabled = true;
      this.btnStartConfirmTest.innerHTML = '暗記済みの単語がまだありません (0語)';
    } else {
      this.btnStartConfirmTest.disabled = false;
      const testCount = Math.min(confirmPoolCount, 100);
      this.btnStartConfirmTest.innerHTML = `暗記済みから確認テスト（${testCount}問・古い順）を開始`;
    }
  }

  showCurrentWord(autoSpeak = false) {
    this.updateUndoButtonState();
    if (this.queue.length === 0) {
      if (this.btnEditCard) this.btnEditCard.style.display = 'none';
      if (this.allWords && this.allWords.length > 0) {
        this.cardNum.textContent = '完了';
        this.phoneticText.textContent = '';
        this.phoneticText.style.display = 'none';
        this.exampleBox.style.display = 'none';
        this.exampleBox.innerHTML = '';
        this.meaningContainer.style.display = 'flex';
        this.meaningContainer.classList.add('visible');
        this.progressBar.style.width = '100%';

        if (this.currentMode === AppMode.DAY_STUDY) {
          this.wordText.textContent ='日中学習の対象なし';
          this.meaningText.textContent = '学習中の単語は0語です！未着手単語は「初回スクリーニング」で仕分けるか、「全体進捗」から定着・確認テストに進みましょう。';
        } else if (this.currentMode === AppMode.MORNING_TEST) {
          this.wordText.textContent = '前日の学習単語なし';
          this.meaningText.textContent = '前日の日中スキマ学習で勉強した単語がありません。「全体進捗」から定着テスト・確認テストを進めましょう。';
        } else {
          this.wordText.textContent ='対象単語がありません';
          this.meaningText.textContent = '「全体進捗」から他のテストや学習を選択してください。';
        }
        return;
      }
      this.cardNum.textContent = '0 / 0';
      this.wordText.textContent = '単語データを読み込み中...';
      this.phoneticText.textContent = '';
      this.meaningText.textContent = '少々お待ちください（画面再読み込みで復帰します）';
      this.meaningContainer.classList.add('visible');
      this.progressBar.style.width = '0%';
      setTimeout(async () => {
        if (this.allWords.length === 0) {
          await this.loadInitialSampleWords();
          if (this.allWords.length > 0) {
            await this.setupDeck();
            this.showCurrentWord();
          }
        }
      }, 1000);
      return;
    }
    if (this.currentIndex >= this.queue.length) {
      this.handleSessionComplete();
      return;
    }

    const item = this.queue[this.currentIndex];
    if (this.btnEditCard) this.btnEditCard.style.display = 'inline-flex';
    this.isRevealed = false;

    const progress = (this.currentIndex / this.queue.length) * 100;
    this.progressBar.style.width = `${progress}%`;
    this.cardNum.textContent = `${this.currentIndex + 1} / ${this.queue.length}`;

    this.wordText.textContent = item.word;

    // 発音記号と熟語・フレーズの分離判定（表面には本物の発音記号のみ表示し、熟語や日本語は裏面へ）
    let displayPhonetic = '';
    let phraseText = '';
    if (item.phonetic) {
      const ph = item.phonetic.trim();
      const isPosPhonetic = /^\[(?:動|名|形|副):/.test(ph);
      const hasJa = /[\u3040-\u30ff\u4e00-\u9fff]/.test(ph);

      // 日本語が含まれている（品詞ラベル除く）、または英文が3単語以上並ぶ場合は裏面用フレーズ
      if ((hasJa && !isPosPhonetic) || (ph.split(/\s+/).length >= 3 && !ph.startsWith('['))) {
        phraseText = ph;
      } else if (!ph.includes('TOEIC') && !ph.includes('単語') && !ph.includes('熟語')) {
        displayPhonetic = ph;
      }
    }

    this.phoneticText.textContent = displayPhonetic;
    this.phoneticText.style.display = displayPhonetic ? 'block' : 'none';

    this.meaningContainer.style.display = 'none';
    this.meaningText.textContent = cleanMeaningTag(item.meaning);

    // 裏面の例文・フレーズ表示
    let exampleHtml = '';
    if (phraseText) {
      exampleHtml += `<div class="phrase-tag" style="margin-bottom: 6px; font-weight: 600; color: #38bdf8;">${escapeHTML(phraseText)}</div>`;
    }
    if (item.example) {
      exampleHtml += `<div class="example-text">${escapeHTML(item.example)}</div>`;
    }

    if (exampleHtml) {
      this.exampleBox.style.display = 'block';
      this.exampleBox.innerHTML = exampleHtml;
    } else {
      this.exampleBox.style.display = 'none';
      this.exampleBox.innerHTML = '';
    }

    this.completeOverlay.style.display = 'none';

    // 現在および次の3単語のMP3音声を先読みデコード（ゼロ遅延再生用）
    for (let offset = 0; offset <= 3; offset++) {
      const nextWord = this.queue[this.currentIndex + offset];
      if (!nextWord) continue;
      const enId = this.getAudioId(nextWord, 'en');
      const jaId = this.getAudioId(nextWord, 'ja');
      if (enId && enId <= 1643) {
        speechService.prefetchWord(enId);
      } else {
        speechService.prefetchDynamicText('en', this.getSpeakTextEn(nextWord));
      }
      if (!jaId || jaId > 1643) {
        speechService.prefetchDynamicText('ja', this.getSpeakTextJa(nextWord));
      }
    }

    if (this.currentMode === AppMode.SPEED_TEST) {
      if (!this.isSpeedPaused) {
        this.startSpeedCardCycle(item);
      } else if (autoSpeak && item && (item.readEn || item.word)) {
        speechService.speakEnglish(this.getSpeakTextEn(item), false, this.getAudioId(item, 'en'));
      }
    } else if (autoSpeak && item && (item.readEn || item.word)) {
      speechService.speakEnglish(this.getSpeakTextEn(item), false, this.getAudioId(item, 'en'));
    }
  }

  toggleMeaning() {
    // 高速即答モードで手動タップめくりした場合は、日本語再生完了後に0.7秒判定猶予へ
    if (this.currentMode === AppMode.SPEED_TEST && !this.isSpeedPaused && !this.isRevealed) {
      this.revealAndStartSpeedJudge();
      return;
    }

    this.isRevealed = !this.isRevealed;

    const item = this.queue[this.currentIndex];
    if (this.isRevealed) {
      // めくった瞬間（英語面→日本語面）に日本語の意味を発話
      if (item && (item.readJa || item.meaning)) {
        speechService.speakJapanese(this.getSpeakTextJa(item), false, this.getAudioId(item, 'ja'));
      }
    } else {
      // 英語の面に戻したときにも英語音声を再生
      if (item && (item.readEn || item.word)) {
        speechService.speakEnglish(this.getSpeakTextEn(item), false, this.getAudioId(item, 'en'));
      }
    }

    this.meaningContainer.style.display = this.isRevealed ? 'flex' : 'none';
  }

  async handleAnswer(isPass) {
    if (this.currentIndex >= this.queue.length) return;
    this.clearSpeedTimers();
    const currentItem = this.queue[this.currentIndex];

    // ※左スワイプ時の振動は SwipeController の pointerup 同期コンテキスト内で即座に発火済み
    this.ensureBackGuard();

    // 全てのモード共通: 1つ前のカードに戻れるよう履歴に退避
    this.history.push({
      index: this.currentIndex,
      item: currentItem,
      prevStatus: currentItem.status,
      prevLearnedStage: currentItem.learnedStage,
      prevLearnedAt: currentItem.learnedAt,
      prevMasteredAt: currentItem.masteredAt,
      prevInstantAt: currentItem.instantAt,
      prevLastTestedAt: currentItem.lastTestedAt,
      prevCurrentRoundResult: this.currentRoundResults[currentItem.id],
      prevDeckResult: this.deck.results ? this.deck.results[currentItem.id] : undefined,
      prevMorningResult: this.deck.morningResults ? this.deck.morningResults[currentItem.id] : undefined,
      isPass: isPass
    });

    // 結果の記録
    if (!this.deck.results) this.deck.results = {};
    this.deck.results[currentItem.id] = isPass;
    this.currentRoundResults[currentItem.id] = isPass;

    this.currentIndex++;

    // 最終問のときだけはDB保存完了を待ってから完了画面の集計へ進む
    if (this.currentIndex >= this.queue.length) {
      await this.persistAnswerProgress(currentItem, isPass);
      this.showCurrentWord(true);
      return;
    }

    // 1. 【最優先・ゼロ遅延】即座に次のカードへ進めて表示＆音声を流す
    this.showCurrentWord(true);

    // 2. DBへの書き込み処理は裏側で非同期に実行（UIや音声を一切待たせない）
    this.persistAnswerProgress(currentItem, isPass);
  }

  async handleUndo() {
    if (this.currentIndex <= 0) return;
    this.clearSpeedTimers();

    // 戻る操作: バイブレーション2回（しっかり感じられる長さに強化）
    this.vibrate([80, 70, 80]);

    // 完了オーバーレイが表示されていれば閉じる
    if (this.completeOverlay.style.display !== 'none') {
      this.completeOverlay.style.display = 'none';
    }

    const lastAction = this.history.pop();
    this.currentIndex--;
    const item = this.queue[this.currentIndex];

    if (lastAction) {
      // 1. ラウンド結果の巻き戻し
      if (lastAction.prevCurrentRoundResult !== undefined) {
        this.currentRoundResults[item.id] = lastAction.prevCurrentRoundResult;
      } else {
        delete this.currentRoundResults[item.id];
      }

      // 2. deck.results の巻き戻し
      if (this.deck.results) {
        if (lastAction.prevDeckResult !== undefined) {
          this.deck.results[item.id] = lastAction.prevDeckResult;
        } else {
          delete this.deck.results[item.id];
        }
      }

      // 3. nightResults の巻き戻し
      if (this.deck.nightResults) {
        if (lastAction.prevNightResult !== undefined) {
          this.deck.nightResults[item.id] = lastAction.prevNightResult;
        } else {
          delete this.deck.nightResults[item.id];
        }
      }

      // 4. morningResults の巻き戻し
      if (this.deck.morningResults) {
        if (lastAction.prevMorningResult !== undefined) {
          this.deck.morningResults[item.id] = lastAction.prevMorningResult;
        } else {
          delete this.deck.morningResults[item.id];
        }
      }

      // 5. 即時DB保存を行うモード（確認テスト・高速即答・定着テスト・スクリーニング）の状態復元
      const isImmediatePersistMode =
        this.currentMode === AppMode.CONFIRMATION_TEST ||
        this.currentMode === AppMode.SPEED_TEST ||
        this.currentMode === AppMode.RETENTION_3D ||
        this.currentMode === AppMode.RETENTION_7D ||
        this.currentMode === AppMode.SCREENING;

      if (isImmediatePersistMode) {
        if (lastAction.isPass === false && this.currentMode !== AppMode.SCREENING) {
          const carryovers = await db.getState('carryover_ids', []);
          const filtered = carryovers.filter(id => id !== item.id);
          await db.setState('carryover_ids', filtered);
        }
        item.status = lastAction.prevStatus;
        if (lastAction.prevLearnedStage !== undefined) item.learnedStage = lastAction.prevLearnedStage;
        else delete item.learnedStage;
        if (lastAction.prevLearnedAt !== undefined) item.learnedAt = lastAction.prevLearnedAt;
        else delete item.learnedAt;
        if (lastAction.prevMasteredAt !== undefined) item.masteredAt = lastAction.prevMasteredAt;
        else delete item.masteredAt;
        if (lastAction.prevInstantAt !== undefined) item.instantAt = lastAction.prevInstantAt;
        else delete item.instantAt;
        if (lastAction.prevLastTestedAt !== undefined) item.lastTestedAt = lastAction.prevLastTestedAt;
        else delete item.lastTestedAt;

        await db.saveWord(item);
        this.updateDashboardStats();
      }
    }

    // 6. DB進行状況の巻き戻し
    const logicalDate = engine.getLogicalDate();
    if (this.currentMode === AppMode.DAY_STUDY) {
      await db.setState('day_study_current_index', this.currentIndex);
      await db.setState('day_study_round_results', this.currentRoundResults);
      await db.setState(`deck_${logicalDate}`, this.deck);
    } else if (this.currentMode === AppMode.MORNING_TEST) {
      await db.setState('morning_test_current_index', this.currentIndex);
      await db.setState(`morning_deck_${logicalDate}`, this.deck);
    }

    // 7. 直前の単語を表示（音声も再生）
    this.showCurrentWord(true);
  }

  async persistAnswerProgress(currentItem, isPass) {
    const logicalDate = engine.getLogicalDate();
    const now = Date.now();

    // 日中スキマ学習: 最初の1問回答時に開始時刻をセット（30分タイマースタート）
    if (this.currentMode === AppMode.DAY_STUDY) {
      const startedAt = await db.getState('day_study_started_at', null);
      if (!startedAt) {
        await db.setState('day_study_started_at', now);
        this.updateTimerDisplay();
      }
      await db.setState('day_study_current_index', this.currentIndex);
      await db.setState('day_study_round_results', this.currentRoundResults);
      await db.setState(`deck_${logicalDate}`, this.deck);
      await db.setState('last_day_study_deck', this.deck);
    } else if (this.currentMode === AppMode.MORNING_TEST) {
      if (!this.deck.morningResults) this.deck.morningResults = {};
      this.deck.morningResults[currentItem.id] = isPass;
      await db.setState('morning_test_current_index', this.currentIndex);
      await db.setState(`morning_deck_${logicalDate}`, this.deck);
    } else if (this.currentMode === AppMode.RETENTION_3D) {
      // 📘 3日後定着テスト: ◯ ➔ 7日後待ち(stage=1)、✕ ➔ 学習中(learning)へ降格
      if (isPass) {
        currentItem.status = 'learned';
        currentItem.learnedStage = 1;
        currentItem.learnedAt = now;
      } else {
        const carryovers = await db.getState('carryover_ids', []);
        if (!carryovers.includes(currentItem.id)) {
          carryovers.unshift(currentItem.id);
          await db.setState('carryover_ids', carryovers);
        }
        currentItem.status = 'learning';
        currentItem.learnedStage = 0;
      }
      await db.saveWord(currentItem);
    } else if (this.currentMode === AppMode.RETENTION_7D) {
      // 📗 7日後定着テスト: ◯ ➔ 👑 暗記済み(mastered)へ昇格、✕ ➔ 学習中(learning)へ降格
      if (isPass) {
        currentItem.status = 'mastered';
        currentItem.learnedStage = 2;
        currentItem.masteredAt = now;
        currentItem.lastTestedAt = now;
      } else {
        const carryovers = await db.getState('carryover_ids', []);
        if (!carryovers.includes(currentItem.id)) {
          carryovers.unshift(currentItem.id);
          await db.setState('carryover_ids', carryovers);
        }
        currentItem.status = 'learning';
        currentItem.learnedStage = 0;
      }
      await db.saveWord(currentItem);
    } else if (this.currentMode === AppMode.SPEED_TEST) {
      // 💎 高速即答モード: ◯ ➔ 💎 即答済み(instant)へ昇格、✕ ➔ 🔥 学習中へ降格＆持ち越し
      if (isPass) {
        currentItem.status = 'instant';
        currentItem.instantAt = now;
        currentItem.lastTestedAt = now;
      } else {
        const carryovers = await db.getState('carryover_ids', []);
        if (!carryovers.includes(currentItem.id)) {
          carryovers.unshift(currentItem.id);
          await db.setState('carryover_ids', carryovers);
        }
        currentItem.status = 'learning';
        currentItem.learnedStage = 0;
        currentItem.lastTestedAt = now;
      }
      await db.saveWord(currentItem);
    } else if (this.currentMode === AppMode.CONFIRMATION_TEST) {
      // 🎯 暗記済み確認テスト: ◯ ➔ 最終テスト日時を更新、✕ ➔ 学習中へ降格＆持ち越し
      if (isPass) {
        currentItem.lastTestedAt = now;
      } else {
        const carryovers = await db.getState('carryover_ids', []);
        if (!carryovers.includes(currentItem.id)) {
          carryovers.unshift(currentItem.id);
          await db.setState('carryover_ids', carryovers);
        }
        currentItem.status = 'learning';
        currentItem.learnedStage = 0;
        currentItem.lastTestedAt = now;
      }
      await db.saveWord(currentItem);
    } else if (this.currentMode === AppMode.SCREENING) {
      // スクリーニング: ◯なら即座に完全暗記済み(mastered)へ、✕なら学習中(learning)へ
      if (isPass) {
        currentItem.status = 'mastered';
        currentItem.masteredAt = now;
        currentItem.lastTestedAt = now;
      } else {
        currentItem.status = 'learning';
        currentItem.learnedStage = 0;
      }
      await db.saveWord(currentItem);
      
      // 途中経過もDBに保存（リロードしても絶対に消えないようにする）
      await db.setState('screening_results', this.deck.results);
      await db.setState('screening_last_index', this.currentIndex);
      this.updateDashboardStats();
    }
  }

  async handleSessionComplete() {
    this.clearSpeedTimers();
    this.updateUndoButtonState();
    this.progressBar.style.width = '100%';
    this.completeOverlay.style.display = 'flex';
    this.btnNextSession.onclick = null;
    speechService.playCompleteChime();

    if (this.currentMode === AppMode.DAY_STUDY) {
      // 日中スキマ学習: 間違えた単語を抽出
      const failedWords = this.queue.filter(w => this.currentRoundResults[w.id] === false);
      this.dayStudyRoundFailed = failedWords;

      if (failedWords.length > 0) {
        // まだ間違えた単語がある場合
        this.completeIcon.textContent = '';
        this.completeTitle.textContent = '1周のチェック完了！';
        const correctCount = this.queue.length - failedWords.length;
        this.completeDesc.innerHTML = `正解: <strong>${correctCount}</strong> / <strong>${this.queue.length}</strong> 単語<br>間違えた単語を確認して、次の一周へ進みましょう。`;

        this.wrongWordsSection.style.display = 'flex';
        this.wrongWordsCount.textContent = `${failedWords.length} 語`;
        this.renderWrongWordsList(failedWords);

        this.timerIndicator.style.display = 'inline-flex';
        this.btnNextSession.textContent = `間違えた ${failedWords.length} 語のみをやる`;
        this.btnResetFull.style.display = 'block';
        this.btnResetFull.textContent = `本日の ${this.deck.wordIds.length} 問を最初からやり直す`;

        await db.setState('day_study_round_failed_ids', failedWords.map(w => w.id));
      } else {
        // 全問正解（クリア！）
        this.completeIcon.textContent = '';
        this.completeTitle.textContent = '全問クリア！完全制覇！';
        this.completeDesc.innerHTML = `本日の単語をすべて覚えました！素晴らしい集中力です。<br>最初のスタートから30分後に自動リセットされます。`;

        this.wrongWordsSection.style.display = 'none';
        this.timerIndicator.style.display = 'inline-flex';
        this.btnNextSession.textContent = '今すぐリセットして最初から挑戦';
        this.btnResetFull.style.display = 'none';

        await db.setState('day_study_round_failed_ids', null);
      }
      this.updateTimerDisplay();
      return;
    }

    // 他のモードの完了表示
    this.wrongWordsSection.style.display = 'none';
    this.timerIndicator.style.display = 'none';
    this.btnResetFull.style.display = 'none';
    this.btnNextSession.textContent = 'もう一度回す';

    if (this.currentMode === AppMode.SCREENING) {
      const results = this.deck.results || {};
      const now = Date.now();
      let knownCount = 0;
      let unknownCount = 0;

      // 念のため全判定結果をDB＆クラウドへ確実にコミット
      for (const [widStr, isPass] of Object.entries(results)) {
        const wid = parseInt(widStr, 10);
        const w = this.allWords.find(x => x.id === wid);
        if (w) {
          if (isPass) {
            w.status = 'mastered';
            w.masteredAt = w.masteredAt || now;
            w.lastTestedAt = w.lastTestedAt || now;
            knownCount++;
          } else {
            w.status = 'learning';
            w.learnedStage = 0;
            unknownCount++;
          }
          await db.saveWord(w);
        }
      }

      this.completeIcon.textContent = '';
      this.completeTitle.textContent = 'スクリーニング完了！';
      this.completeDesc.innerHTML = `知っている単語 <strong>${knownCount}</strong> 語を【暗記済み】へ移動しました！<br>知らない単語 <strong>${unknownCount}</strong> 語が日々のスキマ学習デッキで集中的に出題されます。`;

      this.btnNextSession.textContent = '日中スキマ学習へ進む';

      // 日中スキマ学習デッキを再構築（知っている単語を除外して再編成）
      const logicalDate = engine.getLogicalDate();
      this.deck = engine.generateDailyDeck(this.allWords, [], null);
      await db.setState(`deck_${logicalDate}`, this.deck);
      await db.setState('last_day_study_deck', this.deck);

      // クラウドへ即座に送信

      this.btnNextSession.onclick = async () => {
        this.currentMode = AppMode.DAY_STUDY;
        await this.setupDeck();
        this.completeOverlay.style.display = 'none';
      };
      await this.updateDashboardStats();
      return;
    }

    if (this.currentMode === AppMode.RETENTION_3D || this.currentMode === AppMode.RETENTION_7D) {
      const is3d = this.currentMode === AppMode.RETENTION_3D;
      const failedIds = [];
      const passedIds = [];
      for (const [widStr, ok] of Object.entries(this.deck.results || {})) {
        if (!ok) failedIds.push(parseInt(widStr, 10));
        else passedIds.push(parseInt(widStr, 10));
      }

      await this.updateDashboardStats();

      const stats = engine.getRetentionStats(this.allWords);
      const remainingReady = is3d ? stats.stage0ReadyCount : stats.stage1ReadyCount;

      this.completeIcon.textContent = '';
      this.completeTitle.textContent = is3d ? '3日後定着テスト完了！' : '7日後定着テスト完了！';
      if (is3d) {
        this.completeDesc.innerHTML = `<strong>${passedIds.length}</strong> 語が【7日後テスト待ち】へ昇格！<br>間違えた <strong>${failedIds.length}</strong> 語は【学習中】へ戻りました。`;
      } else {
        this.completeDesc.innerHTML = `<strong>${passedIds.length}</strong> 語が【暗記済み（完全定着）】へ昇格！<br>間違えた <strong>${failedIds.length}</strong> 語は【学習中】へ戻りました。`;
      }

      if (failedIds.length > 0) {
        const failedWords = failedIds.map(id => this.allWords.find(w => w.id === id)).filter(Boolean);
        this.wrongWordsSection.style.display = 'flex';
        this.wrongWordsCount.textContent = `${failedWords.length} 語`;
        this.renderWrongWordsList(failedWords);
      } else {
        this.wrongWordsSection.style.display = 'none';
      }

      if (remainingReady > 0) {
        const nextCnt = Math.min(remainingReady, RETENTION_CONFIG.TEST_LIMIT);
        this.btnNextSession.textContent = is3d
          ? `続けて3日後テスト（${nextCnt}問 / 残${remainingReady}語）`
          : `続けて7日後テスト（${nextCnt}問 / 残${remainingReady}語）`;
        this.btnResetFull.style.display = 'block';
        this.btnResetFull.textContent = '全体進捗へ戻る';
      } else {
        this.btnNextSession.textContent = '全体進捗へ戻る';
        this.btnResetFull.style.display = 'none';
      }
      return;
    }

    if (this.currentMode === AppMode.SPEED_TEST) {
      const passed = [];
      const timedOut = [];
      const failed = [];
      for (const [widStr, res] of Object.entries(this.deck.results || {})) {
        const wid = parseInt(widStr, 10);
        if (res === true) passed.push(wid);
        else if (res === 'timeout') timedOut.push(wid);
        else failed.push(wid);
      }

      await this.updateDashboardStats();
      const remainingMastered = this.allWords.filter(w => w.status === 'mastered').length;

      this.completeIcon.textContent = '';
      this.completeTitle.textContent = '高速即答モード完了！';
      this.completeDesc.innerHTML =
        `<strong>${passed.length}</strong> 語が【即答済み】へ昇格！<br>` +
        `時間切れ <strong>${timedOut.length}</strong> 語は【暗記済み】を維持<br>` +
        `間違えた <strong>${failed.length}</strong> 語は【学習中】へ戻しました。`;

      if (failed.length > 0) {
        const failedWords = failed.map(id => this.allWords.find(w => w.id === id)).filter(Boolean);
        this.wrongWordsSection.style.display = 'flex';
        this.wrongWordsCount.textContent = `${failedWords.length} 語`;
        this.renderWrongWordsList(failedWords);
      } else {
        this.wrongWordsSection.style.display = 'none';
      }

      if (remainingMastered > 0) {
        const nextCnt = Math.min(remainingMastered, SPEED_CONFIG.TEST_LIMIT);
        this.btnNextSession.textContent = `続けて高速即答（${nextCnt}問 / 残${remainingMastered}語）`;
        this.btnResetFull.style.display = 'block';
        this.btnResetFull.textContent = '全体進捗へ戻る';
      } else {
        this.btnNextSession.textContent = '全体進捗へ戻る';
        this.btnResetFull.style.display = 'none';
      }
      return;
    }

    if (this.currentMode === AppMode.CONFIRMATION_TEST) {
      const failed = [];
      const passed = [];
      for (const [widStr, ok] of Object.entries(this.deck.results || {})) {
        if (!ok) failed.push(parseInt(widStr, 10));
        else passed.push(parseInt(widStr, 10));
      }

      this.completeIcon.textContent = '';
      this.completeTitle.textContent = '暗記済み確認テスト完了！';
      this.completeDesc.innerHTML = `正解: <strong>${passed.length}</strong> 問（確認日時を更新しました）<br>間違えた <strong>${failed.length}</strong> 語は【学習中】へ戻しました。`;

      if (failed.length > 0) {
        const failedWords = failed.map(id => this.allWords.find(w => w.id === id)).filter(Boolean);
        this.wrongWordsSection.style.display = 'flex';
        this.wrongWordsCount.textContent = `${failedWords.length} 語`;
        this.renderWrongWordsList(failedWords);
      } else {
        this.wrongWordsSection.style.display = 'none';
      }

      this.btnNextSession.textContent = '全体進捗へ戻る';
      await this.updateDashboardStats();

    } else if (this.currentMode === AppMode.MORNING_TEST) {
      const failedIds = [];
      const passedIds = [];
      const now = Date.now();
      let promotedToLearned = 0;

      for (const [widStr, ok] of Object.entries(this.deck.morningResults || {})) {
        const wid = parseInt(widStr, 10);
        const w = this.allWords.find(x => x.id === wid);
        if (!w) continue;

        if (ok) {
          passedIds.push(wid);
          // 前日の日中スキマ学習に合格 ➔ 📘 学習済み（3日後定着テスト待ち）へ昇格
          w.status = 'learned';
          w.learnedStage = 0;
          w.learnedAt = now;
          promotedToLearned++;
          await db.saveWord(w);
        } else {
          // 不正解 ➔ 🔥 学習中 (learning) に転落し、本日のデッキへ持ち越し
          failedIds.push(wid);
          w.status = 'learning';
          w.learnedStage = 0;
          await db.saveWord(w);
        }
      }

      // 1. 持ち越し（✕だった単語）を保存
      await db.setState('carryover_ids', failedIds);

      // 2. 本日の日中スキマ学習デッキを再生成（水増し無し）
      const logicalDate = engine.getLogicalDate();
      this.deck = engine.generateDailyDeck(this.allWords, failedIds, null);
      await db.setState(`deck_${logicalDate}`, this.deck);
      await db.setState('last_day_study_deck', this.deck);
      await db.setState('last_logical_date', logicalDate);

      // 朝テストの進行状況を初期化
      await db.setState('morning_test_current_index', 0);
      await db.setState(`morning_deck_${logicalDate}`, null);

      // 日中スキマ学習の進捗状態を初期化
      await db.setState('day_study_started_at', null);
      await db.setState('day_study_round_failed_ids', null);
      await db.setState('day_study_current_index', 0);
      await db.setState('day_study_round_results', {});

      // 3. ストリーク更新
      const currentStreak = await this.recordStreakSuccess();

      this.completeIcon.textContent = '';
      this.completeTitle.textContent = '朝のテスト完了！';
      this.completeDesc.innerHTML = `<strong>${promotedToLearned}</strong> 語が【学習済み（3日後テスト待ち）】へ昇格！<br><strong>${failedIds.length}</strong> 語を本日の日中スキマ学習へ持ち越し。<br><br><strong>連続学習ストリーク: ${currentStreak}日目達成！</strong>`;
      this.btnNextSession.textContent = this.deck.wordIds.length > 0
        ? `本日の日中スキマ学習（${this.deck.wordIds.length}語）を始める`
        : '全体進捗へ進む';

      // 間違えた単語（持ち越し単語）を一覧表示
      if (failedIds.length > 0) {
        const failedWords = failedIds.map(id => this.allWords.find(w => w.id === id)).filter(Boolean);
        this.wrongWordsSection.style.display = 'flex';
        this.wrongWordsCount.textContent = `${failedWords.length} 語`;
        this.renderWrongWordsList(failedWords);
      } else {
        this.wrongWordsSection.style.display = 'none';
      }

      await this.updateDashboardStats();
    } else {
      this.completeIcon.textContent = '';
      this.completeTitle.textContent = 'セッション完了！';
      this.completeDesc.innerHTML = `全単語のチェックが完了しました！<br>テンポよく反復して脳に定着させましょう。`;
    }
  }

  renderWrongWordsList(words) {
    this.wrongWordsList.innerHTML = '';
    words.forEach(w => {
      const item = document.createElement('div');
      item.className = 'wrong-word-item';
      item.innerHTML = `
        <div class="wrong-word-info">
          <span class="wrong-word-text">${w.word}</span>
          <span class="wrong-word-meaning">${cleanMeaningTag(w.meaning)}</span>
        </div>
        <button class="btn-mini-audio" title="発音を聞く">再生</button>
      `;
      const audioBtn = item.querySelector('.btn-mini-audio');
      audioBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        speechService.speakEnglish(this.getSpeakTextEn(w), true, this.getAudioId(w, 'en'));
      });
      this.wrongWordsList.appendChild(item);
    });
  }

  async resetDayStudySession(isAuto = false) {
    await db.setState('day_study_started_at', null);
    await db.setState('day_study_round_failed_ids', null);
    await db.setState('day_study_current_index', 0);
    await db.setState('day_study_round_results', {});
    this.dayStudyRoundFailed = [];
    this.currentRoundResults = {};
    this.history = [];
    this.currentIndex = 0;

    const logicalDate = engine.getLogicalDate();
    const existingDeck = await db.getState(`deck_${logicalDate}`, null);
    const carryovers = await db.getState('carryover_ids', []);

    // 【重要】本日の100問デッキが存在する場合は、単語の顔ぶれ（wordIds）を維持！
    this.deck = engine.generateDailyDeck(this.allWords, carryovers, existingDeck);
    if (this.deck) {
      this.deck.results = {};
      // 【ご要望対応】中身の100語は変えず、出題の並び順だけをシャッフル！
      if (this.deck.wordIds && this.deck.wordIds.length > 0) {
        engine.shuffle(this.deck.wordIds);
      }
    }
    await db.setState(`deck_${logicalDate}`, this.deck);
    await db.setState('last_day_study_deck', this.deck);

    const wordMap = new Map(this.allWords.map(w => [w.id, w]));
    this.queue = (this.deck.wordIds || []).map(id => wordMap.get(id)).filter(Boolean);

    this.completeOverlay.style.display = 'none';
    this.showCurrentWord(!isAuto);
    this.updateTimerDisplay();

    if (isAuto) {
      alert('最初のスタートから30分が経過したため、本日の100問をリセットしました！');
    }
  }

  startTimerLoop() {
    if (this.timerInterval) clearInterval(this.timerInterval);
    this.timerInterval = setInterval(() => this.updateTimerDisplay(), 1000);
    this.updateTimerDisplay();
  }

  async updateTimerDisplay() {
    if (this.currentMode !== AppMode.DAY_STUDY) {
      if (this.headerTimerBadge) this.headerTimerBadge.style.display = 'none';
      if (this.timerIndicator) this.timerIndicator.style.display = 'none';
      return;
    }

    const startedAt = await db.getState('day_study_started_at', null);
    if (!startedAt) {
      if (this.headerTimerBadge) this.headerTimerBadge.style.display = 'none';
      if (this.timerCountdown) this.timerCountdown.textContent = '30:00';
      return;
    }

    const elapsed = Date.now() - startedAt;
    const remaining = 30 * 60 * 1000 - elapsed;

    if (remaining <= 0) {
      // 30分満了
      if (this.headerTimerBadge) this.headerTimerBadge.style.display = 'none';
      await this.resetDayStudySession(true);
      return;
    }

    const totalSec = Math.floor(remaining / 1000);
    const min = String(Math.floor(totalSec / 60)).padStart(2, '0');
    const sec = String(totalSec % 60).padStart(2, '0');
    const timeStr = `${min}:${sec}`;

    if (this.headerTimerBadge) {
      this.headerTimerBadge.style.display = 'inline-flex';
      this.headerTimerText.textContent = timeStr;
    }
    if (this.timerCountdown) {
      this.timerCountdown.textContent = timeStr;
    }
  }

  switchView(viewName) {
    if (viewName === 'progress') {
      this.pauseSpeedMode(true);
      this.viewStudy.style.display = 'none';
      this.viewProgress.style.display = 'block';
      this.studyProgressContainer.style.display = 'none';
      this.tabBtnStudy.classList.remove('active');
      this.tabBtnProgress.classList.add('active');
      this.updateDashboardStats();
    } else {
      this.viewStudy.style.display = 'flex';
      this.viewProgress.style.display = 'none';
      this.studyProgressContainer.style.display = 'block';
      this.tabBtnStudy.classList.add('active');
      this.tabBtnProgress.classList.remove('active');
    }
  }

  bindEvents() {
    // モード切り替えモーダル
    this.modeModal = document.getElementById('mode-modal');
    this.modalCloseBtn = document.getElementById('modal-close-btn');

    if (this.modeBadge && this.modeModal) {
      this.modeBadge.addEventListener('click', () => {
        // 現在のモードにactiveクラスをつける
        document.querySelectorAll('.mode-option-item').forEach(item => {
          item.classList.toggle('active', item.dataset.mode === this.currentMode);
        });
        this.modeModal.classList.add('open');
      });

      this.modalCloseBtn.addEventListener('click', () => {
        this.modeModal.classList.remove('open');
      });

      this.modeModal.addEventListener('click', (e) => {
        if (e.target === this.modeModal) this.modeModal.classList.remove('open');
      });

      document.querySelectorAll('.mode-option-item').forEach(item => {
        item.addEventListener('click', async () => {
          const selectedMode = item.dataset.mode;
          this.modeModal.classList.remove('open');
          if (selectedMode === AppMode.SCREENING) {
            await this.startScreeningMode();
          } else if (selectedMode === AppMode.RETENTION_3D) {
            await this.startRetentionTest(0);
          } else if (selectedMode === AppMode.RETENTION_7D) {
            await this.startRetentionTest(1);
          } else if (selectedMode === AppMode.SPEED_TEST) {
            await this.startSpeedTest();
          } else if (selectedMode === AppMode.CONFIRMATION_TEST) {
            await this.startConfirmationTest();
          } else {
            this.currentMode = selectedMode;
            await this.setupDeck();
            this.switchView('study');
          }
        });
      });

      if (this.btnStartScreening) {
        this.btnStartScreening.addEventListener('click', async () => {
          await this.startScreeningMode();
        });
      }
    }

    this.tabBtnStudy.addEventListener('click', () => this.switchView('study'));
    this.tabBtnProgress.addEventListener('click', () => this.switchView('progress'));

    // 定着テスト開始ボタン（3日後・7日後）
    if (this.btnStartRetention3d) {
      this.btnStartRetention3d.addEventListener('click', () => this.startRetentionTest(0));
    }
    if (this.btnStartRetention7d) {
      this.btnStartRetention7d.addEventListener('click', () => this.startRetentionTest(1));
    }

    // 高速即答モード開始・一時停止ボタン
    if (this.btnStartSpeedTest) {
      this.btnStartSpeedTest.addEventListener('click', () => this.startSpeedTest());
    }
    if (this.btnSpeedPause) {
      this.btnSpeedPause.addEventListener('click', (e) => {
        e.stopPropagation();
        this.toggleSpeedPause();
      });
    }

    // 確認テスト開始ボタン
    this.btnStartConfirmTest.addEventListener('click', () => this.startConfirmationTest());

    // 単語追加モーダル
    if (this.btnAddWord && this.addWordModal) {
      this.btnAddWord.addEventListener('click', () => this.openAddWordModal());

      if (this.addWordModalCloseBtn) {
        this.addWordModalCloseBtn.addEventListener('click', () => {
          this.addWordModal.classList.remove('open');
        });
      }

      this.addWordModal.addEventListener('click', (e) => {
        if (e.target === this.addWordModal) {
          this.addWordModal.classList.remove('open');
        }
      });

      if (this.addWordForm) {
        this.addWordForm.addEventListener('submit', (e) => {
          e.preventDefault();
          this.handleAddCustomWord();
        });
      }
    }

    // バックアップ書き出し・復元ボタン
    if (this.btnExportBackup) {
      this.btnExportBackup.addEventListener('click', () => this.exportBackupJSON());
    }
    if (this.btnImportBackup && this.inputImportBackup) {
      this.btnImportBackup.addEventListener('click', () => {
        this.inputImportBackup.value = '';
        this.inputImportBackup.click();
      });
      this.inputImportBackup.addEventListener('change', (e) => {
        const file = e.target.files && e.target.files[0];
        if (file) this.importBackupJSON(file);
      });
    }

    // ポケットモード開始ボタン & 長押し解除バー (1.2秒)
    if (this.btnPocketMode) {
      this.btnPocketMode.addEventListener('click', () => this.enterPocketMode());
    }
    if (this.pocketUnlockBar) {
      const HOLD_MS = 1200;
      const cancelHold = () => {
        if (this.unlockHoldTimer) {
          clearTimeout(this.unlockHoldTimer);
          this.unlockHoldTimer = null;
        }
        if (this.pocketUnlockFill) {
          this.pocketUnlockFill.style.transition = 'width 0.15s ease';
          this.pocketUnlockFill.style.width = '0%';
        }
        if (this.pocketUnlockText) {
          this.pocketUnlockText.textContent = '長押しでポケットモード解除';
        }
      };

      this.pocketUnlockBar.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        if (this.unlockHoldTimer) clearTimeout(this.unlockHoldTimer);
        if (this.pocketUnlockFill) {
          this.pocketUnlockFill.style.transition = 'none';
          this.pocketUnlockFill.style.width = '0%';
          // Reflow to restart CSS transition cleanly
          void this.pocketUnlockFill.offsetWidth;
          this.pocketUnlockFill.style.transition = `width ${HOLD_MS}ms linear`;
          this.pocketUnlockFill.style.width = '100%';
        }
        if (this.pocketUnlockText) {
          this.pocketUnlockText.textContent = 'そのまま押し続けて解除...';
        }
        this.unlockHoldTimer = setTimeout(() => {
          this.unlockHoldTimer = null;
          if (this.pocketUnlockFill) {
            this.pocketUnlockFill.style.transition = 'none';
            this.pocketUnlockFill.style.width = '0%';
          }
          if (this.pocketUnlockText) {
            this.pocketUnlockText.textContent = '長押しでポケットモード解除';
          }
          this.exitPocketMode();
        }, HOLD_MS);
      });

      this.pocketUnlockBar.addEventListener('pointerup', cancelHold);
      this.pocketUnlockBar.addEventListener('pointerleave', cancelHold);
      this.pocketUnlockBar.addEventListener('pointercancel', cancelHold);
    }

    // カード操作
    if (this.btnUndo) this.btnUndo.addEventListener('click', () => this.handleUndo());

    // 問題数調整ボタン（単押し＆長押し連続調整対応）
    const bindCountHoldButton = (btn, delta) => {
      if (!btn) return;
      let holdDelay = null;
      let holdInterval = null;
      let draftVal = null;
      let initialVal = null;

      const clearTimers = () => {
        if (holdDelay) { clearTimeout(holdDelay); holdDelay = null; }
        if (holdInterval) { clearInterval(holdInterval); holdInterval = null; }
      };

      const step = () => {
        if (draftVal === null) return;
        const next = this.renderCountAdjustPreview(draftVal + delta);
        if (next !== draftVal) {
          draftVal = next;
          this.vibrate(10);
        } else {
          clearTimers();
        }
      };

      const commit = () => {
        clearTimers();
        if (draftVal === null) return;
        const finalVal = draftVal;
        const origVal = initialVal;
        draftVal = null;
        initialVal = null;
        if (finalVal !== origVal) {
          this.adjustSessionQuestionCount(finalVal, false);
        }
      };

      btn.addEventListener('pointerdown', (e) => {
        if (btn.disabled) return;
        e.preventDefault();
        speechService.unlock();
        if (this.currentMode === AppMode.SPEED_TEST) {
          this.clearSpeedTimers();
        }
        initialVal = this.queue ? this.queue.length : 0;
        draftVal = initialVal;
        step();
        holdDelay = setTimeout(() => {
          holdInterval = setInterval(step, 110);
        }, 360);
      });

      btn.addEventListener('pointerup', commit);
      btn.addEventListener('pointercancel', commit);
      btn.addEventListener('pointerleave', commit);
      btn.addEventListener('contextmenu', (e) => e.preventDefault());
    };

    bindCountHoldButton(this.btnCountM10, -10);
    bindCountHoldButton(this.btnCountM5, -5);
    bindCountHoldButton(this.btnCountP5, 5);
    bindCountHoldButton(this.btnCountP10, 10);

    if (this.btnCountReset) {
      this.btnCountReset.addEventListener('click', () => {
        const info = this.getCurrentModeCountInfo();
        this.adjustSessionQuestionCount(info.defaultCount, true);
      });
    }

    // カード右上の編集ボタン＆モーダル
    if (this.btnEditCard) {
      this.btnEditCard.addEventListener('click', (e) => {
        e.stopPropagation();
        this.openEditWordModal();
      });
    }
    if (this.editWordModalCloseBtn) {
      this.editWordModalCloseBtn.addEventListener('click', () => {
        if (this.editWordModal) this.editWordModal.classList.remove('open');
        speechService.markNeedsReset();
      });
    }
    if (this.editWordModal) {
      this.editWordModal.addEventListener('click', (e) => {
        if (e.target === this.editWordModal) {
          this.editWordModal.classList.remove('open');
          speechService.markNeedsReset();
        }
      });
    }
    if (this.editWordForm) {
      this.editWordForm.addEventListener('submit', (e) => {
        e.preventDefault();
        this.handleSaveEditedWord();
      });
    }
    if (this.btnSaveGhToken) {
      this.btnSaveGhToken.addEventListener('click', () => {
        const val = (this.inputGhToken ? this.inputGhToken.value : '').trim();
        if (!val) return;
        localStorage.setItem('vocab_gh_token', val);
        if (this.inputGhToken) this.inputGhToken.value = '';
        this.updateGitHubTokenUI();
        alert('GitHubトークンを保存しました。\n以後、カード編集・単語追加時に自動でMicrosoft音声が生成されます。');
      });
    }
    if (this.btnClearGhToken) {
      this.btnClearGhToken.addEventListener('click', () => {
        if (!confirm('GitHubトークン連携を解除しますか？')) return;
        localStorage.removeItem('vocab_gh_token');
        this.updateGitHubTokenUI();
      });
    }
    if (this.btnCloudSyncAll) {
      this.btnCloudSyncAll.addEventListener('click', () => this.syncAllPendingCloudAudio());
    }
    if (this.btnEditPreviewEn) {
      this.btnEditPreviewEn.addEventListener('click', () => {
        const item = this.queue && this.queue[this.currentIndex];
        const readEn = (this.inputEditReadEn ? this.inputEditReadEn.value : '').trim();
        const word = (this.inputEditWord ? this.inputEditWord.value : '').trim();
        const origWord = item ? (item.word || '').trim() : '';
        const useDynamic = Boolean(readEn || (item && item.useEditedTtsEn) || (word && word !== origWord));
        const text = readEn || word;
        if (text) {
          speechService.speakEnglish(text, true, useDynamic ? null : (item ? item.id : null));
        }
      });
    }
    if (this.btnEditPreviewJa) {
      this.btnEditPreviewJa.addEventListener('click', () => {
        const item = this.queue && this.queue[this.currentIndex];
        const readJa = (this.inputEditReadJa ? this.inputEditReadJa.value : '').trim();
        const meaning = (this.inputEditMeaning ? this.inputEditMeaning.value : '').trim();
        const origMeaning = item ? (item.meaning || '').trim() : '';
        const useDynamic = Boolean(readJa || (item && item.useEditedTtsJa) || (meaning && meaning !== origMeaning));
        const text = readJa || meaning;
        if (text) {
          speechService.speakJapanese(text, true, useDynamic ? null : (item ? item.id : null));
        }
      });
    }

    if (this.btnFail) this.btnFail.addEventListener('click', () => this.swipe.triggerSwipe('left'));
    if (this.btnPass) this.btnPass.addEventListener('click', () => this.swipe.triggerSwipe('right'));
    if (this.btnFlip) this.btnFlip.addEventListener('click', () => this.toggleMeaning());

    if (this.btnSoundEn) {
      this.btnSoundEn.addEventListener('click', () => {
        speechService.toggleSoundEn();
        this.updateSoundUI();
      });
    }

    if (this.btnSoundJa) {
      this.btnSoundJa.addEventListener('click', () => {
        speechService.toggleSoundJa();
        this.updateSoundUI();
      });
    }

    const playTestSample = (lang) => {
      const item = this.queue[this.currentIndex] || this.allWords[0];
      if (!item) return;
      if (lang === 'ja') {
        speechService.speakJapanese(this.getSpeakTextJa(item), true, this.getAudioId(item, 'ja'));
      } else {
        speechService.speakEnglish(this.getSpeakTextEn(item), true, this.getAudioId(item, 'en'));
      }
    };

    if (this.btnSoundBoost && this.audioModal) {
      this.btnSoundBoost.addEventListener('click', () => {
        this.updateSoundUI();
        this.audioModal.classList.add('open');
      });

      if (this.audioModalCloseBtn) {
        this.audioModalCloseBtn.addEventListener('click', () => {
          this.audioModal.classList.remove('open');
        });
      }

      this.audioModal.addEventListener('click', (e) => {
        if (e.target === this.audioModal) {
          this.audioModal.classList.remove('open');
        }
      });

      if (this.audioMasterSlider) {
        this.audioMasterSlider.addEventListener('input', (e) => {
          speechService.setMasterBoost(Number(e.target.value) / 100);
          this.updateSoundUI();
        });
        this.audioMasterSlider.addEventListener('change', () => {
          playTestSample('en');
        });
      }

      if (this.audioRateSlider) {
        this.audioRateSlider.addEventListener('input', (e) => {
          speechService.setPlaybackRate(Number(e.target.value) / 100);
          this.updateSoundUI();
        });
        this.audioRateSlider.addEventListener('change', () => {
          playTestSample('en');
        });
      }

      if (this.audioEnSlider) {
        this.audioEnSlider.addEventListener('input', (e) => {
          speechService.setEnBalance(Number(e.target.value) / 100);
          this.updateSoundUI();
        });
        this.audioEnSlider.addEventListener('change', () => {
          playTestSample('en');
        });
      }

      if (this.audioJaSlider) {
        this.audioJaSlider.addEventListener('input', (e) => {
          speechService.setJaBalance(Number(e.target.value) / 100);
          this.updateSoundUI();
        });
        this.audioJaSlider.addEventListener('change', () => {
          playTestSample('ja');
        });
      }

      document.querySelectorAll('.audio-preset-btn[data-boost]').forEach(btn => {
        btn.addEventListener('click', () => {
          speechService.setMasterBoost(Number(btn.dataset.boost) / 100);
          this.updateSoundUI();
          playTestSample('en');
        });
      });

      document.querySelectorAll('.audio-rate-preset-btn[data-rate]').forEach(btn => {
        btn.addEventListener('click', () => {
          speechService.setPlaybackRate(Number(btn.dataset.rate));
          this.updateSoundUI();
          playTestSample('en');
        });
      });

      if (this.btnAudioTestEn) {
        this.btnAudioTestEn.addEventListener('click', () => playTestSample('en'));
      }
      if (this.btnAudioTestJa) {
        this.btnAudioTestJa.addEventListener('click', () => playTestSample('ja'));
      }
      if (this.btnVibrateToggle) {
        this.btnVibrateToggle.addEventListener('click', () => {
          this.vibrationEnabled = !this.vibrationEnabled;
          localStorage.setItem('vocab_vibration_enabled', String(this.vibrationEnabled));
          this.updateSoundUI();
          if (this.vibrationEnabled) {
            this.vibrate(70);
          }
        });
      }
      if (this.btnVibrateTest) {
        this.btnVibrateTest.addEventListener('click', () => {
          const supported = !!(navigator && typeof navigator.vibrate === 'function');
          if (!supported) {
            if (this.vibrateTestStatus) {
              this.vibrateTestStatus.style.display = 'block';
              this.vibrateTestStatus.style.color = '#f87171';
              this.vibrateTestStatus.textContent = '非対応端末です（iPhone / iOSのブラウザはOS仕様によりバイブ非対応です）';
            }
            return;
          }
          const ok = this.vibrate([110, 70, 110], true);
          if (this.vibrateTestStatus) {
            this.vibrateTestStatus.style.display = 'block';
            if (ok) {
              this.vibrateTestStatus.style.color = '#34d399';
              this.vibrateTestStatus.textContent = '振動命令を送信しました！震えない場合はスマホ設定の「タッチ操作時のバイブ」や省電力モードをご確認ください。';
            } else {
              this.vibrateTestStatus.style.color = '#fbbf24';
              this.vibrateTestStatus.textContent = 'ブラウザにブロックされました。画面タップ後にもう一度お試しください。';
            }
          }
        });
      }
    }

    this.btnAudio.addEventListener('click', (e) => {
      e.stopPropagation();
      const item = this.queue[this.currentIndex];
      if (!item) return;

      // 手動でタップした場合は設定に関わらず英語音声を強制再生
      speechService.speakEnglish(this.getSpeakTextEn(item), true, this.getAudioId(item, 'en'));
    });

    window.addEventListener('keydown', (e) => {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.isContentEditable)) return;
      if (this.addWordModal && this.addWordModal.classList.contains('open')) return;
      if (this.viewStudy.style.display === 'none') return;
      if (e.code === 'ArrowLeft') this.swipe.triggerSwipe('left');
      else if (e.code === 'ArrowRight') this.swipe.triggerSwipe('right');
      else if (e.code === 'Space' || e.code === 'Enter') this.toggleMeaning();
      else if (e.code === 'Backspace' || e.code === 'KeyZ' || e.code === 'ArrowDown') this.handleUndo();
    });

    this.btnNextSession.addEventListener('click', async () => {
      if (this.currentMode === AppMode.RETENTION_3D || this.currentMode === AppMode.RETENTION_7D) {
        const stage = this.currentMode === AppMode.RETENTION_3D ? 0 : 1;
        this.allWords = await db.getAllWords();
        const stats = engine.getRetentionStats(this.allWords);
        const remainingReady = stage === 0 ? stats.stage0ReadyCount : stats.stage1ReadyCount;
        this.completeOverlay.style.display = 'none';
        if (remainingReady > 0) {
          await this.startRetentionTest(stage);
        } else {
          this.switchView('progress');
        }
        return;
      }

      if (this.currentMode === AppMode.SPEED_TEST) {
        this.allWords = await db.getAllWords();
        const remainingMastered = this.allWords.filter(w => w.status === 'mastered').length;
        this.completeOverlay.style.display = 'none';
        if (remainingMastered > 0) {
          await this.startSpeedTest();
        } else {
          this.switchView('progress');
        }
        return;
      }

      if (this.currentMode === AppMode.CONFIRMATION_TEST) {
        // 暗記済み確認テスト完了時: 全体進捗へ戻る
        this.completeOverlay.style.display = 'none';
        this.switchView('progress');
        return;
      }

      if (this.currentMode === AppMode.MORNING_TEST) {
        // 朝テスト完了時: 日中スキマ学習の対象があれば移行、無ければ全体進捗へ
        this.completeOverlay.style.display = 'none';
        if (this.deck && this.deck.wordIds && this.deck.wordIds.length > 0) {
          this.currentMode = AppMode.DAY_STUDY;
          await this.setupDeck();
        } else {
          this.switchView('progress');
        }
        return;
      }

      if (this.currentMode === AppMode.DAY_STUDY) {
        if (this.dayStudyRoundFailed && this.dayStudyRoundFailed.length > 0) {
          // 間違えた単語のみで次の一周を開始
          this.queue = [...this.dayStudyRoundFailed];
          this.dayStudyRoundFailed = [];
          this.currentRoundResults = {};
          this.history = [];
          this.currentIndex = 0;
          await db.setState('day_study_current_index', 0);
          await db.setState('day_study_round_results', {});
          this.completeOverlay.style.display = 'none';
          this.showCurrentWord(true);
          return;
        } else {
          // 全問クリア後の「今すぐリセットして最初から挑戦」
          await this.resetDayStudySession(false);
          return;
        }
      }
      this.currentIndex = 0;
      this.history = [];
      this.completeOverlay.style.display = 'none';
      this.showCurrentWord(true);
    });

    if (this.btnResetFull) {
      this.btnResetFull.addEventListener('click', async () => {
        if (this.currentMode === AppMode.RETENTION_3D || this.currentMode === AppMode.RETENTION_7D || this.currentMode === AppMode.SPEED_TEST) {
          this.completeOverlay.style.display = 'none';
          this.switchView('progress');
          return;
        }
        if (confirm('本日の単語を最初からやり直しますか？')) {
          await this.resetDayStudySession(false);
        }
      });
    }

    if (this.headerTimerBadge) {
      this.headerTimerBadge.addEventListener('click', async () => {
        if (confirm('30分タイマーと本日の学習をリセットして最初からやり直しますか？')) {
          await this.resetDayStudySession(false);
        }
      });
    }
  }

  async loadInitialSampleWords(statusMap = null) {
    try {
      const resp = await fetch('samples/sample_words.csv');
      const text = await resp.text();
      const parsedWords = parseCSV(text);
      
      const wordsWithStatus = parsedWords.map((w, idx) => ({
        id: idx + 1,
        word: w.word,
        meaning: cleanMeaningTag(w.meaning),
        phonetic: (w.phonetic && !w.phonetic.includes('TOEIC') && !w.phonetic.includes('単語') && !w.phonetic.includes('熟語')) ? w.phonetic : '',
        example: w.example || '',
        category: w.category || 'General',
        status: (statusMap && statusMap.has(w.word)) ? statusMap.get(w.word) : 'unseen'
      })).filter(w => w.word && w.meaning);

      await db.saveWordsBulk(wordsWithStatus);
      this.allWords = wordsWithStatus;
    } catch (e) {
      console.log('Sample load skipped:', e);
    }
  }

  /**
   * PC側でMicrosoft音声MP3を再生成した編集単語のフラグ・表記を非破壊同期
   */
  async syncBakedAudioOverrides() {
    const overrides = {
      614: {},
      1140: {},
      1215: { meaning: '電話をする' },
      1226: { meaning: 'まさに〜するところだ' },
      1232: { meaning: '忘れずに〜する' },
      1233: { meaning: '(電源を)オフにする、(水を)止める、(電気を)消す' },
      1234: { meaning: '(電源を)オンにする、(水を)出す、(電気を)点ける' },
      1246: { word: 'on X basis', meaning: 'Xごとに、Xベースで' },
      1251: { word: 'in a line' },
      1252: { meaning: '伝言を残す' },
      1253: { word: 'not only X but also Y' },
      1271: { word: 'in response to' },
      1274: { meaning: 'どうぞ〜してください、〜していただいて結構です' },
      1289: { meaning: '〜に尽力している、〜に特化した' },
      1293: { word: 'ahead of schedule' },
      1296: { meaning: '〜に適している、〜にぴったりだ' },
      1325: { word: 'along the way' },
      1329: { word: 'be eager to do' },
      1336: { word: 'get in touch with' },
      1345: { meaning: '〜のおかげで' },
      1352: { meaning: '〜の期間中ずっと、〜の間中ずっと' },
      1359: { word: 'on such short notice' },
      1360: { word: 'place an emphasis on' },
      1370: { word: 'be running low' },
      1388: { word: 'pass on X to Y' },
      1390: { meaning: '(PC上で情報を)引き出す、(車が)停まる' },
      1394: { meaning: '(新しい環境等に慣れて)落ち着く、慣れる' },
      1411: { meaning: '〜にご注目ください' },
      1413: { meaning: '(合意等に)達する、(考え等が)浮かぶ、(総額が)〜になる' },
      1417: { meaning: '注文を処理する、注文に応じる' },
      1419: { meaning: '(仕事を)片付ける、終える、やり通す' },
      1430: { word: 'make a point of doing' },
      1436: { meaning: '(アイデアや計画等を)出す、提案する' },
      1437: { meaning: '(電話を)〜につなぐ' },
      1438: { meaning: 'ご安心ください' },
      1450: { meaning: '〜を断る、(音量や温度を)下げる' },
      1451: { meaning: '〜だと判明する、わかる' },
      1454: { meaning: '行動方針、一連の行動' },
      1455: { meaning: '豊富な' },
      1470: { meaning: '完全に停止する' },
      1520: { meaning: '〜の言葉をそのまま信じる、〜の言葉をうのみにする' },
      1522: { meaning: 'Xを当然のことと考える、Xを当たり前だと思う' },
      1524: { word: 'take X up on Y' }
    };

    const existing = await db.getAllWords();
    const toUpdate = [];
    for (const w of existing) {
      const patch = overrides[w.id];
      if (!patch) continue;
      if (patch.word) w.word = patch.word;
      if (patch.meaning) w.meaning = patch.meaning;
      w.readEn = '';
      w.readJa = '';
      w.useEditedTtsEn = false;
      w.useEditedTtsJa = false;
      w.editedEn = false;
      w.editedJa = false;
      toUpdate.push(w);
    }

    if (toUpdate.length > 0) {
      await db.saveWordsBulk(toUpdate);
      this.allWords = await db.getAllWords();
    }
  }

  /**
   * 既存の学習記録を1件も消さずに、sample_words.csv の新規追加分（金の熟語等）だけを非破壊マージ
   */
  async mergeNewBuiltinWords() {
    try {
      const resp = await fetch(`samples/sample_words.csv?v=${MERGED_PACK_VERSION}`);
      const text = await resp.text();
      const parsedWords = parseCSV(text);

      const existing = await db.getAllWords();
      const existingById = new Map(existing.map(w => [w.id, w]));
      const existingWordSet = new Set(existing.map(w => (w.word || '').trim().toLowerCase()));

      // ユーザーが以前追加したカスタム単語が 1185〜1535 のIDを使っていた場合は 2000以降へ安全退避
      let nextRelocId = Math.max(2000, existing.reduce((m, w) => Math.max(m, Number(w.id) || 0), 0) + 1);
      const relocatedCarryoverMap = new Map();
      for (const w of existing) {
        if (w.id > 1184 && w.id <= BUILTIN_WORD_MAX_ID && w.isCustom) {
          const oldId = w.id;
          const newId = nextRelocId++;
          await db.deleteWord(oldId);
          w.id = newId;
          await db.saveWord(w);
          existingById.delete(oldId);
          existingById.set(newId, w);
          relocatedCarryoverMap.set(oldId, newId);
        }
      }
      if (relocatedCarryoverMap.size > 0) {
        const carryovers = await db.getState('carryover_ids', []);
        const updated = carryovers.map(id => relocatedCarryoverMap.get(id) || id);
        await db.setState('carryover_ids', updated);
      }

      const toAdd = [];
      parsedWords.forEach((w, idx) => {
        const id = idx + 1;
        const normWord = (w.word || '').trim().toLowerCase();
        if (!normWord || !w.meaning) return;
        if (existingById.has(id) || existingWordSet.has(normWord)) return;

        toAdd.push({
          id,
          word: w.word,
          meaning: cleanMeaningTag(w.meaning),
          phonetic: (w.phonetic && !w.phonetic.includes('TOEIC') && !w.phonetic.includes('単語') && !w.phonetic.includes('熟語')) ? w.phonetic : '',
          example: w.example || '',
          category: w.category || '金の熟語',
          status: 'unseen'
        });
        existingWordSet.add(normWord);
      });

      if (toAdd.length > 0) {
        await db.saveWordsBulk(toAdd);
        this.allWords = await db.getAllWords();
        console.log(`[App] Non-destructively merged ${toAdd.length} new builtin idioms.`);
      }
    } catch (e) {
      console.log('Merge new builtin words skipped:', e);
    }
  }

  /**
   * 学習データをJSONファイルとして書き出し（スマホ共有シート優先・PCはダウンロード）
   */
  async exportBackupJSON() {
    try {
      const words = await db.getAllWords();
      const logicalDate = engine.getLogicalDate();
      const stateKeys = [
        'data_version',
        'carryover_ids',
        'streak_count',
        'last_streak_date',
        'last_logical_date',
        'last_day_study_deck',
        `deck_${logicalDate}`
      ];
      const appState = {};
      for (const k of stateKeys) {
        const val = await db.getState(k, null);
        if (val !== null) appState[k] = val;
      }

      const payload = {
        app: 'VocabMaster',
        backupVersion: 1,
        exportedAt: new Date().toISOString(),
        wordCount: words.length,
        words,
        appState
      };

      const jsonStr = JSON.stringify(payload);
      const now = new Date();
      const ymd = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;
      const filename = `vocab_backup_${ymd}.json`;
      const blob = new Blob([jsonStr], { type: 'application/json' });

      // スマホの共有シート（LINE Keepメモ・Googleドライブ等へ直接送信）を優先
      if (navigator.share && navigator.canShare) {
        try {
          const file = new File([blob], filename, { type: 'application/json' });
          if (navigator.canShare({ files: [file] })) {
            await navigator.share({
              title: 'VocabMaster 学習データバックアップ',
              files: [file]
            });
            return;
          }
        } catch (shareErr) {
          // ユーザーキャンセルの場合はダウンロードせず終了
          if (shareErr && shareErr.name === 'AbortError') return;
        }
      }

      // フォールバック: 通常ファイルダウンロード
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      alert('バックアップの作成に失敗しました: ' + (err.message || err));
    }
  }

  /**
   * JSONバックアップファイルから学習データを復元
   */
  async importBackupJSON(file) {
    try {
      const text = await file.text();
      const data = JSON.parse(text);

      if (!data || !Array.isArray(data.words) || data.words.length === 0) {
        alert('有効な VocabMaster のバックアップファイルではありません。');
        return;
      }

      const exportedStr = data.exportedAt
        ? new Date(data.exportedAt).toLocaleString('ja-JP')
        : '不明';
      const masteredCount = data.words.filter(w => w.status === 'mastered').length;
      const learnedCount = data.words.filter(w => w.status === 'learned' || w.status === 'weekly_pending').length;

      const ok = confirm(
        `バックアップから学習データを復元しますか？\n\n` +
        `・保存日時: ${exportedStr}\n` +
        `・収録単語: ${data.words.length} 語\n` +
        `・暗記済み: ${masteredCount} 語 / 学習済み: ${learnedCount} 語\n\n` +
        `※現在のこの端末の学習データは上書きされます。`
      );
      if (!ok) return;

      await db.clearAllWords();
      await db.saveWordsBulk(data.words);

      if (data.appState && typeof data.appState === 'object') {
        for (const [k, v] of Object.entries(data.appState)) {
          await db.setState(k, v);
        }
      }
      await db.setState('data_version', DATA_VERSION);

      // 途中進行フラグをリセットして綺麗に再開
      await db.setState('day_study_started_at', null);
      await db.setState('day_study_round_failed_ids', null);
      await db.setState('day_study_current_index', 0);
      await db.setState('day_study_round_results', {});

      this.allWords = await db.getAllWords();
      this.currentMode = AppMode.DAY_STUDY;
      await this.setupDeck();
      await this.updateDashboardStats();
      await this.updateStreakUI();

      alert(`復元が完了しました！\n（暗記済み ${masteredCount}語 / 学習済み ${learnedCount}語）`);
    } catch (err) {
      alert('バックアップの読み込みに失敗しました。\n正しいJSONファイルを選択してください。');
    }
  }

  async openAddWordModal() {
    if (!this.addWordModal) return;
    if (this.addWordFeedback) this.addWordFeedback.style.display = 'none';
    this.addWordModal.classList.add('open');
    await this.renderRecentCustomWords();
    if (this.inputNewWord) {
      setTimeout(() => this.inputNewWord.focus(), 100);
    }
  }

  openEditWordModal() {
    if (!this.editWordModal || !this.queue || this.currentIndex >= this.queue.length) return;
    const item = this.queue[this.currentIndex];
    if (!item) return;

    if (this.currentMode === AppMode.SPEED_TEST && !this.isSpeedPaused) {
      this.pauseSpeedMode(false);
    }

    if (this.inputEditWord) this.inputEditWord.value = item.word || '';
    if (this.inputEditReadEn) this.inputEditReadEn.value = item.readEn || '';
    if (this.inputEditMeaning) this.inputEditMeaning.value = item.meaning || '';
    if (this.inputEditReadJa) this.inputEditReadJa.value = item.readJa || '';
    if (this.inputEditPhonetic) this.inputEditPhonetic.value = item.phonetic || '';
    if (this.inputEditExample) this.inputEditExample.value = item.example || '';

    this.editWordModal.classList.add('open');
    if (this.inputEditWord) {
      setTimeout(() => this.inputEditWord.focus(), 100);
    }
  }

  async handleSaveEditedWord() {
    if (!this.queue || this.currentIndex >= this.queue.length) return;
    const item = this.queue[this.currentIndex];
    if (!item) return;

    const newWord = (this.inputEditWord ? this.inputEditWord.value : '').trim();
    const newReadEn = (this.inputEditReadEn ? this.inputEditReadEn.value : '').trim();
    const newMeaning = (this.inputEditMeaning ? this.inputEditMeaning.value : '').trim();
    const newReadJa = (this.inputEditReadJa ? this.inputEditReadJa.value : '').trim();
    const newPhonetic = (this.inputEditPhonetic ? this.inputEditPhonetic.value : '').trim();
    const newExample = (this.inputEditExample ? this.inputEditExample.value : '').trim();

    if (!newWord || !newMeaning) return;

    const enWordChanged = newWord !== (item.word || '').trim();
    const jaMeaningChanged = newMeaning !== (item.meaning || '').trim();
    const useTtsEn = Boolean(newReadEn || enWordChanged || item.useEditedTtsEn);
    const useTtsJa = Boolean(newReadJa || jaMeaningChanged || item.useEditedTtsJa);

    item.word = newWord;
    item.readEn = newReadEn;
    item.meaning = newMeaning;
    item.readJa = newReadJa;
    item.phonetic = newPhonetic;
    item.example = newExample;
    item.useEditedTtsEn = useTtsEn;
    item.useEditedTtsJa = useTtsJa;
    item.editedEn = false;
    item.editedJa = false;
    item.updatedAt = Date.now();

    await db.saveWord(item);

    // メモリ上の allWords にも反映
    const idxAll = this.allWords.findIndex(w => w.id === item.id);
    if (idxAll !== -1) {
      this.allWords[idxAll] = { ...this.allWords[idxAll], ...item };
    }

    if (this.editWordModal) this.editWordModal.classList.remove('open');
    speechService.markNeedsReset();
    if (useTtsEn) {
      speechService.prefetchDynamicText('en', this.getSpeakTextEn(item));
    }
    if (useTtsJa) {
      speechService.prefetchDynamicText('ja', this.getSpeakTextJa(item));
    }

    // GitHubトークン連携済みなら、裏側で自動的に本物のMicrosoft音声MP3を生成
    const enToCloud = useTtsEn ? this.getSpeakTextEn(item) : '';
    const jaToCloud = useTtsJa ? this.getSpeakTextJa(item) : '';
    if (enToCloud || jaToCloud) {
      this.triggerCloudMicrosoftAudio(item, enToCloud, jaToCloud);
    }

    const wasRevealed = this.isRevealed;
    this.showCurrentWord(false);
    if (wasRevealed) {
      this.isRevealed = true;
      this.meaningContainer.style.display = 'flex';
    }
  }

  async handleAddCustomWord() {
    const wordText = (this.inputNewWord ? this.inputNewWord.value : '').trim();
    const meaningText = (this.inputNewMeaning ? this.inputNewMeaning.value : '').trim();
    const exampleText = (this.inputNewExample ? this.inputNewExample.value : '').trim();

    if (!wordText || !meaningText) return;

    this.allWords = await db.getAllWords();
    const normalized = wordText.toLowerCase();
    const existing = this.allWords.find(w => (w.word || '').trim().toLowerCase() === normalized);

    if (existing) {
      const statusLabelMap = {
        mastered: '暗記済み',
        learned: '学習済み',
        weekly_pending: '学習済み',
        learning: '学習中',
        unseen: '未着手',
        new: '未着手'
      };
      const curLabel = statusLabelMap[existing.status] || '未着手';
      const shouldReset = confirm(
        `「${existing.word}」（${cleanMeaningTag(existing.meaning)}）はすでに登録されています（現在: ${curLabel}）。\n\n` +
        `【学習中】に戻して本日の学習デッキに組み込みますか？`
      );
      if (!shouldReset) return;

      existing.status = 'learning';
      existing.learnedStage = 0;
      if (exampleText) {
        existing.example = existing.example ? `${existing.example} / ${exampleText}` : exampleText;
      }
      await db.saveWord(existing);

      const carryovers = await db.getState('carryover_ids', []);
      if (!carryovers.includes(existing.id)) {
        carryovers.unshift(existing.id);
        await db.setState('carryover_ids', carryovers);
      }

      await this.refreshAfterWordMutation(existing.id);
      this.showAddWordFeedback(`「${existing.word}」を【学習中】に戻してデッキに追加しました！`);
      this.clearAddWordInputs();
      return;
    }

    // 新規ID採番（事前生成MP3領域 1〜1535 と絶対に衝突しないように 1536 以降を採番）
    const maxId = this.allWords.reduce((max, w) => Math.max(max, Number(w.id) || 0), BUILTIN_WORD_MAX_ID);
    const newWord = {
      id: maxId + 1,
      word: wordText,
      meaning: cleanMeaningTag(meaningText),
      phonetic: '',
      example: exampleText,
      category: '追加単語',
      status: 'learning',
      learnedStage: 0,
      isCustom: true,
      createdAt: Date.now()
    };

    await db.saveWord(newWord);

    // 持ち越しリスト先頭に追加（本日の日中スキマ学習へ最優先で組み込む）
    const carryovers = await db.getState('carryover_ids', []);
    carryovers.unshift(newWord.id);
    await db.setState('carryover_ids', carryovers);

    await this.refreshAfterWordMutation(newWord.id);
    this.triggerCloudMicrosoftAudio(newWord, newWord.word, newWord.meaning);
    this.showAddWordFeedback(`「${newWord.word}」を追加しました！（続けて入力できます）`);
    this.clearAddWordInputs();
    await this.renderRecentCustomWords();
  }

  getGitHubToken() {
    return (localStorage.getItem('vocab_gh_token') || '').trim();
  }

  updateGitHubTokenUI() {
    const hasToken = Boolean(this.getGitHubToken());
    if (this.ghTokenStatus) {
      this.ghTokenStatus.textContent = hasToken
        ? '状態: 連携中（編集・追加時に自動でMicrosoft音声を生成）'
        : '状態: 未連携';
      this.ghTokenStatus.style.color = hasToken ? '#34d399' : '#94a3b8';
    }
    if (this.btnClearGhToken) {
      this.btnClearGhToken.style.display = hasToken ? 'inline-flex' : 'none';
    }
    if (this.btnCloudSyncAll) {
      this.btnCloudSyncAll.style.display = hasToken ? 'block' : 'none';
    }
  }

  /**
   * GitHub Actions (regen-audio.yml) を裏側で起動して本物のMicrosoft音声MP3を自動生成
   */
  async triggerCloudMicrosoftAudio(item, enText = '', jaText = '', silent = true) {
    const token = this.getGitHubToken();
    if (!token || !item || !item.id) return false;
    const cleanEn = (enText || '').trim();
    const cleanJa = (jaText || '').trim();
    if (!cleanEn && !cleanJa) return false;

    const reqVer = Date.now();
    try {
      const resp = await fetch(
        'https://api.github.com/repos/O3ka4ki/vocab-app/actions/workflows/regen-audio.yml/dispatches',
        {
          method: 'POST',
          headers: {
            'Accept': 'application/vnd.github+json',
            'Authorization': `Bearer ${token}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            ref: 'main',
            inputs: {
              word_id: String(item.id),
              en_text: cleanEn,
              ja_text: cleanJa,
              version: String(reqVer)
            }
          })
        }
      );

      if (!resp.ok) {
        if (!silent) {
          alert(`GitHub Actions 起動に失敗しました (HTTP ${resp.status})。\nトークンの権限（Actions: Read and write）をご確認ください。`);
        }
        return false;
      }

      if (cleanEn) item.cloudAudioVerEn = reqVer;
      if (cleanJa) item.cloudAudioVerJa = reqVer;
      await db.saveWord(item);
      const idxAll = this.allWords.findIndex(w => w.id === item.id);
      if (idxAll !== -1) this.allWords[idxAll] = { ...this.allWords[idxAll], ...item };

      // 約75秒後・130秒後に自動チェックして、生成完了していればMicrosoft音声へ自動切替
      const poll = async () => {
        await speechService.loadCustomAudioVersions();
        await this.reconcileCloudMicrosoftAudio();
      };
      setTimeout(poll, 75000);
      setTimeout(poll, 130000);
      return true;
    } catch (e) {
      if (!silent) alert('通信エラーによりGitHub Actionsを起動できませんでした。');
      return false;
    }
  }

  /**
   * クラウド生成済みのMicrosoft音声MP3が反映されていたら、自動的に編集TTSフラグを解除して本物MP3へ切替
   */
  async reconcileCloudMicrosoftAudio() {
    if (!this.allWords || this.allWords.length === 0) return 0;
    const toSave = [];
    for (const w of this.allWords) {
      let changed = false;
      const serverEnVer = speechService.getAudioVersion('en', w.id);
      const serverJaVer = speechService.getAudioVersion('ja', w.id);

      if (w.cloudAudioVerEn && serverEnVer >= w.cloudAudioVerEn) {
        w.useEditedTtsEn = false;
        w.readEn = '';
        w.cloudAudioVerEn = 0;
        changed = true;
      }
      if (w.cloudAudioVerJa && serverJaVer >= w.cloudAudioVerJa) {
        w.useEditedTtsJa = false;
        w.readJa = '';
        w.cloudAudioVerJa = 0;
        changed = true;
      }
      if (changed) {
        toSave.push(w);
        const qItem = (this.queue || []).find(q => q.id === w.id);
        if (qItem) Object.assign(qItem, w);
      }
    }
    if (toSave.length > 0) {
      await db.saveWordsBulk(toSave);
    }
    return toSave.length;
  }

  /**
   * すでに編集済みで未反映の単語・カスタム単語をまとめてMicrosoft音声生成キューへ送信
   */
  async syncAllPendingCloudAudio() {
    if (!this.getGitHubToken()) return;
    this.allWords = await db.getAllWords();
    await speechService.loadCustomAudioVersions();
    await this.reconcileCloudMicrosoftAudio();

    const targets = [];
    for (const w of this.allWords) {
      const needEn = Boolean(w.useEditedTtsEn || (w.readEn && w.readEn.trim()) || (w.id > BUILTIN_WORD_MAX_ID && !speechService.hasPrebakedAudio('en', w.id)));
      const needJa = Boolean(w.useEditedTtsJa || (w.readJa && w.readJa.trim()) || (w.id > BUILTIN_WORD_MAX_ID && !speechService.hasPrebakedAudio('ja', w.id)));
      if (needEn || needJa) {
        targets.push({
          item: w,
          enText: needEn ? this.getSpeakTextEn(w) : '',
          jaText: needJa ? this.getSpeakTextJa(w) : ''
        });
      }
    }

    if (targets.length === 0) {
      alert('未反映の編集音声・カスタム単語はありません（すべてMicrosoft音声になっています）。');
      return;
    }

    if (!confirm(`未反映の ${targets.length} 語をクラウドでMicrosoft音声化しますか？\n（1語あたり約1分で順次反映されます）`)) {
      return;
    }

    if (this.btnCloudSyncAll) {
      this.btnCloudSyncAll.disabled = true;
      this.btnCloudSyncAll.textContent = `送信中... (0 / ${targets.length})`;
    }

    let okCount = 0;
    for (let i = 0; i < targets.length; i++) {
      const t = targets[i];
      const ok = await this.triggerCloudMicrosoftAudio(t.item, t.enText, t.jaText, i > 0);
      if (ok) okCount++;
      if (this.btnCloudSyncAll) {
        this.btnCloudSyncAll.textContent = `送信中... (${i + 1} / ${targets.length})`;
      }
      if (!ok && i === 0) break;
      await new Promise(r => setTimeout(r, 350));
    }

    if (this.btnCloudSyncAll) {
      this.btnCloudSyncAll.disabled = false;
      this.btnCloudSyncAll.textContent = '未反映の編集音声をまとめてMicrosoft音声化';
    }
    if (okCount > 0) {
      alert(`${okCount} 語のMicrosoft音声生成を開始しました！\n数分後にアプリを再読み込みすると自動で切り替わります。`);
    }
  }

  clearAddWordInputs() {
    if (this.inputNewWord) {
      this.inputNewWord.value = '';
      this.inputNewWord.focus();
    }
    if (this.inputNewMeaning) this.inputNewMeaning.value = '';
    if (this.inputNewExample) this.inputNewExample.value = '';
  }

  showAddWordFeedback(message) {
    if (!this.addWordFeedback) return;
    this.addWordFeedback.textContent = message;
    this.addWordFeedback.style.display = 'block';
  }

  async refreshAfterWordMutation(addedWordId = null) {
    this.allWords = await db.getAllWords();
    await this.updateDashboardStats();

    // 現在「日中スキマ学習」を開いている場合はデッキも即座に最新化
    if (this.currentMode === AppMode.DAY_STUDY) {
      const logicalDate = engine.getLogicalDate();
      const existingDeck = await db.getState(`deck_${logicalDate}`, null);
      const carryovers = await db.getState('carryover_ids', []);
      this.deck = engine.generateDailyDeck(this.allWords, carryovers, existingDeck);
      await db.setState(`deck_${logicalDate}`, this.deck);
      await db.setState('last_day_study_deck', this.deck);

      // もし現在のキューが空（対象なし状態）だった場合は即座に表示を更新
      if (this.queue.length === 0 && this.deck.wordIds.length > 0) {
        const wordMap = new Map(this.allWords.map(w => [w.id, w]));
        this.queue = this.deck.wordIds.map(id => wordMap.get(id)).filter(Boolean);
        this.currentIndex = 0;
        this.updateModeUI();
        this.showCurrentWord(false);
      } else if (addedWordId && this.deck.wordIds.includes(addedWordId) && !this.queue.some(w => w.id === addedWordId)) {
        const addedObj = this.allWords.find(w => w.id === addedWordId);
        if (addedObj) {
          this.queue.push(addedObj);
          this.updateModeUI();
          if (this.cardNum && this.currentIndex < this.queue.length) {
            this.cardNum.textContent = `${this.currentIndex + 1} / ${this.queue.length}`;
          }
        }
      }
    }
  }

  async renderRecentCustomWords() {
    if (!this.recentCustomSection || !this.recentCustomList) return;
    this.allWords = await db.getAllWords();
    const customWords = this.allWords
      .filter(w => w.isCustom || w.id > BUILTIN_WORD_MAX_ID)
      .sort((a, b) => (b.createdAt || b.id) - (a.createdAt || a.id));

    if (customWords.length === 0) {
      this.recentCustomSection.style.display = 'none';
      return;
    }

    this.recentCustomSection.style.display = 'flex';
    if (this.recentCustomCount) {
      this.recentCustomCount.textContent = `${customWords.length} 語`;
    }

    this.recentCustomList.innerHTML = '';
    customWords.slice(0, 15).forEach(w => {
      const row = document.createElement('div');
      row.className = 'recent-custom-item';
      row.innerHTML = `
        <div class="recent-custom-info">
          <span class="recent-custom-word">${escapeHTML(w.word)}</span>
          <span class="recent-custom-meaning">${escapeHTML(cleanMeaningTag(w.meaning))}</span>
        </div>
        <button type="button" class="btn-delete-custom" title="この単語を削除">削除</button>
      `;
      row.querySelector('.btn-delete-custom').addEventListener('click', async () => {
        if (!confirm(`追加した単語「${w.word}」を削除しますか？`)) return;
        await db.deleteWord(w.id);
        const carryovers = await db.getState('carryover_ids', []);
        await db.setState('carryover_ids', carryovers.filter(id => id !== w.id));

        const logicalDate = engine.getLogicalDate();
        const existingDeck = await db.getState(`deck_${logicalDate}`, null);
        if (existingDeck && Array.isArray(existingDeck.wordIds)) {
          existingDeck.wordIds = existingDeck.wordIds.filter(id => id !== w.id);
          await db.setState(`deck_${logicalDate}`, existingDeck);
          await db.setState('last_day_study_deck', existingDeck);
        }

        this.queue = this.queue.filter(q => q.id !== w.id);
        if (this.currentIndex >= this.queue.length && this.queue.length > 0) {
          this.currentIndex = this.queue.length - 1;
        }
        await this.renderRecentCustomWords();
        await this.updateDashboardStats();
        this.updateModeUI();
        this.showCurrentWord(false);
        this.showAddWordFeedback(`「${w.word}」を削除しました。`);
      });
      this.recentCustomList.appendChild(row);
    });
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const app = new VocabSwipeApp();
  app.start();
});
