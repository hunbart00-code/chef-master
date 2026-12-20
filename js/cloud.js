// Firebase Firestore 연동 (firebase-config.js에 설정값이 있을 때만 동작, 없으면 아무것도 안 함)
// shops/{반-번호}      : 학생 가게 전체 (+ 이름, 코드 해시)
// guestbooks/{자동ID}  : 칭찬 스티커 { to, from, sticker, at }
// classes/{반}         : 교사 통제 { isPaused, subjectRatio, maxBranchUnlocked }
import { firebaseConfig, isFirebaseEnabled } from './firebase-config.js?v=20261220k';
import { BAN } from './ban.js?v=20261220k';
const P = (...a) => (BAN.home ? a : ['x', BAN.key, ...a]);   // 다른 반은 x/반/ 아래

const V = '10.12.2';
let db = null;
let appInst = null;
let auth = null;
let A = null;
let F = null;
const mates = {};          // 반별 친구 가게 캐시
let saveTimer = null;

export const cloudOn = () => !!db;
let initP = null;
/** 서버 연결(익명 로그인까지) 끝날 때까지 기다림 (최대 ms) */
export const cloudWait = (ms = 8000) => Promise.race([initP || Promise.resolve(false), new Promise((r) => setTimeout(() => r(false), ms))]);
let claimed = null, me = null;   // 이 크롬북이 서버에서 확인받은 가게 · 지금 들어온 가게(코드)
/** 지금 들어온 가게 알려 주기 → 아직 서버 확인 전이면 저장할 때 먼저 확인 */
export function cloudMe(id, code) { me = id && /^\d{6}$/.test(code || '') ? { id, code } : null; }

