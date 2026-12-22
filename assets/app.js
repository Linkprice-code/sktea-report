/* 쌍계명차 광고 리포트
 * - 네이버 SA / GFA / ADVoost 쇼핑 : 네이버에서 내려받은 CSV 원본을 data/YYYY-MM/ 에 넣으면 브라우저에서 바로 집계
 * - 상단 "파일 업로드"로 CSV/ZIP을 고르면 헤더로 종류를 판별해 반영 (같은 날짜는 덮어쓰고 새 날짜는 이어붙임)
 * - 업로드는 IndexedDB에 저장돼 새로고침해도 남음. 단, data 폴더에 이미 있는 날짜는 data 폴더 값을 유지
 * - 기간: 월 선택 · 시작일~종료일 · 하루 단위 이동, 직전 같은 길이 기간과 비교
 */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const num = v => { const n = parseFloat(String(v ?? '').replace(/,/g, '')); return isNaN(n) ? 0 : n; };
const int = v => Math.round(v || 0).toLocaleString('ko-KR');
const won = v => int(v) + '원';
const pct = v => (isFinite(v) ? v : 0).toFixed(2) + '%';
const roasF = v => (isFinite(v) ? Math.round(v) : 0).toLocaleString('ko-KR') + '%';
const shortN = v => v >= 1e8 ? +(v / 1e8).toFixed(1) + '억' : v >= 1e4 ? +(v / 1e4).toFixed(v >= 1e5 ? 0 : 1) + '만' : int(v);
const h = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };

/* 날짜 */
const dotDate = s => { const m = String(s || '').match(/(\d{4})\s*[.\-\/]\s*(\d{1,2})\s*[.\-\/]\s*(\d{1,2})/); return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : ''; };
const toD = s => new Date(s + 'T00:00:00Z');
const iso = d => d.toISOString().slice(0, 10);
const addDays = (s, n) => { const d = toD(s); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const spanDays = (s, e) => Math.round((toD(e) - toD(s)) / 864e5) + 1;
const WD = '일월화수목금토';
const dLabel = s => `${s.replace(/-/g, '.')} (${WD[toD(s).getUTCDay()]})`;
const md = s => s.slice(5).replace('-', '.');
const dots = s => s.replace(/-/g, '.');

// sa_shop.csv = 소재별 보고서(쇼핑검색 상품 표 전용), sa_product.csv = 소재 ID ↔ 상품명 목록
// sa.csv = 검색어 없는 보고서(합계 기준), sa_keyword.csv = 검색어 포함 보고서(검색어 표 전용)
const FILES = { sa: 'sa.csv', saKw: 'sa_keyword.csv', gfaC: 'gfa_campaign.csv', gfaA: 'gfa_adgroup.csv', adv: 'advoost.csv', shop: 'sa_shop.csv', prod: 'sa_product.csv' };
const TYPES = Object.keys(FILES);
const LABEL = { sa: 'SA', saKw: 'SA 검색어', gfaC: 'GFA 캠페인', gfaA: 'GFA 광고그룹', adv: 'ADVoost 상품', shop: 'SA 쇼핑 소재', prod: 'SA 상품 목록' };
const MEDIA = [
  { id: 'sa', name: '네이버 SA', color: 'var(--s1)' },
  { id: 'gfa', name: '네이버 GFA', color: 'var(--s2)' },
  { id: 'adv', name: 'ADVoost 쇼핑', color: 'var(--s3)' }
];
let D = {};
let B = { mn: null, mx: null };
let RANGE = { s: null, e: null };
let MONTHS = [];
// 광고주 전달용 HTML 사본: 데이터가 파일 안에 들어 있고(window.EMBED), 저장한 기간만 볼 수 있음
const EMBED = window.EMBED || null;
let DMIN = null;   // 데이터가 있는 첫 날 (직전 기간 비교용. 사본은 보기 범위보다 앞 데이터도 일부 가짐)

/* ---------- 파싱 ---------- */
function parseCSV(t) {
  const rows = []; let r = [], f = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { r.push(f); f = ''; }
    else if (c === '\n') { r.push(f.replace(/\r$/, '')); rows.push(r); r = []; f = ''; }
    else f += c;
  }
  if (f || r.length) { r.push(f.replace(/\r$/, '')); rows.push(r); }
  return rows;
}
function decode(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let t = new TextDecoder('utf-8').decode(u8);
  if ((t.match(/\uFFFD/g) || []).length > 5) { try { t = new TextDecoder('euc-kr').decode(u8); } catch (e) {} }
  return t.replace(/^\uFEFF/, '');
}
function splitAge(s) {
  const m = String(s || '').trim().match(/^(.*?)\s*(여성|남성)$/);
  return m ? { age: m[1] || '알 수 없음', gender: m[2] } : { age: s || '알 수 없음', gender: '알 수 없음' };
}

// BASE: data 폴더에 이미 있는 날짜(종류별). 업로드는 이 날짜를 덮어쓰지 않음
let BASE = null;
let SKIP = new Set();   // 이번 업로드에서 data 폴더 값 때문에 건너뛴 날짜
let ADDED = 0;          // 실제로 반영된 행 수
// 같은 날짜는 새 파일로 교체, 다른 날짜는 이어붙임 (하루치 파일을 매일 올려도 누적됨)
function setRows(type, rows) {
  if (BASE && BASE[type]) rows = rows.filter(r => { const keep = !r.date || !BASE[type].has(r.date); if (!keep) SKIP.add(r.date); return keep; });
  if (!rows.length) return;
  ADDED += rows.length;
  const old = D[type], dated = rows.every(r => r.date);
  if (old && dated && old.every(r => r.date)) {
    const ds = new Set(rows.map(r => r.date));
    D[type] = old.filter(r => !ds.has(r.date)).concat(rows);
  } else D[type] = rows;
}

// 소재 보고서: '일별'이 있으면 날짜별, 없으면 제목의 기간(ps~pe) 합계로 보관
// 합계끼리는 기간이 겹치면 두 번 더해지므로, 새 파일이 기존 기간을 모두 포함할 때만 교체하고 아니면 기존 값을 유지
let BASE_SHOP = new Set();   // data 폴더에 있는 합계 기간
function setShop(rows, ps, pe) {
  const old = D.shop || [], key = r => r.ps + '|' + r.pe;
  const snaps = [...new Set(old.filter(r => !r.date).map(key))].map(k => k.split('|'));
  const hit = snaps.filter(([s, e]) => s <= pe && e >= ps);
  const gone = new Set(hit.filter(([s, e]) => ps <= s && pe >= e).map(x => x.join('|')));
  const stay = hit.filter(x => !gone.has(x.join('|')));
  if (rows[0].date) {
    rows = rows.filter(r => {
      const keep = !(BASE && BASE.shop && BASE.shop.has(r.date)) && !stay.some(([s, e]) => r.date >= s && r.date <= e);
      if (!keep) SKIP.add(r.date); return keep;
    });
  } else {
    const od = old.filter(r => r.date && r.date >= ps && r.date <= pe);
    if (stay.length || od.length || BASE_SHOP.has(ps + '|' + pe)) { SKIP.add(ps); SKIP.add(pe); return; }
  }
  if (!rows.length) return;
  ADDED += rows.length;
  const ds = new Set(rows.map(r => r.date).filter(Boolean));
  D.shop = old.filter(r => r.date ? !ds.has(r.date) : !gone.has(key(r))).concat(rows);
}
// 상품 목록: 소재 ID별로 합치고 나중 파일 값을 씀
function setProd(rows) {
  const m = new Map((D.prod || []).map(r => [r.id, r]));
  for (const r of rows) { if (JSON.stringify(m.get(r.id)) !== JSON.stringify(r)) { ADDED++; m.set(r.id, r); } }
  D.prod = [...m.values()];
}
const cleanId = v => String(v || '').replace(/\(삭제\)/, '').trim();

