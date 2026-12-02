/* =====================================================================
   Kroki3D — 2D kat krokisinden 3D ev modeli
   Saf HTML + JavaScript (ES modülleri) + Three.js (CDN).
   GitHub Pages'te derleme adımı olmadan çalışır.

   VERİ AKIŞI
   Kroki görseli ──► (ölçek: metre/piksel) ──► duvarlar + odalar (piksel koordinatı)
                                             └─► 3D sahne (metre): zemin, duvar, etiket
   Tüm geometri görselin PİKSEL koordinatlarında saklanır; 3D'ye geçerken
   project.mpp (meter-per-pixel) ile metreye çevrilir. Böylece ölçeği sonradan
   değiştirsen bile çizimlerin bozulmaz, sadece m² değerleri güncellenir.
   ===================================================================== */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { PointerLockControls } from 'three/addons/controls/PointerLockControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// =====================================================================
// 1. Yardımcılar
// =====================================================================
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const uid = () => Math.random().toString(36).slice(2, 9);
const fmt = (n, d = 2) => Number(n).toLocaleString('tr-TR', { minimumFractionDigits: d, maximumFractionDigits: d });
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function polygonArea(pts) {               // Shoelace (ayakkabı bağı) formülü — işaretli alan
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length];
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
}
function polygonPerimeter(pts) {
  let p = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length];
    p += Math.hypot(x2 - x1, y2 - y1);
  }
  return p;
}
function polygonCentroid(pts) {
  const A = polygonArea(pts);
  if (Math.abs(A) < 1e-9) {
    const n = pts.length || 1;
    return [pts.reduce((s, p) => s + p[0], 0) / n, pts.reduce((s, p) => s + p[1], 0) / n];
  }
  let cx = 0, cy = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length];
    const f = x1 * y2 - x2 * y1;
    cx += (x1 + x2) * f; cy += (y1 + y2) * f;
  }
  return [cx / (6 * A), cy / (6 * A)];
}
function polygonBBox(pts) {
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
}
function pointInPolygon([x, y], pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1, L2 = dx * dx + dy * dy;
  const t = L2 ? clamp(((px - x1) * dx + (py - y1) * dy) / L2, 0, 1) : 0;
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}
function mulberry32(seed) {                // tekrarlanabilir rastgele sayı (dokular için)
  return function () {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const readAsDataURL = (file) => new Promise((res, rej) => {
  const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(file);
});
const readAsText = (file) => new Promise((res, rej) => {
  const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsText(file);
});
const loadImage = (src) => new Promise((res, rej) => {
  const img = new Image(); img.onload = () => res(img); img.onerror = rej; img.src = src;
});
function download(filename, url) {
  const a = document.createElement('a'); a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
}

let toastTimer = null;
function toast(msg, ms = 3200) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

// =====================================================================
// 2. Oda tipleri (renk = 2D'deki renk, floor = 3D zemin malzemesi)
// =====================================================================
const ROOM_TYPES = {
  salon:   { label: 'Salon',           color: '#e0a96d', floor: 'wood' },
  yatak:   { label: 'Yatak Odası',     color: '#7aa7e0', floor: 'wood' },
  mutfak:  { label: 'Mutfak',          color: '#f2d06b', floor: 'tile' },
  banyo:   { label: 'Banyo / WC',      color: '#5fc3bb', floor: 'marbleDark' },
  balkon:  { label: 'Balkon / Teras',  color: '#9fd36b', floor: 'marbleLight' },
  koridor: { label: 'Koridor / Antre', color: '#c39be0', floor: 'woodLight' },
  diger:   { label: 'Diğer',           color: '#b8bec9', floor: 'tile' },
};
const typeOf = (r) => ROOM_TYPES[r.type] || ROOM_TYPES.diger;

// Eşya kataloğu: w = genişlik, d = derinlik (metre). Ön yüz "d" yönündedir.
const FURNITURE = {
  yatak:     { label: 'Çift kişilik yatak', icon: '🛏️', w: 1.6,  d: 2.0,  cat: 'Yatak odası' },
  tekyatak:  { label: 'Tek kişilik yatak',  icon: '🛏️', w: 0.9,  d: 2.0,  cat: 'Yatak odası' },
  komodin:   { label: 'Komodin',            icon: '🪔', w: 0.5,  d: 0.4,  cat: 'Yatak odası' },
  gardirop:  { label: 'Gardırop',           icon: '🚪', w: 1.8,  d: 0.6,  cat: 'Yatak odası' },
  calisma:   { label: 'Çalışma masası',     icon: '💻', w: 1.2,  d: 0.6,  cat: 'Yatak odası' },
  kanepe:    { label: 'Kanepe (3\'lü)',     icon: '🛋️', w: 2.2,  d: 0.9,  cat: 'Salon' },
  kose:      { label: 'Köşe koltuk',        icon: '🛋️', w: 2.6,  d: 1.8,  cat: 'Salon' },
  koltuk:    { label: 'Tekli koltuk',       icon: '💺', w: 0.9,  d: 0.9,  cat: 'Salon' },
  sehpa:     { label: 'Orta sehpa',         icon: '⬜', w: 1.0,  d: 0.6,  cat: 'Salon' },
  tv:        { label: 'TV ünitesi',         icon: '📺', w: 1.8,  d: 0.45, cat: 'Salon' },
  masa:      { label: 'Yemek masası',       icon: '🍽️', w: 1.4,  d: 0.8,  cat: 'Salon' },
  hali:      { label: 'Halı',               icon: '🟫', w: 2.0,  d: 1.4,  cat: 'Salon' },
  bitki:     { label: 'Saksı bitki',        icon: '🪴', w: 0.45, d: 0.45, cat: 'Salon' },
  tezgah:    { label: 'Mutfak tezgahı',     icon: '🍳', w: 2.4,  d: 0.6,  cat: 'Mutfak' },
  buzdolabi: { label: 'Buzdolabı',          icon: '🧊', w: 0.7,  d: 0.7,  cat: 'Mutfak' },
  klozet:    { label: 'Klozet',             icon: '🚽', w: 0.4,  d: 0.65, cat: 'Banyo' },
  lavabo:    { label: 'Lavabo',             icon: '🚰', w: 0.6,  d: 0.45, cat: 'Banyo' },
  dus:       { label: 'Duşakabin',          icon: '🚿', w: 0.9,  d: 0.9,  cat: 'Banyo' },
  kuvet:     { label: 'Küvet',              icon: '🛁', w: 1.7,  d: 0.75, cat: 'Banyo' },
};
let furnType = 'yatak';

// =====================================================================
// 3. Proje durumu
// =====================================================================
const LS_KEY = 'kroki3d-project-v1';
const emptyProject = () => ({
  version: 1,
  image: null, imgW: 1000, imgH: 800,  // görsel (dataURL) ve piksel boyutu
  mpp: 0.01, scaleSet: false,          // metre / piksel
  wallHeight: 2.8, wallThickness: 0.15,
  autoWalls: [],                       // [{x,y,w,h}] piksel — otomatik algılanan duvar blokları
  walls: [],                           // [{id,x1,y1,x2,y2,t}] piksel, t = kalınlık (m)
  rooms: [],                           // [{id,name,type,pts:[[x,y],...]}] piksel
  furniture: [],                       // [{id,type,x,y,w,d,rot}] x,y = merkez (px), w,d metre, rot derece (saat yönü)
  detect: { mode: 'dark', threshold: 100, color: null, minCells: 40, ignoreRooms: true },
});

let project = emptyProject();
let planImg = null;          // yüklenmiş HTMLImageElement
let selected = null;         // { kind: 'room' | 'wall', id }
let tool = 'select';
let draft = null;            // çizim sürerken geçici veri
let currentView = '2d';
let imgOpacity = 1;
let showAuto = true;
let dirty3D = true;
let needFit3D = true;
let hover = null;            // { pt, snapped }
let history = [];

const roomArea = (r) => Math.abs(polygonArea(r.pts)) * project.mpp ** 2;
const roomPerimeter = (r) => polygonPerimeter(r.pts) * project.mpp;

let saveTimer = null;
function persist() {
  try { localStorage.setItem(LS_KEY, JSON.stringify(project)); }
  catch (e) { console.warn('Otomatik kayıt yapılamadı (tarayıcı depolaması dolu olabilir):', e); }
}
function changed({ rebuild = true } = {}) {
  clearTimeout(saveTimer); saveTimer = setTimeout(persist, 400);
  renderRoomList(); updateScaleInfo(); updateFurnEdit(); draw2D();
  if (rebuild) { if (currentView === '3d') build3D(); else dirty3D = true; }
}
function snapshot() {         // geri al için (görseli kopyalamadan)
  const { image, ...rest } = project;
  history.push(JSON.stringify(rest));
  if (history.length > 60) history.shift();
}
function undo() {
  if (!history.length) return toast('Geri alınacak işlem yok.');
  const image = project.image;
  project = { ...JSON.parse(history.pop()), image };
  selected = null; draft = null; syncInputs(); changed();
}

function loadProject(p, after) {
  const base = emptyProject();
  project = { ...base, ...p, detect: { ...base.detect, ...(p.detect || {}) } };
  project.rooms = (project.rooms || []).filter((r) => r.pts?.length >= 3)
    .map((r) => ({ ...r, id: r.id || uid(), name: r.name || 'Oda', type: ROOM_TYPES[r.type] ? r.type : 'diger' }));
  project.walls = (project.walls || []).map((w) => ({ ...w, id: w.id || uid(), t: w.t || base.wallThickness }));
  project.autoWalls = project.autoWalls || [];
  project.furniture = (project.furniture || []).filter((f) => FURNITURE[f.type])
    .map((f) => ({ ...f, id: f.id || uid(), w: +f.w || FURNITURE[f.type].w, d: +f.d || FURNITURE[f.type].d, rot: +f.rot || 0 }));
  selected = null; draft = null; planImg = null; needFit3D = true; history = [];
  syncInputs();
  if (project.image) {
    loadImage(project.image).then((img) => { planImg = img; fitView(); changed(); after && after(); })
      .catch(() => toast('Görsel yüklenemedi.'));
  } else if (after) after();
  fitView(); changed();
}

async function confirmReplace(text) {
  if (!project.rooms.length && !project.walls.length && !project.autoWalls.length && !project.furniture.length) return true;
  return !!(await modal('Emin misin?', `<p class="hint">${text}</p>`));
}

// =====================================================================
// 4. Genel pencere (modal)
// =====================================================================
function modal(title, bodyHTML) {
  return new Promise((resolve) => {
    const back = $('#modal'), form = $('#modalForm');
    $('#modalTitle').textContent = title;
    $('#modalBody').innerHTML = bodyHTML;
    back.hidden = false;
    const first = form.querySelector('#modalBody input, #modalBody select');
    setTimeout(() => { (first || form.querySelector('button[type=submit]')).focus(); first?.select?.(); }, 30);
    const done = (val) => {
      back.hidden = true; form.onsubmit = null; $('#modalCancel').onclick = null; back.onclick = null;
      resolve(val);
    };
    form.onsubmit = (e) => { e.preventDefault(); done(Object.fromEntries(new FormData(form))); };
    $('#modalCancel').onclick = () => done(null);
    back.onclick = (e) => { if (e.target === back) done(null); };
  });
}

async function roomModal(title, room) {
  const opts = Object.entries(ROOM_TYPES)
    .map(([k, t]) => `<option value="${k}" ${k === room.type ? 'selected' : ''}>${t.label}</option>`).join('');
  const res = await modal(title, `
    <div class="field"><label>Oda adı</label>
      <input name="name" value="${esc(room.name || '')}" placeholder="Boş bırakırsan tip adı kullanılır" maxlength="40"></div>
    <div class="field"><label>Oda tipi (3D zemin malzemesini belirler)</label><select name="type">${opts}</select></div>
    <p class="hint">Alan: <b>${fmt(roomArea(room))} m²</b> · Çevre: ${fmt(roomPerimeter(room))} m</p>`);
  if (!res) return null;
  const type = ROOM_TYPES[res.type] ? res.type : 'diger';
  return { name: (res.name || '').trim() || ROOM_TYPES[type].label, type };
}

// =====================================================================
// 5. Sol panel: ölçek bilgisi, oda listesi, girdiler
// =====================================================================
function updateScaleInfo() {
  const el = $('#scaleInfo');
  if (project.scaleSet) {
    el.className = 'hint ok';
    el.textContent = `✓ Ölçek ayarlı: 1 m = ${fmt(1 / project.mpp, 1)} px · Plan ≈ ${fmt(project.imgW * project.mpp, 1)} × ${fmt(project.imgH * project.mpp, 1)} m`;
  } else {
    el.className = 'hint warn';
    el.textContent = '⚠ Ölçek ayarlanmadı, m² değerleri tahmini. Görselde uzunluğunu bildiğin bir duvarın iki ucuna tıkla.';
  }
}

function renderRoomList() {
  const ul = $('#roomList');
  if (!project.rooms.length) {
    ul.innerHTML = '<li class="empty">Henüz oda yok. Çokgen ya da dikdörtgen araçla odaları çiz.</li>';
  } else {
    ul.innerHTML = project.rooms.map((r) => `
      <li data-id="${r.id}" class="${selected?.kind === 'room' && selected.id === r.id ? 'sel' : ''}">
        <span class="dot" style="background:${typeOf(r).color}"></span>
        <div class="meta"><div class="name">${esc(r.name)}</div><div class="sub">${typeOf(r).label} · çevre ${fmt(roomPerimeter(r), 1)} m</div></div>
        <span class="area">${fmt(roomArea(r))} m²</span>
        <button class="icon-btn" data-act="edit" title="Düzenle">✎</button>
        <button class="icon-btn" data-act="del" title="Sil">✕</button>
      </li>`).join('');
  }
  const total = project.rooms.reduce((s, r) => s + roomArea(r), 0);
  $('#totalArea').textContent = `${fmt(total)} m²`;
}

$('#roomList').addEventListener('click', async (e) => {
  const li = e.target.closest('li[data-id]'); if (!li) return;
  const room = project.rooms.find((r) => r.id === li.dataset.id); if (!room) return;
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'del') {
    snapshot(); project.rooms = project.rooms.filter((r) => r !== room);
    if (selected?.id === room.id) selected = null;
    changed(); return;
  }
  if (act === 'edit') { await editRoom(room); return; }
  select('room', room.id);
});
$('#roomList').addEventListener('dblclick', (e) => {
  const li = e.target.closest('li[data-id]'); if (!li || e.target.closest('[data-act]')) return;
  const room = project.rooms.find((r) => r.id === li.dataset.id); room && editRoom(room);
});
async function editRoom(room) {
  const res = await roomModal('Odayı düzenle', room);
  if (!res) return;
  snapshot(); Object.assign(room, res); changed();
}

function syncInputs() {
  $('#wallH').value = project.wallHeight;
  $('#wallT').value = project.wallThickness;
  $('#detMode').value = project.detect.mode;
  $('#detThr').value = project.detect.threshold;
  $('#detMin').value = project.detect.minCells;
  $('#detThrVal').textContent = project.detect.threshold;
  $('#detMinVal').textContent = project.detect.minCells;
  $('#detIgnoreRooms').checked = project.detect.ignoreRooms !== false;
  $('#rowColor').hidden = project.detect.mode !== 'color';
  $('#lblThr').textContent = project.detect.mode === 'color' ? 'Renk toleransı' : 'Koyuluk eşiği';
  const c = project.detect.color;
  $('#detSwatch').style.background = c ? `rgb(${c[0]},${c[1]},${c[2]})` : '';
}

$('#wallH').addEventListener('change', (e) => {
  const v = parseFloat(e.target.value); if (!(v > 0)) return;
  snapshot(); project.wallHeight = clamp(v, 0.3, 6); changed();
});
$('#wallT').addEventListener('change', (e) => {
  const v = parseFloat(e.target.value); if (!(v > 0)) return;
  snapshot(); project.wallThickness = clamp(v, 0.03, 1);
  const w = selected?.kind === 'wall' && project.walls.find((x) => x.id === selected.id);
  if (w) w.t = project.wallThickness;   // seçili duvar varsa onu da güncelle
  changed();
});
$('#detMode').addEventListener('change', (e) => {
  project.detect.mode = e.target.value;
  if (e.target.value === 'color') {
    if (project.detect.threshold > 120) project.detect.threshold = 45;
    if (!project.detect.color) { setTool('pick'); toast('Görselde bir duvarın üzerine tıklayarak duvar rengini seç.'); }
  } else if (project.detect.threshold < 40) project.detect.threshold = 100;
  syncInputs(); changed({ rebuild: false });
});
let detectTimer = null;
function liveRedetect() {      // kaydırıcı oynarken, daha önce algılama yapıldıysa canlı yenile
  if (!planImg || !project.autoWalls.length) return;
  clearTimeout(detectTimer); detectTimer = setTimeout(() => detectWalls({ quiet: true }), 250);
}
$('#detThr').addEventListener('input', (e) => {
  project.detect.threshold = +e.target.value; $('#detThrVal').textContent = e.target.value; liveRedetect();
});
$('#detMin').addEventListener('input', (e) => {
  project.detect.minCells = +e.target.value; $('#detMinVal').textContent = e.target.value; liveRedetect();
});
$('#btnDetect').addEventListener('click', () => detectWalls());
$('#btnClearAuto').addEventListener('click', () => {
  if (!project.autoWalls.length) return;
  snapshot(); project.autoWalls = []; changed();
});
$('#detIgnoreRooms').addEventListener('change', (e) => {
  project.detect.ignoreRooms = e.target.checked; liveRedetect(); changed({ rebuild: false });
});

// ---------- Eşya paleti ve seçili eşya paneli ----------
function renderFurnPalette() {
  const cats = {};
  for (const [k, f] of Object.entries(FURNITURE)) (cats[f.cat] ||= []).push([k, f]);
  $('#furnPalette').innerHTML = Object.entries(cats).map(([cat, items]) => `
    <div class="furn-cat">${cat}</div>
    <div class="furn-grid">${items.map(([k, f]) =>
      `<button class="furn-btn" data-furn="${k}" title="${f.label} · ${fmt(f.w)} × ${fmt(f.d)} m"><span>${f.icon}</span>${f.label}</button>`).join('')}</div>`).join('');
}
renderFurnPalette();
$('#furnPalette').addEventListener('click', (e) => {
  const b = e.target.closest('[data-furn]'); if (!b) return;
  furnType = b.dataset.furn; setTool('furn');
});
const selFurn = () => (selected?.kind === 'furn' ? project.furniture.find((f) => f.id === selected.id) : null);
function updateFurnEdit() {
  $('#furnCount').textContent = project.furniture.length;
  const f = selFurn();
  $('#furnEdit').hidden = !f;
  if (!f) return;
  const def = FURNITURE[f.type];
  $('#furnEditTitle').textContent = `${def.icon} ${def.label}`;
  if (document.activeElement !== $('#fW')) $('#fW').value = f.w;
  if (document.activeElement !== $('#fD')) $('#fD').value = f.d;
  if (document.activeElement !== $('#fR')) $('#fR').value = f.rot;
}
function editFurn(mut) { const f = selFurn(); if (!f) return; snapshot(); mut(f); f.rot = ((Math.round(f.rot) % 360) + 360) % 360; changed(); }
$('#fW').addEventListener('change', (e) => { const v = parseFloat(e.target.value); if (v > 0) editFurn((f) => { f.w = clamp(v, 0.1, 10); }); });
$('#fD').addEventListener('change', (e) => { const v = parseFloat(e.target.value); if (v > 0) editFurn((f) => { f.d = clamp(v, 0.1, 10); }); });
$('#fR').addEventListener('change', (e) => { const v = parseFloat(e.target.value); if (isFinite(v)) editFurn((f) => { f.rot = v; }); });
$('#fRotL').addEventListener('click', () => editFurn((f) => { f.rot -= 90; }));
$('#fRotR').addEventListener('click', () => editFurn((f) => { f.rot += 90; }));
$('#fDel').addEventListener('click', () => deleteSelected());
$('#fDup').addEventListener('click', () => {
  const f = selFurn(); if (!f) return;
  snapshot();
  const off = 0.3 / project.mpp;
  const c = { ...f, id: uid(), x: f.x + off, y: f.y + off };
  project.furniture.push(c); selected = { kind: 'furn', id: c.id }; changed();
});
function placeFurniture([x, y]) {
  const def = FURNITURE[furnType];
  snapshot();
  const f = { id: uid(), type: furnType, x, y, w: def.w, d: def.d, rot: 0 };
  project.furniture.push(f);
  setTool('select'); selected = { kind: 'furn', id: f.id };
  changed();
  toast(`${def.label} eklendi. Sürükleyerek taşı, R ile döndür.`);
}
function furnHit(f, [x, y]) {        // noktayı eşyanın yerel eksenine çevirip kutu içinde mi bak
  const a = (f.rot * Math.PI) / 180, dx = x - f.x, dy = y - f.y;
  const lx = dx * Math.cos(a) + dy * Math.sin(a), ly = -dx * Math.sin(a) + dy * Math.cos(a);
  return Math.abs(lx) <= f.w / project.mpp / 2 && Math.abs(ly) <= f.d / project.mpp / 2;
}
function furnitureAt(p) {            // halılar en son (üstteki eşyalar önce seçilsin)
  for (const rug of [false, true]) {
    for (let i = project.furniture.length - 1; i >= 0; i--) {
      const f = project.furniture[i];
      if ((f.type === 'hali') !== rug) continue;
      if (furnHit(f, p)) return f;
    }
  }
  return null;
}

// Silgi: dikdörtgen alanı algılanan duvar bloklarından çıkarır (blok gerekirse 4 parçaya bölünür)
function eraseRect(x1, y1, x2, y2) {
  const r = { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
  if (r.w < 1 || r.h < 1) return;
  let hitAny = false;
  const out = [];
  for (const b of project.autoWalls) {
    const ix1 = Math.max(b.x, r.x), iy1 = Math.max(b.y, r.y);
    const ix2 = Math.min(b.x + b.w, r.x + r.w), iy2 = Math.min(b.y + b.h, r.y + r.h);
    if (ix1 >= ix2 || iy1 >= iy2) { out.push(b); continue; }
    hitAny = true;
    if (iy1 > b.y) out.push({ x: b.x, y: b.y, w: b.w, h: iy1 - b.y });
    if (iy2 < b.y + b.h) out.push({ x: b.x, y: iy2, w: b.w, h: b.y + b.h - iy2 });
    if (ix1 > b.x) out.push({ x: b.x, y: iy1, w: ix1 - b.x, h: iy2 - iy1 });
    if (ix2 < b.x + b.w) out.push({ x: ix2, y: iy1, w: b.x + b.w - ix2, h: iy2 - iy1 });
  }
  const inR = (x, y) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
  const walls = project.walls.filter((w) => !(inR(w.x1, w.y1) && inR(w.x2, w.y2)));
  if (!hitAny && walls.length === project.walls.length) return toast('Bu alanda silinecek duvar yok.');
  snapshot(); project.autoWalls = out; project.walls = walls; changed();
}

// =====================================================================
// 6. Otomatik duvar algılama
//    Görsel ızgaraya bölünür → her hücrede "duvar pikseli" oranına bakılır →
//    küçük lekeler (yazılar, mobilya çizgileri) elenir → komşu hücreler
//    dikdörtgen bloklara birleştirilir (3D'de kutu olarak yükseltilir).
// =====================================================================
function detectWalls({ quiet = false } = {}) {
  if (!planImg) return toast('Önce bir kroki görseli yükle.');
  const { mode, threshold, color, minCells } = project.detect;
  if (mode === 'color' && !color) { setTool('pick'); return toast('Önce görselden duvar rengini seç.'); }

  const s = Math.min(1, 1500 / Math.max(project.imgW, project.imgH));   // analiz için küçült
  const w = Math.max(1, Math.round(project.imgW * s)), h = Math.max(1, Math.round(project.imgH * s));
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const g = cv.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(planImg, 0, 0, w, h);
  const data = g.getImageData(0, 0, w, h).data;

  const isWall = mode === 'color'
    ? (r, gg, b) => Math.hypot(r - color[0], gg - color[1], b - color[2]) < threshold
    : (r, gg, b) => 0.299 * r + 0.587 * gg + 0.114 * b < threshold;

  const cell = Math.max(2, Math.round(Math.max(w, h) / 300));
  const gw = Math.ceil(w / cell), gh = Math.ceil(h / cell);
  const mask = new Uint8Array(gw * gh);
  let wallCells = 0;
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      let hit = 0, tot = 0;
      const y1 = Math.min(h, (gy + 1) * cell), x1 = Math.min(w, (gx + 1) * cell);
      for (let y = gy * cell; y < y1; y++) {
        for (let x = gx * cell; x < x1; x++) {
          const i = (y * w + x) * 4; tot++;
          if (isWall(data[i], data[i + 1], data[i + 2])) hit++;
        }
      }
      if (tot && hit / tot >= 0.5) { mask[gy * gw + gx] = 1; wallCells++; }
    }
  }

  // Oda içi filtresi: çizilmiş odaların İÇİNDE kalan (kenara 12 cm'den uzak) koyu hücreler
  // eşya / yazı çizgisidir → duvar sayılmaz. Oda sınırındaki duvarlar korunur.
  if (project.detect.ignoreRooms !== false && project.rooms.length) {
    const margin = 0.12 / project.mpp;
    const polys = project.rooms.map((r) => ({ pts: r.pts, bb: polygonBBox(r.pts) }));
    const edgeDist = (x, y, pts) => {
      let m = Infinity;
      for (let i = 0; i < pts.length; i++) {
        const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length];
        m = Math.min(m, distToSegment(x, y, x1, y1, x2, y2));
      }
      return m;
    };
    for (let gy = 0; gy < gh; gy++) {
      for (let gx = 0; gx < gw; gx++) {
        const i = gy * gw + gx;
        if (!mask[i]) continue;
        const cx = ((gx + 0.5) * cell) / s, cy = ((gy + 0.5) * cell) / s;
        for (const P of polys) {
          if (cx < P.bb.minX + margin || cx > P.bb.maxX - margin || cy < P.bb.minY + margin || cy > P.bb.maxY - margin) continue;
          if (pointInPolygon([cx, cy], P.pts) && edgeDist(cx, cy, P.pts) > margin) { mask[i] = 0; wallCells--; break; }
        }
      }
    }
  }

  // Gürültü filtresi: minCells'ten küçük bağlı bileşenleri sil
  if (minCells > 0) {
    const seen = new Uint8Array(gw * gh), stack = [], comp = [];
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i] || seen[i]) continue;
      stack.length = 0; comp.length = 0; stack.push(i); seen[i] = 1;
      while (stack.length) {
        const c = stack.pop(); comp.push(c);
        const cx = c % gw, cy = (c - cx) / gw;
        const nb = [cx > 0 ? c - 1 : -1, cx < gw - 1 ? c + 1 : -1, cy > 0 ? c - gw : -1, cy < gh - 1 ? c + gw : -1];
        for (const n of nb) if (n >= 0 && mask[n] && !seen[n]) { seen[n] = 1; stack.push(n); }
      }
      if (comp.length < minCells) for (const c of comp) { mask[c] = 0; wallCells--; }
    }
  }

  // Açgözlü dikdörtgen birleştirme
  const used = new Uint8Array(gw * gh), boxes = [];
  for (let y = 0; y < gh; y++) {
    for (let x = 0; x < gw; x++) {
      const i = y * gw + x;
      if (!mask[i] || used[i]) continue;
      let bw = 1; while (x + bw < gw && mask[i + bw] && !used[i + bw]) bw++;
      let bh = 1;
      outer: while (y + bh < gh) {
        for (let k = 0; k < bw; k++) { const j = (y + bh) * gw + x + k; if (!mask[j] || used[j]) break outer; }
        bh++;
      }
      for (let yy = 0; yy < bh; yy++) for (let xx = 0; xx < bw; xx++) used[(y + yy) * gw + x + xx] = 1;
      const px = (x * cell) / s, py = (y * cell) / s;
      boxes.push({
        x: px, y: py,
        w: Math.min(project.imgW - px, (bw * cell) / s),
        h: Math.min(project.imgH - py, (bh * cell) / s),
      });
    }
  }

  if (!quiet) snapshot();
  project.autoWalls = boxes;
  changed();
  const ratio = wallCells / (gw * gh);
  if (!quiet) {
    if (!boxes.length) toast('Duvar bulunamadı. Eşiği artırmayı ya da "Seçilen renk" yöntemini dene.', 4500);
    else if (ratio > 0.35) toast(`Görselin %${Math.round(ratio * 100)}'i duvar sanıldı — eşik çok yüksek olabilir, düşürmeyi dene.`, 5000);
    else toast(`${boxes.length} duvar parçası algılandı. Fazla/eksik yerleri elle düzeltebilirsin.`);
  }
}