export function initCloud() { initP = initCloudRun(); return initP; }
async function initCloudRun() {
  if (!isFirebaseEnabled()) return false;
  try {
    const app = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-app.js`);
    F = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-firestore.js`);
    appInst = app.initializeApp(firebaseConfig);
    db = F.getFirestore(appInst);
    try {   // 12/20: 익명 로그인 → 내 가게만 저장할 수 있게 (보안 규칙의 cown)
      A = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-auth.js`); auth = A.getAuth(appInst);
      if (auth.authStateReady) await auth.authStateReady();
      if (!auth.currentUser) await A.signInAnonymously(auth);
    } catch (e) { console.warn('[cloud] 익명 로그인 실패', e); }
    return true;
  } catch (e) {
    console.warn('[cloud] Firebase 연결 실패, 이 기기 저장만 사용', e);
    db = null;
    return false;
  }
}

// ===== 학생 코드 6자리 (12/20) =====
// csf/{반-번호} : 코드가 정해졌는지 표시(누구나 읽기) · csh/{반-번호} : 확인값(아무도 못 읽음)
// cown/{로그인} : 이 크롬북이 누구 가게인지 (맞는 확인값이 있어야 씀) → 보안 규칙: 내 가게만 저장
const sha = async (t) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))].map((b) => b.toString(16).padStart(2, '0')).join('');
export async function cloudCodeSet(id) {
  if (!db) return false;
  return (await F.getDoc(F.doc(db, ...P('csf', id)))).exists();
}
/** 코드 확인(처음이면 그 코드로 정함) → { ok, isNew } | { err: 'pin' | 'net' } */
export async function cloudClaim(id, code) {
  if (!db) return { ok: true };
  const uid = auth && auth.currentUser && auth.currentUser.uid;
  if (!uid) return { err: 'net' };
  const h = await sha('chef:' + (BAN.home ? 'home' : BAN.key) + ':' + id + ':' + code);
  let set = false;
  try { set = await cloudCodeSet(id); } catch (e) { return { err: 'net' }; }
  try {
    if (!set) { const b = F.writeBatch(db); b.set(F.doc(db, ...P('csf', id)), { at: Date.now() }); b.set(F.doc(db, ...P('csh', id)), { h }); await b.commit(); }
    await F.setDoc(F.doc(db, ...P('cown', uid)), { id, h });
    claimed = id;
    return { ok: true, isNew: !set };
  } catch (e) { return { err: e && e.code === 'permission-denied' ? 'pin' : 'net' }; }
}

/** 서버에 있는 학생 가게 (없으면 null) */
export async function cloudGetShop(id) {
  if (!db) return null;
  const snap = await F.getDoc(F.doc(db, ...P('shops', id)));
  return snap.exists() ? snap.data() : null;
}

/** 가게 저장 (잦은 저장은 3초 모아서 한 번) */
export function cloudSaveShop(state, codeHash, now = false) {
  if (!db || !state?.accountId) return;
  const run = () => {
    const data = JSON.parse(JSON.stringify(state));
    data.codeHash = F.deleteField();   // 12/20: 예전 코드 확인값은 서버에서 지움 (이제 cown 으로 확인)
    data.updatedAt = Date.now();
    F.setDoc(F.doc(db, ...P('shops', state.accountId)), data, { merge: true }).catch((e) => console.warn('[cloud] 저장 실패', e));
  };
  const go = () => {
    if (claimed === state.accountId) { run(); return; }
    // 서버 확인 전(서버 연결이 늦었을 때 등): 들어온 코드로 먼저 확인하고 저장
    if (me && me.id === state.accountId) cloudClaim(me.id, me.code).then((r) => { if (r.ok) run(); else if (r.err === 'pin') console.warn('[cloud] 서버 코드와 달라 서버에 저장하지 않음'); });
  };
  clearTimeout(saveTimer);
  if (now) go(); else saveTimer = setTimeout(go, 3000);
}

/** 같은 반 친구 가게 목록 새로 받기 */
export async function cloudRefreshClass(ban) {
  if (!db) return [];
  const q = F.query(F.collection(db, ...P('shops')), F.where('ban', '==', Number(ban)));
  const res = await F.getDocs(q);
  mates[ban] = res.docs.map((d) => { const s = d.data(); delete s.codeHash; return { ...s, id: d.id }; });
  return mates[ban];
}
export const cloudClassmates = (ban) => mates[ban] || [];

export async function cloudSendCheer(toId, fromName, sticker) {
  if (!db) return;
  await F.addDoc(F.collection(db, ...P('guestbooks')), { to: toId, from: fromName, sticker, at: Date.now() });
}

export async function cloudGuestbook(id) {
  if (!db) return [];
  const q = F.query(F.collection(db, ...P('guestbooks')), F.where('to', '==', id));
  const res = await F.getDocs(q);
  return res.docs.map((d) => d.data()).sort((a, b) => b.at - a.at).slice(0, 10);
}

/** 교사 실시간 통제 구독 */
export function cloudWatchClass(ban, cb) {
  if (!db) return () => {};
  return F.onSnapshot(F.doc(db, ...P('classes', String(ban))), (snap) => { if (snap.exists()) cb(snap.data()); });
}

// ================= 실시간: 접속 상태 · 친구 방문 · 반 채팅 · 교사 공지 =================
const rid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
export const ONLINE_MS = 90 * 1000;

/** 접속 상태 (30초마다 갱신) */
export function cloudPresence(id, data) {
  if (!db) return;
  F.setDoc(F.doc(db, ...P('presence', id)), { ...data, at: Date.now() }).catch(() => {});
}
/** 반 친구들 접속 상태 구독 → cb({id: presence}) */
export function cloudWatchPresence(ban, cb) {
  if (!db) return () => {};
  const q = F.query(F.collection(db, ...P('presence')), F.where('ban', '==', Number(ban)));
  return F.onSnapshot(q, (res) => { const m = {}; res.docs.forEach((d) => { m[d.id] = d.data(); }); cb(m); }, () => {});
}

/** 친구 가게에 손님으로 들어감 → 방문 문서 id */
export function cloudVisitStart(v) {
  if (!db) return null;
  const id = rid();
  F.setDoc(F.doc(db, ...P('visits', id)), { ...v, state: 'in', sticker: null, at: Date.now() }).catch(() => {});
  return id;
}
export function cloudVisitUpdate(id, patch) {
  if (!db || !id) return;
  F.updateDoc(F.doc(db, ...P('visits', id)), { ...patch, at: Date.now() }).catch(() => {});
}
export function cloudVisitEnd(id) {
  if (!db || !id) return;
  F.deleteDoc(F.doc(db, ...P('visits', id))).catch(() => {});
}
/** 내 방문 문서 하나 지켜보기 (친구가 내쫓으면 state: 'kicked') */
export function cloudWatchVisitDoc(id, cb) {
  if (!db || !id) return () => {};
  return F.onSnapshot(F.doc(db, ...P('visits', id)), (snap) => cb(snap.exists() ? snap.data() : null), () => {});
}
/** 어떤 가게(to)에 와 있는 손님들 구독 */
export function cloudWatchVisits(to, cb) {
  if (!db) return () => {};
  const q = F.query(F.collection(db, ...P('visits')), F.where('to', '==', to));
  return F.onSnapshot(q, (res) => {
    const now = Date.now();
    cb(res.docs.map((d) => ({ id: d.id, ...d.data() })).filter((v) => v.state === 'in' && now - v.at < ONLINE_MS * 2));
  }, () => {});
}

/** 반 채팅 */
export function cloudWatchChat(ban, cb) {
  if (!db) return () => {};
  // 12/20 대화는 3시간이 지나면 안 보이고 지워짐 (지우기는 선생님이 접속했을 때만 됨)
  const TTL = 3 * 3600e3, col = F.collection(db, ...P('chats', String(ban), 'msgs'));
  F.getDocs(F.query(col, F.where('at', '<', Date.now() - TTL))).then((r) => Promise.all(r.docs.map((d) => F.deleteDoc(d.ref).catch(() => {})))).catch(() => {});
  const q = F.query(col, F.orderBy('at', 'desc'), F.limit(40));
  return F.onSnapshot(q, (res) => cb(res.docs.map((d) => ({ id: d.id, ...d.data() })).filter((m) => (m.at || 0) >= Date.now() - TTL).reverse()), () => {});
}
export async function cloudSendChat(ban, msg, asTeacher = false) {
  if (!db) throw new Error('offline');
  return F.setDoc(F.doc(db, ...P('chats', String(ban), 'msgs', rid())), { ...msg, teacher: !!asTeacher, at: Date.now() });
}

/** 교사 전체 공지 (세계 확성기) */
export function cloudWatchAnnounce(cb) {
  if (!db) return () => {};
  const q = F.query(F.collection(db, ...P('announcements')), F.orderBy('at', 'desc'), F.limit(1));
  return F.onSnapshot(q, (res) => { const d = res.docs[0]; if (d) cb({ id: d.id, ...d.data() }); }, () => {});
}
export async function cloudAnnounce(text, by) {
  return F.setDoc(F.doc(db, ...P('announcements', rid())), { text, by, at: Date.now() });
}
/** 교사: 반 통제 (화면 멈춤, 채팅 끄기, 수학 범위) */
export async function cloudClassControl(ban, patch) {
  return F.setDoc(F.doc(db, ...P('classes', String(ban))), patch, { merge: true });
}

// ===== 선생님 비밀번호 6자리 (12/20) =====
// tkf/main : 정해졌는지 표시(누구나 읽기) · tkh/main : 확인값(못 읽음) · tses/{로그인} : 선생님 접속(12시간)
const tScope = () => (BAN.home ? 'home' : BAN.key);
const myUid = () => auth && auth.currentUser && auth.currentUser.uid;
export async function cloudTeacherState() {
  if (!db) return { err: 'net' };
  try { return { ok: true, set: (await F.getDoc(F.doc(db, ...P('tkf', 'main')))).exists() }; } catch (e) { return { err: 'net' }; }
}
export async function cloudTeacherLogin(pw, first) {
  if (!db || !myUid()) return { err: 'net' };
  const h = await sha('chef:teacher:' + tScope() + ':' + pw);
  if (first) {
    try { const b = F.writeBatch(db); b.set(F.doc(db, ...P('tkf', 'main')), { at: Date.now() }); b.set(F.doc(db, ...P('tkh', 'main')), { h }); await b.commit(); }
    catch (e) { return { err: e && e.code === 'permission-denied' ? 'taken' : 'net' }; }
  }
  try { await F.setDoc(F.doc(db, ...P('tses', myUid())), { h, at: F.serverTimestamp() }); return { ok: true }; }
  catch (e) { return { err: e && e.code === 'permission-denied' ? 'pin' : 'net' }; }
}
/** 12/20 들어와 있는 선생님: 비밀번호 바꾸기 (확인값 → 이 접속도 새 확인값으로) */
export async function cloudTeacherChange(pw) {
  if (!db || !myUid()) return { err: 'net' };
  const h = await sha('chef:teacher:' + tScope() + ':' + pw);
  try { await F.updateDoc(F.doc(db, ...P('tkh', 'main')), { h }); await F.setDoc(F.doc(db, ...P('tses', myUid())), { h, at: F.serverTimestamp() }); return { ok: true }; }
  catch (e) { return { err: 'net' }; }
}
export async function cloudTeacherOut() { if (db && myUid()) try { await F.deleteDoc(F.doc(db, ...P('tses', myUid()))); } catch (e) { /* 무시 */ } }
/** 코드를 정한 학생(반-번호) 모음 */
export async function cloudCodeFlags() {
  if (!db) return new Set();
  const r = await F.getDocs(F.collection(db, ...P('csf')));
  return new Set(r.docs.map((d) => d.id));
}
/** 선생님: 학생 코드 초기화 → 학생이 다음에 넣는 6자리가 새 코드 (예전 4자리 가게는 예전 확인값도 지움) */
export async function cloudCodeReset(id, legacy) {
  const b = F.writeBatch(db);
  b.delete(F.doc(db, ...P('csf', id))); b.delete(F.doc(db, ...P('csh', id)));
  if (legacy) b.update(F.doc(db, ...P('shops', id)), { codeHash: F.deleteField() });
  await b.commit();
}

/** 선생님 구글 로그인 → 선생님 명단(config/admins)에 있는지 확인 */
export async function cloudTeacherSignIn() {
  if (!db) throw new Error('offline');
  if (!A) { A = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-auth.js`); auth = A.getAuth(appInst); }
  const provider = new A.GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const cred = await A.signInWithPopup(auth, provider);
  try {
    await F.getDoc(F.doc(db, ...P('config', 'admins')));   // 규칙: 명단에 있는 선생님만 읽을 수 있음
  } catch (e) {
    await A.signOut(auth);
    const err = new Error('not-teacher'); err.email = cred.user.email; throw err;
  }
  return { email: cred.user.email, name: cred.user.displayName || '' };
}
export async function cloudTeacherSignOut() { if (auth) await A.signOut(auth); }