// 헤더로 파일 종류를 자동 판별 (네이버 SA는 첫 줄이 제목, 둘째 줄이 헤더)
function ingest(text) {
  const rows = parseCSV(text);
  const pi = rows.slice(0, 6).findIndex(r => r.includes('소재 ID') && r.includes('기본상품명'));
  if (pi >= 0) {
    const c = n => rows[pi].indexOf(n), v = (r, n) => (r[c(n)] || '').trim();
    setProd(rows.slice(pi + 1).filter(r => r[c('소재 ID')]).map(r => {
      const brand = v(r, '광고그룹 유형') === '쇼핑브랜드';   // 상품이 아닌 브랜드 소재라 상품명 칸이 없음
      return { id: cleanId(v(r, '소재 ID')), camp: v(r, '캠페인 이름'), grp: v(r, '광고그룹 이름'), brand: brand ? 1 : 0,
        name: brand ? '' : v(r, '기본상품명') || v(r, '노출상품명'), pid: brand ? '' : v(r, '쇼핑몰 상품ID') };
    }));
    return 'prod';
  }
  const hi = rows.slice(0, 6).findIndex(r => r.includes('총비용'));
  if (hi < 0) return null;
  const H = rows[hi], ix = n => H.indexOf(n);
  const body = rows.slice(hi + 1).filter(r => r.length >= H.length - 1);
  const g = (r, n) => ix(n) < 0 ? undefined : r[ix(n)];
  let type;
  if (H.includes('소재')) type = 'shop';
  else if (H.includes('캠페인유형')) type = H.includes('검색어') ? 'saKw' : 'sa';
  else if (H.includes('쇼핑몰 상품 ID')) type = 'adv';
  else if (H.includes('광고 그룹 이름')) type = 'gfaA';
  else if (H.includes('캠페인 이름')) type = 'gfaC';
  else return null;

  if (type === 'shop') {
    const pm = (rows[0][0] || '').match(/(\d{4}\.\d{2}\.\d{2})\.?\s*~\s*(\d{4}\.\d{2}\.\d{2})/);
    if (!pm) return null;
    const ps = dotDate(pm[1]), pe = dotDate(pm[2]), dc = ['일별', '일자', '날짜'].find(n => H.includes(n));
    // 쇼핑검색 소재(nad-a001-02-)만. 파워링크 · 브랜드검색 · 플레이스 소재는 상품이 아님
    const list = body.filter(r => /^nad-a001-02-/.test(g(r, '소재') || '')).map(r => ({
      date: dc ? dotDate(g(r, dc)) : ps === pe ? ps : '', ps, pe, id: cleanId(g(r, '소재')), camp: g(r, '캠페인') || '',
      imp: num(g(r, '노출수')), clk: num(g(r, '클릭수')), cost: num(g(r, '총비용')),
      cv: num(g(r, '구매완료 전환수')), rev: num(g(r, '구매완료 전환매출액(원)'))
    }));
    if (list.length) setShop(list, ps, pe);
    return type;
  }
  if (type === 'sa' || type === 'saKw') {
    const pm = (rows[0][0] || '').match(/(\d{4}\.\d{2}\.\d{2})\.?\s*~\s*(\d{4}\.\d{2}\.\d{2})/);
    const per = pm ? [dotDate(pm[1]), dotDate(pm[2])] : null;
    const dc = ['일별', '일자', '날짜', '기간', '일'].find(n => H.includes(n));
    const fixed = !dc && per && per[0] === per[1] ? per[0] : '';   // '일별' 없이 받은 하루치 보고서는 그 날짜로
    setRows(type, body.map(r => ({
      date: dc ? dotDate(g(r, dc)) : fixed,
      type: g(r, '캠페인유형'), camp: g(r, '캠페인'), grp: g(r, '광고그룹'), media: g(r, '매체이름'),
      sc: g(r, '검색/콘텐츠 매체'), dev: g(r, 'PC/모바일 매체'), kw: g(r, '검색어'),
      imp: num(g(r, '노출수')), clk: num(g(r, '클릭수')), cost: num(g(r, '총비용')),
      cv: num(g(r, '구매완료 전환수')), rev: num(g(r, '구매완료 전환매출액(원)'))
    })));
  } else {
    const nocv = !H.includes('구매완료 수');   // 전환 항목 없이 받은 보고서
    const base = r => ({
      camp: g(r, '캠페인 이름') || '', date: dotDate(g(r, '기간')), nocv, obj: g(r, '캠페인 목적') || '',
      cost: num(g(r, '총비용')), imp: num(g(r, '노출수')), clk: num(g(r, '클릭수')),
      cv: num(g(r, '구매완료 수')), rev: num(g(r, '구매완료 전환매출액')), cart: num(g(r, '장바구니 담기 수'))
    });
    if (type === 'adv') setRows('adv', body.map(r => ({ ...base(r), name: g(r, '상품명'), pid: g(r, '쇼핑몰 상품 ID'), nid: g(r, '네이버쇼핑 상품 ID') })));
    else setRows(type, body.map(r => ({ ...base(r), ...splitAge(g(r, '연령 및 성별')), place: (g(r, '게재 위치') || '').replace(/^네이버\+\s*>\s*/, ''), grp: g(r, '광고 그룹 이름') || '' })));
  }
  return type;
}

/* ---------- ZIP (네이버 GFA 다운로드 파일) ---------- */
async function unzip(buf) {
  const dv = new DataView(buf); let e = buf.byteLength - 22;
  while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('zip');
  const n = dv.getUint16(e + 10, true); let p = dv.getUint32(e + 16, true); const out = [];
  for (let i = 0; i < n; i++) {
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
    const nl = dv.getUint16(p + 28, true), el = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(buf, p + 46, nl)); p += 46 + nl + el + cl;
    const data = new Uint8Array(buf, off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true), csize);
    const bytes = method === 0 ? data : new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
    out.push({ name, bytes });
  }
  return out;
}

/* ---------- 집계 ---------- */
function met(o) {
  o.ctr = o.imp ? o.clk / o.imp * 100 : 0; o.cpc = o.clk ? o.cost / o.clk : 0;
  o.roas = o.cost ? o.rev / o.cost * 100 : 0; o.aov = o.cv ? o.rev / o.cv : 0; o.cvr = o.clk ? o.cv / o.clk * 100 : 0;
  return o;
}
const zero = () => ({ cost: 0, imp: 0, clk: 0, cv: 0, rev: 0, cart: 0 });
function agg(rows, key) {
  const m = new Map();
  for (const r of rows) {
    const k = typeof key === 'function' ? key(r) : r[key];
    let o = m.get(k);
    if (!o) { o = { key: k, r, ...zero() }; m.set(k, o); }
    o.cost += r.cost; o.imp += r.imp; o.clk += r.clk; o.cv += r.cv; o.rev += r.rev; o.cart += r.cart || 0;
  }
  return [...m.values()].map(met);
}
const total = rows => agg(rows || [], () => 'all')[0] || met(zero());
const sumT = list => met(list.reduce((a, t) => { for (const k in a) a[k] += t[k] || 0; return a; }, zero()));

/* ---------- 매체별 원천 데이터 ---------- */
// 브랜드검색은 계약 고정비라 보고서 총비용이 0원으로 나옴 → 하루 고정 금액을 넣음
// 브랜드검색 행이 있는 날만, 그날 브랜드검색 비용이 0원일 때만 (보고서에 비용이 찍히면 그 값을 그대로 씀)
// 금액은 그날 브랜드검색 행(PC/MO 등)에 노출수 비율로 나눔
const BRAND_DAILY = 100419;
const isBrand = r => /브랜드검색/.test(r.type || '');
const BRAND_CACHE = new WeakMap();
function withBrand(rows) {
  if (!rows || !BRAND_DAILY) return rows;
  if (BRAND_CACHE.has(rows)) return BRAND_CACHE.get(rows);
  const byDay = new Map();
  rows.forEach((r, i) => { if (r.date && isBrand(r)) { const a = byDay.get(r.date) || []; a.push(i); byDay.set(r.date, a); } });
  const out = rows.slice(), days = [];
  for (const [d, idx] of byDay) {
    if (idx.some(i => rows[i].cost > 0)) continue;
    const imp = idx.reduce((s, i) => s + rows[i].imp, 0);
    let left = BRAND_DAILY;
    idx.forEach((i, j) => {
      const c = j === idx.length - 1 ? left : Math.round(BRAND_DAILY * (imp ? rows[i].imp / imp : 1 / idx.length));
      left -= c; out[i] = { ...rows[i], cost: c, brandFix: 1 };
    });
    days.push(d);
  }
  out.brandDays = days.sort();
  BRAND_CACHE.set(rows, out);
  return out;
}
// 선택 기간에 고정비를 넣은 날이 있으면 안내 문구
const brandNote = rows => {
  const n = ((rows && rows.brandDays) || []).filter(d => d >= RANGE.s && d <= RANGE.e).length;
  return n ? ` 브랜드검색 비용은 보고서에 0원이라 하루 ${won(BRAND_DAILY)}씩 넣었어요(${n}일).` : '';
};
const saAll = () => withBrand(D.sa || D.saKw || null);   // 합계는 검색어 없는 보고서 우선
const isAdv = r => /ADVoost/i.test(r.obj) || /ADVoost|애드부스트/i.test(r.camp);
const datesOf = rows => new Set((rows || []).map(r => r.date));
// 캠페인 보고서에 전환 항목이 빠진 날짜
const cNoCvDays = () => D.gfaC ? new Set(D.gfaC.filter(r => r.nocv).map(r => r.date)) : new Set();
// 캠페인 보고서 대신 다른 보고서로 채울 날짜: 캠페인 행이 없거나, 전환 항목이 없는데 대체 보고서엔 전환이 있는 날짜
function fillDays(alt) {
  if (!D.gfaC || !alt) return new Set();
  const cd = datesOf(D.gfaC), nc = cNoCvDays(), out = new Set();
  for (const r of alt) if (!cd.has(r.date) || (nc.has(r.date) && !r.nocv)) out.add(r.date);
  return out;
}
// GFA(ADVoost 제외) = 캠페인 보고서 기준 + 빈 날짜는 광고그룹 보고서로
function gfaAll() {
  const A = D.gfaA ? D.gfaA.filter(r => !isAdv(r)) : null;
  if (!D.gfaC) return A;
  const bad = fillDays(A);
  return D.gfaC.filter(r => !isAdv(r) && !bad.has(r.date)).concat(A ? A.filter(r => bad.has(r.date)) : []);
}
// ADVoost 쇼핑 = GFA 캠페인 보고서의 캠페인 목적 'ADVoost 쇼핑' + 빈 날짜는 ADVoost 상품 보고서로
function advAll() {
  if (!D.gfaC) return D.adv || null;
  const C = D.gfaC.filter(isAdv), bad = fillDays(D.adv);
  const out = C.filter(r => !bad.has(r.date)).concat(D.adv ? D.adv.filter(r => bad.has(r.date)) : []);
  return out.length ? out : null;
}
const SRC = { sa: saAll, gfa: gfaAll, adv: advAll };

