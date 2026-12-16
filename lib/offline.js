// ============================================================
// لقطة — أوفلاين: مسودات تُحفظ محليًا أولًا (IndexedDB + احتياطي
// localStorage) — «المسودة ما تتحذفش أبدًا» إلا بعد الرفع الناجح
// (spec §9). أنواع: sale · receive · collection · return · handover
// ============================================================

const DB_NAME = 'laqta';
const STORE = 'drafts';
const LS_KEY = 'laqta_drafts';

let dbp = null;
function openDB() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('no-idb'));
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

function lsAll() {
  try { return JSON.parse(localStorage.getItem(LS_KEY) || '{}'); } catch { return {}; }
}
function lsPut(d) {
  const m = lsAll();
  m[d.id] = d;
  try { localStorage.setItem(LS_KEY, JSON.stringify(m)); } catch { /* مفيش مساحة */ }
}
function lsDel(id) {
  const m = lsAll();
  delete m[id];
  try { localStorage.setItem(LS_KEY, JSON.stringify(m)); } catch { /* تجاهل */ }
}

export async function putDraft(draft) {
  try {
    const db = await openDB();
    await new Promise((res, rej) => {
      const t = db.transaction(STORE, 'readwrite');
      t.objectStore(STORE).put(draft);
      t.oncomplete = () => res(true);
      t.onerror = () => rej(t.error);
    });
  } catch {
    lsPut(draft);
  }
}

export async function getDraft(id) {
  try {
    const db = await openDB();
    return await new Promise((res, rej) => {
      const t = db.transaction(STORE, 'readonly');
      const r = t.objectStore(STORE).get(id);
      r.onsuccess = () => res(r.result || null);
      r.onerror = () => rej(r.error);
    });
  } catch {
    return lsAll()[id] || null;
  }
}

export async function allDrafts() {
  try {
    const db = await openDB();
    return await new Promise((res, rej) => {
      const t = db.transaction(STORE, 'readonly');
      const r = t.objectStore(STORE).getAll();
      r.onsuccess = () => res(r.result || []);
      r.onerror = () => rej(r.error);
    });
  } catch {
    return Object.values(lsAll());
  }
}

export async function deleteDraft(id) {
  try {
    const db = await openDB();
    await new Promise((res, rej) => {
      const t = db.transaction(STORE, 'readwrite');
      t.objectStore(STORE).delete(id);
      t.oncomplete = () => res(true);
      t.onerror = () => rej(t.error);
    });
  } catch {
    lsDel(id);
  }
}

// مسودة تعديل واحدة ثابتة لكل نوع (مفتاح = نوع العملية)
export async function saveEditing(kind, payload) {
  await putDraft({ id: kind, kind, status: 'editing', payload, updated_at: Date.now() });
}

export async function getEditing(kind) {
  const d = await getDraft(kind);
  return d && d.status === 'editing' ? d : null;
}

export async function clearEditing(kind) {
  const d = await getDraft(kind);
  if (d && d.status === 'editing') await deleteDraft(kind);
}

// رفع مؤجل: الإدخال اكتمل والنت مقطوع — يفضل في الطابور لحد الرفع الناجح
export async function queuePending(kind, payload) {
  const id = `${kind}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  await putDraft({ id, kind, status: 'pending', payload, updated_at: Date.now() });
  return id;
}

export async function pendingDrafts() {
  return (await allDrafts()).filter((d) => d.status === 'pending');
}

export async function editingDrafts() {
  return (await allDrafts()).filter((d) => d.status === 'editing');
}

export function isOfflineError(e) {
  const m = String(e?.message || e || '');
  return (
    (typeof navigator !== 'undefined' && !navigator.onLine) ||
    /Failed to fetch|NetworkError|fetch failed|Load failed|network/i.test(m)
  );
}