function sampleColor([x, y]) {
  if (!planImg) return toast('Önce bir kroki yükle.');
  const cv = document.createElement('canvas'); cv.width = 5; cv.height = 5;
  const g = cv.getContext('2d', { willReadFrequently: true });
  g.drawImage(planImg, x - 2, y - 2, 5, 5, 0, 0, 5, 5);
  const d = g.getImageData(0, 0, 5, 5).data;
  let r = 0, gg = 0, b = 0;
  for (let i = 0; i < d.length; i += 4) { r += d[i]; gg += d[i + 1]; b += d[i + 2]; }
  project.detect.color = [Math.round(r / 25), Math.round(gg / 25), Math.round(b / 25)];
  project.detect.mode = 'color';
  if (project.detect.threshold > 120) project.detect.threshold = 45;
  syncInputs(); changed({ rebuild: false }); setTool('select');
  toast('Duvar rengi seçildi. Şimdi "Otomatik Duvar Algıla"ya bas.');
}

// =====================================================================
// 7. 2D editör
// =====================================================================
const c2d = $('#c2d');
const ctx = c2d.getContext('2d');
const view = { s: 1, ox: 0, oy: 0 };
let dpr = 1;
let spaceDown = false;
let pointer = { down: false };

const toImg = (sx, sy) => [(sx - view.ox) / view.s, (sy - view.oy) / view.s];
const toScr = (x, y) => [x * view.s + view.ox, y * view.s + view.oy];

