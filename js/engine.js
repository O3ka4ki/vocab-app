/**
 * engine.js - 100単語メソッド＆進捗管理
 */

export const AppMode = {
  DAY_STUDY: 'day_study',           // ☀️ 日中スキマ学習 (最大100語・水増し無し)
  MORNING_TEST: 'morning_test',     // 🌅 翌朝の復習テスト (前日分のみ)
  RETENTION_3D: 'retention_3d',     // 📘 3日後定着テスト (最大50問)
  RETENTION_7D: 'retention_7d',     // 📗 7日後定着テスト (最大50問)
  CONFIRMATION_TEST: 'confirm_test', // 🎯 暗記済み確認テスト (古い順100問→ランダム)
  SPEED_TEST: 'speed_test',         // 💎 高速即答モード (0.5秒+0.7秒・最大50問)
  SCREENING: 'screening'            // 🔍 全体初回スクリーニング
};

export const SPEED_CONFIG = {
  THINK_MS: 500,    // 英語終了後から自動めくりまでの時間 (0.5秒)
  JUDGE_MS: 700,    // 日本語終了後からの判定猶予時間 (0.7秒)
  TEST_LIMIT: 50    // 1セットあたりの問題数
};

export const RETENTION_CONFIG = {
  STAGE_3D_DAYS: 3,
  STAGE_7D_DAYS: 7,
  TEST_LIMIT: 50
};

export class MethodEngine {
  constructor() {
    this.DAILY_LIMIT = 100;
  }