function bounds() {
  let mn = null, mx = null;
  for (const k of TYPES) for (const r of D[k] || []) if (r.date) {
    if (!mn || r.date < mn) mn = r.date; if (!mx || r.date > mx) mx = r.date;
  }
  DMIN = mn;
  if (EMBED && mn) return { mn: EMBED.s, mx: EMBED.e };
  return { mn, mx };
}
const span = () => RANGE.s ? spanDays(RANGE.s, RANGE.e) : 0;
const isFull = () => !B.mn || (RANGE.s === B.mn && RANGE.e === B.mx);
const inR = r => !r.date || !RANGE.s || (r.date >= RANGE.s && r.date <= RANGE.e);
const F = rows => rows ? rows.filter(inR) : null;
const dated = rows => !!rows && rows.length > 0 && rows.every(r => r.date);
const lastDate = rows => (rows || []).reduce((m, r) => r.date > m ? r.date : m, '');
// 직전 같은 길이 기간 (선택 기간 중 그 데이터가 있는 날까지만 같은 길이로 비교)
function prevOf(rows) {
  if (!dated(rows) || !RANGE.s) return null;
  const last = lastDate(rows), e = RANGE.e < last ? RANGE.e : last;
  if (e < RANGE.s) return null;
  const n = spanDays(RANGE.s, e), ps = addDays(RANGE.s, -n), pe = addDays(RANGE.s, -1);
  if (ps < (DMIN || B.mn)) return null;
  const P = total(rows.filter(r => r.date >= ps && r.date <= pe)); P.n = n;
  return P;
}
const cmpLabel = n => n === 1 ? '전일 대비' : n === 7 ? '전주 대비' : `직전 ${n}일 대비`;
// 전주 대비: 같은 기간을 7일 앞당긴 구간 (하루면 지난주 같은 요일). 기간이 7일 이하일 때만
function wowOf(rows, s = RANGE.s, e = RANGE.e, any) {
  if (!dated(rows) || !s || (!any && spanDays(s, e) > 7)) return null;
  const last = lastDate(rows); if (e > last) e = last;
  if (e < s) return null;
  const ps = addDays(s, -7), pe = addDays(e, -7);
  if (ps < (DMIN || B.mn)) return null;
  return total(rows.filter(r => r.date >= ps && r.date <= pe));
}
// 증감 표시: 비율(%) 또는 ROAS는 %p
function chg(v, pv, dir, pp) {
  if (pv == null) return { t: '–', cls: '' };
  if (pp) { const d = v - pv, flat = Math.abs(d) < 0.5; return { t: flat ? '–' : `${d > 0 ? '▲' : '▼'} ${Math.round(Math.abs(d)).toLocaleString('ko-KR')}%p`, cls: flat || !dir ? '' : (d > 0) === (dir > 0) ? 'up' : 'down' }; }
  if (!(pv > 0)) return { t: '–', cls: '' };
  const ch = (v - pv) / pv * 100, flat = Math.abs(ch) < 0.05;
  return { t: flat ? '–' : `${ch > 0 ? '▲' : '▼'} ${Math.abs(ch).toFixed(1)}%`, cls: dir === 0 || flat ? '' : (ch > 0) === (dir > 0) ? 'up' : 'down' };
}

/* ---------- UI 조각 ---------- */
const COL = {
  imp: { k: 'imp', t: '노출', f: int }, clk: { k: 'clk', t: '클릭', f: int }, ctr: { k: 'ctr', t: 'CTR', f: pct },
  cpc: { k: 'cpc', t: 'CPC', f: int }, cost: { k: 'cost', t: '비용', f: int, bar: true }, cv: { k: 'cv', t: '전환수', f: int },
  rev: { k: 'rev', t: '전환매출', f: int }, roas: { k: 'roas', t: 'ROAS', f: roasF, roas: true }, aov: { k: 'aov', t: '객단가', f: int },
  cart: { k: 'cart', t: '장바구니', f: int }, cvr: { k: 'cvr', t: '전환율', f: pct }
};
const cols = s => s.split(' ').map(k => COL[k]);
const STD = cols('imp clk ctr cpc cost cv rev roas aov');
// 2열 배치 표는 폭이 좁아 비용 막대 없이 숫자만
const cost0 = { ...COL.cost, bar: false };
const SHORT = [cost0, ...cols('cv rev roas')];
const SHORT3 = [cost0, ...cols('clk cpc')];
const txt = (k, t, extra = {}) => ({ k, t, l: 1, s: 1, ...extra });

// [라벨, 포맷, 방향(1: 오를수록 좋음, -1: 내릴수록 좋음, 0: 중립)]
const KDEF = {
  imp: ['노출', int, 0], clk: ['클릭', int, 0], ctr: ['CTR', pct, 1], cpc: ['CPC', won, -1], cost: ['비용', won, 0],
  cv: ['전환수', v => int(v) + '건', 1], rev: ['전환매출', won, 1], roas: ['ROAS', roasF, 1], aov: ['객단가', won, 1]
};
const K9 = 'imp clk ctr cpc cost cv rev roas aov';
// P: 직전 같은 기간, W: 전주 같은 기간 (7일 기간이면 P와 같아서 W는 생략)
function kpis(host, T, P, W) {
  if (W && P && P.n === 7) W = null;
  if (P || W) host.appendChild(h('p', 'cmp', [P && `▲▼ ${cmpLabel(P.n)}`, W && (span() === 1 ? '전주 = 지난주 같은 요일' : '전주 = 7일 전 같은 기간')].filter(Boolean).join(' · ')));
  const el = h('div', 'kpis');
  el.innerHTML = K9.split(' ').map(k => {
    const [lb, f, dir] = KDEF[k], v = T[k];
    let d = '', w = '';
    if (P) {
      const c = chg(v, P[k], dir);
      d = P[k] > 0 ? `<div class="d ${c.cls}" title="${cmpLabel(P.n)} · 이전 ${f(P[k])}">${c.t}</div>` : `<div class="d">비교 없음</div>`;
    }
    if (W) {
      const c = chg(v, W[k], dir);
      w = `<div class="w ${c.cls}" title="전주 ${f(W[k])}">전주 ${W[k] > 0 ? c.t : '비교 없음'}</div>`;
    }
    return `<div class="kpi${k === 'roas' ? ' hl' : ''}" data-k="${k}"><div class="k">${lb}</div>${d}<div class="v" title="${f(v)}">${f(v)}</div>${w}</div>`;
  }).join('');
  host.appendChild(el);
}
// 주차별 성과 (월~일). 처음·끝 주는 선택한 날짜만, 전주 대비는 같은 요일 구간끼리 비교
const weekOf = d => addDays(d, -((toD(d).getUTCDay() + 6) % 7));
function weekly(host, R, all, id) {
  if (!dated(R) || span() < 8) return;
  const wks = [...new Set(R.map(r => weekOf(r.date)))].sort();
  if (wks.length < 2) return;
  const min = DMIN || B.mn, last = lastDate(all);
  let part = false;
  const rows = wks.map(wk => {
    const s = wk < RANGE.s ? RANGE.s : wk, e = addDays(wk, 6) > RANGE.e ? RANGE.e : addDays(wk, 6);
    const T = total(R.filter(r => r.date >= s && r.date <= e));
    // 앞 주 데이터가 일부만 있으면 있는 요일끼리만 비교
    const cs = addDays(s, -7) < min ? addDays(min, 7) : s, ce = e < last ? e : last;
    let c = null, p = null;
    if (cs <= ce) {
      c = total(R.filter(r => r.date >= cs && r.date <= ce));
      p = total(all.filter(r => r.date >= addDays(cs, -7) && r.date <= addDays(ce, -7)));
      if (cs !== s) { c.part = `${md(cs)}~${md(ce)}`; part = true; }
    }
    return Object.assign(T, { key: s, s, e, n: spanDays(s, e), c, p });
  });
  const dc = (k, dir, pp) => ({ k: 'w_' + k, t: '전주 대비', get: r => r.p ? (pp ? r.c[k] - r.p[k] : r.p[k] > 0 ? (r.c[k] - r.p[k]) / r.p[k] : null) : null,
    f: x => x, html: r => { const c = chg(r.c && r.c[k], r.p && r.p[k], dir, pp); return `<span class="${c.cls}"${r.c && r.c.part ? ` title="${r.c.part}만 비교"` : ''}>${c.t}${r.c && r.c.part && c.t !== '–' ? '*' : ''}</span>`; } });
  table(sec(host, '주차별 성과', `월~일 기준이에요. 전주 대비는 지난주 같은 요일끼리 비교해요.${part ? ' *는 앞 주 데이터가 있는 요일만 비교했어요.' : ''}`),
    [txt('key', '주차', { html: r => `${md(r.s)}~${md(r.e)}${r.n < 7 ? ` <span class="pill">${r.n}일</span>` : ''}` }),
      cost0, dc('cost', 0), COL.clk, COL.cv, COL.rev, dc('rev', 1), COL.roas, dc('roas', 1, true), COL.aov],
    rows, { sort: 'key', asc: true, limit: 10, id });
}
// '막대를 누르면…' 같은 조작 안내는 PDF에서 숨김
const HINT = '막대를 누르면 그날만 봐요.', HINTS = [HINT, '열 제목을 누르면 정렬돼요.'];
function sec(host, title, desc) {
  const s = h('div', 'sec', `<h2>${title}</h2>${desc ? `<p class="desc${HINTS.includes(desc) ? ' hint' : ''}">${desc}</p>` : ''}`);
  host.appendChild(s); return s;
}
function grid(host) { const g = h('div', 'grid2'); host.appendChild(g); return g; }
function notes(host, key) {
  // 월간 코멘트(data/YYYY-MM/notes.json)는 기간이 딱 그 달 전체일 때만
  const cm = curMonth(), src = cm && D.notesBy && D.notesBy[cm];
  const list = src && src[key];
  if (!list || !list.length) return;
  host.appendChild(h('div', 'notes', `<h3>이번 달 코멘트</h3><ul>${list.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`));
}
function empty(host, title, msg) { host.innerHTML = `<div class="empty"><h3>${title}</h3><p>${msg}</p></div>`; }