function resize2D() {
  const r = c2d.parentElement.getBoundingClientRect();
  if (!r.width || !r.height) return;
  dpr = window.devicePixelRatio || 1;
  c2d.width = Math.round(r.width * dpr); c2d.height = Math.round(r.height * dpr);
  draw2D();
}
function fitView() {
  const r = c2d.parentElement.getBoundingClientRect();
  if (!r.width || !r.height) return;
  const pad = 40;
  const s = Math.min((r.width - pad * 2) / project.imgW, (r.height - pad * 2 - 30) / project.imgH);
  view.s = Math.max(0.02, s);
  view.ox = (r.width - project.imgW * view.s) / 2;
  view.oy = (r.height - 30 - project.imgH * view.s) / 2;
  draw2D();
}
new ResizeObserver(() => { resize2D(); }).observe(c2d.parentElement);

const TOOL_HINTS = {
  select: 'Tıkla: oda/duvar seç · Sürükle: kaydır · Tekerlek: yakınlaş · Delete: seçiliyi sil',
  room: 'Köşelere sırayla tıkla · İlk noktaya tıkla / Enter / çift tık: bitir · Backspace: geri · Esc: iptal',
  rect: 'Sürükleyerek dikdörtgen oda çiz (köşeler mevcut noktalara yapışır)',
  wall: 'Tıkla-tıkla duvar zinciri çiz · Çift tık veya Esc: zinciri bitir · Backspace: son duvarı sil',
  scale: 'Uzunluğunu bildiğin bir çizginin (ör. dış duvar) iki ucuna tıkla',
  pick: 'Görselde duvarın üzerine tıkla — o renk duvar olarak algılanacak',
  furn: 'Eşyayı koymak istediğin yere tıkla · Esc: iptal',
  erase: 'Silmek istediğin algılanmış duvar parçasının üzerinden dikdörtgen sürükle',
};
function setTool(t) {
  if (three?.walking) three.walk.unlock();
  tool = t; draft = null;
  $$('[data-tool]').forEach((b) => b.classList.toggle('active', b.dataset.tool === t));
  $$('.furn-btn').forEach((b) => b.classList.toggle('active', t === 'furn' && b.dataset.furn === furnType));
  c2d.style.cursor = t === 'select' ? 'grab' : 'crosshair';
  $('#statusHint').textContent = t === 'furn' ? `${FURNITURE[furnType].label}: ${TOOL_HINTS.furn}` : TOOL_HINTS[t] || '';
  if (currentView !== '2d') setView('2d');
  draw2D();
}
$$('[data-tool]').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool)));

function allVertices() {
  const v = [];
  for (const r of project.rooms) for (const p of r.pts) v.push(p);
  for (const w of project.walls) { v.push([w.x1, w.y1]); v.push([w.x2, w.y2]); }
  if (draft?.pts) for (const p of draft.pts) v.push(p);
  return v;
}
function snapPoint(p, ref, e) {
  const tol = 10 / view.s;
  let best = null, bd = tol;
  for (const v of allVertices()) {
    const d = Math.hypot(v[0] - p[0], v[1] - p[1]);
    if (d < bd) { bd = d; best = v; }
  }
  if (best) return { pt: [best[0], best[1]], snapped: true };
  const ortho = $('#ortho').checked !== !!e?.shiftKey;
  if (ref && ortho) {
    const dx = p[0] - ref[0], dy = p[1] - ref[1];
    return { pt: Math.abs(dx) >= Math.abs(dy) ? [p[0], ref[1]] : [ref[0], p[1]], snapped: false };
  }
  return { pt: [p[0], p[1]], snapped: false };
}
const nearScr = (a, b, px = 6) => Math.hypot(a[0] - b[0], a[1] - b[1]) * view.s < px;
const draftRef = () => (!draft ? null : draft.kind === 'scale' ? draft.a : draft.kind === 'rect' ? null : draft.pts.at(-1));

c2d.addEventListener('contextmenu', (e) => e.preventDefault());
c2d.addEventListener('pointerdown', (e) => {
  c2d.setPointerCapture(e.pointerId);
  const p0 = toImg(e.offsetX, e.offsetY);
  let drag = null;                                   // seçim aracında eşyaya basıldıysa: sürükle
  if (e.button === 0 && !spaceDown && tool === 'select') {
    const f = furnitureAt(p0);
    if (f) { drag = { id: f.id, offX: f.x - p0[0], offY: f.y - p0[1], started: false }; select('furn', f.id); }
  }
  const pan = !drag && (e.button !== 0 || spaceDown || tool === 'select');
  pointer = { down: true, panning: pan, drag, button: e.button, sx: e.offsetX, sy: e.offsetY, lastX: e.offsetX, lastY: e.offsetY, moved: false };
  if (pan || drag) c2d.style.cursor = 'grabbing';
  if (!pan && !drag && (tool === 'rect' || tool === 'erase')) {
    const p = tool === 'rect' ? snapPoint(p0, null, e).pt : p0;
    draft = { kind: tool, start: p, cursor: p };
  }
});
c2d.addEventListener('pointermove', (e) => {
  const mx = e.offsetX, my = e.offsetY;
  if (pointer.down) {
    if (Math.hypot(mx - pointer.sx, my - pointer.sy) > 4) pointer.moved = true;
    if (pointer.panning) { view.ox += mx - pointer.lastX; view.oy += my - pointer.lastY; }
    pointer.lastX = mx; pointer.lastY = my;
    if (pointer.drag && pointer.moved) {
      const f = project.furniture.find((x) => x.id === pointer.drag.id);
      if (f) {
        if (!pointer.drag.started) { snapshot(); pointer.drag.started = true; }
        const [ix, iy] = toImg(mx, my);
        f.x = ix + pointer.drag.offX; f.y = iy + pointer.drag.offY;
      }
    }
  }
  const raw = toImg(mx, my);
  const sp = ['select', 'pick', 'furn', 'erase'].includes(tool) ? { pt: raw, snapped: false } : snapPoint(raw, draftRef(), e);
  hover = sp;
  if (draft) draft.cursor = sp.pt;
  $('#statusPos').textContent = `x ${fmt(raw[0] * project.mpp)} m · y ${fmt(raw[1] * project.mpp)} m`;
  draw2D();
});
c2d.addEventListener('pointerleave', () => { hover = null; draw2D(); });
c2d.addEventListener('pointerup', (e) => {
  if (!pointer.down) return;
  const wasPan = pointer.panning, moved = pointer.moved, button = pointer.button, drag = pointer.drag;
  pointer.down = false;
  if (drag) { c2d.style.cursor = 'grab'; if (drag.started) changed(); return; }
  c2d.style.cursor = spaceDown || tool === 'select' ? 'grab' : 'crosshair';
  const raw = toImg(e.offsetX, e.offsetY);
  if (wasPan) {
    if (!moved && button === 0 && tool === 'select') selectAt(raw);
    if (!moved && button === 2 && draft) rightClickAction();
    return;
  }
  if (tool === 'rect' || tool === 'erase') { finishRect(); return; }
  if (tool === 'pick') { sampleColor(raw); return; }
  if (tool === 'furn') { placeFurniture(raw); return; }
  handleClick(snapPoint(raw, draftRef(), e).pt);
});
c2d.addEventListener('wheel', (e) => {
  e.preventDefault();
  const f = Math.exp(-e.deltaY * 0.0015);
  const [ix, iy] = toImg(e.offsetX, e.offsetY);
  view.s = clamp(view.s * f, 0.02, 40);
  view.ox = e.offsetX - ix * view.s; view.oy = e.offsetY - iy * view.s;
  draw2D();
}, { passive: false });