  getLogicalDate(now = new Date()) {
    const shifted = new Date(now.getTime() - 3 * 60 * 60 * 1000);
    const y = shifted.getFullYear();
    const m = String(shifted.getMonth() + 1).padStart(2, '0');
    const d = String(shifted.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  /**
   * 前日の論理日付を取得 (YYYY-MM-DD)
   */
  getYesterdayLogicalDate(now = new Date()) {
    const shifted = new Date(now.getTime() - 3 * 60 * 60 * 1000 - 24 * 60 * 60 * 1000);
    const y = shifted.getFullYear();
    const m = String(shifted.getMonth() + 1).padStart(2, '0');
    const d = String(shifted.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  /**
   * 基準タイムスタンプから現在までの論理経過日数を算出（午前3時区切り）
   * タイムスタンプ未設定の既存データは十分経過済み(9999日)とみなす
   */
  getLogicalDaysDiff(fromTimestamp, now = new Date()) {
    if (!fromTimestamp) return 9999;
    const fromStr = this.getLogicalDate(new Date(fromTimestamp));
    const toStr = this.getLogicalDate(now);
    const fromDay = new Date(`${fromStr}T00:00:00Z`).getTime();
    const toDay = new Date(`${toStr}T00:00:00Z`).getTime();
    return Math.floor((toDay - fromDay) / (24 * 60 * 60 * 1000));
  }

  getLogicalDayOfWeek(now = new Date()) {
    const shifted = new Date(now.getTime() - 3 * 60 * 60 * 1000);
    return shifted.getDay();
  }

  getRecommendedMode(now = new Date()) {
    const hour = now.getHours();
    if (hour >= 3 && hour < 12) return AppMode.MORNING_TEST;
    return AppMode.DAY_STUDY;
  }

  /**
   * ☀️ 日中スキマ学習デッキを生成 (最大100語・水増し無し)
   * 対象: 持ち越し + 未着手(unseen/new) + 学習中(learning) のみ
   * ※ 学習済み(learned) や 暗記済み(mastered) からの水増し補充は行わない
   */
  generateDailyDeck(allWords, carryoverIds = [], existingDeck = null, limit = this.DAILY_LIMIT) {
    const logicalDate = this.getLogicalDate();
    const wordMap = new Map(allWords.map(w => [w.id, w]));
    const targetLimit = Math.max(1, Number(limit) || this.DAILY_LIMIT);

    const isEligibleForDayStudy = (w) => {
      return w && w.status !== 'weekly_pending' && w.status !== 'learned' && w.status !== 'mastered' && w.status !== 'instant';
    };

    // 既存デッキが DAY_STUDY かつ 今日の日付の場合のみ再利用
    if (existingDeck && existingDeck.date === logicalDate && existingDeck.mode === AppMode.DAY_STUDY) {
      // 合格済み・暗記済み単語を除外
      let activeIds = (existingDeck.wordIds || []).filter(id => isEligibleForDayStudy(wordMap.get(id)));

      // 持ち越しに追加された単語があれば先頭側に組み込む
      const activeSet = new Set(activeIds);
      for (const cid of carryoverIds) {
        if (activeIds.length >= targetLimit) break;
        const w = wordMap.get(cid);
        if (isEligibleForDayStudy(w) && !activeSet.has(cid)) {
          activeIds.push(cid);
          activeSet.add(cid);
        }
      }

      // 上限を超えている場合はカット
      if (activeIds.length > targetLimit) {
        activeIds = activeIds.slice(0, targetLimit);
      }

      // 上限未満の場合は「未着手 → 学習中」の範囲内でのみ補充（水増し無し）
      if (activeIds.length < targetLimit) {
        const usedSet = new Set(activeIds);

        // ① 未着手(unseen/new)から補充
        const unseen = allWords.filter(w => (!w.status || w.status === 'unseen' || w.status === 'new') && !usedSet.has(w.id));
        const needed1 = targetLimit - activeIds.length;
        const newIds = unseen.slice(0, needed1).map(w => w.id);
        activeIds.push(...newIds);
        newIds.forEach(id => usedSet.add(id));

        // ② 未着手が足りなければ、学習中(learning)から補充
        if (activeIds.length < targetLimit) {
          const needed2 = targetLimit - activeIds.length;
          const learningWords = allWords.filter(w => w.status === 'learning' && !usedSet.has(w.id));
          this.shuffle(learningWords);
          const addIds = learningWords.slice(0, needed2).map(w => w.id);
          activeIds.push(...addIds);
        }
      }

      existingDeck.wordIds = activeIds;
      return existingDeck;
    }

    const selectedIds = [];
    const usedSet = new Set();

    // 1. 持ち越し単語（未習得のもののみ）
    for (const cid of carryoverIds) {
      if (selectedIds.length >= targetLimit) break;
      const w = wordMap.get(cid);
      if (isEligibleForDayStudy(w) && !usedSet.has(cid)) {
        selectedIds.push(cid);
        usedSet.add(cid);
      }
    }

    // 2. 新規・未着手単語（unseen/new）から補充
    if (selectedIds.length < targetLimit) {
      const needed1 = targetLimit - selectedIds.length;
      const unseen = allWords.filter(w => (!w.status || w.status === 'unseen' || w.status === 'new') && !usedSet.has(w.id));
      const newIds = unseen.slice(0, needed1).map(w => w.id);
      selectedIds.push(...newIds);
      newIds.forEach(id => usedSet.add(id));
    }

    // 3. 未着手単語が足りない場合は、学習中（learning）から補充（水増し無し）
    if (selectedIds.length < targetLimit) {
      const needed2 = targetLimit - selectedIds.length;
      const learningWords = allWords.filter(w => w.status === 'learning' && !usedSet.has(w.id));
      this.shuffle(learningWords);
      const addIds = learningWords.slice(0, needed2).map(w => w.id);
      selectedIds.push(...addIds);
    }

    // 選ばれた単語をシャッフル
    this.shuffle(selectedIds);

    return {
      date: logicalDate,
      mode: AppMode.DAY_STUDY,
      wordIds: selectedIds.slice(0, targetLimit),
      results: {}
    };
  }

  /**
   * 🌅 翌朝の復習テストデッキの生成
   * 内訳: 前日の日中スキマ学習で勉強した単語のみ（水増し・抜き打ち無し）
   */
  generateMorningDeck(allWords, yesterdayDeck = null, todayDeck = null, limit = null) {
    const logicalDate = this.getLogicalDate();
    const wordMap = new Map(allWords.map(w => [w.id, w]));
    let baseWordIds = [];

    if (yesterdayDeck && yesterdayDeck.wordIds && yesterdayDeck.wordIds.length > 0) {
      baseWordIds = [...yesterdayDeck.wordIds];
    } else if (todayDeck && todayDeck.wordIds && todayDeck.wordIds.length > 0) {
      baseWordIds = [...todayDeck.wordIds];
    }

    // 存在する単語IDのみに絞り、指定数（または全問）でシャッフル
    baseWordIds = baseWordIds.filter(id => wordMap.has(id));
    this.shuffle(baseWordIds);
    const maxCount = limit ? Math.max(1, Number(limit)) : baseWordIds.length;
    baseWordIds = baseWordIds.slice(0, maxCount);

    return {
      date: logicalDate,
      mode: AppMode.MORNING_TEST,
      wordIds: baseWordIds,
      reviewWordIds: [],
      morningResults: {}
    };
  }

  /**
   * 📘 学習済み・定着テスト（3日後・7日後）の待機＆受験可能統計を計算
   */
  getRetentionStats(allWords, now = new Date()) {
    const stage0Pool = [];
    const stage0Ready = [];
    let stage0MinRemaining = null;

    const stage1Pool = [];
    const stage1Ready = [];
    let stage1MinRemaining = null;

    for (const w of allWords) {
      if (w.status !== 'learned' && w.status !== 'weekly_pending') continue;
      const stage = w.learnedStage || 0;
      const refTime = w.learnedAt || w.updatedAt || 0;
      const elapsedDays = this.getLogicalDaysDiff(refTime, now);

      if (stage === 0) {
        stage0Pool.push(w);
        if (elapsedDays >= RETENTION_CONFIG.STAGE_3D_DAYS) {
          stage0Ready.push(w);
        } else {
          const rem = RETENTION_CONFIG.STAGE_3D_DAYS - elapsedDays;
          if (stage0MinRemaining === null || rem < stage0MinRemaining) {
            stage0MinRemaining = rem;
          }
        }
      } else {
        stage1Pool.push(w);
        if (elapsedDays >= RETENTION_CONFIG.STAGE_7D_DAYS) {
          stage1Ready.push(w);
        } else {
          const rem = RETENTION_CONFIG.STAGE_7D_DAYS - elapsedDays;
          if (stage1MinRemaining === null || rem < stage1MinRemaining) {
            stage1MinRemaining = rem;
          }
        }
      }
    }

    return {
      stage0Total: stage0Pool.length,
      stage0ReadyCount: stage0Ready.length,
      stage0MinRemaining,
      stage1Total: stage1Pool.length,
      stage1ReadyCount: stage1Ready.length,
      stage1MinRemaining
    };
  }

  /**
   * 📘📗 学習済み・定着テストデッキを生成 (3日後 / 7日後、各最大50問)
   * 対象期間を経過した単語を最も古いものから順に最大50問抽出し、出題順をシャッフルする
   */
  generateRetentionTestDeck(allWords, stage = 0, limit = RETENTION_CONFIG.TEST_LIMIT, now = new Date()) {
    const requiredDays = stage === 0 ? RETENTION_CONFIG.STAGE_3D_DAYS : RETENTION_CONFIG.STAGE_7D_DAYS;
    const mode = stage === 0 ? AppMode.RETENTION_3D : AppMode.RETENTION_7D;

    const eligible = allWords.filter(w => {
      if (w.status !== 'learned' && w.status !== 'weekly_pending') return false;
      const wStage = w.learnedStage || 0;
      if (stage === 0 ? wStage !== 0 : wStage < 1) return false;
      const refTime = w.learnedAt || w.updatedAt || 0;
      return this.getLogicalDaysDiff(refTime, now) >= requiredDays;
    });

    if (eligible.length === 0) {
      return {
        date: this.getLogicalDate(now),
        mode,
        stage,
        wordIds: [],
        results: {}
      };
    }

    // 一番古いものから順にソート
    eligible.sort((a, b) => {
      const timeA = a.learnedAt || a.updatedAt || 0;
      const timeB = b.learnedAt || b.updatedAt || 0;
      return timeA !== timeB ? timeA - timeB : a.id - b.id;
    });

    // 古い順に最大50問を選び、出題順をシャッフル
    const selectedIds = eligible.slice(0, limit).map(w => w.id);
    this.shuffle(selectedIds);

    return {
      date: this.getLogicalDate(now),
      mode,
      stage,
      wordIds: selectedIds,
      results: {}
    };
  }

  /**
   * 🎯 暗記済み確認テストデッキを生成 (👑 暗記済み + 💎 即答済み が対象)
   * 最も古いもの（最終テスト/暗記日時が古い順）から100問を選び、そこからランダム順で出題
   */
  generateConfirmationTestDeck(allWords, limit = 100) {
    const pool = allWords.filter(w => w.status === 'mastered' || w.status === 'instant');
    if (pool.length === 0) {
      return {
        date: this.getLogicalDate(),
        mode: AppMode.CONFIRMATION_TEST,
        wordIds: [],
        results: {}
      };
    }

    // 一番古いものから順にソート（最終テスト日時 → 暗記日時 → 更新日時 → ID）
    const getOrderTime = (w) => w.lastTestedAt || w.instantAt || w.masteredAt || w.updatedAt || 0;
    pool.sort((a, b) => {
      const diff = getOrderTime(a) - getOrderTime(b);
      return diff !== 0 ? diff : a.id - b.id;
    });

    // 一番古い順に最大100問を選び、出題順をランダムにシャッフル
    const selectedIds = pool.slice(0, limit).map(w => w.id);
    this.shuffle(selectedIds);

    return {
      date: this.getLogicalDate(),
      mode: AppMode.CONFIRMATION_TEST,
      wordIds: selectedIds,
      results: {}
    };
  }

  /**
   * 💎 高速即答モードデッキを生成 (👑 暗記済み のみ対象・古い順から最大50問→ランダム)
   */
  generateSpeedTestDeck(allWords, limit = SPEED_CONFIG.TEST_LIMIT) {
    const pool = allWords.filter(w => w.status === 'mastered');
    if (pool.length === 0) {
      return {
        date: this.getLogicalDate(),
        mode: AppMode.SPEED_TEST,
        wordIds: [],
        results: {}
      };
    }

    const getOrderTime = (w) => w.lastTestedAt || w.masteredAt || w.updatedAt || 0;
    pool.sort((a, b) => {
      const diff = getOrderTime(a) - getOrderTime(b);
      return diff !== 0 ? diff : a.id - b.id;
    });

    const selectedIds = pool.slice(0, limit).map(w => w.id);
    this.shuffle(selectedIds);

    return {
      date: this.getLogicalDate(),
      mode: AppMode.SPEED_TEST,
      wordIds: selectedIds,
      results: {}
    };
  }

  shuffle(array) {
    for (let i = array.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [array[i], array[j]] = [array[j], array[i]];
    }
    return array;
  }
}

export const engine = new MethodEngine();