// ================= 선생님 관리: 서버 열기/닫기 · 코드 초기화 · 학생 현황 =================
/** 서버 상태 구독 { open, msg } */
export function cloudWatchServer(cb) {
  if (!db) return () => {};
  return F.onSnapshot(F.doc(db, ...P('config', 'server')), (snap) => cb(snap.exists() ? snap.data() : { open: true }), () => {});
}
export async function cloudSetServer(open, msg) {
  return F.setDoc(F.doc(db, ...P('config', 'server')), { open, msg: msg || '', at: Date.now() });
}
/** 학생 4자리 코드 초기화 → 학생이 다음에 입력하는 코드가 새 코드가 됨 */
export async function cloudResetCode(id) {
  return F.setDoc(F.doc(db, ...P('shops', id)), { codeHash: null }, { merge: true });
}
/** 선생님용: 반 가게 목록 (코드 해시 제외) */
export async function cloudClassShops(ban) {
  if (!db) return [];
  const res = await F.getDocs(F.query(F.collection(db, ...P('shops')), F.where('ban', '==', Number(ban))));
  return res.docs.map((d) => { const s = d.data(); const reset = s.codeHash === null, legacy = typeof s.codeHash === 'string'; delete s.codeHash; return { ...s, id: d.id, codeReset: reset, legacy }; });
}