function handleClick(pt) {
  if (tool === 'room') {
    if (!draft) { draft = { kind: 'room', pts: [pt], cursor: pt }; }
    else {
      const first = draft.pts[0], last = draft.pts.at(-1);
      if (draft.pts.length >= 3 && nearScr(pt, first)) return finishDraftRoom();
      if (nearScr(pt, last)) { if (draft.pts.length >= 3) finishDraftRoom(); return; }  // çift tık
      draft.pts.push(pt);
    }
  } else if (tool === 'wall') {
    if (!draft) { draft = { kind: 'wall', pts: [pt], ids: [], cursor: pt }; }
    else {
      const last = draft.pts.at(-1);
      if (nearScr(pt, last)) { draft = null; draw2D(); return; }                   // çift tık → bitir
      if (draft.pts.length === 1) snapshot();
      const w = { id: uid(), x1: last[0], y1: last[1], x2: pt[0], y2: pt[1], t: project.wallThickness };
      project.walls.push(w); draft.ids.push(w.id); draft.pts.push(pt);
      changed();
    }
  } else if (tool === 'scale') {
    if (!draft) draft = { kind: 'scale', a: pt, cursor: pt };
    else { const a = draft.a; draft = null; askScale(a, pt); }
  }
  draw2D();
}
function rightClickAction() {
  if (draft?.kind === 'room') { draft.pts.pop(); if (!draft.pts.length) draft = null; }
  else draft = null;
  draw2D();
}
function finishDraftRoom() {
  if (!draft || draft.kind !== 'room' || draft.pts.length < 3) return;
  const pts = draft.pts.map((p) => [p[0], p[1]]);
  draft = null; addRoom(pts);
}
function finishRect() {
  if (!draft || (draft.kind !== 'rect' && draft.kind !== 'erase')) return;
  const kind = draft.kind;
  const [x1, y1] = draft.start, [x2, y2] = draft.cursor; draft = null;
  if (kind === 'erase') { eraseRect(x1, y1, x2, y2); draw2D(); return; }
  if (Math.abs(x2 - x1) * view.s < 6 || Math.abs(y2 - y1) * view.s < 6) { draw2D(); return; }
  addRoom([[x1, y1], [x2, y1], [x2, y2], [x1, y2]]);
}
async function addRoom(pts) {
  if (Math.abs(polygonArea(pts)) < 1) { draw2D(); return; }
  const next = project.rooms.length ? 'yatak' : 'salon';
  const res = await roomModal('Yeni oda', { pts, type: next, name: '' });
  if (!res) { draw2D(); return; }
  snapshot();
  const room = { id: uid(), pts, ...res };
  project.rooms.push(room); selected = { kind: 'room', id: room.id };
  changed();
}
async function askScale(a, b) {
  const dpx = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (dpx < 2) return;
  const res = await modal('Ölçeği ayarla', `
    <p class="hint">Çizdiğin çizgi görselde <b>${fmt(dpx, 0)} piksel</b>. Bu çizginin gerçekte kaç metre olduğunu yaz.</p>
    <div class="field"><label>Gerçek uzunluk (metre)</label>
      <input name="len" type="text" inputmode="decimal" value="${fmt(dpx * project.mpp)}" required></div>`);
  if (!res) return;
  const raw = String(res.len).trim();
  const len = parseFloat(raw.includes(',') ? raw.replace(/\./g, '').replace(',', '.') : raw);
  if (!(len > 0)) return toast('Geçerli bir uzunluk gir (ör. 4,25).');
  snapshot();
  project.mpp = len / dpx; project.scaleSet = true; needFit3D = true;
  changed(); setTool('select');
  toast(`Ölçek ayarlandı: 1 m = ${fmt(1 / project.mpp, 1)} piksel`);
}

function selectAt(p) {
  const f = furnitureAt(p);
  if (f) return select('furn', f.id);
  // Önce duvarlar (ince oldukları için tolerans ekranda ~6px)
  for (let i = project.walls.length - 1; i >= 0; i--) {
    const w = project.walls[i];
    const tol = Math.max(w.t / project.mpp / 2, 6 / view.s);
    if (distToSegment(p[0], p[1], w.x1, w.y1, w.x2, w.y2) < tol) return select('wall', w.id);
  }
  // Sonra odalar — iç içe ise en küçüğü
  const hits = project.rooms.filter((r) => pointInPolygon(p, r.pts));
  if (hits.length) {
    hits.sort((a, b) => Math.abs(polygonArea(a.pts)) - Math.abs(polygonArea(b.pts)));
    return select('room', hits[0].id);
  }
  select(null);
}
function select(kind, id) {
  selected = kind ? { kind, id } : null;
  renderRoomList(); updateFurnEdit(); draw2D(); updateHighlight3D();
  if (kind === 'furn') {
    const f = selFurn();
    if (f) $('#statusPos').textContent = `Seçili: ${FURNITURE[f.type].label} · ${fmt(f.w)} × ${fmt(f.d)} m · ${f.rot}°`;
  }
  if (kind === 'wall') {
    const w = project.walls.find((x) => x.id === id);
    if (w) $('#statusPos').textContent = `Seçili duvar: ${fmt(Math.hypot(w.x2 - w.x1, w.y2 - w.y1) * project.mpp)} m · kalınlık ${fmt(w.t)} m`;
  }
}
function deleteSelected() {
  if (!selected) return;
  snapshot();
  if (selected.kind === 'room') project.rooms = project.rooms.filter((r) => r.id !== selected.id);
  else if (selected.kind === 'furn') project.furniture = project.furniture.filter((f) => f.id !== selected.id);
  else project.walls = project.walls.filter((w) => w.id !== selected.id);
  selected = null; changed();
}

function drawGrid(step) {
  ctx.lineWidth = 1 / view.s;
  for (let x = 0, i = 0; x <= project.imgW; x += step, i++) {
    ctx.strokeStyle = i % 5 === 0 ? '#c9ced8' : '#e6e9ef';
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, project.imgH); ctx.stroke();
  }
  for (let y = 0, i = 0; y <= project.imgH; y += step, i++) {
    ctx.strokeStyle = i % 5 === 0 ? '#c9ced8' : '#e6e9ef';
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(project.imgW, y); ctx.stroke();
  }
}
function labelBox(text1, text2, sx, sy, border) {
  ctx.font = '600 12.5px system-ui, sans-serif';
  const w1 = ctx.measureText(text1).width;
  ctx.font = '12px system-ui, sans-serif';
  const w2 = text2 ? ctx.measureText(text2).width : 0;
  const w = Math.max(w1, w2) + 16, h = text2 ? 38 : 22;
  ctx.fillStyle = 'rgba(18,21,27,.85)';
  ctx.beginPath(); ctx.roundRect(sx - w / 2, sy - h / 2, w, h, 7); ctx.fill();
  if (border) { ctx.strokeStyle = border; ctx.lineWidth = 1.5; ctx.stroke(); }
  ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = '600 12.5px system-ui, sans-serif';
  ctx.fillText(text1, sx, text2 ? sy - 8 : sy);
  if (text2) { ctx.font = '12px system-ui, sans-serif'; ctx.fillStyle = '#d6dae2'; ctx.fillText(text2, sx, sy + 9); }
}

function draw2D() {
  if (!c2d.width) return;
  const W = c2d.width / dpr, H = c2d.height / dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#161a21'; ctx.fillRect(0, 0, W, H);

  // --- görsel uzayında çizim ---
  ctx.save();
  ctx.translate(view.ox, view.oy); ctx.scale(view.s, view.s);
  ctx.shadowColor = 'rgba(0,0,0,.5)'; ctx.shadowBlur = 20;
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, project.imgW, project.imgH);
  ctx.shadowBlur = 0;
  if (planImg) {
    ctx.globalAlpha = imgOpacity; ctx.drawImage(planImg, 0, 0, project.imgW, project.imgH); ctx.globalAlpha = 1;
    if (imgOpacity < 0.6) drawGrid(1 / project.mpp);
  } else drawGrid(1 / project.mpp);

  if (showAuto && project.autoWalls.length) {
    ctx.fillStyle = 'rgba(232,62,62,.5)';
    for (const b of project.autoWalls) ctx.fillRect(b.x, b.y, b.w, b.h);
  }
  for (const r of project.rooms) {
    const t = typeOf(r), sel = selected?.kind === 'room' && selected.id === r.id;
    ctx.beginPath(); r.pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath();
    ctx.fillStyle = t.color + (sel ? '80' : '55'); ctx.fill();
    ctx.lineWidth = (sel ? 3 : 2) / view.s; ctx.strokeStyle = sel ? '#ff9f1c' : t.color; ctx.stroke();
  }
  for (const w of project.walls) {
    const sel = selected?.kind === 'wall' && selected.id === w.id;
    ctx.lineCap = 'square'; ctx.lineWidth = Math.max(w.t / project.mpp, 2 / view.s);
    ctx.strokeStyle = sel ? '#ff9f1c' : 'rgba(43,89,195,.85)';
    ctx.beginPath(); ctx.moveTo(w.x1, w.y1); ctx.lineTo(w.x2, w.y2); ctx.stroke();
  }
  const rugsFirst = [...project.furniture].sort((a, b) => (b.type === 'hali') - (a.type === 'hali'));
  for (const f of rugsFirst) drawFurn2D(f, selected?.kind === 'furn' && selected.id === f.id, 1);
  if (tool === 'furn' && hover) {
    const def = FURNITURE[furnType];
    drawFurn2D({ type: furnType, x: hover.pt[0], y: hover.pt[1], w: def.w, d: def.d, rot: 0 }, true, 0.55);
  }
  ctx.restore();

  // --- ekran uzayında: etiketler ---
  for (const r of project.rooms) {
    const [cx, cy] = polygonCentroid(r.pts);
    const [sx, sy] = toScr(cx, cy);
    const sel = selected?.kind === 'room' && selected.id === r.id;
    labelBox(r.name, `${fmt(roomArea(r))} m²`, sx, sy, sel ? '#ff9f1c' : null);
  }
  drawDraft();
}

