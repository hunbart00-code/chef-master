// 반 나누기 (12/20): 다른 학교 반은 Firestore x/{반}/ 아래만 씀
/* 학교 코드 (12/20) — 게임을 열 때 '학교 코드' 창(/grimchingu/ban/gate.js)에서 정한 학교 칸만 씀
   · 조천초 코드이거나 MATE 안이면 예전 데이터 그대로(home)
   · 다른 학교는 코드 목록의 칸 이름(c + 16진수 8자리) 아래에 따로 저장 */
export const BAN = (() => {
  let inMate = false; try { inMate = window.parent !== window && !!parent.MATE_BRIDGE; } catch (e) { }
  let s = null; try { s = JSON.parse(localStorage.getItem('ban.v2') || 'null'); } catch (e) { }
  if (inMate || !s || !/^c[0-9a-f]{8}$/.test(s.k || '')) return { home: true, key: '조천초', cls: '조천초_5_2', s: '조천초', name: '', t: false };
  const n = String(s.n || '').slice(0, 20);
  return { home: false, key: s.k, cls: s.k, s: n, name: n, t: false };
})();
