/* Stockage local IndexedDB. Rien ne quitte le téléphone.
   RÈGLE pour les futures versions : ne jamais supprimer un magasin ni vider de données dans
   onupgradeneeded ; uniquement ajouter (nouveaux magasins / index) pour ne rien perdre. */
(function (root) {
  'use strict';
  const DB_NAME = root.DEPENSES_DB_NAME || 'depenses'; // surchargé uniquement par la page de tests
  const DB_VERSION = 1;
  const STORES = ['expenses', 'categories', 'recurring', 'meta'];

  const DEFAULT_CATEGORIES = [
    ['courses', 'Courses', '🛒'], ['restos', 'Restos/sorties', '🍽️'], ['transport', 'Transport', '🚇'],
    ['logement', 'Logement', '🏠'], ['abonnements', 'Abonnements', '📺'], ['sport', 'Sport', '🏃'],
    ['sante', 'Santé', '🩺'], ['shopping', 'Shopping', '🛍️'], ['voyages', 'Voyages', '✈️'], ['autre', 'Autre', '📦'],
  ].map(([id, name, emoji], i) => ({ id, name, emoji, order: i, archived: false }));

  let dbPromise = null;

  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('expenses')) {
          const s = db.createObjectStore('expenses', { keyPath: 'id' });
          s.createIndex('date', 'date');
        }
        if (!db.objectStoreNames.contains('categories')) db.createObjectStore('categories', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('recurring')) db.createObjectStore('recurring', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
      };
      req.onsuccess = () => {
        const db = req.result;
        // Si une autre version de l'app (autre onglet) doit migrer, on lui laisse la place.
        db.onversionchange = () => { db.close(); dbPromise = null; };
        resolve(db);
      };
      req.onerror = () => reject(req.error);
      req.onblocked = () => console.warn('Base bloquée par un autre onglet');
    });
    return dbPromise;
  }

  function reqP(req) {
    return new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
  }
  function txDone(tx) {
    return new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error || new Error('Transaction annulée')); });
  }

  async function getAll(store) {
    const db = await open();
    return reqP(db.transaction(store).objectStore(store).getAll());
  }
  async function get(store, key) {
    const db = await open();
    return reqP(db.transaction(store).objectStore(store).get(key));
  }
  async function put(store, value) {
    const db = await open();
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).put(value);
    return txDone(tx);
  }
  async function putMany(store, values) {
    const db = await open();
    const tx = db.transaction(store, 'readwrite');
    const s = tx.objectStore(store);
    values.forEach((v) => s.put(v));
    return txDone(tx);
  }
  async function del(store, key) {
    const db = await open();
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).delete(key);
    return txDone(tx);
  }

  async function getMeta(key, fallback) {
    const r = await get('meta', key);
    return r ? r.value : fallback;
  }
  function setMeta(key, value) { return put('meta', { key, value }); }

  function uid() {
    if (root.crypto && crypto.randomUUID) return crypto.randomUUID();
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  }

  /** Premier lancement : catégories par défaut. Ne touche jamais à des données existantes. */
  async function init() {
    const db = await open();
    const tx = db.transaction(['categories', 'meta'], 'readwrite');
    const meta = tx.objectStore('meta');
    const cats = tx.objectStore('categories');
    meta.get('initialized').onsuccess = (ev) => {
      if (ev.target.result) return;
      cats.count().onsuccess = (e2) => {
        if (e2.target.result === 0) DEFAULT_CATEGORIES.forEach((c) => cats.put(c));
        meta.put({ key: 'initialized', value: true });
        meta.put({ key: 'installedAt', value: root.Core.todayISO() });
      };
    };
    return txDone(tx);
  }

  /** Ajoute les dépenses récurrentes échues, dans une seule transaction (pas de doublon,
      même si l'app est ouverte dans deux onglets en même temps). Renvoie le nombre ajouté. */
  async function applyRecurring(today) {
    const db = await open();
    const tx = db.transaction(['recurring', 'expenses'], 'readwrite');
    const recs = tx.objectStore('recurring');
    const exps = tx.objectStore('expenses');
    let added = 0;
    recs.getAll().onsuccess = (ev) => {
      for (const rec of ev.target.result) {
        const { expenses, nextMonth } = root.Core.dueOccurrences(rec, today);
        if (nextMonth === rec.nextMonth) continue;
        for (const e of expenses) {
          // add() échoue si l'id existe déjà : on ignore cette erreur précise (aucun doublon).
          const r = exps.add(e);
          r.onsuccess = () => { added++; };
          r.onerror = (err) => { err.preventDefault(); err.stopPropagation(); };
        }
        recs.put(Object.assign({}, rec, { nextMonth }));
      }
    };
    await txDone(tx);
    return added;
  }

  async function exportAll() {
    const [expenses, categories, recurring, meta] = await Promise.all(STORES.map(getAll));
    const m = Object.fromEntries(meta.map((x) => [x.key, x.value]));
    return {
      format: root.Core.BACKUP_FORMAT, version: 1, exportedAt: new Date().toISOString(),
      categories, expenses, recurring,
      settings: { budgets: m.budgets || { total: null, byCat: {} } },
    };
  }

  /** Restauration complète : remplace tout, en une transaction (tout ou rien). */
  async function replaceAll(data) {
    const db = await open();
    const tx = db.transaction(STORES, 'readwrite');
    const done = txDone(tx);
    try {
      ['expenses', 'categories', 'recurring'].forEach((s) => tx.objectStore(s).clear());
      data.categories.forEach((c) => tx.objectStore('categories').put(c));
      data.expenses.forEach((e) => tx.objectStore('expenses').put(e));
      data.recurring.forEach((r) => tx.objectStore('recurring').put(r));
      const meta = tx.objectStore('meta');
      meta.put({ key: 'budgets', value: (data.settings && data.settings.budgets) || { total: null, byCat: {} } });
      meta.put({ key: 'initialized', value: true });
      meta.put({ key: 'lastBackup', value: root.Core.todayISO() }); // on vient de charger une sauvegarde
    } catch (e) {
      tx.abort(); // une seule donnée invalide : on annule tout, rien n'est effacé
      done.catch(() => {});
      throw e;
    }
    return done;
  }

  root.DB = { open, init, getAll, get, put, putMany, del, getMeta, setMeta, uid, applyRecurring, exportAll, replaceAll, DEFAULT_CATEGORIES, DB_NAME };
})(self);