function drawFurn2D(f, sel, alpha) {      // görsel uzayında çağrılır
  const w = f.w / project.mpp, d = f.d / project.mpp, a = (f.rot * Math.PI) / 180;
  ctx.save();
  ctx.translate(f.x, f.y); ctx.rotate(a); ctx.globalAlpha = alpha;
  ctx.fillStyle = f.type === 'hali' ? 'rgba(170,145,110,.4)' : 'rgba(38,44,56,.78)';
  ctx.fillRect(-w / 2, -d / 2, w, d);
  ctx.lineWidth = (sel ? 2.5 : 1.2) / view.s;
  ctx.strokeStyle = sel ? '#ff9f1c' : 'rgba(255,255,255,.85)';
  ctx.strokeRect(-w / 2, -d / 2, w, d);
  ctx.lineWidth = 3.5 / view.s; ctx.strokeStyle = sel ? '#ff9f1c' : '#ffd27a';   // ön yüz
  ctx.beginPath(); ctx.moveTo(-w / 2, d / 2); ctx.lineTo(w / 2, d / 2); ctx.stroke();
  const side = Math.min(w, d) * view.s;
  if (side > 16) {
    ctx.rotate(-a);
    ctx.font = `${clamp(side * 0.5, 10, 26) / view.s}px system-ui, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#fff';
    ctx.fillText(FURNITURE[f.type]?.icon || '■', 0, 0);
  }
  ctx.restore();
}

function drawDraft() {
  const S = (p) => toScr(p[0], p[1]);
  ctx.save();
  // imleç yapışma göstergesi
  if (hover && !['select', 'pick', 'furn', 'erase'].includes(tool)) {
    const [hx, hy] = S(hover.pt);
    ctx.strokeStyle = hover.snapped ? '#22c55e' : '#ff9f1c'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(hx, hy, hover.snapped ? 7 : 4, 0, Math.PI * 2); ctx.stroke();
  }
  if (!draft) { ctx.restore(); return; }
  ctx.strokeStyle = '#ff9f1c'; ctx.fillStyle = '#ff9f1c'; ctx.lineWidth = 2;
  const segLabel = (a, b) => {
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) * project.mpp;
    if (len < 0.01) return;
    const [ax, ay] = S(a), [bx, by] = S(b);
    labelBox(`${fmt(len)} m`, null, (ax + bx) / 2, (ay + by) / 2 - 16);
  };
  if (draft.kind === 'room' || draft.kind === 'wall') {
    const pts = draft.cursor ? [...draft.pts, draft.cursor] : draft.pts;
    if (draft.kind === 'room' && pts.length >= 3) {
      ctx.beginPath(); pts.forEach((p, i) => { const [x, y] = S(p); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
      ctx.closePath(); ctx.fillStyle = 'rgba(255,159,28,.15)'; ctx.fill(); ctx.fillStyle = '#ff9f1c';
    }
    ctx.setLineDash([7, 5]); ctx.beginPath();
    pts.forEach((p, i) => { const [x, y] = S(p); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    ctx.stroke(); ctx.setLineDash([]);
    for (const p of draft.pts) { const [x, y] = S(p); ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2); ctx.fill(); }
    if (draft.cursor && draft.pts.length) segLabel(draft.pts.at(-1), draft.cursor);
    if (draft.kind === 'room' && pts.length >= 3) {
      const [cx, cy] = S(polygonCentroid(pts));
      labelBox('Yeni oda', `${fmt(Math.abs(polygonArea(pts)) * project.mpp ** 2)} m²`, cx, cy, '#ff9f1c');
    }
  } else if (draft.kind === 'rect') {
    const [x1, y1] = S(draft.start), [x2, y2] = S(draft.cursor);
    ctx.fillStyle = 'rgba(255,159,28,.15)'; ctx.fillRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
    ctx.setLineDash([7, 5]); ctx.strokeRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1)); ctx.setLineDash([]);
    const wm = Math.abs(draft.cursor[0] - draft.start[0]) * project.mpp, hm = Math.abs(draft.cursor[1] - draft.start[1]) * project.mpp;
    labelBox(`${fmt(wm)} × ${fmt(hm)} m`, `${fmt(wm * hm)} m²`, (x1 + x2) / 2, (y1 + y2) / 2, '#ff9f1c');
  } else if (draft.kind === 'erase') {
    const [x1, y1] = S(draft.start), [x2, y2] = S(draft.cursor);
    ctx.fillStyle = 'rgba(239,68,68,.18)'; ctx.strokeStyle = '#ef4444';
    ctx.fillRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1));
    ctx.setLineDash([7, 5]); ctx.strokeRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1)); ctx.setLineDash([]);
  } else if (draft.kind === 'scale') {
    const [ax, ay] = S(draft.a), [bx, by] = S(draft.cursor);
    ctx.strokeStyle = '#22c55e'; ctx.fillStyle = '#22c55e';
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
    for (const [x, y] of [[ax, ay], [bx, by]]) { ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2); ctx.fill(); }
    const dpx = Math.hypot(draft.cursor[0] - draft.a[0], draft.cursor[1] - draft.a[1]);
    labelBox(`${fmt(dpx, 0)} px`, null, (ax + bx) / 2, (ay + by) / 2 - 16);
  }
  ctx.restore();
}

$('#btnFit').addEventListener('click', fitView);
$('#btnUndo').addEventListener('click', undo);
$('#showAuto').addEventListener('change', (e) => { showAuto = e.target.checked; draw2D(); });
$('#imgOpacity').addEventListener('input', (e) => { imgOpacity = +e.target.value; draw2D(); });

// =====================================================================
// 8. 3D sahne
// =====================================================================
let three = null;

function init3D() {
  const el = $('#three');
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.1;
  el.appendChild(renderer.domElement);

  const labelRenderer = new CSS2DRenderer();
  labelRenderer.domElement.className = 'labels3d';
  el.appendChild(labelRenderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#e4e8ee');
  const camera = new THREE.PerspectiveCamera(50, 1, 0.05, 1000);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.maxPolarAngle = Math.PI / 2 - 0.04;
  controls.screenSpacePanning = false;          // sağ tık kaydırma zemine paralel olsun
  controls.minDistance = 1; controls.maxDistance = 300;

  const walk = new PointerLockControls(camera, renderer.domElement);

  scene.add(new THREE.HemisphereLight('#ffffff', '#9a8f80', 1.1));
  scene.add(new THREE.AmbientLight('#ffffff', 0.25));
  const dir = new THREE.DirectionalLight('#fff6e8', 2.2);
  dir.castShadow = true;
  dir.shadow.mapSize.set(2048, 2048);
  dir.shadow.bias = -0.0004; dir.shadow.normalBias = 0.03;
  scene.add(dir); scene.add(dir.target);

  const root = new THREE.Group(); scene.add(root);

  three = {
    renderer, labelRenderer, scene, camera, controls, walk, dir, root,
    clock: new THREE.Clock(), keys: new Set(), walking: false, colliders: [],
    floorMeshes: [], labels: [], pickables: [], disposables: [], size: { x: 10, z: 10 },
    X: (x) => x, Z: (y) => y, saved: null, pendingSpawn: null,
    maxAniso: renderer.capabilities.getMaxAnisotropy(),
  };

  new ResizeObserver(resize3D).observe(el);

  // Tıklayarak oda seçimi (sürüklemeyi tıklamadan ayırmak için mesafe kontrolü)
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  let downAt = null;
  renderer.domElement.addEventListener('pointerdown', (e) => { downAt = [e.clientX, e.clientY]; });
  renderer.domElement.addEventListener('pointerup', (e) => {
    if (three.walking || !downAt || e.button !== 0) return;
    if (Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 4) return;
    const rect = renderer.domElement.getBoundingClientRect();
    ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hit = ray.intersectObjects(three.pickables, false)[0];
    if (hit?.object.userData.roomId) select('room', hit.object.userData.roomId);
    else select(null);
  });

  walk.addEventListener('lock', () => {
    three.walking = true; controls.enabled = false;
    const sp = three.pendingSpawn || { x: 0, z: 0, lx: 0, lz: -1 };
    camera.position.set(sp.x, 1.6, sp.z);
    camera.lookAt(sp.lx, 1.6, sp.lz);
    $('#crosshair').hidden = false;
    $('#btnWalk').textContent = '🚶 Yürümeden çık (Esc)';
  });
  walk.addEventListener('unlock', () => {
    three.walking = false; controls.enabled = true; three.keys.clear();
    if (three.saved) { camera.position.copy(three.saved.pos); controls.target.copy(three.saved.target); controls.update(); }
    $('#crosshair').hidden = true;
    $('#btnWalk').textContent = '🚶 Yürüme modu (Y)';
  });
  document.addEventListener('pointerlockerror', () =>
    toast('Tarayıcı fare kilidine izin vermedi. Sahneye bir kez tıklayıp tekrar dene.', 4500));

  renderer.setAnimationLoop(tick);
}

function resize3D() {
  if (!three) return;
  const el = $('#three');
  const w = el.clientWidth, h = el.clientHeight;
  if (!w || !h) return;
  three.renderer.setSize(w, h);
  three.labelRenderer.setSize(w, h);
  three.camera.aspect = w / h;
  three.camera.updateProjectionMatrix();
}

// ---------- Prosedürel zemin dokuları (görsel dosyası gerekmez) ----------
const texCache = {};
function floorTexture(kind) {
  if (texCache[kind]) return texCache[kind];
  const S = 512, c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d');
  const rnd = mulberry32(kind.split('').reduce((a, ch) => a + ch.charCodeAt(0), 0) * 7919);
  let sizeM = 2;                                   // doku karesinin gerçek boyutu (m)

  if (kind === 'wood' || kind === 'woodLight') {   // laminat parke
    sizeM = 1.8;
    const rows = 8, ph = S / rows;
    const hue = kind === 'wood' ? 27 : 33, sat = kind === 'wood' ? 46 : 34, baseL = kind === 'wood' ? 42 : 60;
    for (let i = 0; i < rows; i++) {
      g.fillStyle = `hsl(${hue + (rnd() - 0.5) * 6}, ${sat}%, ${baseL + (rnd() - 0.5) * 9}%)`;
      g.fillRect(0, i * ph, S, ph);
      for (let k = 0; k < 16; k++) {
        g.strokeStyle = `rgba(55,28,8,${0.04 + rnd() * 0.08})`;
        g.lineWidth = 0.6 + rnd() * 1.6;
        const y = i * ph + 2 + rnd() * (ph - 4), amp = 0.8 + rnd() * 2, n = 1 + Math.floor(rnd() * 3), p0 = rnd() * 6;
        g.beginPath(); g.moveTo(0, y);
        for (let x = 0; x <= S; x += 8) g.lineTo(x, y + Math.sin((x / S) * Math.PI * 2 * n + p0) * amp);
        g.stroke();
      }
      g.fillStyle = 'rgba(35,18,6,.55)';
      g.fillRect(0, i * ph, S, 1.5);
      g.fillRect(Math.floor(((i % 2 ? 0.28 : 0.78) + (rnd() - 0.5) * 0.12) * S), i * ph, 1.5, ph);
    }
  } else if (kind === 'tile') {                    // 60×60 seramik
    sizeM = 2.4;
    const n = 4, ts = S / n;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      g.fillStyle = `hsl(38, 14%, ${86 + (rnd() - 0.5) * 4}%)`; g.fillRect(i * ts, j * ts, ts, ts);
      for (let k = 0; k < 40; k++) { g.fillStyle = `rgba(120,110,95,${rnd() * 0.06})`; g.fillRect(i * ts + rnd() * ts, j * ts + rnd() * ts, 2, 2); }
    }
    g.strokeStyle = 'rgba(140,130,115,.85)'; g.lineWidth = 3;
    for (let i = 0; i <= n; i++) {
      g.beginPath(); g.moveTo(i * ts, 0); g.lineTo(i * ts, S); g.stroke();
      g.beginPath(); g.moveTo(0, i * ts); g.lineTo(S, i * ts); g.stroke();
    }
  } else {                                         // mermer (koyu / açık)
    sizeM = 1.2;
    const dark = kind === 'marbleDark', n = 2, ts = S / n;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      g.fillStyle = dark ? `hsl(220, 4%, ${36 + (rnd() - 0.5) * 5}%)` : `hsl(40, 6%, ${86 + (rnd() - 0.5) * 4}%)`;
      g.fillRect(i * ts, j * ts, ts, ts);
    }
    for (let v = 0; v < 14; v++) {
      g.strokeStyle = dark ? `rgba(235,235,240,${0.12 + rnd() * 0.25})` : `rgba(115,115,120,${0.1 + rnd() * 0.22})`;
      g.lineWidth = 0.5 + rnd() * 2;
      let x = rnd() * S, y = rnd() * S, a = rnd() * Math.PI * 2;
      g.beginPath(); g.moveTo(x, y);
      for (let k = 0; k < 40; k++) { a += (rnd() - 0.5) * 0.9; x += Math.cos(a) * 12; y += Math.sin(a) * 12; g.lineTo(x, y); }
      g.stroke();
    }
    g.strokeStyle = dark ? 'rgba(25,25,28,.8)' : 'rgba(160,160,160,.8)'; g.lineWidth = 2;
    for (let i = 0; i <= n; i++) {
      g.beginPath(); g.moveTo(i * ts, 0); g.lineTo(i * ts, S); g.stroke();
      g.beginPath(); g.moveTo(0, i * ts); g.lineTo(S, i * ts); g.stroke();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = Math.min(8, three?.maxAniso || 1);
  t.repeat.set(1 / sizeM, 1 / sizeM);              // ShapeGeometry UV'leri metre cinsinden
  texCache[kind] = t;
  return t;
}

// ---------- Eşyaların 3D modelleri (basit kutu/silindirlerden; dış dosya gerekmez) ----------
// Yerel eksen: genişlik X, derinlik Z, ÖN YÜZ +Z yönünde, zemin y = 0.
const FMAT_DEF = {
  fabric:     { color: '#e6e0d4', roughness: 0.95 },
  fabric2:    { color: '#efeae0', roughness: 0.95 },
  fabricDark: { color: '#6b625a', roughness: 0.95 },
  bedFrame:   { color: '#3e5873', roughness: 0.9 },
  white:      { color: '#f4f4f1', roughness: 0.45 },
  linen:      { color: '#fbfbf8', roughness: 0.9 },
  sage:       { color: '#7f9c8d', roughness: 0.95 },
  wood:       { color: '#7a4e2d', roughness: 0.6 },
  woodLight:  { color: '#c39a6b', roughness: 0.6 },
  dark:       { color: '#2b2d31', roughness: 0.6 },
  black:      { color: '#121212', roughness: 0.25 },
  metal:      { color: '#b8bcc2', roughness: 0.3, metalness: 0.8 },
  metalLight: { color: '#e2e5e9', roughness: 0.35, metalness: 0.25 },
  marble:     { color: '#ecebe7', roughness: 0.2 },
  counter:    { color: '#e4e0d8', roughness: 0.35 },
  shade:      { color: '#f6ecd6', roughness: 0.9, emissive: '#f3d9a0', emissiveIntensity: 0.25 },
  glass:      { color: '#cfe8f0', roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.28, depthWrite: false },
  water:      { color: '#8cc4d6', roughness: 0.1, transparent: true, opacity: 0.85 },
  mirror:     { color: '#cfd8dc', roughness: 0.05, metalness: 1 },
  rug:        { color: '#d8cbb5', roughness: 1 },
  pot:        { color: '#b9805a', roughness: 0.8 },
  leaf:       { color: '#4e7d3a', roughness: 0.85 },
};
const FMAT = {};
const fm = (k) => FMAT[k] || (FMAT[k] = new THREE.MeshStandardMaterial(FMAT_DEF[k]));

function buildFurniture(type, w, d) {
  const g = new THREE.Group();
  const bx = (parent, bw, bh, bd, x, y, z, m, shadow = true) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), fm(m));
    mesh.position.set(x, y, z); mesh.castShadow = shadow; mesh.receiveShadow = true;
    parent.add(mesh); return mesh;
  };
  const B = (...a) => bx(g, ...a);
  const C = (rt, rb, h, x, y, z, m) => {
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, 24), fm(m));
    mesh.position.set(x, y, z); mesh.castShadow = true; mesh.receiveShadow = true;
    g.add(mesh); return mesh;
  };
  const chair = (x, z, ry) => {        // sandalye: oturan kişi yerel +Z'ye bakar
    const c = new THREE.Group();
    bx(c, 0.42, 0.05, 0.42, 0, 0.46, 0, 'wood');
    bx(c, 0.42, 0.45, 0.04, 0, 0.7, -0.19, 'wood');
    for (const sx of [-0.18, 0.18]) for (const sz of [-0.18, 0.18]) bx(c, 0.035, 0.44, 0.035, sx, 0.22, sz, 'dark');
    c.position.set(x, 0, z); c.rotation.y = ry; g.add(c);
  };
  const sofaBlock = (sw, sd, x, z, cushions = true) => {   // oturma bloğu (arkası -Z)
    B(sw, 0.25, sd, x, 0.125, z, 'fabric');
    if (cushions) {
      const n = Math.max(1, Math.round(sw / 0.7)), cw = sw / n;
      for (let i = 0; i < n; i++) B(cw - 0.03, 0.16, sd - 0.26, x - sw / 2 + cw * (i + 0.5), 0.33, z + 0.11, 'fabric2');
    }
  };

  switch (type) {
    case 'yatak': case 'tekyatak': {
      B(w, 0.32, d, 0, 0.16, 0, 'bedFrame');
      B(w + 0.04, 1.0, 0.1, 0, 0.5, -d / 2 + 0.05, 'bedFrame');                 // başlık
      B(w - 0.08, 0.2, d - 0.16, 0, 0.42, 0.03, 'linen');                       // yatak
      B(w - 0.02, 0.06, d * 0.55, 0, 0.55, d / 2 - d * 0.275 - 0.02, 'sage');   // battaniye
      const n = type === 'yatak' ? 2 : 1, pw = (w - 0.2) / n - 0.05;
      for (let i = 0; i < n; i++) B(pw, 0.12, 0.36, -w / 2 + 0.1 + (pw + 0.05) * (i + 0.5), 0.58, -d / 2 + 0.36, 'linen');
      break;
    }
    case 'kanepe': case 'koltuk': {
      sofaBlock(w - 0.4, d, 0, 0);
      B(w, 0.5, 0.22, 0, 0.5, -d / 2 + 0.11, 'fabric');                         // sırtlık
      for (const sx of [-1, 1]) B(0.2, 0.6, d, sx * (w / 2 - 0.1), 0.3, 0, 'fabric'); // kolçaklar
      if (type === 'kanepe') for (const sx of [-0.55, 0.55]) B(0.4, 0.34, 0.12, sx * (w / 2 - 0.2) / 1.1, 0.6, -d / 2 + 0.3, 'fabricDark');
      break;
    }
    case 'kose': {                    // L koltuk: arka boyunca uzun kol + solda şezlong
      const p = 0.9;
      sofaBlock(w - 0.2, p, -0.1 + 0.1, -d / 2 + p / 2);
      B(w, 0.5, 0.22, 0, 0.5, -d / 2 + 0.11, 'fabric');
      const sd = d - p;
      B(p, 0.25, sd, -w / 2 + p / 2, 0.125, -d / 2 + p + sd / 2, 'fabric');
      B(p - 0.26, 0.16, sd - 0.02, -w / 2 + 0.11 + p / 2, 0.33, -d / 2 + p + sd / 2, 'fabric2');
      B(0.22, 0.5, d, -w / 2 + 0.11, 0.5, 0, 'fabric');
      B(0.2, 0.6, p, w / 2 - 0.1, 0.3, -d / 2 + p / 2, 'fabric');
      for (const x of [-w / 2 + 0.45, -0.1, w / 2 - 0.6]) B(0.42, 0.36, 0.12, x, 0.62, -d / 2 + 0.3, 'fabricDark');
      break;
    }
    case 'sehpa':
      B(w, 0.05, d, 0, 0.42, 0, 'marble');
      B(w * 0.5, 0.4, d * 0.5, 0, 0.2, 0, 'dark');
      break;
    case 'masa': {
      B(w, 0.04, d, 0, 0.74, 0, 'wood');
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) B(0.05, 0.72, 0.05, sx * (w / 2 - 0.07), 0.36, sz * (d / 2 - 0.07), 'wood');
      const n = Math.max(1, Math.floor(w / 0.6)), step = w / n;
      for (let i = 0; i < n; i++) {
        const x = -w / 2 + step * (i + 0.5);
        chair(x, d / 2 + 0.22, Math.PI);
        chair(x, -d / 2 - 0.22, 0);
      }
      break;
    }
    case 'tv':
      B(w, 0.45, d, 0, 0.225, 0, 'woodLight');
      B(w - 0.04, 0.01, 0.01, 0, 0.3, d / 2 + 0.005, 'dark', false);
      B(0.3, 0.06, 0.2, 0, 0.48, -d / 2 + 0.15, 'black');
      B(Math.min(w * 0.7, 1.6), Math.min(w * 0.7, 1.6) * 0.58, 0.05, 0, 0.51 + Math.min(w * 0.7, 1.6) * 0.29, -d / 2 + 0.12, 'black');
      break;
    case 'gardirop': {
      B(w, 2.2, d, 0, 1.1, 0, 'woodLight');
      const n = Math.max(2, Math.round(w / 0.5));
      for (let i = 1; i < n; i++) B(0.012, 2.1, 0.006, -w / 2 + (w / n) * i, 1.1, d / 2 + 0.003, 'dark', false);
      for (let i = 0; i < n; i++) B(0.02, 0.3, 0.02, -w / 2 + (w / n) * (i + 0.5) + (i % 2 ? -0.1 : 0.1), 1.15, d / 2 + 0.015, 'metal', false);
      break;
    }
    case 'komodin':
      B(w, 0.5, d, 0, 0.25, 0, 'white');
      B(w - 0.04, 0.01, 0.006, 0, 0.27, d / 2 + 0.003, 'dark', false);
      C(0.05, 0.07, 0.25, 0, 0.625, 0, 'metal');
      C(0.11, 0.15, 0.2, 0, 0.85, 0, 'shade');
      break;
    case 'calisma':
      B(w, 0.03, d, 0, 0.74, 0, 'woodLight');
      for (const sx of [-1, 1]) B(0.03, 0.72, d, sx * (w / 2 - 0.02), 0.36, 0, 'dark');
      B(0.33, 0.02, 0.23, 0, 0.765, -0.05, 'dark');
      chair(0, d / 2 + 0.3, Math.PI);
      break;
    case 'tezgah':
      B(w, 0.86, d, 0, 0.43, 0, 'white');
      B(w + 0.02, 0.04, d + 0.02, 0, 0.88, 0, 'counter');
      B(w - 0.1, 0.02, 0.012, 0, 0.78, d / 2 + 0.006, 'metal', false);
      if (w >= 1.0) B(0.5, 0.02, Math.min(0.4, d - 0.15), -w * 0.22, 0.905, 0.02, 'metal');   // eviye
      if (w >= 1.4) B(0.6, 0.015, Math.min(0.5, d - 0.08), w * 0.22, 0.905, 0.02, 'black');  // ocak
      B(w, 0.7, 0.35, 0, 1.85, -d / 2 + 0.175, 'white');                                       // üst dolap
      break;
    case 'buzdolabi':
      B(w, 1.85, d, 0, 0.925, 0, 'metalLight');
      B(w - 0.02, 0.012, 0.012, 0, 1.2, d / 2 + 0.006, 'dark', false);
      B(0.03, 0.45, 0.03, w / 2 - 0.08, 1.5, d / 2 + 0.02, 'metal', false);
      break;
    case 'klozet': {
      B(w * 0.95, 0.4, 0.18, 0, 0.6, -d / 2 + 0.09, 'white');
      const bowl = C((w / 2) * 0.85, (w / 2) * 0.65, 0.4, 0, 0.2, 0.06, 'white');
      bowl.scale.z = (d - 0.18) / w;
      break;
    }
    case 'lavabo':
      B(w, 0.8, d, 0, 0.4, 0, 'woodLight');
      B(w * 0.92, 0.12, d * 0.85, 0, 0.86, 0, 'white');
      C(0.015, 0.015, 0.16, 0, 1.0, -d / 2 + 0.07, 'metal');
      B(w * 0.8, 0.7, 0.02, 0, 1.55, -d / 2 + 0.01, 'mirror');
      break;
    case 'dus':
      B(w, 0.05, d, 0, 0.025, 0, 'white');
      B(w, 1.95, 0.012, 0, 1.0, d / 2, 'glass', false);
      B(0.012, 1.95, d, w / 2, 1.0, 0, 'glass', false);
      C(0.09, 0.09, 0.02, 0, 1.95, -d / 2 + 0.2, 'metal');
      C(0.012, 0.012, 0.22, 0, 1.95, -d / 2 + 0.09, 'metal').rotation.x = Math.PI / 2;
      break;
    case 'kuvet':
      B(w, 0.55, d, 0, 0.275, 0, 'white');
      B(w - 0.14, 0.02, d - 0.14, 0, 0.5, 0, 'water', false);
      break;
    case 'hali':
      B(w, 0.012, d, 0, 0.006, 0, 'rug', false);
      break;
    case 'bitki': {
      C(w * 0.32, w * 0.25, 0.35, 0, 0.175, 0, 'pot');
      for (const [x, y, z, r] of [[0, 0.62, 0, 0.32], [0.08, 0.8, 0.05, 0.24], [-0.07, 0.75, -0.06, 0.22]]) {
        const leaf = new THREE.Mesh(new THREE.IcosahedronGeometry(w * r, 1), fm('leaf'));
        leaf.position.set(x * w * 2, y, z * w * 2); leaf.castShadow = true; g.add(leaf);
      }
      break;
    }
    default:
      B(w, 0.6, d, 0, 0.3, 0, 'fabric');
  }
  return g;
}

function computeBounds() {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const add = (x, y) => { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); };
  project.rooms.forEach((r) => r.pts.forEach((p) => add(p[0], p[1])));
  project.walls.forEach((w) => { add(w.x1, w.y1); add(w.x2, w.y2); });
  project.autoWalls.forEach((b) => { add(b.x, b.y); add(b.x + b.w, b.y + b.h); });
  if (!isFinite(minX)) { minX = 0; minY = 0; maxX = project.imgW; maxY = project.imgH; }
  return { minX, minY, maxX, maxY };
}

function clear3D() {
  const { root } = three;
  for (const l of three.labels) l.element.remove();
  root.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
  for (const d of three.disposables) d.dispose();
  root.clear();
  three.disposables = []; three.floorMeshes = []; three.labels = []; three.pickables = []; three.colliders = [];
}

function build3D() {
  if (!three) init3D();
  clear3D();
  const { root, disposables } = three;
  const mpp = project.mpp, H = project.wallHeight;
  const b = computeBounds();
  const cx = ((b.minX + b.maxX) / 2) * mpp, cz = ((b.minY + b.maxY) / 2) * mpp;
  const X = (px) => px * mpp - cx, Z = (py) => py * mpp - cz;
  three.X = X; three.Z = Z;
  const sx = Math.max((b.maxX - b.minX) * mpp, 1), sz = Math.max((b.maxY - b.minY) * mpp, 1);
  three.size = { x: sx, z: sz };
  const big = Math.max(sx, sz);

  // --- Zemin: büyük düzlem + maket tabanı + 1 m ızgara ---
  const groundMat = new THREE.MeshStandardMaterial({ color: '#cfd4db', roughness: 1 });
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(big * 6 + 40, big * 6 + 40), groundMat);
  ground.rotation.x = -Math.PI / 2; ground.position.y = -0.16; ground.receiveShadow = true;
  root.add(ground); disposables.push(groundMat);

  const grid = new THREE.GridHelper(Math.ceil(big * 3 + 10), Math.ceil(big * 3 + 10), '#b6bcc6', '#c4c9d1');
  grid.position.y = -0.155; root.add(grid); disposables.push(grid.material);

  const baseMat = new THREE.MeshStandardMaterial({ color: '#8f9297', roughness: 0.9 });
  const base = new THREE.Mesh(new THREE.BoxGeometry(sx + 0.6, 0.15, sz + 0.6), baseMat);
  base.position.y = -0.075; base.receiveShadow = true; base.castShadow = true;
  root.add(base); disposables.push(baseMat);

  // --- Kroki görselini zemine yansıtma (isteğe bağlı) ---
  if ($('#showPlan').checked && planImg) {
    const tex = new THREE.Texture(planImg); tex.needsUpdate = true; tex.colorSpace = THREE.SRGBColorSpace;
    const pm = new THREE.MeshStandardMaterial({ map: tex, roughness: 1 });
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(project.imgW * mpp, project.imgH * mpp), pm);
    plane.rotation.x = -Math.PI / 2;
    plane.position.set(X(project.imgW / 2), 0.004, Z(project.imgH / 2));
    plane.receiveShadow = true;
    root.add(plane); disposables.push(pm, tex);
  }

  // --- Odalar: zemin + etiket ---
  for (const r of project.rooms) {
    const shape = new THREE.Shape(r.pts.map(([x, y]) => new THREE.Vector2(X(x), -Z(y))));
    const geo = new THREE.ShapeGeometry(shape);
    geo.rotateX(-Math.PI / 2);                     // (x, -z) düzlemini yere yatır → (x, 0, z)
    const t = typeOf(r);
    const mat = new THREE.MeshStandardMaterial({
      map: floorTexture(t.floor), roughness: t.floor.startsWith('marble') ? 0.3 : 0.65,
      metalness: 0, side: THREE.DoubleSide, emissive: '#000000',
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = 0.012; mesh.receiveShadow = true;
    mesh.userData.roomId = r.id;
    root.add(mesh); disposables.push(mat);
    three.floorMeshes.push(mesh); three.pickables.push(mesh);

    const [lx, ly] = polygonCentroid(r.pts);
    const div = document.createElement('div');
    div.className = 'label3d';
    div.innerHTML = `<b>${esc(r.name)}</b><span>${fmt(roomArea(r))} m²</span>`;
    const lab = new CSS2DObject(div);
    lab.position.set(X(lx), 0.15, Z(ly));
    lab.userData.roomId = r.id;
    root.add(lab); three.labels.push(lab);
  }

  // --- Duvarlar: tüm kutular tek geometride birleştirilir (performans) ---
  const wallGeos = [], capGeos = [];
  for (const bx of project.autoWalls) {
    const w = bx.w * mpp, d = bx.h * mpp;
    if (w < 0.005 || d < 0.005) continue;
    const px = X(bx.x + bx.w / 2), pz = Z(bx.y + bx.h / 2);
    wallGeos.push(new THREE.BoxGeometry(w, H, d).translate(px, H / 2, pz));
    capGeos.push(new THREE.BoxGeometry(w + 0.004, 0.025, d + 0.004).translate(px, H + 0.0125, pz));
    three.colliders.push({ type: 'box', minX: X(bx.x), maxX: X(bx.x + bx.w), minZ: Z(bx.y), maxZ: Z(bx.y + bx.h) });
  }
  for (const wl of project.walls) {
    const x1 = X(wl.x1), z1 = Z(wl.y1), x2 = X(wl.x2), z2 = Z(wl.y2);
    const L = Math.hypot(x2 - x1, z2 - z1); if (L < 0.01) continue;
    const ang = -Math.atan2(z2 - z1, x2 - x1);
    wallGeos.push(new THREE.BoxGeometry(L + wl.t, H, wl.t).rotateY(ang).translate((x1 + x2) / 2, H / 2, (z1 + z2) / 2));
    capGeos.push(new THREE.BoxGeometry(L + wl.t + 0.004, 0.025, wl.t + 0.004).rotateY(ang).translate((x1 + x2) / 2, H + 0.0125, (z1 + z2) / 2));
    three.colliders.push({ type: 'seg', x1, z1, x2, z2, r: wl.t / 2 });
  }
  if (wallGeos.length) {
    const wallMat = new THREE.MeshStandardMaterial({ color: '#f3efe8', roughness: 0.92 });
    const capMat = new THREE.MeshStandardMaterial({ color: '#85888d', roughness: 0.8 });
    const wallMesh = new THREE.Mesh(mergeGeometries(wallGeos, false), wallMat);
    wallMesh.castShadow = true; wallMesh.receiveShadow = true;
    const capMesh = new THREE.Mesh(mergeGeometries(capGeos, false), capMat);
    capMesh.castShadow = true;
    root.add(wallMesh, capMesh); disposables.push(wallMat, capMat);
    three.pickables.push(wallMesh, capMesh);
    wallGeos.forEach((g) => g.dispose()); capGeos.forEach((g) => g.dispose());
  }

  // --- Eşyalar ---
  for (const f of project.furniture) {
    const grp = buildFurniture(f.type, f.w, f.d);
    const a = (f.rot * Math.PI) / 180;
    grp.position.set(X(f.x), 0.012, Z(f.y));
    grp.rotation.y = -a;                          // 2D'de saat yönü = 3D'de -Y ekseni etrafında
    root.add(grp);
    if (f.type !== 'hali') {
      three.colliders.push({ type: 'obox', cx: X(f.x), cz: Z(f.y), hw: f.w / 2, hd: f.d / 2, c: Math.cos(a), s: Math.sin(a) });
    }
  }

  // --- Işık / gölge kamerası plan boyutuna göre ---
  const half = big / 2 + 2;
  const { dir } = three;
  dir.position.set(half * 0.7, half * 2.4 + H, half * 1.2);
  dir.target.position.set(0, 0, 0);
  Object.assign(dir.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 0.5, far: half * 6 + H * 2 });
  dir.shadow.camera.updateProjectionMatrix();

  three.labelRenderer.domElement.style.display = $('#showLabels').checked ? '' : 'none';
  $('#empty3d').hidden = !!(project.rooms.length || project.walls.length || project.autoWalls.length);

  if (needFit3D) { fitCamera(); needFit3D = false; }
  updateHighlight3D();
  dirty3D = false;
}

function fitCamera() {
  const { camera, controls } = three;
  const s = Math.max(three.size.x, three.size.z, 4);
  camera.position.set(s * 0.12, s * 1.55, s * 0.7);   // kuş bakışı, maket gibi
  controls.target.set(0, 0, 0);
  controls.update();
}
function topView() {
  const { camera, controls } = three;
  const s = Math.max(three.size.x, three.size.z, 4);
  camera.position.set(controls.target.x, s * 2.1, controls.target.z + 0.01);
  controls.update();
}

function updateHighlight3D() {
  if (!three) return;
  const id = selected?.kind === 'room' ? selected.id : null;
  for (const m of three.floorMeshes) {
    const on = m.userData.roomId === id;
    m.material.emissive.set(on ? '#ff9f1c' : '#000000');
    m.material.emissiveIntensity = on ? 0.28 : 0;
  }
  for (const l of three.labels) l.element.classList.toggle('sel', l.userData.roomId === id);
  updateInfo3D();
}
function updateInfo3D() {
  const box = $('#info3d');
  const r = selected?.kind === 'room' && project.rooms.find((x) => x.id === selected.id);
  if (!r) { box.hidden = true; return; }
  const bb = polygonBBox(r.pts), t = typeOf(r);
  box.hidden = false;
  box.innerHTML = `
    <div class="info-title"><span class="dot" style="background:${t.color}"></span>${esc(r.name)}</div>
    <div class="info-grid">
      <span>Tip</span><b>${t.label}</b>
      <span>Net alan</span><b>${fmt(roomArea(r))} m²</b>
      <span>Ölçüler (dış sınır)</span><b>${fmt((bb.maxX - bb.minX) * project.mpp)} × ${fmt((bb.maxY - bb.minY) * project.mpp)} m</b>
      <span>Çevre</span><b>${fmt(roomPerimeter(r))} m</b>
      <span>Hacim</span><b>${fmt(roomArea(r) * project.wallHeight)} m³</b>
    </div>
    <button class="btn sm block" id="btnWalkRoom">🚶 Bu odada yürü</button>`;
  $('#btnWalkRoom').onclick = () => enterWalk(r.id);
}

// ---------- Yürüme modu ----------
function enterWalk(roomId) {
  if (!three || three.walking) return;
  const id = roomId || (selected?.kind === 'room' ? selected.id : null);
  const biggest = [...project.rooms].sort((a, b) => roomArea(b) - roomArea(a))[0];
  const r = project.rooms.find((x) => x.id === id) || biggest;
  let x = 0, z = 0;
  if (r) {
    let [px, py] = polygonCentroid(r.pts);
    if (!pointInPolygon([px, py], r.pts)) [px, py] = r.pts[0];   // L şeklindeki odalar için
    x = three.X(px); z = three.Z(py);
  }
  if (collides(x, z)) {             // merkezde eşya varsa yakındaki boş noktayı bul
    search: for (let rad = 0.25; rad <= 2.5; rad += 0.25) {
      for (let k = 0; k < 16; k++) {
        const ang = (k / 16) * Math.PI * 2, nx = x + Math.cos(ang) * rad, nz = z + Math.sin(ang) * rad;
        if (!collides(nx, nz)) { x = nx; z = nz; break search; }
      }
    }
  }
  const lx = Math.hypot(x, z) > 0.5 ? 0 : x, lz = Math.hypot(x, z) > 0.5 ? 0 : z - 1;  // plan merkezine bak
  three.pendingSpawn = { x, z, lx, lz };
  three.saved = { pos: three.camera.position.clone(), target: three.controls.target.clone() };
  three.walk.lock();
}
function toggleWalk() { if (three?.walking) three.walk.unlock(); else enterWalk(); }

function collides(x, z) {
  const R = 0.22;   // vücut yarıçapı (m)
  for (const c of three.colliders) {
    if (c.type === 'box') { if (x > c.minX - R && x < c.maxX + R && z > c.minZ - R && z < c.maxZ + R) return true; }
    else if (c.type === 'obox') {
      const dx = x - c.cx, dz = z - c.cz;
      const lx = dx * c.c + dz * c.s, lz = -dx * c.s + dz * c.c;
      if (Math.abs(lx) < c.hw + R && Math.abs(lz) < c.hd + R) return true;
    }
    else if (distToSegment(x, z, c.x1, c.z1, c.x2, c.z2) < c.r + R) return true;
  }
  return false;
}
function moveWithCollision(dx, dz) {
  const p = three.camera.position;
  if (!$('#collide').checked || collides(p.x, p.z)) { p.x += dx; p.z += dz; return; }
  if (!collides(p.x + dx, p.z + dz)) { p.x += dx; p.z += dz; }
  else if (!collides(p.x + dx, p.z)) p.x += dx;       // duvar boyunca kay
  else if (!collides(p.x, p.z + dz)) p.z += dz;
}

// ---------- Kare döngüsü: klavye hareketi + çizim ----------
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);
function tick() {
  if (!three) return;
  const dt = Math.min(0.05, three.clock.getDelta());
  if (currentView !== '3d') return;
  const k = three.keys, { camera, controls } = three;
  const has = (...codes) => codes.some((c) => k.has(c));
  const f = (has('KeyW', 'ArrowUp') ? 1 : 0) - (has('KeyS', 'ArrowDown') ? 1 : 0);
  const s = (has('KeyD', 'ArrowRight') ? 1 : 0) - (has('KeyA', 'ArrowLeft') ? 1 : 0);

  if (three.walking) {
    if (f || s) {
      const speed = (has('ShiftLeft', 'ShiftRight') ? 4.5 : 2.0) * dt;
      camera.getWorldDirection(_v1); _v1.y = 0; _v1.normalize();
      _v2.crossVectors(_v1, _up).normalize();
      const len = Math.hypot(f, s);
      moveWithCollision(((_v1.x * f + _v2.x * s) / len) * speed, ((_v1.z * f + _v2.z * s) / len) * speed);
    }
  } else {
    const off = _v1.copy(camera.position).sub(controls.target);
    const dist = off.length();
    if (f || s) {        // hedefle birlikte zemine paralel kaydır
      const fx = -off.x, fz = -off.z, fl = Math.hypot(fx, fz) || 1;
      const nfx = fx / fl, nfz = fz / fl;              // ileri
      const speed = Math.max(2, dist * 0.8) * dt;
      const mx = (nfx * f + -nfz * s) * speed, mz = (nfz * f + nfx * s) * speed;
      camera.position.x += mx; camera.position.z += mz;
      controls.target.x += mx; controls.target.z += mz;
    }
    const rot = (has('KeyQ') ? 1 : 0) - (has('KeyE') ? 1 : 0);
    if (rot) { off.applyAxisAngle(_up, rot * 1.6 * dt); camera.position.copy(controls.target).add(off); }
    const zoom = (has('KeyF', 'Minus', 'NumpadSubtract') ? 1 : 0) - (has('KeyR', 'Equal', 'NumpadAdd') ? 1 : 0);
    if (zoom) {
      const nl = clamp(dist * (1 + zoom * 1.4 * dt), controls.minDistance, controls.maxDistance);
      off.setLength(nl); camera.position.copy(controls.target).add(off);
    }
    controls.update();
  }
  three.renderer.render(three.scene, camera);
  three.labelRenderer.render(three.scene, camera);
}

$('#btnWalk').addEventListener('click', toggleWalk);
$('#btnTop').addEventListener('click', () => three && topView());
$('#btnReset').addEventListener('click', () => three && fitCamera());
$('#btnShot').addEventListener('click', () => {
  if (!three) return;
  three.renderer.render(three.scene, three.camera);
  download('kroki3d.png', three.renderer.domElement.toDataURL('image/png'));
});
$('#showLabels').addEventListener('change', (e) => { if (three) three.labelRenderer.domElement.style.display = e.target.checked ? '' : 'none'; });
$('#showPlan').addEventListener('change', () => { if (three) build3D(); });
$('#btnHideHelp').addEventListener('click', () => { $('#help3d').hidden = true; });

// =====================================================================
// 9. Sekmeler (2D / 3D)
// =====================================================================
function setView(v) {
  if (v !== '3d' && three?.walking) three.walk.unlock();
  currentView = v;
  $$('.tab').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
  $('#view2d').classList.toggle('hidden', v !== '2d');
  $('#view3d').classList.toggle('hidden', v !== '3d');
  $('#toolbar2d').classList.toggle('hidden', v !== '2d');
  if (v === '3d') {
    try {
      if (!three) init3D();
    } catch (err) {
      console.error(err); toast('3D başlatılamadı: tarayıcın WebGL desteklemiyor olabilir.', 5000); return;
    }
    resize3D();
    if (dirty3D || needFit3D) build3D();
    updateHighlight3D();
    three.clock.getDelta();
  } else { resize2D(); }
}
$$('.tab').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));

// =====================================================================
// 10. Klavye
// =====================================================================
const isTyping = (e) => ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName) && e.target.type !== 'checkbox' && e.target.type !== 'range';
window.addEventListener('keydown', (e) => {
  if (!$('#modal').hidden) { if (e.key === 'Escape') $('#modalCancel').click(); return; }
  if (isTyping(e)) return;
  const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && k === 's') { e.preventDefault(); saveProjectFile(); return; }
  if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); undo(); return; }
  if (e.ctrlKey || e.metaKey || e.altKey) return;

  if (currentView === '3d') {
    if (!three) return;
    three.keys.add(e.code);
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
    if (e.code === 'KeyY' && !e.repeat) toggleWalk();
    if (e.code === 'KeyT' && !three.walking) topView();
    return;
  }

  // ---- 2D ----
  if (e.code === 'Space') { spaceDown = true; c2d.style.cursor = 'grab'; e.preventDefault(); return; }
  if (e.key === 'Escape') { if (draft) { draft = null; draw2D(); } else setTool('select'); return; }
  if (e.key === 'Enter' && draft?.kind === 'room') { finishDraftRoom(); return; }
  if (e.key === 'Backspace' && draft) {
    e.preventDefault();
    if (draft.kind === 'room') { draft.pts.pop(); if (!draft.pts.length) draft = null; }
    else if (draft.kind === 'wall') {
      const id = draft.ids.pop();
      if (id) { project.walls = project.walls.filter((w) => w.id !== id); draft.pts.pop(); changed(); }
      else draft = null;
    } else draft = null;
    draw2D(); return;
  }
  if ((e.key === 'Delete' || e.key === 'Backspace') && selected) { e.preventDefault(); deleteSelected(); return; }
  const sf = selFurn();
  if (sf) {
    if (k === 'r') { editFurn((f) => { f.rot += e.shiftKey ? -90 : 90; }); return; }
    if (e.key === '[' || e.key === ']') { editFurn((f) => { f.rot += e.key === ']' ? 15 : -15; }); return; }
    const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (arrows[e.key]) {
      e.preventDefault();
      const step = (e.shiftKey ? 0.25 : 0.05) / project.mpp;
      editFurn((f) => { f.x += arrows[e.key][0] * step; f.y += arrows[e.key][1] * step; });
      return;
    }
  }
  if (k === 'm') { setTool('furn'); return; }
  const map = { v: 'select', o: 'room', d: 'rect', w: 'wall', s: 'scale', x: 'erase' };
  if (map[k]) { setTool(map[k]); return; }
  if (k === 'f') fitView();
});
window.addEventListener('keyup', (e) => {
  three?.keys.delete(e.code);
  if (e.code === 'Space') { spaceDown = false; c2d.style.cursor = tool === 'select' ? 'grab' : 'crosshair'; }
});
window.addEventListener('blur', () => { three?.keys.clear(); spaceDown = false; });

// =====================================================================
// 11. Dosya işlemleri: görsel yükle, kaydet, aç, yeni, örnek
// =====================================================================
$('#fileImage').addEventListener('change', async (e) => {
  const file = e.target.files[0]; e.target.value = '';
  if (!file) return;
  if (!(await confirmReplace('Yeni bir kroki yüklüyorsun. Mevcut odalar ve duvarlar silinecek. Devam edilsin mi?'))) return;
  let img;
  try { img = await loadImage(await readAsDataURL(file)); }
  catch { return toast('Bu görsel açılamadı. PNG veya JPG dene (iPhone HEIC desteklenmeyebilir).', 5000); }
  let w = img.naturalWidth, h = img.naturalHeight, url = img.src;
  const maxDim = 2400;                                  // çok büyük fotoğrafları küçült
  if (Math.max(w, h) > maxDim) {
    const s = maxDim / Math.max(w, h); w = Math.round(w * s); h = Math.round(h * s);
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h);
    url = cv.toDataURL('image/jpeg', 0.9);
  }
  const p = emptyProject();
  p.image = url; p.imgW = w; p.imgH = h;
  p.mpp = 10 / w;                                        // ölçek ayarlanana kadar: genişlik ≈ 10 m varsayımı
  loadProject(p);
  setTool('scale');
  toast('Kroki yüklendi ✓ Önce ölçek: uzunluğunu bildiğin bir duvarın iki ucuna tıkla.', 6000);
});

function saveProjectFile() {
  const blob = new Blob([JSON.stringify(project)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  download('kroki3d-proje.json', url);
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  toast('Proje dosyası indirildi.');
}
$('#btnSave').addEventListener('click', saveProjectFile);

$('#fileProject').addEventListener('change', async (e) => {
  const file = e.target.files[0]; e.target.value = '';
  if (!file) return;
  try {
    const p = JSON.parse(await readAsText(file));
    if (!p || !Array.isArray(p.rooms)) throw new Error('format');
    loadProject(p); toast('Proje açıldı.');
  } catch { toast('Bu dosya geçerli bir Kroki3D projesi değil.'); }
});

$('#btnNew').addEventListener('click', async () => {
  if (!(await confirmReplace('Tüm çizimler silinecek. Boş bir proje başlatılsın mı?'))) return;
  loadProject(emptyProject()); setTool('select');
});
$('#btnSample').addEventListener('click', async () => {
  if (!(await confirmReplace('Örnek kroki yüklenecek, mevcut çizimler silinecek. Devam edilsin mi?'))) return;
  loadSample();
});

// Örnek: 1+1 daire (1 px = 1 cm). Görsel kodla çizilir, duvarlar otomatik algılanır.
function loadSample() {
  const W = 1000, H = 900;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
  const segs = [
    [50, 50, 950, 50], [50, 50, 50, 850], [950, 50, 950, 850],      // dış duvarlar
    [50, 850, 840, 850], [930, 850, 950, 850],                       // giriş kapısı boşluğu
    [50, 190, 150, 190], [300, 190, 600, 190], [820, 190, 950, 190], // balkon kapıları
    [470, 190, 470, 490], [470, 580, 470, 630], [470, 720, 470, 850],// iç kapılar
    [50, 600, 470, 600],                                             // yatak odası / banyo
  ];
  g.strokeStyle = '#111'; g.lineWidth = 16; g.lineCap = 'square';
  for (const [a, b, c, d] of segs) { g.beginPath(); g.moveTo(a, b); g.lineTo(c, d); g.stroke(); }
  g.strokeStyle = '#c4c4c4'; g.lineWidth = 2;                       // kapı açılımları (açık gri → duvar sayılmaz)
  for (const [x, y, r, a0, a1] of [[470, 490, 90, Math.PI / 2, Math.PI], [470, 630, 90, 0, Math.PI / 2], [930, 850, 90, Math.PI, Math.PI * 1.5]]) {
    g.beginPath(); g.moveTo(x, y); g.arc(x, y, r, a0, a1); g.stroke();
  }
  g.fillStyle = '#a3a8ae'; g.font = '600 24px system-ui, sans-serif'; g.textAlign = 'center';
  [['BALKON', 500, 128], ['YATAK ODASI', 260, 400], ['BANYO', 260, 730], ['SALON', 710, 440], ['MUTFAK', 710, 780]]
    .forEach(([t, x, y]) => g.fillText(t, x, y));
  g.font = '15px system-ui, sans-serif'; g.fillStyle = '#b8b8b8';
  g.fillText('Örnek 1+1 daire · ölçek: 1 piksel = 1 cm', W / 2, 888);

  const p = emptyProject();
  p.image = cv.toDataURL('image/png'); p.imgW = W; p.imgH = H; p.mpp = 0.01; p.scaleSet = true;
  p.rooms = [
    { name: 'Balkon', type: 'balkon', pts: [[58, 58], [942, 58], [942, 182], [58, 182]] },
    { name: 'Yatak Odası', type: 'yatak', pts: [[58, 198], [462, 198], [462, 592], [58, 592]] },
    { name: 'Banyo', type: 'banyo', pts: [[58, 608], [462, 608], [462, 842], [58, 842]] },
    { name: 'Salon', type: 'salon', pts: [[478, 198], [942, 198], [942, 690], [478, 690]] },
    { name: 'Açık Mutfak', type: 'mutfak', pts: [[478, 690], [942, 690], [942, 842], [478, 842]] },
  ].map((r) => ({ ...r, id: uid() }));
  // Eşyalar: [tip, x, y, açı]  (x,y piksel = cm; açı: 0 ön yüz aşağı, 90 sola, 180 yukarı, 270 sağa)
  p.furniture = [
    ['yatak', 158, 395, 270], ['komodin', 78, 285, 270], ['komodin', 78, 505, 270], ['gardirop', 432, 290, 90],
    ['hali', 740, 430, 0], ['kose', 608, 288, 0], ['sehpa', 730, 430, 0], ['tv', 919, 440, 90],
    ['masa', 760, 610, 0], ['bitki', 912, 230, 0],
    ['buzdolabi', 513, 807, 180], ['tezgah', 688, 812, 180],
    ['dus', 103, 653, 0], ['klozet', 210, 809, 180], ['lavabo', 320, 819, 180],
    ['bitki', 95, 100, 0], ['bitki', 905, 100, 0],
  ].map(([type, x, y, rot]) => ({ id: uid(), type, x, y, rot, w: FURNITURE[type].w, d: FURNITURE[type].d }));
  loadProject(p, () => { detectWalls({ quiet: true }); history = []; });
  setTool('select');
}

// =====================================================================
// 12. Başlangıç
// =====================================================================
(function start() {
  resize2D();
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(LS_KEY) || 'null'); } catch { saved = null; }
  if (saved && Array.isArray(saved.rooms)) loadProject(saved);
  else loadSample();
  setTool('select');
})();
