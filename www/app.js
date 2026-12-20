/* BizHub — แอพใช้เองสำหรับเจ้าของหลายธุรกิจ
 * ข้อมูลทั้งหมดเก็บในเครื่อง (IndexedDB) ไม่ส่งออกไปที่ไหน
 */
'use strict';

// ---------- helpers ----------
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = new Intl.NumberFormat('th-TH', { maximumFractionDigits: 2 });
const baht = (n) => (n < 0 ? '-฿' : '฿') + nf.format(Math.abs(Math.round((n || 0) * 100) / 100));
const pad = (n) => String(n).padStart(2, '0');
const isoOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayISO = () => isoOf(new Date());
const addDays = (iso, n) => { const d = parseISO(iso); d.setDate(d.getDate() + n); return isoOf(d); };
const parseISO = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
const daysBetween = (a, b) => Math.round((parseISO(b) - parseISO(a)) / 86400000);
const TH_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const TH_MONTHS_FULL = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const thDate = (iso) => { const d = parseISO(iso); return `${d.getDate()} ${TH_MONTHS[d.getMonth()]} ${String(d.getFullYear() + 543).slice(2)}`; };
const monthLabel = (ym) => { const [y, m] = ym.split('-').map(Number); return `${TH_MONTHS_FULL[m - 1]} ${y + 543}`; };
const ymOf = (iso) => iso.slice(0, 7);
const shiftYM = (ym, n) => { const [y, m] = ym.split('-').map(Number); const d = new Date(y, m - 1 + n, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
const num = (v) => { const n = parseFloat(String(v).replace(/[,฿\s]/g, '')); return isFinite(n) ? n : 0; };
const COLORS = ['#0f766e', '#2563eb', '#c2410c', '#7c3aed', '#be185d', '#ca8a04', '#15803d', '#475569'];
const PERSONAL = 'personal';
const Cap = window.Capacitor;
const isNative = !!(Cap && Cap.isNativePlatform && Cap.isNativePlatform());
const plugin = (name) => (isNative && Cap.Plugins ? Cap.Plugins[name] : null);

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), 2200);
}

// ---------- storage (IndexedDB) ----------
const DB = {
  db: null,
  open() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('bizhub', 1);
      r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('kv'); d.createObjectStore('photos'); };
      r.onsuccess = () => { this.db = r.result; res(); };
      r.onerror = () => rej(r.error);
    });
  },
  tx(store, mode, fn) {
    return new Promise((res, rej) => {
      const t = this.db.transaction(store, mode); const s = t.objectStore(store);
      const req = fn(s); t.oncomplete = () => res(req && req.result); t.onerror = () => rej(t.error);
    });
  },
  get(store, key) { return this.tx(store, 'readonly', (s) => s.get(key)); },
  put(store, key, val) { return this.tx(store, 'readwrite', (s) => s.put(val, key)); },
  del(store, key) { return this.tx(store, 'readwrite', (s) => s.delete(key)); },
  keys(store) { return this.tx(store, 'readonly', (s) => s.getAllKeys()); },
  clear(store) { return this.tx(store, 'readwrite', (s) => s.clear()); },
};

const DEFAULT_CATS = {
  in: ['ขายสินค้า', 'ค่าบริการ', 'รายรับอื่น'],
  out: ['วัตถุดิบ/สินค้า', 'ค่าแรง', 'ค่าเช่า', 'ค่าน้ำไฟ', 'การตลาด', 'ภาษี/ค่าธรรมเนียม', 'ซ่อมบำรุง', 'รายจ่ายอื่น'],
};
let S = { v: 1, businesses: [], txns: [], loans: [], dues: [], cats: structuredClone(DEFAULT_CATS), lastBiz: null };

async function load() {
  await DB.open();
  try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch (e) { /* ignore */ }
  const saved = await DB.get('kv', 'state');
  if (saved) S = Object.assign(S, saved);
}
async function save() {
  await DB.put('kv', 'state', S);
  updateBadge();
  scheduleNotifications();
}

// ---------- domain ----------
const activeBiz = () => S.businesses.filter((b) => !b.archived);
const bizById = (id) => S.businesses.find((b) => b.id === id);
const bizName = (id) => (id === PERSONAL ? 'เงินส่วนตัว' : (bizById(id)?.name || '—'));
const bizColor = (id) => (id === PERSONAL ? '#64748b' : (bizById(id)?.color || COLORS[0]));

function cashOf(bizId) {
  const b = bizById(bizId); let c = num(b?.opening);
  for (const t of S.txns) if (t.bizId === bizId) c += t.kind === 'in' ? t.amount : -t.amount;
  for (const l of S.loans) {
    if (l.repaid) continue;
    if (l.from === bizId) c -= l.amount;
    if (l.to === bizId) c += l.amount;
  }
  return c;
}
function sumTx(filter) {
  let i = 0, o = 0;
  for (const t of S.txns) if (filter(t)) { if (t.kind === 'in') i += t.amount; else o += t.amount; }
  return { in: i, out: o, net: i - o };
}
function dueStatus(d) {
  if (d.paid) return { cls: '', text: 'จ่ายแล้ว' };
  const n = daysBetween(todayISO(), d.dueDate);
  if (n < 0) return { cls: 'overdue', text: `เลย ${-n} วัน` };
  if (n === 0) return { cls: 'overdue', text: 'วันนี้' };
  if (n <= 7) return { cls: 'soon', text: `อีก ${n} วัน` };
  return { cls: '', text: `อีก ${n} วัน` };
}
function nextCycleDate(iso, cycle) {
  const d = parseISO(iso); const day = d.getDate();
  const target = new Date(d.getFullYear() + (cycle === 'year' ? 1 : 0), d.getMonth() + (cycle === 'month' ? 1 : 0), 1);
  const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(day, last));
  return isoOf(target);
}
function loanBalances() {
  // net outstanding between pairs: key "debtor|creditor"
  const m = new Map();
  for (const l of S.loans) {
    if (l.repaid) continue;
    const k1 = `${l.to}|${l.from}`, k2 = `${l.from}|${l.to}`;
    if (m.has(k2)) { m.set(k2, m.get(k2) - l.amount); } else m.set(k1, (m.get(k1) || 0) + l.amount);
  }
  const out = [];
  for (const [k, v] of m) {
    if (Math.abs(v) < 0.005) continue;
    const [a, b] = k.split('|');
    out.push(v > 0 ? { debtor: a, creditor: b, amount: v } : { debtor: b, creditor: a, amount: -v });
  }
  return out.sort((x, y) => y.amount - x.amount);
}