function table(host, columns, rows, o = {}) {
  const st = { key: o.sort || 'cost', asc: !!o.asc, all: false }, limit = o.limit || 15;
  const card = h('div', 'card'); host.appendChild(card);
  if (o.id) card.dataset.t = o.id;
  if (o.title) card.appendChild(h('p', 'chart-title', o.title));
  // PDF에서는 일별 표만 전부, 나머지는 상위 10개만
  if (!/daily$/.test(o.id || '') && rows.length > 10) { card.classList.add('cut'); card.appendChild(h('p', 'pnote', '상위 10개 · 전체는 HTML에서 볼 수 있어요')); }
  const box = h('div'); card.appendChild(box);
  if (!rows.length) { box.innerHTML = '<p class="desc">이 기간엔 데이터가 없어요.</p>'; return; }
  const maxBar = Math.max(1, ...rows.map(r => r.cost || 0));
  const val = (c, r) => c.get ? c.get(r) : r[c.k];
  const cell = (c, r) => {
    const v = val(c, r);
    if (c.s) return `<td class="l name" title="${esc(v)}">${c.html ? c.html(r) : esc(v)}</td>`;
    if (c.html) return `<td class="dt">${c.html(r)}</td>`;
    if (c.bar) return `<td><span class="barw"><span class="bar" style="width:${Math.max(1, (v || 0) / maxBar * 70)}px"></span>${c.f(v)}</span></td>`;
    let cls = '';
    if (c.roas && o.avg && r.cost > 0) cls = v >= o.avg * 1.3 ? 'roas-hi' : v < o.avg * 0.7 ? 'roas-lo' : '';
    return `<td class="${cls}">${c.f(v)}</td>`;
  };
  function draw() {
    const sc = columns.find(c => c.k === st.key) || columns[0];
    const sorted = [...rows].sort((a, b) => {
      const x = val(sc, a), y = val(sc, b);
      const d = typeof x === 'string' ? String(x).localeCompare(String(y), 'ko') : (x || 0) - (y || 0);
      return st.asc ? d : -d;
    });
    const shown = st.all ? sorted : sorted.slice(0, limit);
    let s = '<div class="tbl-wrap"><table><thead><tr>' + columns.map(c =>
      `<th data-k="${c.k}" class="${c.l ? 'l' : ''} ${st.key === c.k ? 'sorted' + (st.asc ? ' asc' : '') : ''}">${c.t}</th>`).join('') + '</tr></thead><tbody>';
    s += shown.map(r => `<tr${o.rowKey ? ` data-key="${esc(o.rowKey(r))}"` : ''}>` + columns.map(c => cell(c, r)).join('') + '</tr>').join('') + '</tbody>';
    if (o.foot) s += '<tfoot><tr>' + columns.map((c, i) => i === 0 ? '<td>합계</td>' : c.l ? '<td></td>' : `<td>${c.f(o.foot[c.k])}</td>`).join('') + '</tr></tfoot>';
    s += '</table></div>';
    if (rows.length > limit) s += `<button class="more">${st.all ? '접기' : `전체 ${rows.length}개 보기`}</button>`;
    box.innerHTML = s;
    box.querySelectorAll('th').forEach(th => th.onclick = () => {
      const k = th.dataset.k; if (st.key === k) st.asc = !st.asc; else { st.key = k; st.asc = !!columns.find(c => c.k === k).l; } draw();
    });
    const b = box.querySelector('.more'); if (b) b.onclick = () => { st.all = !st.all; draw(); };
  }
  draw();
}

