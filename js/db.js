/**
 * db.js - IndexedDB 単語・デッキ永続化（マルチプロフィール対応）
 * URLパラメータ ?user=xxx で端末内DBを完全分離し、一度開けばホーム画面起動でも記憶する
 */
const DEFAULT_DB_NAME = 'Method100DB';
const PROFILE_STORAGE_KEY = 'vocab_active_profile';
const DB_VERSION = 1;

function generateRandomProfileId() {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let id = 'u_';
  const bytes = new Uint8Array(8);
  if (window.crypto && window.crypto.getRandomValues) {
    window.crypto.getRandomValues(bytes);
    for (const b of bytes) id += chars[b % chars.length];
  } else {
    for (let i = 0; i < 8; i++) id += chars[Math.floor(Math.random() * chars.length)];
  }
  return id;
}

function resolveActiveProfile() {
  try {
    const params = new URLSearchParams(window.location.search);
    const rawParam = params.get('user');
    const isGuestFlag = params.get('guest') === '1';
    const stored = localStorage.getItem(PROFILE_STORAGE_KEY) || '';

    // グループLINE等の共通共有リンク (?user=new / ?user=auto / ?guest=1)
    if (isGuestFlag || rawParam === 'new' || rawParam === 'auto' || rawParam === 'random') {
      // すでにこの端末にIDが割り当て済みならそのまま維持（同じリンクを再度踏んでも進捗が消えない）
      const profileId = stored || generateRandomProfileId();
      localStorage.setItem(PROFILE_STORAGE_KEY, profileId);
      try {
        const url = new URL(window.location.href);
        url.searchParams.delete('guest');
        url.searchParams.set('user', profileId);
        window.history.replaceState(null, '', url.toString());
      } catch (e) {}
      return profileId;
    }

    if (rawParam !== null) {
      const trimmed = rawParam.trim();
      if (!trimmed || trimmed === 'default' || trimmed === 'owner') {
        localStorage.removeItem(PROFILE_STORAGE_KEY);
        return '';
      }
      const safe = trimmed.replace(/[^a-zA-Z0-9_\-\u3040-\u30ff\u4e00-\u9fff]/g, '').slice(0, 32);
      if (safe) {
        localStorage.setItem(PROFILE_STORAGE_KEY, safe);
        return safe;
      }
    }
    return stored;
  } catch (e) {
    return '';
  }
}

export const ACTIVE_PROFILE = resolveActiveProfile();
export const IS_GUEST_PROFILE = ACTIVE_PROFILE.length > 0;
const DB_NAME = IS_GUEST_PROFILE ? `${DEFAULT_DB_NAME}_profile_${ACTIVE_PROFILE}` : DEFAULT_DB_NAME;

class MethodDB {
  constructor() {
    this.db = null;
  }

  async init() {
    if (this.db) return this.db;

    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        this.db = req.result;
        resolve(this.db);
      };
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains('words')) {
          db.createObjectStore('words', { keyPath: 'id', autoIncrement: true });
        }
        if (!db.objectStoreNames.contains('app_state')) {
          db.createObjectStore('app_state', { keyPath: 'key' });
        }
      };
    });
  }

  async getAllWords() {
    await this.init();
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(['words'], 'readonly');
      const store = tx.objectStore('words');
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  }

  async saveWordsBulk(words) {
    await this.init();
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(['words'], 'readwrite');
      const store = tx.objectStore('words');
      for (const w of words) {
        store.put(w);
      }
      tx.oncomplete = () => resolve(words.length);
      tx.onerror = () => reject(tx.error);
    });
  }

  async saveWord(word) {
    await this.init();
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(['words'], 'readwrite');
      const store = tx.objectStore('words');
      const req = store.put(word);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async deleteWord(id) {
    await this.init();
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(['words'], 'readwrite');
      const store = tx.objectStore('words');
      const req = store.delete(id);
      req.onsuccess = () => resolve(true);
      req.onerror = () => reject(req.error);
    });
  }

  async clearAllWords() {
    await this.init();
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(['words', 'app_state'], 'readwrite');
      tx.objectStore('words').clear();
      tx.objectStore('app_state').clear();
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  }

  async getState(key, defaultValue = null) {
    await this.init();
    return new Promise((resolve) => {
      const tx = this.db.transaction(['app_state'], 'readonly');
      const store = tx.objectStore('app_state');
      const req = store.get(key);
      req.onsuccess = () => resolve(req.result ? req.result.value : defaultValue);
      req.onerror = () => resolve(defaultValue);
    });
  }

  async setState(key, value) {
    await this.init();
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(['app_state'], 'readwrite');
      const store = tx.objectStore('app_state');
      const req = store.put({ key, value });
      req.onsuccess = () => resolve(true);
      req.onerror = () => reject(req.error);
    });
  }
}

export const db = new MethodDB();