// ---------- photos ----------
function compressImage(file, maxSide = 1280, q = 0.7) {
  return new Promise((res, rej) => {
    const img = new Image(); const url = URL.createObjectURL(file);
    img.onload = () => {
      const s = Math.min(1, maxSide / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url); res(c.toDataURL('image/jpeg', q));
    };
    img.onerror = (e) => { URL.revokeObjectURL(url); rej(e); };
    img.src = url;
  });
}

// ---------- notifications (Android app only) ----------
let notifTimer = null;
function scheduleNotifications() {
  const LN = plugin('LocalNotifications');
  if (!LN) return;
  clearTimeout(notifTimer);
  notifTimer = setTimeout(async () => {
    try {
      const perm = await LN.checkPermissions();
      if (perm.display !== 'granted') return;
      const pending = await LN.getPending();
      if (pending.notifications.length) await LN.cancel({ notifications: pending.notifications.map((n) => ({ id: n.id })) });
      const now = Date.now(); const list = []; let id = 1;
      const upcoming = S.dues.filter((d) => !d.paid).sort((a, b) => a.dueDate.localeCompare(b.dueDate)).slice(0, 30);
      for (const d of upcoming) {
        for (const before of [3, 0]) {
          const at = parseISO(addDays(d.dueDate, -before)); at.setHours(9, 0, 0, 0);
          if (at.getTime() <= now) continue;
          list.push({
            id: id++, title: before ? `อีก ${before} วันครบกำหนด: ${d.title}` : `วันนี้ครบกำหนด: ${d.title}`,
            body: `${bizName(d.bizId)} · ${baht(d.amount)}`, schedule: { at, allowWhileIdle: true },
          });
        }
      }
      if (list.length) await LN.schedule({ notifications: list });
    } catch (e) { console.warn('notif', e); }
  }, 500);
}
async function askNotifPermission() {
  const LN = plugin('LocalNotifications');
  if (!LN) return false;
  try { const r = await LN.requestPermissions(); scheduleNotifications(); return r.display === 'granted'; } catch { return false; }
}

function updateBadge() {
  const limit = addDays(todayISO(), 3);
  const n = S.dues.filter((d) => !d.paid && d.dueDate <= limit).length;
  const b = $('#dueBadge'); b.hidden = !n; b.textContent = n;
  try { if (navigator.setAppBadge) n ? navigator.setAppBadge(n) : navigator.clearAppBadge(); } catch { /* ignore */ }
}

// ---------- sheet (bottom modal) with Android back support ----------
let sheetOpen = false;
function openSheet(html, onMount) {
  $('#sheetBody').innerHTML = html;
  $('#sheetWrap').hidden = false;
  if (!sheetOpen) { history.pushState({ sheet: true }, ''); sheetOpen = true; }
  document.body.style.overflow = 'hidden';
  onMount && onMount($('#sheetBody'));
}
function closeSheet() { if (sheetOpen) history.back(); }
window.addEventListener('popstate', () => {
  if (sheetOpen) {
    sheetOpen = false; $('#sheetWrap').hidden = true; $('#sheetBody').innerHTML = ''; document.body.style.overflow = '';
  }
});
$('#sheetWrap').addEventListener('click', (e) => { if (e.target.matches('[data-close]')) closeSheet(); });