/* ---------- 차트 (단일 축 · 누적 막대 · 호버 툴팁) ---------- */
const tip = $('#tip');
function showTip(e, html) {
  tip.innerHTML = html; tip.hidden = false;
  const w = tip.offsetWidth, x = e.clientX + 14 + w > innerWidth ? e.clientX - w - 14 : e.clientX + 14;
  tip.style.left = x + 'px'; tip.style.top = (e.clientY + 14) + 'px';
}
const hideTip = () => { tip.hidden = true; };
function niceMax(v) { if (v <= 0) return 1; const p = Math.pow(10, Math.floor(Math.log10(v))); for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p; return 10 * p; }
function chart(host, title, pts, o = {}) {
  const type = o.type || 'bar', color = o.color || 'var(--s1)', f = o.f || won, tick = o.tick || shortN, series = o.series;
  const legend = series ? `<div class="legend">${series.map(x => `<span><i style="background:${x.color}"></i>${x.name}</span>`).join('')}</div>` : '';
  const card = h('div', 'card', `<p class="chart-title">${title}</p>${legend}<div class="chart"></div>`); host.appendChild(card);
  const el = card.querySelector('.chart'); const n = pts.length; if (!n) return;
  const W = 560, H = 210, L = 46, R = 10, T = 10, Bm = 26, iw = W - L - R, ih = H - T - Bm, bw = iw / n;
  const max = niceMax(Math.max(0, ...pts.map(p => p.y)));
  const y = v => T + ih - (v / max) * ih, xc = i => L + bw * i + bw / 2;
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}">`;
  for (let g = 0; g <= 4; g++) { const v = max * g / 4, yy = y(v); s += `<line x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}" stroke="${g ? '#e4e1d6' : '#c4c0b2'}"/><text x="${L - 6}" y="${yy + 4}" text-anchor="end">${tick(v)}</text>`; }
  const step = Math.ceil(n / 8);
  pts.forEach((p, i) => { if (i % step === 0) s += `<text x="${xc(i)}" y="${H - 6}" text-anchor="middle">${p.x}</text>`; });
  const w = Math.max(2, Math.min(18, bw - 4));
  const barPath = (x, y0, y1, r) => `M${x},${y0}V${y1 + r}Q${x},${y1} ${x + r},${y1}H${x + w - r}Q${x + w},${y1} ${x + w},${y1 + r}V${y0}Z`;
  if (type === 'bar' && series) {
    pts.forEach((p, i) => {
      let acc = 0; const x = xc(i) - w / 2;
      p.ys.forEach((v, j) => {
        if (v <= 0) return;
        const y0 = y(acc), y1 = y(acc + v); acc += v;
        const top = p.ys.slice(j + 1).every(z => z <= 0), r = top ? Math.min(4, w / 2, y0 - y1) : 0;
        s += top ? `<path d="${barPath(x, y0, y1, r)}" fill="${series[j].color}"/>` : `<rect x="${x}" y="${y1}" width="${w}" height="${y0 - y1}" fill="${series[j].color}"/>`;
      });
    });
  } else if (type === 'bar') {
    pts.forEach((p, i) => {
      const yy = y(p.y), hh = T + ih - yy, r = Math.min(4, w / 2, hh), x = xc(i) - w / 2;
      if (hh > 0.5) s += `<path d="${barPath(x, T + ih, yy, r)}" fill="${color}"/>`;
    });
  } else {
    s += `<path d="${pts.map((p, i) => `${i ? 'L' : 'M'}${xc(i)},${y(p.y)}`).join('')}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    if (n <= 14) pts.forEach((p, i) => s += `<circle cx="${xc(i)}" cy="${y(p.y)}" r="3" fill="${color}"/>`);
    if (o.ref) s += `<line x1="${L}" x2="${W - R}" y1="${y(o.ref)}" y2="${y(o.ref)}" stroke="#8c8f84" stroke-dasharray="4 4"/><text x="${L + 4}" y="${T + 10}">점선 = 기간 평균 ${tick(o.ref)}</text>`;
    s += `<line class="xh" y1="${T}" y2="${T + ih}" stroke="#8c8f84" stroke-dasharray="3 3" visibility="hidden"/><circle class="dot" r="5" fill="${color}" stroke="#fff" stroke-width="2" visibility="hidden"/>`;
  }
  pts.forEach((p, i) => s += `<rect class="hit" data-i="${i}" x="${L + bw * i}" y="${T}" width="${bw}" height="${ih}" fill="transparent"/>`);
  el.innerHTML = s + '</svg>';
  const xh = el.querySelector('.xh'), dot = el.querySelector('.dot');
  el.querySelectorAll('.hit').forEach(rc => {
    const i = +rc.dataset.i, p = pts[i];
    rc.onmousemove = e => {
      const extra = series ? series.map((x, j) => `${x.name} ${f(p.ys[j])}`).join('<br>') : '';
      showTip(e, `${p.label || p.x}<br><b>${f(p.y)}</b>${extra ? '<br>' + extra : ''}${p.tip ? '<br>' + p.tip : ''}`);
      if (xh) { xh.setAttribute('x1', xc(i)); xh.setAttribute('x2', xc(i)); xh.setAttribute('visibility', 'visible'); dot.setAttribute('cx', xc(i)); dot.setAttribute('cy', y(p.y)); dot.setAttribute('visibility', 'visible'); }
      else rc.setAttribute('fill', 'rgba(0,0,0,.04)');
    };
    rc.onmouseleave = () => { hideTip(); if (xh) { xh.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden'); } else rc.setAttribute('fill', 'transparent'); };
  });
  card.addEventListener('click', e => { const rc = e.target.closest('.hit'); if (rc && o.onPick) o.onPick(pts[+rc.dataset.i]); });
  if (o.onPick) el.style.cursor = 'pointer';
}
const pickDay = p => setRange(p.key, p.key);
const byDate = rows => agg(rows, 'date').sort((a, b) => a.key.localeCompare(b.key));
const dateCol = () => txt('key', '날짜', { get: r => r.key, html: r => dLabel(r.key) });
// 일별 차트 2개 + 일별 성과 표
function daily(host, rows, label, id, color = 'var(--s1)', title = '일별 성과') {
  if (!dated(rows)) return;
  const days = byDate(rows), T = total(rows);
  const s = sec(host, title, days.length > 1 ? HINT : '');
  if (days.length > 1) {
    const g = grid(s);
    chart(g, `${label} 일별 비용`, days.map(d => ({ key: d.key, x: md(d.key), label: dLabel(d.key), y: d.cost, tip: `전환 ${int(d.cv)}건 · 매출 ${won(d.rev)}` })), { color, onPick: pickDay });
    chart(g, `${label} 일별 ROAS`, days.map(d => ({ key: d.key, x: md(d.key), label: dLabel(d.key), y: d.roas, tip: `비용 ${won(d.cost)} · 매출 ${won(d.rev)}` })),
      { type: 'line', color: 'var(--s2)', f: roasF, tick: v => Math.round(v) + '%', ref: T.roas, onPick: pickDay });
  }
  table(s, [dateCol(), ...STD], days, { sort: 'key', limit: 31, foot: days.length > 1 ? T : null, avg: T.roas, id, rowKey: r => r.key });
}
function noData(host, all, name, file) {
  const last = lastDate(all);
  return empty(host, `이 기간엔 ${name} 데이터가 없어요`, `${last ? `지금 데이터는 ${dots(last)}까지예요. ` : ''}${file}을 넣거나 업로드해 주세요.`);
}

/* ---------- 개요 ---------- */
function renderOV() {
  const host = $('#tab-ov'); host.innerHTML = '';
  const parts = MEDIA.map(m => { const all = SRC[m.id](), R = F(all); return { ...m, all, R, T: R && R.length ? total(R) : null }; });
  if (!parts.some(p => p.all)) return empty(host, '아직 데이터가 없어요', 'data 폴더에 CSV를 넣거나 상단 “파일 업로드”로 올려 주세요.');
  const live = parts.filter(p => p.T), T = sumT(live.map(p => p.T));
  // 직전 기간: 매체별 직전 기간 합
  const prevs = parts.filter(p => p.all).map(p => prevOf(p.all));
  const P = prevs.length && prevs.every(Boolean) ? Object.assign(sumT(prevs), { n: Math.max(...prevs.map(x => x.n)) }) : null;

  const s0 = sec(host, '전체 성과', 'SA · GFA · ADVoost 쇼핑 합계예요.' + brandNote((parts.find(p => p.id === 'sa') || {}).all));
  const ALL = parts.flatMap(p => p.all || []), RR = live.flatMap(p => p.R);
  kpis(s0, T, P, wowOf(ALL)); notes(s0, 'ov');

  const s1 = sec(host, '매체별 합계');
  const cards = h('div', 'media'); cards.style.setProperty('--n', parts.length + 1);
  cards.innerHTML = `<div class="ov total"><div class="k">전체 광고비</div><div class="v">${won(T.cost)}</div><div class="m"><span class="nw">매출 ${won(T.rev)}</span> · <span class="nw">ROAS ${roasF(T.roas)}</span></div></div>` +
    parts.map(p => p.T
      ? `<div class="ov"><div class="k"><i style="background:${p.color}"></i>${p.name}</div><div class="v">${won(p.T.cost)}</div><div class="m"><span class="nw">ROAS ${roasF(p.T.roas)}</span> · <span class="nw">전환 ${int(p.T.cv)}건</span></div></div>`
      : `<div class="ov empty"><div class="k"><i style="background:${p.color}"></i>${p.name}</div><div class="v">데이터 없음</div></div>`).join('');
  s1.appendChild(cards);
  table(s1, [txt('key', '매체', { html: r => `<i class="dot" style="background:${r.color}"></i>${esc(r.key)}` }), ...STD],
    live.map(p => ({ ...p.T, key: p.name, color: p.color })), { foot: T, avg: T.roas, id: 'ov-media', rowKey: r => r.key });

  // 일별 추이
  const days = [...new Set(live.flatMap(p => p.R.map(r => r.date)))].filter(Boolean).sort();
  if (!days.length) return;
  const per = parts.map(p => new Map((p.R && p.R.length ? byDate(p.R) : []).map(d => [d.key, d])));
  const rows = days.map(d => { const t = sumT(per.map(m => m.get(d) || zero())); t.key = d; parts.forEach((p, j) => t['c_' + p.id] = (per[j].get(d) || {}).cost || 0); return t; });
  const s2 = sec(host, '일별 추이', days.length > 1 ? HINT : '');
  if (days.length > 1) {
    const g = grid(s2);
    chart(g, '매체별 일별 비용', rows.map(d => ({ key: d.key, x: md(d.key), label: dLabel(d.key), y: d.cost, ys: parts.map(p => d['c_' + p.id]) })),
      { series: parts, onPick: pickDay });
    chart(g, '전체 일별 ROAS', rows.map(d => ({ key: d.key, x: md(d.key), label: dLabel(d.key), y: d.roas, tip: `비용 ${won(d.cost)} · 매출 ${won(d.rev)}` })),
      { type: 'line', color: 'var(--s2)', f: roasF, tick: v => Math.round(v) + '%', ref: T.roas, onPick: pickDay });
  }
  const mcol = parts.map(p => ({ k: 'c_' + p.id, t: p.name.replace('네이버 ', '') + ' 비용', f: int }));
  const foot = { ...T }; parts.forEach(p => foot['c_' + p.id] = p.T ? p.T.cost : 0);
  table(s2, [dateCol(), ...mcol, ...STD], rows, { sort: 'key', limit: 31, foot: days.length > 1 ? foot : null, avg: T.roas, id: 'ov-daily', rowKey: r => r.key });
  weekly(host, RR, ALL, 'ov-weekly');
}

/* ---------- 쇼핑검색 상품별 (소재 보고서 + 상품 목록) ---------- */
// 선택 기간의 날짜별 행 + 선택 기간과 겹치는 합계 보고서
const shopRows = () => (D.shop || []).filter(r => r.date ? inR(r) : !RANGE.s || (r.ps <= RANGE.e && r.pe >= RANGE.s));
function shopSec(host) {
  const src = shopRows(); if (!src.length) return;
  const pm = new Map((D.prod || []).map(p => [p.id, p]));
  const R = src.map(r => {
    const p = pm.get(r.id), grp = p ? p.grp : '';
    const name = !p ? '상품명 없음 · ' + r.id : p.brand ? '쇼핑브랜드 소재 · ' + grp : p.name || r.id;
    return { ...r, grp, name, pid: p ? p.pid : '', gk: p && p.pid || name };
  });
  const per = [...new Set(src.filter(r => !r.date).map(r => `${md(r.ps)}~${md(r.pe)}`))];
  const miss = new Set(src.filter(r => !pm.has(r.id)).map(r => r.id)).size;
  const T = total(R), avg = T.roas, P = agg(R, 'gk'), ids = new Map();
  R.forEach(r => { if (!ids.has(r.gk)) ids.set(r.gk, new Set()); ids.get(r.gk).add(r.id); });
  P.forEach(p => { p.n = ids.get(p.key).size; }); T.n = new Set(R.map(r => r.id)).size;
  const name = txt('name', '상품명', { get: r => r.r.name });

  const s = sec(host, '쇼핑검색 상품별 성과', per.length
    ? `<b>${per.join(', ')} 합계</b>예요. 소재 보고서에 날짜가 없어서 기간을 바꿔도 같은 숫자예요.`
    : '소재 ID로 상품명을 찾아 같은 상품끼리 합쳤어요.');
  if (miss) s.appendChild(h('div', 'warn', `소재 ${miss}개는 상품 목록에 없어서 상품명이 안 나와요. 새 상품 목록을 올려 주세요.`));
  const g = grid(s);
  table(g, [name, ...SHORT], P.filter(p => p.rev > 0), { avg, sort: 'rev', limit: 10, title: '상품 전환매출 TOP', id: 'shop-rev' });
  table(g, [name, ...SHORT3], P.filter(p => p.cv === 0 && p.cost > 0), { limit: 10, title: '전환 0건 · 비용 TOP', id: 'shop-zero' });
  table(s, [name, { k: 'pid', t: '쇼핑몰 상품 ID', l: 1, get: r => r.r.pid || '-', f: x => x }, { k: 'n', t: '소재 수', f: int }, ...STD],
    P, { foot: T, avg, limit: 20, id: 'shop-prod', title: `상품별 · 총 ${P.length}개` });
  const C = agg(R, 'id');
  table(sec(host, '쇼핑검색 소재별 성과', `비용순 · 총 ${C.length}개${per.length ? ` · ${per.join(', ')} 합계` : ''}`),
    [txt('key', '소재 ID'), name, txt('c', '캠페인', { get: r => r.r.camp }), txt('g', '광고그룹', { get: r => r.r.grp }), ...STD],
    C, { foot: T, avg, limit: 20, id: 'shop-ad' });
}

/* ---------- 네이버 SA ---------- */
function renderSA() {
  const host = $('#tab-sa'); host.innerHTML = '';
  const all = saAll();
  if (!all) return empty(host, 'SA 데이터가 없어요', 'data/YYYY-MM/sa.csv를 넣거나 업로드해 주세요.');
  const R = F(all), T = total(R), avg = T.roas;
  if (dated(all) && !R.length) return noData(host, all, 'SA', 'sa.csv');
  if (!D.sa) host.appendChild(h('div', 'warn', '검색어 없는 보고서(sa.csv)가 없어서 검색어 보고서로 합계를 냈어요. 실제보다 <b>적게</b> 나와요.'));
  if (!dated(all)) host.appendChild(h('div', 'warn', '날짜 없는 보고서라 기간 선택이 적용되지 않아요.'));
  const s0 = sec(host, 'SA 성과', '합계는 검색어 없는 보고서 기준이에요.' + brandNote(all));
  kpis(s0, T, prevOf(all), wowOf(all)); notes(s0, 'sa');
  daily(host, R, 'SA', 'sa-daily');
  weekly(host, R, all, 'sa-weekly');

  const g = grid(sec(host, '유형 · 기기별', 'ROAS ▲▼는 평균 대비 ±30%예요.'));
  table(g, [txt('key', '캠페인 유형'), ...SHORT], agg(R, 'type'), { foot: T, avg, title: '캠페인 유형' });
  table(g, [txt('key', '기기'), ...SHORT], agg(R, 'dev'), { foot: T, avg, title: 'PC / 모바일' });

  table(sec(host, '캠페인별 성과', '열 제목을 누르면 정렬돼요.'), [txt('key', '캠페인'), ...STD], agg(R, 'camp'), { foot: T, avg, limit: 30, id: 'sa-camp' });
  const grp = agg(R, r => r.camp + '\u0001' + r.grp);
  table(sec(host, '광고그룹별 성과', `비용순 · 총 ${grp.length}개`),
    [txt('g', '광고그룹', { get: r => r.r.grp }), txt('c', '캠페인', { get: r => r.r.camp }), ...STD], grp, { avg, limit: 15, foot: T });
  const media = agg(R, r => r.media + '\u0001' + r.dev);
  table(sec(host, '매체별 성과', '전환 없이 비용만 쓰면 제외 후보예요.'),
    [txt('m', '매체', { get: r => r.r.media }), txt('d', '기기', { get: r => r.r.dev }), ...STD], media, { avg, limit: 15 });

  shopSec(host);

  const KR = D.saKw ? F(D.saKw).filter(r => r.kw && r.kw !== '-') : [];
  if (KR.length) {
    const kws = agg(KR, 'kw');
    const g2 = grid(sec(host, '검색어 TOP', '검색어 보고서 기준이라 합계와 조금 달라요.'));
    table(g2, [txt('key', '검색어'), ...SHORT], kws.filter(k => k.rev > 0), { avg, sort: 'rev', limit: 20, title: '전환매출 TOP' });
    table(g2, [txt('key', '검색어'), ...SHORT3], kws.filter(k => k.cv === 0 && k.cost > 0), { limit: 20, title: '전환 0건 · 비용 TOP' });
    table(sec(host, '검색어별 성과', `비용순 · 총 ${kws.length.toLocaleString('ko-KR')}개`), [txt('key', '검색어'), ...STD], kws, { avg, limit: 20 });
  }
}

/* ---------- 네이버 GFA (+ADVoost 쇼핑) ---------- */
function renderGFA() {
  const host = $('#tab-gfa'); host.innerHTML = '';
  const Gall = gfaAll(), Aall = advAll();
  if (!Gall && !Aall) return empty(host, 'GFA 데이터가 없어요', 'GFA 캠페인 · 광고그룹 · ADVoost 보고서를 넣거나 업로드해 주세요.');
  if (!F(Gall || []).length && !F(Aall || []).length) return noData(host, [...(Gall || []), ...(Aall || [])], 'GFA', 'GFA 보고서');
  const inSel = d => d >= RANGE.s && d <= RANGE.e;
  const fillG = [...fillDays(D.gfaA && D.gfaA.filter(r => !isAdv(r)))].filter(inSel).sort();
  const fillA = [...fillDays(D.adv)].filter(inSel).sort();
  if (fillG.length) host.appendChild(h('div', 'warn', `${fillG.map(md).join(', ')}은 캠페인 보고서에 전환 항목이나 행이 없어서 <b>광고그룹 보고서</b>로 채웠어요.`));
  const noCvA = [...new Set((Aall || []).filter(r => r.nocv && inSel(r.date)).map(r => r.date))].sort();
  if (noCvA.length) host.appendChild(h('div', 'warn', `ADVoost ${noCvA.map(md).join(', ')}은 전환 항목 없는 보고서라 <b>전환이 0</b>으로 보여요. 전환 포함 보고서를 올려 주세요.`));
  if (fillA.length) host.appendChild(h('div', 'warn', `ADVoost ${fillA.map(md).join(', ')}은 캠페인 보고서에 없어서 <b>ADVoost 상품 보고서</b>로 채웠어요.`));
  if (Gall) {
    const G = F(Gall), T = total(G), avg = T.roas;
    const s0 = sec(host, 'GFA 성과', 'ADVoost 쇼핑은 제외했어요. 아래에 따로 있어요.');
    kpis(s0, T, prevOf(Gall), wowOf(Gall)); notes(s0, 'gfa');
    daily(host, G, 'GFA', 'gfa-daily', 'var(--s2)');
    weekly(host, G, Gall, 'gfa-weekly');
    table(sec(host, '캠페인별 성과', 'ROAS ▲▼는 GFA 평균 대비 ±30%예요.'),
      [txt('key', '캠페인'), txt('o', '목적', { get: r => r.r.obj || '-' }), ...STD], agg(G, 'camp'), { foot: T, avg, id: 'gfa-camp' });
    if (D.gfaA) {
      const ga = agg(F(D.gfaA.filter(r => !isAdv(r))), r => r.camp + '\u0001' + r.grp);
      table(sec(host, '광고그룹별 성과', `비용순 · 총 ${ga.length}개`), [txt('g', '광고그룹', { get: r => r.r.grp }), txt('c', '캠페인', { get: r => r.r.camp }), ...STD], ga, { avg, limit: 20 });
    }
    const g = grid(sec(host, '게재 위치 · 타겟별'));
    table(g, [txt('key', '게재 위치'), ...SHORT], agg(G, 'place'), { avg, title: '게재 위치' });
    table(g, [txt('key', '성별'), ...SHORT], agg(G, 'gender'), { avg, title: '성별' });
    table(sec(host, '연령대별 성과'), [txt('key', '연령대'), ...STD], agg(G, 'age'), { avg, limit: 12 });
  }
  if (Aall) {
    const A = F(Aall), T = total(A), avg = T.roas;
    const s = sec(host, 'ADVoost 쇼핑', 'GFA 캠페인 목적 ‘ADVoost 쇼핑’ 기준이에요.');
    s.style.marginTop = '40px';
    kpis(s, T, prevOf(Aall), wowOf(Aall)); notes(s, 'advoost');
    daily(host, A, 'ADVoost', 'adv-daily', 'var(--s3)', 'ADVoost 일별 성과');
    weekly(host, A, Aall, 'adv-weekly');
    table(sec(host, 'ADVoost 캠페인별'), [txt('key', '캠페인'), ...STD], agg(A, 'camp'), { foot: T, avg, id: 'adv-camp' });
    const P = D.adv ? F(D.adv) : [];
    if (P.length) table(sec(host, 'ADVoost 상품별', '상품 보고서 기준이라 합계가 몇 원 다를 수 있어요.'),
      [txt('key', '상품명', { get: r => r.r.name }), { k: 'pid', t: '쇼핑몰 상품 ID', l: 1, get: r => r.r.pid, f: x => x }, ...STD],
      agg(P, r => r.pid || r.name), { avg, limit: 30 });
  }
}

/* ---------- 기간 컨트롤 ---------- */
function setRange(s, e, silent) {
  if (!B.mn) { RANGE = { s: null, e: null }; }
  else {
    if (s < B.mn) s = B.mn; if (e > B.mx) e = B.mx; if (s > e) [s, e] = [e, s];
    RANGE = { s, e };
  }
  syncCtrl(); if (!silent) render();
}
function syncCtrl() {
  const ds = $('#ds'), de = $('#de'), on = !!B.mn;
  [ds, de, $('#prev'), $('#next'), ...document.querySelectorAll('.presets button')].forEach(x => x.disabled = !on);
  if (!on) { ds.value = de.value = ''; return; }
  ds.min = de.min = B.mn; ds.max = de.max = B.mx; ds.value = RANGE.s; de.value = RANGE.e;
  $('#prev').disabled = RANGE.s <= B.mn; $('#next').disabled = RANGE.e >= B.mx;
  const n = span(), cm = curMonth(), sel = $('#month');
  if (sel) sel.value = cm && sel.querySelector(`option[value="${cm}"]`) ? cm : isFull() ? 'all' : 'custom';
  document.querySelectorAll('.presets button').forEach(b => {
    const p = b.dataset.p;
    b.classList.toggle('on', p === 'all' ? isFull() : p === '1' ? n === 1 : (+p === n && RANGE.e === B.mx));
  });
}
function shift(dir) {
  const n = span(); let s = addDays(RANGE.s, dir * n), e = addDays(RANGE.e, dir * n);
  if (s < B.mn) { s = B.mn; e = addDays(B.mn, n - 1); }
  if (e > B.mx) { e = B.mx; s = addDays(B.mx, -(n - 1)); }
  setRange(s, e);
}

/* ---------- 전체 렌더 ---------- */
function render() {
  if (RANGE.s) {
    const n = span();
    $('#period').textContent = n === 1 ? `${dLabel(RANGE.s)} 하루` : `${dots(RANGE.s)} ~ ${dots(RANGE.e)} · ${n}일`;
  } else $('#period').textContent = '데이터를 올려 주세요';
  $('#srcinfo').textContent = '데이터: ' + (TYPES.filter(k => D[k]).map(k => LABEL[k]).join(' · ') || '없음');
  renderOV(); renderSA(); renderGFA();
}

/* ---------- 저장: 광고주 전달용 HTML 사본 · PDF ---------- */
const fileBase = () => `쌍계명차_광고리포트_${RANGE.s.replace(/-/g, '')}${RANGE.e !== RANGE.s ? '-' + RANGE.e.replace(/-/g, '') : ''}`;
// 선택 기간(+직전 같은 길이 · 최소 7일, 직전 기간/전주 대비용) 데이터만 담음. 문자열은 사전으로 묶어 용량을 줄임
function packData() {
  const s0 = addDays(RANGE.s, -Math.max(7, span())), keep = r => !r.date || (r.date >= s0 && r.date <= RANGE.e);
  const S = [], SI = new Map(), sid = v => { if (v == null) return -1; let i = SI.get(v); if (i == null) { i = S.length; S.push(v); SI.set(v, i); } return i; };
  const d = {};
  for (const k of TYPES) {
    if (!D[k]) continue;
    let rows = D[k].filter(keep);
    // 쇼핑검색 소재는 화면에 나오는 것만, 상품 목록은 그 소재 것만 담음
    if (k === 'shop') rows = shopRows();
    if (k === 'prod') { const use = new Set(shopRows().map(r => r.id)); rows = D.prod.filter(p => use.has(p.id)); }
    // 검색어 보고서는 검색어 표에만 쓰므로 날짜 × 검색어로 합쳐서 담음
    if (k === 'saKw' && D.sa) {
      const m = new Map();
      for (const r of rows) {
        if (!r.kw || r.kw === '-') continue;
        const key = r.date + '\u0001' + r.kw; let o = m.get(key);
        if (!o) { o = { date: r.date, kw: r.kw, imp: 0, clk: 0, cost: 0, cv: 0, rev: 0 }; m.set(key, o); }
        o.imp += r.imp; o.clk += r.clk; o.cost += r.cost; o.cv += r.cv; o.rev += r.rev;
      }
      rows = [...m.values()];
    }
    if (!rows.length) continue;
    const keys = Object.keys(rows[0]);
    const t = keys.map(x => { const v = rows.find(r => r[x] != null); return v && typeof v[x] === 'string' ? 's' : 'n'; });
    d[k] = { k: keys, t, v: rows.map(r => keys.map((x, i) => t[i] === 's' ? sid(r[x]) : r[x] ?? null)) };
  }
  const notes = {}; for (const m in D.notesBy || {}) if (m >= s0.slice(0, 7) && m <= RANGE.e.slice(0, 7)) notes[m] = D.notesBy[m];
  return { S, d, notes };
}
function unpackData(P) {
  const out = { notesBy: P.notes || {} };
  for (const k in P.d) {
    const { k: keys, t, v } = P.d[k];
    out[k] = v.map(a => { const o = {}; keys.forEach((x, i) => { o[x] = t[i] === 's' ? (a[i] < 0 ? undefined : P.S[a[i]]) : a[i]; }); return o; });
  }
  return out;
}
async function buildCopy() {
  const get = async u => { const r = await fetch(u, { cache: 'no-cache' }); if (!r.ok) throw new Error(u); return r.text(); };
  const [html, js, css] = await Promise.all([get('index.html'), get('assets/app.js'), get('assets/style.css')]);
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('[data-live]').forEach(e => e.remove());   // 업로드 · 저장 버튼은 사본에서 뺌
  const st = doc.createElement('style'); st.textContent = css;
  doc.querySelector('link[href="assets/style.css"]').replaceWith(st);
  const emb = { s: RANGE.s, e: RANGE.e, months: MONTHS.filter(m => m >= RANGE.s.slice(0, 7) && m <= RANGE.e.slice(0, 7)), saved: iso(new Date(Date.now() + 9 * 36e5)), tab: (document.querySelector('.tabs .on') || {}).dataset?.tab, data: packData() };
  const s1 = doc.createElement('script'); s1.textContent = 'window.EMBED=' + JSON.stringify(emb).replace(/</g, '\\u003c') + ';';
  const s2 = doc.createElement('script'); s2.textContent = js.replace(/<\/script/gi, '<\\/script');
  doc.querySelector('script[src="assets/app.js"]').replaceWith(s1, s2);
  doc.title = fileBase().replace(/_/g, ' ');
  return '<!DOCTYPE html>\n' + doc.documentElement.outerHTML;
}
function download(name, text) {
  const a = h('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/html;charset=utf-8' })); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
async function saveHTML() {
  try { download(fileBase() + '.html', await buildCopy()); return true; }
  catch (e) { console.error(e); toast('HTML 저장에 실패했어요. 주소창이 file:// 이면 GitHub 주소에서 다시 해 주세요.'); return false; }
}
// PDF: 인쇄 창의 기본 파일명이 문서 제목을 따르므로 잠시 바꿔 둠
function savePDF() {
  const t = document.title; document.title = fileBase();
  addEventListener('afterprint', () => { document.title = t; }, { once: true });
  hideTip(); print();
}
async function doSave(kind) {
  if (!RANGE.s) return toast('저장할 데이터가 없어요');
  if (kind !== 'pdf') { toast('HTML 사본을 만드는 중…'); if (!await saveHTML()) return; }
  if (kind !== 'html') { if (kind === 'both') toast('HTML 저장 완료 · 인쇄 창에서 ‘PDF로 저장’을 고르세요'); setTimeout(savePDF, kind === 'both' ? 400 : 0); }
  else toast('HTML 저장 완료');
}

/* ---------- 데이터 로드 ---------- */
async function fetchBuf(u) { try { const r = await fetch(u, { cache: 'no-cache' }); return r.ok ? await r.arrayBuffer() : null; } catch (e) { return null; } }
async function fetchJSON(u) { const b = await fetchBuf(u); if (!b) return null; try { return JSON.parse(decode(b)); } catch (e) { return null; } }
// 모든 월을 한 번에 불러와 이어붙임 → 월을 넘는 기간도 볼 수 있음
async function loadAll(months) {
  const got = await Promise.all(months.map(async m => ({
    m,
    bufs: await Promise.all(Object.values(FILES).map(f => fetchBuf(`data/${m}/${f}`))),
    notes: await fetchJSON(`data/${m}/notes.json`)
  })));
  for (const g of got) {
    g.bufs.forEach(b => { if (b) ingest(decode(b)); });
    if (g.notes) D.notesBy[g.m] = g.notes;
  }
}
const nextMonth = m => { const [y, mo] = m.split('-').map(Number); return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`; };
// 데이터가 있는 월을 메뉴에 반영하고, 가장 최근 달로 이동
function toLatestMonth() {
  B = bounds();
  if (B.mn) {
    const set = new Set(MONTHS);
    for (let m = B.mn.slice(0, 7); m <= B.mx.slice(0, 7); m = nextMonth(m)) set.add(m);
    MONTHS = [...set].sort(); buildMonthSel();
  }
  const last = MONTHS.filter(m => B.mn && m >= B.mn.slice(0, 7) && m <= B.mx.slice(0, 7)).pop();
  if (last) setRange(...monthRange(last)); else setRange(B.mn, B.mx);
}
function buildMonthSel() {
  const sel = $('#month'); sel.innerHTML = '';
  sel.appendChild(new Option('기간 직접 선택', 'custom'));
  sel.appendChild(new Option('전체 기간', 'all'));
  MONTHS.slice().reverse().forEach(m => sel.appendChild(new Option(m.replace('-', '년 ') + '월', m)));
}
function monthRange(m) {
  const [y, mo] = m.split('-').map(Number);
  const end = `${m}-${String(new Date(y, mo, 0).getDate()).padStart(2, '0')}`;
  return [`${m}-01` < B.mn ? B.mn : `${m}-01`, end > B.mx ? B.mx : end];
}
function curMonth() {
  if (!RANGE.s) return null;
  const m = RANGE.s.slice(0, 7);
  if (RANGE.e.slice(0, 7) !== m || !MONTHS.includes(m)) return null;
  const [s, e] = monthRange(m);
  return RANGE.s === s && RANGE.e === e ? m : null;
}

