// 반 나누기 (12/20): 다른 학교 반은 Firestore x/{반}/ 아래만 씀
/* 반 나누기 (12/20) — 주소 ?ban=학교-학년-반 (예: ?ban=함덕초-4-1)
   · 주소에 반이 있으면 그 반으로 정하고 이 기기에 기억(같은 주소의 게임끼리 함께 씀)
   · 주소에 없으면 기억한 반, 그것도 없으면 우리 반(조천초 5-2) = 예전 데이터 그대로
   · ?ban=조천초-5-2 로 열면 기억을 지우고 우리 반으로 돌아옴
   · MATE 안에서 열리면 늘 우리 반
   · &t=1 : 그 반 선생님 주소(처음 들어온 선생님이 그 반 선생님이 됨) */
export const BAN = (() => {
  const HOME = '조천초_5_2', LS = 'ban.v1';
  const school = s => { s = String(s || '').normalize('NFC').toLowerCase().replace(/[^0-9a-z가-힣]/g, ''); s = s.replace(/(초등학교|초교|초등|초)$/, ''); return s ? s.slice(0, 9) + '초' : ''; };
  const parse = v => {
    if (!v) return null; const p = String(v).split(/[-_]/); if (p.length < 3) return null;
    const c = +p.pop(), g = +p.pop(), s = school(p.join(''));
    if (!s || !(g >= 1 && g <= 6) || !(c >= 1 && c <= 30) || c % 1 || g % 1) return null;
    return { s, g, c, key: s + '_' + g + '_' + c };
  };
  let inMate = false; try { inMate = window.parent !== window && !!parent.MATE_BRIDGE; } catch (e) { }
  let cur = null, q = null, t = false;
  try { const sp = new URLSearchParams(location.search); q = sp.get('ban'); t = sp.get('t') === '1'; } catch (e) { }
  try {
    const u = parse(q);
    if (u) { if (u.key === HOME) localStorage.removeItem(LS); else localStorage.setItem(LS, u.key); cur = u; }
    else cur = parse(localStorage.getItem(LS));
  } catch (e) { }
  if (inMate || (cur && cur.key === HOME)) cur = null;
  return cur ? { home: false, key: cur.key, s: cur.s, g: cur.g, c: cur.c, name: `${cur.s} ${cur.g}학년 ${cur.c}반`, t }
    : { home: true, key: HOME, s: '조천초', g: 5, c: 2, name: '', t: false };
})();