// ---------- router ----------
const routes = {
  '': viewHome, dues: viewDues, loans: viewLoans, settings: viewSettings, biz: viewBiz,
};
function render() {
  const [, name = '', arg] = location.hash.replace(/^#/, '').split('/');
  const fn = routes[name] || viewHome;
  $$('.tabbar a').forEach((a) => a.classList.toggle('active', a.dataset.tab === (name || 'home')));
  $('#backBtn').hidden = name !== 'biz';
  $('#topAction').innerHTML = '';
  if (!activeBiz().length && name !== 'settings') return viewOnboard();
  fn(arg);
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', render);
$('#backBtn').addEventListener('click', () => (history.length > 1 ? history.back() : (location.hash = '#/')));
$('#fab').addEventListener('click', () => (activeBiz().length ? txnSheet() : bizSheet()));
const setTitle = (t) => ($('#title').textContent = t);
const view = (html) => ($('#view').innerHTML = html);

// ---------- views ----------
function viewOnboard() {
  setTitle('BizHub');
  view(`<div class="onboard">
    <div class="logo">📊</div>
    <h2>ยินดีต้อนรับ</h2>
    <p class="muted">เริ่มจากเพิ่มธุรกิจที่คุณดูแล<br>แล้วแอพจะสรุปเงิน กำหนดจ่าย และยืม-คืน ให้ในหน้าเดียว</p>
    <button class="btn block" id="addFirst">＋ เพิ่มธุรกิจแรก</button>
    <p class="small muted" style="margin-top:18px">ข้อมูลเก็บในเครื่องนี้เท่านั้น สำรองข้อมูลได้ที่หน้า ตั้งค่า</p>
  </div>`);
  $('#addFirst').onclick = () => bizSheet();
}

function txnRow(t, showBiz = true) {
  const sign = t.kind === 'in' ? '+' : '-';
  return `<div class="row" data-tx="${t.id}" style="--c:${bizColor(t.bizId)}">
    <span class="dot"></span>
    <div class="grow"><div class="t1">${esc(t.category)}${t.photo ? ' 📎' : ''}</div>
      <div class="t2">${thDate(t.date)}${showBiz ? ' · ' + esc(bizName(t.bizId)) : ''}${t.note ? ' · ' + esc(t.note) : ''}</div></div>
    <div class="num ${t.kind}" style="font-weight:700">${sign}${baht(t.amount).replace('-', '')}</div>
  </div>`;
}
function dueRow(d) {
  const st = dueStatus(d);
  return `<div class="row" data-due="${d.id}" style="--c:${bizColor(d.bizId)}">
    <span class="dot"></span>
    <div class="grow"><div class="t1">${esc(d.title)}</div>
      <div class="t2">${thDate(d.dueDate)} · ${esc(bizName(d.bizId))}${d.cycle !== 'none' ? (d.cycle === 'month' ? ' · ทุกเดือน' : ' · ทุกปี') : ''}</div></div>
    <div style="text-align:right"><div class="num" style="font-weight:700">${baht(d.amount)}</div><span class="pill ${st.cls}">${st.text}</span></div>
  </div>`;
}
function bindRows(root = document) {
  $$('[data-tx]', root).forEach((el) => (el.onclick = () => txnSheet(S.txns.find((t) => t.id === el.dataset.tx))));
  $$('[data-due]', root).forEach((el) => (el.onclick = () => dueActionSheet(S.dues.find((d) => d.id === el.dataset.due))));
  $$('[data-loan]', root).forEach((el) => (el.onclick = () => loanSheet(S.loans.find((l) => l.id === el.dataset.loan))));
}

function viewHome() {
  setTitle('ภาพรวม');
  const today = todayISO(), yest = addDays(today, -1), ym = ymOf(today);
  const biz = activeBiz();
  const total = biz.reduce((a, b) => a + cashOf(b.id), 0);
  const month = sumTx((t) => ymOf(t.date) === ym && bizById(t.bizId) && !bizById(t.bizId).archived);
  const dues = S.dues.filter((d) => !d.paid && d.dueDate <= addDays(today, 7)).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const loans = loanBalances();
  const h = new Date().getHours();
  const greet = h < 12 ? 'อรุณสวัสดิ์' : h < 17 ? 'สวัสดีตอนบ่าย' : 'สวัสดีตอนเย็น';

  view(`
    <div class="card hero">
      <div class="small muted">${greet} · เงินสดรวมทุกธุรกิจ</div>
      <div class="big num">${baht(total)}</div>
      <div class="kv" style="margin-top:6px"><span class="muted">กำไรเดือนนี้ (${TH_MONTHS[new Date().getMonth()]})</span><b class="num">${baht(month.net)}</b></div>
    </div>

    <div class="section-title">ธุรกิจ <span class="small">แตะเพื่อดูรายละเอียด</span></div>
    <div class="biz-grid">
      ${biz.map((b) => {
        const y = sumTx((t) => t.bizId === b.id && t.date === yest);
        const m = sumTx((t) => t.bizId === b.id && ymOf(t.date) === ym);
        return `<a class="biz-card" href="#/biz/${b.id}" style="--c:${b.color}">
          <div class="name">${esc(b.name)}</div>
          <div class="cash num">${baht(cashOf(b.id))}</div>
          <div class="kv"><span class="muted">เมื่อวาน รับ</span><span class="num in">${baht(y.in)}</span></div>
          <div class="kv"><span class="muted">เมื่อวาน จ่าย</span><span class="num out">${baht(y.out)}</span></div>
          <div class="kv"><span class="muted">กำไรเดือนนี้</span><b class="num ${m.net >= 0 ? 'in' : 'out'}">${baht(m.net)}</b></div>
        </a>`;
      }).join('')}
    </div>

    <div class="section-title">ใกล้ครบกำหนด 7 วัน <a class="link-btn" href="#/dues">ทั้งหมด</a></div>
    <div class="list">${dues.length ? dues.map(dueRow).join('') : '<div class="empty">ไม่มีรายการใกล้ครบกำหนด 🎉</div>'}</div>

    <div class="section-title">ยอดยืม-คืนค้าง <a class="link-btn" href="#/loans">ดู</a></div>
    <div class="list">${loans.length ? loans.map((x) => `<div class="row" onclick="location.hash='#/loans'">
        <div class="grow"><div class="t1">${esc(bizName(x.debtor))} ติด ${esc(bizName(x.creditor))}</div></div>
        <b class="num warn">${baht(x.amount)}</b></div>`).join('') : '<div class="empty">ไม่มียอดค้างระหว่างธุรกิจ</div>'}</div>

    <div class="section-title">รายการล่าสุด</div>
    <div class="list">${S.txns.length ? [...S.txns].sort(byDateDesc).slice(0, 8).map((t) => txnRow(t)).join('') : '<div class="empty">ยังไม่มีรายการ กดปุ่ม ＋ เพื่อบันทึก</div>'}</div>
  `);
  bindRows();
}
const byDateDesc = (a, b) => b.date.localeCompare(a.date) || (b.created || 0) - (a.created || 0);

let bizMonth = {};
function viewBiz(id) {
  const b = bizById(id);
  if (!b) { location.hash = '#/'; return; }
  setTitle(b.name);
  $('#topAction').innerHTML = '<button class="link-btn" id="editBiz">แก้ไข</button>';
  $('#editBiz').onclick = () => bizSheet(b);
  const ym = bizMonth[id] || ymOf(todayISO());
  const tx = S.txns.filter((t) => t.bizId === id && ymOf(t.date) === ym).sort(byDateDesc);
  const m = sumTx((t) => t.bizId === id && ymOf(t.date) === ym);
  const byCat = {};
  tx.filter((t) => t.kind === 'out').forEach((t) => (byCat[t.category] = (byCat[t.category] || 0) + t.amount));
  const cats = Object.entries(byCat).sort((a, b2) => b2[1] - a[1]);
  const max = cats[0]?.[1] || 1;
  const dues = S.dues.filter((d) => d.bizId === id && !d.paid).sort((a, c) => a.dueDate.localeCompare(c.dueDate)).slice(0, 5);

  view(`
    <div class="card" style="border-top:5px solid ${b.color}">
      <div class="small muted">เงินสดคงเหลือ${b.bank ? ' · ' + esc(b.bank) : ''}</div>
      <div class="big num">${baht(cashOf(id))}</div>
      <div class="btn-row"><button class="btn ghost sm" id="recon">🔎 กระทบยอดกับธนาคาร</button><button class="btn sm" id="addHere">＋ บันทึก</button></div>
    </div>

    <div class="month-nav"><button id="pm">‹</button><b>${monthLabel(ym)}</b><button id="nm">›</button></div>
    <div class="card" style="margin-top:10px">
      <div class="kv"><span>รายรับ</span><b class="num in">${baht(m.in)}</b></div>
      <div class="kv"><span>รายจ่าย</span><b class="num out">${baht(m.out)}</b></div>
      <hr style="border:0;border-top:1px solid var(--line);margin:8px 0">
      <div class="kv"><span><b>กำไร</b></span><b class="num ${m.net >= 0 ? 'in' : 'out'}" style="font-size:18px">${baht(m.net)}</b></div>
    </div>

    ${cats.length ? `<div class="section-title">รายจ่ายตามหมวด</div><div class="card">${cats.map(([c, v]) => `
      <div style="margin-bottom:10px"><div class="kv"><span>${esc(c)}</span><span class="num">${baht(v)}</span></div>
      <div class="bar"><i style="width:${(v / max) * 100}%"></i></div></div>`).join('')}</div>` : ''}

    ${dues.length ? `<div class="section-title">กำหนดจ่ายที่ยังค้าง</div><div class="list">${dues.map(dueRow).join('')}</div>` : ''}

    <div class="section-title">รายการเดือนนี้ <span class="small">${tx.length} รายการ</span></div>
    <div class="list">${tx.length ? tx.map((t) => txnRow(t, false)).join('') : '<div class="empty">ไม่มีรายการในเดือนนี้</div>'}</div>
  `);
  $('#pm').onclick = () => { bizMonth[id] = shiftYM(ym, -1); viewBiz(id); };
  $('#nm').onclick = () => { bizMonth[id] = shiftYM(ym, 1); viewBiz(id); };
  $('#addHere').onclick = () => txnSheet(null, id);
  $('#recon').onclick = () => reconSheet(b);
  bindRows();
}

function viewDues() {
  setTitle('กำหนดจ่าย');
  $('#topAction').innerHTML = '<button class="link-btn" id="addDue">＋ เพิ่ม</button>';
  $('#addDue').onclick = () => dueSheet();
  const unpaid = S.dues.filter((d) => !d.paid).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const paid = S.dues.filter((d) => d.paid).sort((a, b) => (b.paidDate || '').localeCompare(a.paidDate || '')).slice(0, 15);
  const groups = {};
  unpaid.forEach((d) => {
    const k = d.dueDate < todayISO() ? 'overdue' : ymOf(d.dueDate);
    (groups[k] = groups[k] || []).push(d);
  });
  const keys = Object.keys(groups).sort((a, b) => (a === 'overdue' ? -1 : b === 'overdue' ? 1 : a.localeCompare(b)));
  view(`
    ${!unpaid.length ? '<div class="card empty">ยังไม่มีกำหนดจ่าย<br><br><button class="btn" id="addDue2">＋ เพิ่มกำหนดจ่าย</button><p class="small">เช่น ภาษี ภ.พ.30, ประกันสังคม, ค่าเช่า, ต่อใบอนุญาต</p></div>' : ''}
    ${keys.map((k) => `<div class="section-title"><span class="${k === 'overdue' ? 'danger' : ''}">${k === 'overdue' ? 'เลยกำหนด' : monthLabel(k)}</span>
      <span class="small num">${baht(groups[k].reduce((a, d) => a + d.amount, 0))}</span></div>
      <div class="list">${groups[k].map(dueRow).join('')}</div>`).join('')}
    ${paid.length ? `<div class="section-title">จ่ายแล้วล่าสุด</div><div class="list">${paid.map(dueRow).join('')}</div>` : ''}
    ${isNative ? '<p class="small muted" style="text-align:center">แอพจะแจ้งเตือนล่วงหน้า 3 วัน และวันครบกำหนด เวลา 9:00</p>' : '<p class="small muted" style="text-align:center">ตัวเลขสีแดงบนแท็บ 📅 คือรายการที่ครบกำหนดภายใน 3 วัน</p>'}
  `);
  const a2 = $('#addDue2'); if (a2) a2.onclick = () => dueSheet();
  bindRows();
}

function viewLoans() {
  setTitle('ยืม-คืนระหว่างธุรกิจ');
  $('#topAction').innerHTML = '<button class="link-btn" id="addLoan">＋ เพิ่ม</button>';
  $('#addLoan').onclick = () => loanSheet();
  const bal = loanBalances();
  const open = S.loans.filter((l) => !l.repaid).sort((a, b) => b.date.localeCompare(a.date));
  const closed = S.loans.filter((l) => l.repaid).sort((a, b) => (b.repaidDate || '').localeCompare(a.repaidDate || '')).slice(0, 15);
  const loanRow = (l) => `<div class="row" data-loan="${l.id}">
    <div class="grow"><div class="t1">${esc(bizName(l.from))} → ${esc(bizName(l.to))}</div>
    <div class="t2">${thDate(l.date)}${l.note ? ' · ' + esc(l.note) : ''}${l.repaid ? ' · คืนแล้ว ' + thDate(l.repaidDate) : ''}</div></div>
    <b class="num ${l.repaid ? 'muted' : 'warn'}">${baht(l.amount)}</b></div>`;
  view(`
    <div class="section-title">สรุปยอดค้างสุทธิ</div>
    <div class="list">${bal.length ? bal.map((x) => `<div class="row"><div class="grow"><div class="t1">${esc(bizName(x.debtor))} ต้องคืน ${esc(bizName(x.creditor))}</div></div><b class="num warn">${baht(x.amount)}</b></div>`).join('') : '<div class="empty">ไม่มียอดค้าง ✨</div>'}</div>
    <div class="section-title">รายการที่ยังไม่คืน</div>
    <div class="list">${open.length ? open.map(loanRow).join('') : '<div class="empty">ไม่มี</div>'}</div>
    ${closed.length ? `<div class="section-title">คืนแล้ว</div><div class="list">${closed.map(loanRow).join('')}</div>` : ''}
    <p class="small muted">การยืมจะย้ายเงินสดจากธุรกิจผู้ให้ยืมไปยังผู้ยืม จึงไม่นับเป็นรายรับหรือรายจ่าย ใช้ "เงินส่วนตัว" เมื่อเอาเงินตัวเองใส่ธุรกิจหรือดึงเงินธุรกิจไปใช้ส่วนตัว</p>
  `);
  bindRows();
}

function viewSettings() {
  setTitle('ตั้งค่า');
  const all = S.businesses;
  view(`
    <div class="section-title">ธุรกิจ <button class="link-btn" id="addBiz">＋ เพิ่ม</button></div>
    <div class="list">${all.length ? all.map((b) => `<div class="row" data-biz="${b.id}" style="--c:${b.color}"><span class="dot"></span>
      <div class="grow"><div class="t1">${esc(b.name)}${b.archived ? ' <span class="pill">เก็บแล้ว</span>' : ''}</div><div class="t2">${esc(b.type || '')}${b.bank ? ' · ' + esc(b.bank) : ''}</div></div><span class="muted">›</span></div>`).join('') : '<div class="empty">ยังไม่มีธุรกิจ</div>'}</div>

    <div class="section-title">หมวดรายการ</div>
    <div class="list">
      <div class="row" id="catIn"><div class="grow"><div class="t1">หมวดรายรับ</div><div class="t2">${esc(S.cats.in.join(', '))}</div></div><span class="muted">›</span></div>
      <div class="row" id="catOut"><div class="grow"><div class="t1">หมวดรายจ่าย</div><div class="t2">${esc(S.cats.out.join(', '))}</div></div><span class="muted">›</span></div>
    </div>

    ${isNative ? `<div class="section-title">การแจ้งเตือน</div><div class="list"><div class="row" id="notif"><div class="grow"><div class="t1">เปิดแจ้งเตือนกำหนดจ่าย</div><div class="t2">เตือนล่วงหน้า 3 วัน และวันครบกำหนด 9:00</div></div><span class="muted">›</span></div></div>` : ''}

    <div class="section-title">สำรองข้อมูล</div>
    <div class="list">
      <div class="row" id="exportBtn"><div class="grow"><div class="t1">⬆️ ส่งออกไฟล์สำรอง (.json)</div><div class="t2">รวมรูปใบเสร็จ เก็บไว้ใน Drive หรือ LINE Keep</div></div></div>
      <label class="row" for="importFile"><div class="grow"><div class="t1">⬇️ นำเข้าไฟล์สำรอง</div><div class="t2">แทนที่ข้อมูลทั้งหมดในเครื่องนี้</div></div></label>
      <input type="file" id="importFile" accept="application/json,.json" hidden>
    </div>
    <p class="small muted">ข้อมูลทั้งหมดอยู่ในเครื่องนี้เท่านั้น ถ้าลบแอพหรือเปลี่ยนเครื่องข้อมูลจะหาย ควรส่งออกไฟล์สำรองทุกสัปดาห์
    ${S.lastBackup ? `<br>สำรองล่าสุด: ${thDate(S.lastBackup)}` : ''}</p>

    <div class="section-title">ล้างข้อมูล</div>
    <button class="btn danger block" id="wipe">ลบข้อมูลทั้งหมดในเครื่องนี้</button>
    <p class="small muted" style="text-align:center;margin-top:20px">BizHub v1.0 · ${isNative ? 'Android' : 'PWA'}</p>
  `);
  $('#addBiz').onclick = () => bizSheet();
  $$('[data-biz]').forEach((el) => (el.onclick = () => bizSheet(bizById(el.dataset.biz))));
  $('#catIn').onclick = () => catSheet('in');
  $('#catOut').onclick = () => catSheet('out');
  const nb = $('#notif'); if (nb) nb.onclick = async () => toast((await askNotifPermission()) ? 'เปิดแจ้งเตือนแล้ว' : 'ยังไม่ได้รับอนุญาตแจ้งเตือน');
  $('#exportBtn').onclick = exportBackup;
  $('#importFile').onchange = (e) => e.target.files[0] && importBackup(e.target.files[0]);
  $('#wipe').onclick = async () => {
    if (!confirm('ลบข้อมูลทั้งหมด? ย้อนกลับไม่ได้ ควรส่งออกไฟล์สำรองก่อน')) return;
    if (!confirm('ยืนยันอีกครั้ง: ลบทุกอย่างในเครื่องนี้')) return;
    await DB.clear('photos');
    S = { v: 1, businesses: [], txns: [], loans: [], dues: [], cats: structuredClone(DEFAULT_CATS), lastBiz: null };
    await save(); toast('ลบข้อมูลแล้ว'); location.hash = '#/'; render();
  };
}

// ---------- sheets / forms ----------
const bizChips = (sel, name = 'biz', extra = []) => `<div class="chips" data-group="${name}">
  ${[...extra, ...activeBiz().map((b) => ({ id: b.id, name: b.name, color: b.color }))].map((b) =>
    `<button type="button" class="chip ${b.id === sel ? 'on' : ''}" data-v="${b.id}"><span class="dot" style="--c:${b.color}"></span>${esc(b.name)}</button>`).join('')}
</div>`;
function wireChips(root, onChange) {
  $$('[data-group]', root).forEach((g) => g.addEventListener('click', (e) => {
    const c = e.target.closest('.chip'); if (!c) return;
    $$('.chip', g).forEach((x) => x.classList.remove('on')); c.classList.add('on');
    onChange && onChange(g.dataset.group, c.dataset.v);
  }));
}
const chipVal = (root, group) => $(`[data-group="${group}"] .chip.on`, root)?.dataset.v;

async function txnSheet(t = null, presetBiz = null) {
  const isNew = !t;
  t = t ? { ...t } : { id: uid(), date: todayISO(), kind: 'out', bizId: presetBiz || (bizById(S.lastBiz) && !bizById(S.lastBiz).archived ? S.lastBiz : activeBiz()[0].id), amount: '', category: '', note: '' };
  let photo = t.photo ? await DB.get('photos', t.id) : null;
  const catChips = (kind, sel) => S.cats[kind].map((c) => `<button type="button" class="chip ${c === sel ? 'on' : ''}" data-v="${esc(c)}">${esc(c)}</button>`).join('');
  openSheet(`
    <h2>${isNew ? 'บันทึกด่วน' : 'แก้ไขรายการ'}</h2>
    <div class="seg" id="kind"><button type="button" class="in ${t.kind === 'in' ? 'on' : ''}" data-k="in">รายรับ</button><button type="button" class="out ${t.kind === 'out' ? 'on' : ''}" data-k="out">รายจ่าย</button></div>
    <label class="f">ธุรกิจ</label>${bizChips(t.bizId)}
    <label class="f">จำนวนเงิน (บาท)</label>
    <input class="input amount-input num" id="amt" inputmode="decimal" placeholder="0" value="${t.amount || ''}" autocomplete="off">
    <label class="f">หมวด</label><div class="chips" data-group="cat" id="cats">${catChips(t.kind, t.category)}</div>
    <div class="two"><div><label class="f">วันที่</label><input type="date" class="input" id="date" value="${t.date}"></div>
      <div><label class="f">รูปใบเสร็จ</label><label class="btn ghost block" for="ph" style="padding:11px">📷 ${photo ? 'เปลี่ยนรูป' : 'แนบรูป'}</label><input type="file" id="ph" accept="image/*" hidden></div></div>
    <img id="prev" class="photo-prev" ${photo ? `src="${photo}"` : 'hidden'} alt="">
    <label class="f">หมายเหตุ (ไม่บังคับ)</label><input class="input" id="note" value="${esc(t.note)}" placeholder="เช่น ซื้อจากตลาด">
    <div class="btn-row">${isNew ? '' : '<button class="btn danger" id="del">ลบ</button>'}<button class="btn" id="saveTx">บันทึก</button></div>
  `, (root) => {
    let kind = t.kind;
    wireChips(root);
    $('#kind', root).onclick = (e) => {
      const b = e.target.closest('button'); if (!b) return; kind = b.dataset.k;
      $$('#kind button', root).forEach((x) => x.classList.toggle('on', x === b));
      $('#cats', root).innerHTML = catChips(kind, '');
    };
    if (isNew) setTimeout(() => $('#amt', root).focus(), 250);
    $('#ph', root).onchange = async (e) => {
      const f = e.target.files[0]; if (!f) return;
      try { photo = await compressImage(f); const p = $('#prev', root); p.src = photo; p.hidden = false; } catch { toast('อ่านรูปไม่ได้'); }
    };
    $('#saveTx', root).onclick = async () => {
      const amount = num($('#amt', root).value);
      if (amount <= 0) return toast('ใส่จำนวนเงิน');
      const bizId = chipVal(root, 'biz');
      const cat = $('#cats .chip.on', root)?.dataset.v || (kind === 'in' ? S.cats.in.at(-1) : S.cats.out.at(-1));
      Object.assign(t, { kind, bizId, amount, category: cat, date: $('#date', root).value || todayISO(), note: $('#note', root).value.trim(), photo: !!photo });
      if (isNew) { t.created = Date.now(); S.txns.push(t); } else S.txns[S.txns.findIndex((x) => x.id === t.id)] = t;
      if (photo) await DB.put('photos', t.id, photo);
      S.lastBiz = bizId; await save(); closeSheet(); render(); toast('บันทึกแล้ว');
    };
    const del = $('#del', root);
    if (del) del.onclick = async () => {
      if (!confirm('ลบรายการนี้?')) return;
      S.txns = S.txns.filter((x) => x.id !== t.id); await DB.del('photos', t.id);
      await save(); closeSheet(); render(); toast('ลบแล้ว');
    };
  });
}

function bizSheet(b = null) {
  const isNew = !b;
  b = b ? { ...b } : { id: uid(), name: '', type: '', bank: '', color: COLORS[S.businesses.length % COLORS.length], opening: '' };
  openSheet(`
    <h2>${isNew ? 'เพิ่มธุรกิจ' : 'แก้ไขธุรกิจ'}</h2>
    <label class="f">ชื่อธุรกิจ</label><input class="input" id="bn" value="${esc(b.name)}" placeholder="เช่น ร้านกาแฟสาขา 1">
    <div class="two"><div><label class="f">ประเภท</label><input class="input" id="bt" value="${esc(b.type)}" placeholder="ร้านอาหาร"></div>
      <div><label class="f">บัญชีธนาคาร</label><input class="input" id="bb" value="${esc(b.bank)}" placeholder="กสิกร x1234"></div></div>
    <label class="f">เงินสดตั้งต้น (ยอดในบัญชีวันนี้)</label><input class="input num" id="bo" inputmode="decimal" value="${b.opening || ''}" placeholder="0">
    <label class="f">สี</label><div class="swatches">${COLORS.map((c) => `<button type="button" class="swatch ${c === b.color ? 'on' : ''}" data-c="${c}" style="background:${c}"></button>`).join('')}</div>
    ${!isNew ? `<label class="check"><input type="checkbox" id="arch" ${b.archived ? 'checked' : ''}> เก็บธุรกิจนี้ (ซ่อนจากหน้าแรก ข้อมูลยังอยู่)</label>` : ''}
    <div class="btn-row">${!isNew ? '<button class="btn danger" id="delBiz">ลบ</button>' : ''}<button class="btn" id="saveBiz">บันทึก</button></div>
  `, (root) => {
    let color = b.color;
    $('.swatches', root).onclick = (e) => { const s = e.target.closest('.swatch'); if (!s) return; color = s.dataset.c; $$('.swatch', root).forEach((x) => x.classList.toggle('on', x === s)); };
    if (isNew) setTimeout(() => $('#bn', root).focus(), 250);
    $('#saveBiz', root).onclick = async () => {
      const name = $('#bn', root).value.trim(); if (!name) return toast('ใส่ชื่อธุรกิจ');
      Object.assign(b, { name, type: $('#bt', root).value.trim(), bank: $('#bb', root).value.trim(), opening: num($('#bo', root).value), color, archived: !!$('#arch', root)?.checked });
      if (isNew) S.businesses.push(b); else S.businesses[S.businesses.findIndex((x) => x.id === b.id)] = b;
      await save(); closeSheet(); render(); toast('บันทึกแล้ว');
    };
    const d = $('#delBiz', root);
    if (d) d.onclick = async () => {
      const n = S.txns.filter((t) => t.bizId === b.id).length + S.dues.filter((x) => x.bizId === b.id).length + S.loans.filter((l) => l.from === b.id || l.to === b.id).length;
      if (!confirm(n ? `ลบ "${b.name}" พร้อมรายการที่เกี่ยวข้อง ${n} รายการ? (ถ้าแค่ไม่ใช้แล้ว แนะนำให้ "เก็บ" แทน)` : `ลบ "${b.name}"?`)) return;
      for (const t of S.txns.filter((t) => t.bizId === b.id && t.photo)) await DB.del('photos', t.id);
      S.txns = S.txns.filter((t) => t.bizId !== b.id); S.dues = S.dues.filter((x) => x.bizId !== b.id);
      S.loans = S.loans.filter((l) => l.from !== b.id && l.to !== b.id); S.businesses = S.businesses.filter((x) => x.id !== b.id);
      await save(); closeSheet(); location.hash = '#/settings'; render();
    };
  });
}

function dueSheet(d = null) {
  const isNew = !d;
  d = d ? { ...d } : { id: uid(), title: '', bizId: activeBiz()[0].id, amount: '', dueDate: todayISO(), cycle: 'month', paid: false };
  const presets = ['ภ.พ.30', 'ภ.ง.ด.1', 'ประกันสังคม', 'ค่าเช่า', 'ค่าไฟ', 'ต่อใบอนุญาต', 'ภาษีป้าย'];
  openSheet(`
    <h2>${isNew ? 'เพิ่มกำหนดจ่าย' : 'แก้ไขกำหนดจ่าย'}</h2>
    <label class="f">ชื่อรายการ</label><input class="input" id="dt" value="${esc(d.title)}" placeholder="เช่น ประกันสังคม">
    ${isNew ? `<div class="chips" style="margin-top:8px">${presets.map((p) => `<button type="button" class="chip" data-p="${p}">${p}</button>`).join('')}</div>` : ''}
    <label class="f">ธุรกิจ</label>${bizChips(d.bizId)}
    <div class="two"><div><label class="f">ยอดโดยประมาณ</label><input class="input num" id="da" inputmode="decimal" value="${d.amount || ''}" placeholder="0"></div>
      <div><label class="f">วันครบกำหนด</label><input type="date" class="input" id="dd" value="${d.dueDate}"></div></div>
    <label class="f">รอบ</label>
    <div class="chips" data-group="cycle">${[['none', 'ครั้งเดียว'], ['month', 'ทุกเดือน'], ['year', 'ทุกปี']].map(([v, l]) => `<button type="button" class="chip ${d.cycle === v ? 'on' : ''}" data-v="${v}">${l}</button>`).join('')}</div>
    <div class="btn-row">${!isNew ? '<button class="btn danger" id="delDue">ลบ</button>' : ''}<button class="btn" id="saveDue">บันทึก</button></div>
  `, (root) => {
    wireChips(root);
    $$('[data-p]', root).forEach((c) => (c.onclick = () => ($('#dt', root).value = c.dataset.p)));
    $('#saveDue', root).onclick = async () => {
      const title = $('#dt', root).value.trim(); if (!title) return toast('ใส่ชื่อรายการ');
      Object.assign(d, { title, bizId: chipVal(root, 'biz'), amount: num($('#da', root).value), dueDate: $('#dd', root).value || todayISO(), cycle: chipVal(root, 'cycle') || 'none' });
      if (isNew) S.dues.push(d); else S.dues[S.dues.findIndex((x) => x.id === d.id)] = d;
      await save(); closeSheet(); render(); toast('บันทึกแล้ว');
      if (isNew && S.dues.length === 1) askNotifPermission();
    };
    const del = $('#delDue', root);
    if (del) del.onclick = async () => { if (!confirm('ลบกำหนดจ่ายนี้?')) return; S.dues = S.dues.filter((x) => x.id !== d.id); await save(); closeSheet(); render(); };
  });
}

function dueActionSheet(d) {
  if (d.paid) {
    openSheet(`<h2>${esc(d.title)}</h2><p class="muted">${esc(bizName(d.bizId))} · จ่ายแล้วเมื่อ ${thDate(d.paidDate)} · ${baht(d.paidAmount ?? d.amount)}</p>
      <div class="btn-row"><button class="btn ghost" id="unpay">ยกเลิก "จ่ายแล้ว"</button></div>`, (root) => {
      $('#unpay', root).onclick = async () => {
        d.paid = false; delete d.paidDate;
        if (d.txnId) { S.txns = S.txns.filter((t) => t.id !== d.txnId); delete d.txnId; }
        await save(); closeSheet(); render(); toast('ยกเลิกแล้ว (รอบถัดไปที่สร้างไว้ยังอยู่)');
      };
    });
    return;
  }
  const st = dueStatus(d);
  openSheet(`
    <h2>${esc(d.title)}</h2>
    <p class="muted" style="margin-top:-6px">${esc(bizName(d.bizId))} · ครบกำหนด ${thDate(d.dueDate)} <span class="pill ${st.cls}">${st.text}</span></p>
    <label class="f">ยอดที่จ่ายจริง</label><input class="input amount-input num" id="pa" inputmode="decimal" value="${d.amount || ''}">
    <label class="f">วันที่จ่าย</label><input type="date" class="input" id="pd" value="${todayISO()}">
    <label class="check"><input type="checkbox" id="asTx" checked> บันทึกเป็นรายจ่ายของ ${esc(bizName(d.bizId))} ด้วย</label>
    ${d.cycle !== 'none' ? `<p class="small muted">จะสร้างรอบถัดไป (${thDate(nextCycleDate(d.dueDate, d.cycle))}) ให้อัตโนมัติ</p>` : ''}
    <div class="btn-row"><button class="btn ghost" id="editDue">แก้ไข</button><button class="btn" id="pay">✓ จ่ายแล้ว</button></div>
  `, (root) => {
    $('#editDue', root).onclick = () => { closeSheet(); setTimeout(() => dueSheet(d), 50); };
    $('#pay', root).onclick = async () => {
      const amt = num($('#pa', root).value), date = $('#pd', root).value || todayISO();
      d.paid = true; d.paidDate = date; d.paidAmount = amt;
      if ($('#asTx', root).checked && amt > 0) {
        const rules = [[/ภ\.|ภาษี|ประกันสังคม|ใบอนุญาต|ค่าธรรมเนียม/, /ภาษี|ค่าธรรมเนียม/], [/เช่า/, /เช่า/], [/ไฟ|น้ำ/, /น้ำ|ไฟ/], [/ค่าแรง|เงินเดือน/, /ค่าแรง/]];
        let cat = null;
        for (const [title, c] of rules) if (title.test(d.title)) { cat = S.cats.out.find((x) => c.test(x)); if (cat) break; }
        cat = cat || S.cats.out.at(-1);
        const t = { id: uid(), created: Date.now(), kind: 'out', bizId: d.bizId, amount: amt, category: cat, date, note: d.title, photo: false };
        S.txns.push(t); d.txnId = t.id;
      }
      if (d.cycle !== 'none') S.dues.push({ id: uid(), title: d.title, bizId: d.bizId, amount: d.amount, dueDate: nextCycleDate(d.dueDate, d.cycle), cycle: d.cycle, paid: false });
      await save(); closeSheet(); render(); toast('บันทึกการจ่ายแล้ว');
    };
  });
}

function loanSheet(l = null) {
  const isNew = !l;
  const biz = activeBiz();
  l = l ? { ...l } : { id: uid(), date: todayISO(), from: biz[0].id, to: biz[1]?.id || PERSONAL, amount: '', note: '', repaid: false };
  const personal = [{ id: PERSONAL, name: 'เงินส่วนตัว', color: '#64748b' }];
  openSheet(`
    <h2>${isNew ? 'บันทึกการยืม' : (l.repaid ? 'รายการยืม (คืนแล้ว)' : 'รายการยืม')}</h2>
    <label class="f">เงินออกจาก (ผู้ให้ยืม)</label>${bizChips(l.from, 'from', personal)}
    <label class="f">ไปที่ (ผู้ยืม)</label>${bizChips(l.to, 'to', personal)}
    <div class="two"><div><label class="f">จำนวนเงิน</label><input class="input num" id="la" inputmode="decimal" value="${l.amount || ''}" placeholder="0"></div>
      <div><label class="f">วันที่</label><input type="date" class="input" id="ld" value="${l.date}"></div></div>
    <label class="f">หมายเหตุ</label><input class="input" id="ln" value="${esc(l.note)}" placeholder="เช่น หมุนจ่ายค่าของ">
    <div class="btn-row">${!isNew ? '<button class="btn danger" id="delLoan">ลบ</button>' : ''}<button class="btn ${!isNew && !l.repaid ? 'ghost' : ''}" id="saveLoan">บันทึก</button></div>
    ${!isNew ? `<button class="btn block" style="margin-top:10px" id="toggleRepaid">${l.repaid ? 'ยกเลิก "คืนแล้ว"' : '✓ คืนเงินครบแล้ว'}</button>` : ''}
  `, (root) => {
    wireChips(root);
    const persist = async () => {
      const from = chipVal(root, 'from'), to = chipVal(root, 'to');
      if (from === to) { toast('ผู้ให้ยืมกับผู้ยืมต้องไม่ใช่ที่เดียวกัน'); return false; }
      const amount = num($('#la', root).value); if (amount <= 0) { toast('ใส่จำนวนเงิน'); return false; }
      Object.assign(l, { from, to, amount, date: $('#ld', root).value || todayISO(), note: $('#ln', root).value.trim() });
      if (isNew) S.loans.push(l); else S.loans[S.loans.findIndex((x) => x.id === l.id)] = l;
      return true;
    };
    $('#saveLoan', root).onclick = async () => { if (await persist()) { await save(); closeSheet(); render(); toast('บันทึกแล้ว'); } };
    const tg = $('#toggleRepaid', root);
    if (tg) tg.onclick = async () => {
      if (!(await persist())) return;
      l.repaid = !l.repaid; l.repaidDate = l.repaid ? todayISO() : undefined;
      await save(); closeSheet(); render(); toast(l.repaid ? 'บันทึกการคืนแล้ว' : 'ยกเลิกแล้ว');
    };
    const del = $('#delLoan', root);
    if (del) del.onclick = async () => { if (!confirm('ลบรายการยืมนี้?')) return; S.loans = S.loans.filter((x) => x.id !== l.id); await save(); closeSheet(); render(); };
  });
}

function reconSheet(b) {
  const appCash = cashOf(b.id);
  openSheet(`
    <h2>กระทบยอด: ${esc(b.name)}</h2>
    <p class="muted" style="margin-top:-6px">เปิดแอพธนาคาร${b.bank ? ' (' + esc(b.bank) + ')' : ''} แล้วใส่ยอดคงเหลือจริง</p>
    <div class="kv"><span>ยอดในแอพ</span><b class="num">${baht(appCash)}</b></div>
    <label class="f">ยอดในธนาคารจริง</label><input class="input amount-input num" id="real" inputmode="decimal" placeholder="0">
    <p id="diff" class="small" style="min-height:20px"></p>
    <div class="btn-row"><button class="btn" id="adjust" disabled>บันทึกส่วนต่างเป็นรายการปรับยอด</button></div>
  `, (root) => {
    const inp = $('#real', root), diffEl = $('#diff', root), btn = $('#adjust', root);
    setTimeout(() => inp.focus(), 250);
    inp.oninput = () => {
      const d = num(inp.value) - appCash;
      if (!inp.value) { diffEl.textContent = ''; btn.disabled = true; return; }
      if (Math.abs(d) < 0.01) { diffEl.innerHTML = '<b class="in">✓ ตรงกันพอดี</b>'; btn.disabled = true; return; }
      diffEl.innerHTML = `ส่วนต่าง <b class="${d > 0 ? 'in' : 'out'}">${baht(d)}</b> — ลองหารายการที่ลืมจดก่อน ถ้าหาไม่เจอค่อยบันทึกปรับยอด`;
      btn.disabled = false;
    };
    btn.onclick = async () => {
      const d = num(inp.value) - appCash;
      S.txns.push({ id: uid(), created: Date.now(), kind: d > 0 ? 'in' : 'out', bizId: b.id, amount: Math.abs(d), category: 'ปรับยอด', date: todayISO(), note: 'กระทบยอดกับธนาคาร', photo: false });
      await save(); closeSheet(); render(); toast('ปรับยอดแล้ว');
    };
  });
}

function catSheet(kind) {
  openSheet(`
    <h2>หมวด${kind === 'in' ? 'รายรับ' : 'รายจ่าย'}</h2>
    <p class="small muted" style="margin-top:-6px">หนึ่งบรรทัดต่อหนึ่งหมวด เรียงตามที่ใช้บ่อย</p>
    <textarea class="input" id="cats" rows="9">${esc(S.cats[kind].join('\n'))}</textarea>
    <div class="btn-row"><button class="btn ghost" id="reset">ค่าเริ่มต้น</button><button class="btn" id="saveCats">บันทึก</button></div>
  `, (root) => {
    $('#reset', root).onclick = () => ($('#cats', root).value = DEFAULT_CATS[kind].join('\n'));
    $('#saveCats', root).onclick = async () => {
      const list = [...new Set($('#cats', root).value.split('\n').map((s) => s.trim()).filter(Boolean))];
      if (!list.length) return toast('ต้องมีอย่างน้อย 1 หมวด');
      S.cats[kind] = list; await save(); closeSheet(); render(); toast('บันทึกแล้ว');
    };
  });
}

// ---------- backup ----------
async function exportBackup() {
  try {
    const photos = {};
    for (const k of await DB.keys('photos')) photos[k] = await DB.get('photos', k);
    const data = JSON.stringify({ app: 'bizhub', exported: new Date().toISOString(), state: S, photos });
    const name = `bizhub-backup-${todayISO()}.json`;
    const FS = plugin('Filesystem'), Share = plugin('Share');
    if (FS && Share) {
      const r = await FS.writeFile({ path: name, data, directory: 'CACHE', encoding: 'utf8' });
      await Share.share({ title: name, url: r.uri, dialogTitle: 'บันทึกไฟล์สำรอง' });
    } else {
      const file = new File([data], name, { type: 'application/json' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: name });
      } else {
        const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = name; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      }
    }
    S.lastBackup = todayISO(); await save(); render();
  } catch (e) {
    if (e && e.name === 'AbortError') return;
    console.error(e); toast('ส่งออกไม่สำเร็จ');
  }
}
async function importBackup(file) {
  try {
    const obj = JSON.parse(await file.text());
    if (obj.app !== 'bizhub' || !obj.state) throw new Error('bad file');
    if (!confirm(`นำเข้าข้อมูลจากไฟล์วันที่ ${obj.exported?.slice(0, 10) || '?'}? ข้อมูลปัจจุบันในเครื่องนี้จะถูกแทนที่`)) return;
    await DB.clear('photos');
    for (const [k, v] of Object.entries(obj.photos || {})) await DB.put('photos', k, v);
    S = Object.assign({ v: 1, businesses: [], txns: [], loans: [], dues: [], cats: structuredClone(DEFAULT_CATS) }, obj.state);
    await save(); toast('นำเข้าข้อมูลแล้ว'); location.hash = '#/'; render();
  } catch (e) { console.error(e); toast('ไฟล์ไม่ถูกต้อง'); }
}

// ---------- boot ----------
(async function boot() {
  try { await load(); } catch (e) { console.error(e); toast('เปิดฐานข้อมูลไม่ได้'); }
  updateBadge();
  render();
  if (isNative) {
    try { const SB = plugin('StatusBar'); SB && SB.setOverlaysWebView && SB.setOverlaysWebView({ overlay: false }); } catch { /* ignore */ }
    const LN = plugin('LocalNotifications');
    if (LN && S.dues.length) {
      try { const p = await LN.checkPermissions(); if (p.display === 'prompt') await LN.requestPermissions(); } catch { /* ignore */ }
    }
    scheduleNotifications();
  } else if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