/* ---------- 업로드 저장 (IndexedDB) → 새로고침해도 유지 ---------- */
const IDB = {
  db: null,
  open() {
    if (this.db) return Promise.resolve(this.db);
    return new Promise((ok, no) => {
      const r = indexedDB.open('ssanggye-report', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('uploads', { keyPath: 'id', autoIncrement: true });
      r.onsuccess = () => ok(this.db = r.result); r.onerror = () => no(r.error);
    });
  },
  async tx(mode, fn) {
    const db = await this.open();
    return new Promise((ok, no) => { const t = db.transaction('uploads', mode), s = t.objectStore('uploads'); const r = fn(s); t.oncomplete = () => ok(r && r.result); t.onerror = () => no(t.error); });
  },
  add(name, buf) { return this.tx('readwrite', s => s.add({ name, buf, at: new Date().toISOString() })); },
  all() { return this.tx('readonly', s => s.getAll()); },
  clear() { return this.tx('readwrite', s => s.clear()); }
};
async function savedInfo() {
  let list = []; try { list = await IDB.all() || []; } catch (e) {}
  const el = $('#saved'); if (!el) return list;
  el.hidden = !list.length;
  el.innerHTML = `저장된 업로드 ${list.length}개 · <button type="button" id="clearSaved">지우기</button>`;
  $('#clearSaved').onclick = async () => {
    if (!confirm(`이 브라우저에 저장된 업로드 ${list.length}개를 지울까요?\n(data 폴더 데이터는 그대로예요)`)) return;
    await IDB.clear(); location.reload();
  };
  return list;
}
function toast(msg) { const t = h('div', 'toast', msg); document.body.appendChild(t); setTimeout(() => t.remove(), 4000); }
// 파일 하나 반영 → 인식한 보고서 이름 목록
async function applyFile(name, buf) {
  const got = [];
  if (/\.zip$/i.test(name)) {
    for (const e of await unzip(buf)) if (/\.csv$/i.test(e.name)) { const t = ingest(decode(e.bytes)); if (t) got.push(LABEL[t]); }
  } else if (/\.json$/i.test(name)) {
    const j = JSON.parse(decode(buf)); if (j.sa || j.gfa || j.advoost || j.ov) { D.notesBy[(RANGE.s || '').slice(0, 7)] = j; got.push('코멘트'); }
  } else { const t = ingest(decode(buf)); if (t) got.push(LABEL[t]); }
  return got;
}
const rangeText = set => { const a = [...set].filter(Boolean).sort(); return !a.length ? '' : a.length === 1 ? md(a[0]) : `${md(a[0])}~${md(a[a.length - 1])}`; };
async function handleFiles(files) {
  const got = []; let saved = 0, known = 0; SKIP = new Set();
  for (const file of files) {
    try {
      const buf = await file.arrayBuffer();
      ADDED = 0;
      const g = await applyFile(file.name, buf);
      if (g.length) { known++; if (!ADDED && g[0] !== '코멘트') continue; }   // 새로 반영된 날짜가 없으면 저장 안 함
      if (g.length) { got.push(...g); try { await IDB.add(file.name, buf); saved++; } catch (e) { console.error(e); } }
    } catch (e) { console.error(e); }
  }
  toLatestMonth();
  await savedInfo();
  const sk = SKIP.size ? `${rangeText(SKIP)}은 data 폴더 값 유지` : '';
  toast(got.length ? `반영: ${[...new Set(got)].join(', ')}${saved ? ' · 저장됨' : ''}${sk ? ' · ' + sk : ''}`
    : known ? `새 날짜가 없어요${sk ? ' · ' + sk : ''}` : '인식한 보고서가 없어요');
}

async function init() {
  document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => {
    document.querySelectorAll('.tabs button').forEach(x => x.classList.toggle('on', x === b));
    document.querySelectorAll('.tab').forEach(t => t.classList.toggle('on', t.id === 'tab-' + b.dataset.tab));
    history.replaceState(null, '', '#' + b.dataset.tab);
  });
  const tb = document.querySelector(`.tabs button[data-tab="${location.hash.slice(1)}"]`); if (tb) tb.click();

  $('#ds').onchange = e => { if (e.target.value) setRange(e.target.value, RANGE.e < e.target.value ? e.target.value : RANGE.e); };
  $('#de').onchange = e => { if (e.target.value) setRange(RANGE.s > e.target.value ? e.target.value : RANGE.s, e.target.value); };
  $('#prev').onclick = () => shift(-1);
  $('#next').onclick = () => shift(1);
  document.querySelectorAll('.presets button').forEach(b => b.onclick = () => {
    const p = b.dataset.p;
    if (p === 'all') setRange(B.mn, B.mx);
    else if (p === '1') setRange(RANGE.e || B.mx, RANGE.e || B.mx);   // 지금 보는 기간의 마지막 날 하루
    else setRange(addDays(B.mx, -(+p - 1)), B.mx);
  });

  const sel = $('#month');
  sel.onchange = () => {
    if (!B.mn) return;
    if (sel.value === 'all') setRange(B.mn, B.mx);
    else if (sel.value !== 'custom') setRange(...monthRange(sel.value));
  };

  // 광고주 전달용 사본: 파일 안 데이터로 바로 그림 (업로드 · 저장 없음)
  if (EMBED) {
    D = unpackData(EMBED.data);
    MONTHS = EMBED.months || [];
    buildMonthSel();
    $('h1').insertAdjacentHTML('beforeend', '<span class="copy-badge">사본</span>');
    const stp = $('#stamp'); if (stp && EMBED.saved) { stp.hidden = false; stp.textContent = `저장 ${dots(EMBED.saved)}`; }
    if (!location.hash && EMBED.tab) { const b = document.querySelector(`.tabs button[data-tab="${EMBED.tab}"]`); if (b) b.click(); }
    // 저장한 기간보다 길거나 같은 빠른 선택 버튼은 숨김 (전체는 유지)
    const n = spanDays(EMBED.s, EMBED.e);
    document.querySelectorAll('.presets button').forEach(b => { if (b.dataset.p !== 'all' && +b.dataset.p >= n) b.hidden = true; });
    if (n === 1) $('.range').hidden = true;
    B = bounds(); setRange(EMBED.s, EMBED.e);
    return;
  }

  // 저장 메뉴
  const sb = $('#saveBtn'), menu = $('#saveMenu');
  const closeMenu = () => { menu.hidden = true; sb.setAttribute('aria-expanded', 'false'); };
  sb.onclick = e => { e.stopPropagation(); menu.hidden = !menu.hidden; sb.setAttribute('aria-expanded', String(!menu.hidden)); };
  menu.querySelectorAll('button').forEach(b => b.onclick = () => { closeMenu(); doSave(b.dataset.s); });
  addEventListener('click', e => { if (!e.target.closest('.save')) closeMenu(); });
  addEventListener('keydown', e => { if (e.key === 'Escape') closeMenu(); });

  $('#upload').onchange = e => { handleFiles([...e.target.files]); e.target.value = ''; };
  const drop = $('#drop'); let dc = 0;
  addEventListener('dragenter', e => { e.preventDefault(); dc++; drop.hidden = false; });
  addEventListener('dragleave', () => { if (--dc <= 0) { dc = 0; drop.hidden = true; } });
  addEventListener('dragover', e => e.preventDefault());
  addEventListener('drop', e => { e.preventDefault(); dc = 0; drop.hidden = true; handleFiles([...e.dataTransfer.files]); });

  MONTHS = ((await fetchJSON('data/months.json')) || []).slice().sort();
  buildMonthSel();
  D = { notesBy: {} };
  if (MONTHS.length) await loadAll(MONTHS);
  // data 폴더에 있는 날짜는 업로드가 덮어쓰지 않음 (GitHub에 올린 뒤엔 저장분이 자연스럽게 무시됨)
  BASE = {}; for (const k of TYPES) if (D[k]) BASE[k] = datesOf(D[k]);
  BASE_SHOP = new Set((D.shop || []).filter(r => !r.date).map(r => r.ps + '|' + r.pe));
  // 저장해 둔 업로드를 올린 순서대로 다시 반영. 업로드끼리는 나중 것이 같은 날짜를 덮어씀
  const list = await savedInfo();
  for (const x of list) { try { await applyFile(x.name, x.buf); } catch (e) { console.error(e); } }
  toLatestMonth();
}
init();
