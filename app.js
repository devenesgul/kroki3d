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
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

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
  sandalye:  { label: 'Sandalye',           icon: '🪑', w: 0.45, d: 0.5,  cat: 'Salon' },
  puf:       { label: 'Puf',                icon: '🟤', w: 0.5,  d: 0.5,  cat: 'Salon' },
  ysehpa:    { label: 'Yuvarlak sehpa',     icon: '⚪', w: 0.6,  d: 0.6,  cat: 'Salon' },
  lambader:  { label: 'Lambader',           icon: '💡', w: 0.4,  d: 0.4,  cat: 'Salon' },
  kitaplik:  { label: 'Kitaplık / dolap',   icon: '📚', w: 1.0,  d: 0.4,  cat: 'Salon' },
  vestiyer:  { label: 'Vestiyer / portmanto', icon: '🧥', w: 1.2, d: 0.4, cat: 'Antre' },
  camasir:   { label: 'Çamaşır makinesi',   icon: '🫧', w: 0.6,  d: 0.6,  cat: 'Banyo' },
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
  furniture: [],                       // [{id,type,x,y,w,d,rot,color?}] x,y = merkez (px), w,d metre, rot derece (saat yönü)
  openings: [],                        // [{id,kind,x0,y0,x1,y1}] piksel — kapı / pencere / balkon kapısı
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
  project.openings = project.openings || [];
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
// ---------- Eşyalar evin içinde kalsın ----------
// Eşya, çizilmiş odaların içinde kalmalı: dış duvarları (ve iç duvarları) aşamaz.
// Oda çizilmemişse duvarların sınır kutusu (duvar kalınlığı kadar içeriden) kullanılır.
function furnExtent(f) {             // yerel eksende kapladığı alan (metre); sandalyeler dahil
  const hw = f.w / 2, hd = f.d / 2;
  if (f.type === 'masa' && !f.bare) return [-hw, hw, -hd - 0.45, hd + 0.45];
  if (f.type === 'calisma' && !f.bare) return [-hw, hw, -hd, hd + 0.55];
  return [-hw, hw, -hd, hd];
}
function insideHouse(x, y) {
  if (project.rooms.length) {
    for (const r of project.rooms) if (pointInPolygon([x, y], r.pts)) return true;
    const tol = 0.03 / project.mpp;     // komşu odaların ortak kenarında boşluk kalmasın
    for (const r of project.rooms) {
      const P = r.pts;
      for (let i = 0; i < P.length; i++) {
        const [x1, y1] = P[i], [x2, y2] = P[(i + 1) % P.length];
        if (distToSegment(x, y, x1, y1, x2, y2) < tol) return true;
      }
    }
    return false;
  }
  if (project.walls.length || project.autoWalls.length) {
    const b = computeBounds(), m = project.wallThickness / project.mpp;
    return x > b.minX + m && x < b.maxX - m && y > b.minY + m && y < b.maxY - m;
  }
  return true;
}
function furnFits(f) {
  const [x0, x1, z0, z1] = furnExtent(f), a = (f.rot * Math.PI) / 180, c = Math.cos(a), sn = Math.sin(a);
  const step = 0.05, pts = [[0, 0]];
  const nx = Math.max(1, Math.ceil((x1 - x0) / step)), nz = Math.max(1, Math.ceil((z1 - z0) / step));
  for (let i = 0; i <= nx; i++) { const lx = x0 + ((x1 - x0) * i) / nx; pts.push([lx, z0], [lx, z1]); }
  for (let i = 1; i < nz; i++) { const lz = z0 + ((z1 - z0) * i) / nz; pts.push([x0, lz], [x1, lz]); }
  const inv = 1 / project.mpp;
  for (const [lx, lz] of pts) {
    const x = f.x + (lx * c - lz * sn) * inv, y = f.y + (lx * sn + lz * c) * inv;
    if (!insideHouse(x, y)) return false;
  }
  return true;
}
function fitNear(f, maxM = 0.6) {    // en yakın uygun konumu ara (spiral); bulursa f'yi taşır
  if (furnFits(f)) return true;
  const ox = f.x, oy = f.y, inv = 1 / project.mpp;
  for (let r = 0.05; r <= maxM + 1e-9; r += 0.05) {
    const n = Math.max(8, Math.round((2 * Math.PI * r) / 0.05));
    for (let k = 0; k < n; k++) {
      const t = (k / n) * Math.PI * 2;
      f.x = ox + Math.cos(t) * r * inv; f.y = oy + Math.sin(t) * r * inv;
      if (furnFits(f)) return true;
    }
  }
  f.x = ox; f.y = oy; return false;
}
const OUTSIDE_MSG = 'Eşya evin duvarlarının dışına taşamaz — oda içinde bir yer seç.';
function editFurn(mut, { nudge = true } = {}) {
  const f = selFurn(); if (!f) return;
  const before = { x: f.x, y: f.y, w: f.w, d: f.d, rot: f.rot }, wasInside = furnFits(f);
  snapshot(); mut(f); f.rot = ((Math.round(f.rot) % 360) + 360) % 360;
  if (wasInside && !furnFits(f) && !(nudge && fitNear(f))) {
    Object.assign(f, before); history.pop(); toast(OUTSIDE_MSG); updateFurnEdit(); return;
  }
  changed();
}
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
  if (!fitNear(c, 1.5)) { history.pop(); return toast('Kopya için evin içinde yer bulunamadı.'); }
  project.furniture.push(c); selected = { kind: 'furn', id: c.id }; changed();
});
function placeFurniture([x, y]) {
  const def = FURNITURE[furnType];
  snapshot();
  const f = { id: uid(), type: furnType, x, y, w: def.w, d: def.d, rot: 0 };
  if (!fitNear(f, 1.0)) { history.pop(); return toast(OUTSIDE_MSG, 4000); }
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
let lastWallMask = null;            // son algılamanın hücre maskesi (oda kenarlarını duvara oturtmak için)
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
    const margin = (project.detect.roomMargin || 0.12) / project.mpp;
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

  // Otomatik dönüştürmede: Claude'un bulduğu eşya kutularının içi duvar sayılmaz (kenardan 8 cm içeride)
  if (project.excludeBoxes?.length) {
    const inset = 0.08 / project.mpp;
    for (const b of project.excludeBoxes) {
      const x0 = b.x0 + inset, x1 = b.x1 - inset, y0 = b.y0 + inset, y1 = b.y1 - inset;
      if (x1 <= x0 || y1 <= y0) continue;
      const gx0 = Math.max(0, Math.floor((x0 * s) / cell)), gx1 = Math.min(gw - 1, Math.floor((x1 * s) / cell));
      const gy0 = Math.max(0, Math.floor((y0 * s) / cell)), gy1 = Math.min(gh - 1, Math.floor((y1 * s) / cell));
      for (let gy = gy0; gy <= gy1; gy++) for (let gx = gx0; gx <= gx1; gx++) {
        const i = gy * gw + gx; if (mask[i]) { mask[i] = 0; wallCells--; }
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

  lastWallMask = { mask: mask.slice(), gw, gh, cellPx: cell / s };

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
        const nx = ix + pointer.drag.offX, ny = iy + pointer.drag.offY;
        if (!furnFits(f)) { f.x = nx; f.y = ny; }               // zaten dışarıdaysa serbest bırak (içeri alınabilsin)
        else {
          const px = f.x, py = f.y;                              // duvara gelince duvar boyunca kaysın
          let ok = false;
          for (const [tx, ty] of [[nx, ny], [nx, py], [px, ny]]) {
            f.x = tx; f.y = ty;
            if (furnFits(f)) { ok = true; break; }
          }
          if (!ok) { f.x = px; f.y = py; }
          if (!ok || f.x !== nx || f.y !== ny) pointer.drag.blocked = true;
        }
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
  if (drag) {
    c2d.style.cursor = 'grab';
    if (drag.started) changed();
    if (drag.blocked) toast('Eşya duvarda durdu — evin dışına taşınamaz.', 2200);
    return;
  }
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
  renderer.toneMappingExposure = 1.0;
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

  // Ortam yansıması: metal, cam, seramik ve cilalı yüzeyler gerçekçi parlasın
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();
  scene.add(new THREE.HemisphereLight('#ffffff', '#9a8f80', 0.55));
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
    if (ui.cutaway !== false) build3D();               // yürürken duvarlar tam yükseklikte
  });
  walk.addEventListener('unlock', () => {
    three.walking = false; controls.enabled = true; three.keys.clear();
    if (three.saved) { camera.position.copy(three.saved.pos); controls.target.copy(three.saved.target); controls.update(); }
    $('#crosshair').hidden = true;
    $('#btnWalk').textContent = '🚶 Yürüme modu (Y)';
    if (ui.cutaway !== false) build3D();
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

  if (kind === 'wood' || kind === 'woodLight' || kind === 'woodGrey') {   // laminat parke
    sizeM = 1.8;
    const rows = 8, ph = S / rows;
    const PAL = { wood: [27, 46, 42], woodLight: [33, 34, 60], woodGrey: [36, 14, 74] };
    const [hue, sat, baseL] = PAL[kind];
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

// ---------- Eşyaların 3D modelleri (prosedürel; dış model dosyası gerekmez) ----------
// Yerel eksen: genişlik X, derinlik Z, ÖN YÜZ +Z yönünde, zemin y = 0.
// Gerçekçilik için: yuvarlatılmış kenarlar, kumaş / ahşap dokuları, ayaklar, kapak aralıkları,
// kulplar ve küçük detaylar (yastık, battaniye, musluk, ocak gözleri...).
function canvasTex(size, draw, { srgb = true } = {}) {
  const cv = document.createElement('canvas'); cv.width = cv.height = size;
  draw(cv.getContext('2d'), size);
  const t = new THREE.CanvasTexture(cv);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
  return t;
}
const FTEX = {};
const ftex = (k) => FTEX[k] || (FTEX[k] = FTEX_DRAW[k]());
const FTEX_DRAW = {
  fabric: () => canvasTex(256, (g, n) => {          // ince dokuma: açık gri + gürültü + iplik çizgileri
    const rnd = mulberry32(7);
    g.fillStyle = '#ececec'; g.fillRect(0, 0, n, n);
    for (let i = 0; i < 9000; i++) {
      const v = 200 + rnd() * 55 | 0; g.fillStyle = `rgb(${v},${v},${v})`;
      g.fillRect(rnd() * n, rnd() * n, 1 + rnd() * 1.5, 1);
    }
    g.globalAlpha = 0.18; g.fillStyle = '#9a9a9a';
    for (let y = 0; y < n; y += 3) g.fillRect(0, y, n, 1);
    for (let x = 0; x < n; x += 3) g.fillRect(x, 0, 1, n);
  }),
  wood: () => canvasTex(512, (g, n) => {            // meşe damarı (rengi malzeme verir)
    const rnd = mulberry32(11);
    g.fillStyle = '#d9d9d9'; g.fillRect(0, 0, n, n);
    for (let i = 0; i < 140; i++) {
      const y0 = rnd() * n, amp = 2 + rnd() * 6, f = 0.004 + rnd() * 0.01, ph = rnd() * 6;
      const v = 150 + rnd() * 90 | 0;
      g.strokeStyle = `rgba(${v},${v},${v},${0.25 + rnd() * 0.35})`; g.lineWidth = 0.6 + rnd() * 2.2;
      g.beginPath();
      for (let x = 0; x <= n; x += 8) { const y = y0 + Math.sin(x * f + ph) * amp; x ? g.lineTo(x, y) : g.moveTo(x, y); }
      g.stroke();
    }
    for (let i = 0; i < 6; i++) {                   // budak
      const x = rnd() * n, y = rnd() * n, r = 4 + rnd() * 8;
      const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, 'rgba(90,90,90,.5)'); gr.addColorStop(1, 'rgba(90,90,90,0)');
      g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2);
    }
  }),
  rug: () => canvasTex(512, (g, n) => {             // kenar bordürlü desenli halı
    const rnd = mulberry32(5);
    g.fillStyle = '#b9a98f'; g.fillRect(0, 0, n, n);
    g.strokeStyle = '#7d6b55'; g.lineWidth = 14; g.strokeRect(22, 22, n - 44, n - 44);
    g.strokeStyle = '#e7dccb'; g.lineWidth = 4; g.strokeRect(42, 42, n - 84, n - 84);
    g.strokeStyle = 'rgba(110,92,70,.55)'; g.lineWidth = 3;
    for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) {
      const cx = 80 + i * 70, cy = 80 + j * 70;
      g.beginPath(); g.moveTo(cx, cy - 22); g.lineTo(cx + 22, cy); g.lineTo(cx, cy + 22); g.lineTo(cx - 22, cy); g.closePath(); g.stroke();
    }
    for (let i = 0; i < 20000; i++) {
      const v = rnd() < 0.5 ? 0 : 255; g.fillStyle = `rgba(${v},${v},${v},.05)`; g.fillRect(rnd() * n, rnd() * n, 1.5, 1.5);
    }
  }),
  tile: () => canvasTex(256, (g, n) => {            // metro fayans (tezgah arası)
    g.fillStyle = '#f4f4f2'; g.fillRect(0, 0, n, n);
    g.fillStyle = '#c9c9c4';
    const th = n / 8, tw = n / 4;
    for (let r = 0; r < 8; r++) {
      g.fillRect(0, r * th, n, 2);
      for (let c = 0; c <= 4; c++) g.fillRect(c * tw + (r % 2 ? tw / 2 : 0), r * th, 2, th);
    }
  }),
};

const FMAT_DEF = {
  fabric:     { color: '#b9ae9e', roughness: 1, map: 'fabric' },          // kanepe: sıcak bej
  fabric2:    { color: '#c6bcad', roughness: 1, map: 'fabric' },
  fabricGrey: { color: '#8e9194', roughness: 1, map: 'fabric' },
  fabricBed:  { color: '#a9a49c', roughness: 1, map: 'fabric' },
  cushionA:   { color: '#5e7a6c', roughness: 1, map: 'fabric' },
  cushionB:   { color: '#c98a5a', roughness: 1, map: 'fabric' },
  duvet:      { color: '#f2efe9', roughness: 0.95, map: 'fabric' },
  throwBed:   { color: '#7f9c8d', roughness: 1, map: 'fabric' },
  linen:      { color: '#fbfaf7', roughness: 0.9, map: 'fabric' },
  white:      { color: '#f2f2ef', roughness: 0.4 },
  lacquer:    { color: '#ecebe6', roughness: 0.3 },
  ceramic:    { color: '#fbfbfb', roughness: 0.12, metalness: 0 },
  oak:        { color: '#c79a68', roughness: 0.55, map: 'wood' },
  walnut:     { color: '#7a5233', roughness: 0.5, map: 'wood' },
  dark:       { color: '#2b2d31', roughness: 0.55 },
  black:      { color: '#111214', roughness: 0.3 },
  screen:     { color: '#050607', roughness: 0.08, metalness: 0.2 },
  steel:      { color: '#d4d7db', roughness: 0.32, metalness: 0.55, envMapIntensity: 1.6 },
  chrome:     { color: '#eef0f3', roughness: 0.12, metalness: 0.85, envMapIntensity: 2.2 },
  blackMetal: { color: '#2a2c30', roughness: 0.45, metalness: 0.6 },
  stone:      { color: '#e6e2da', roughness: 0.25 },
  marble:     { color: '#efeeea', roughness: 0.15 },
  glassBlack: { color: '#0c0d0f', roughness: 0.05, metalness: 0.3 },
  shade:      { color: '#f4ead6', roughness: 0.9, emissive: '#ffd99a', emissiveIntensity: 0.35, side: 2 },
  bulb:       { color: '#fff6e0', emissive: '#ffe7b0', emissiveIntensity: 1.2 },
  glass:      { color: '#d6ecf2', roughness: 0.05, metalness: 0, transparent: true, opacity: 0.25, depthWrite: false },
  mirror:     { color: '#c9d6dd', roughness: 0.04, metalness: 0.75, envMapIntensity: 2.6 },
  water:      { color: '#9ccfdd', roughness: 0.05, transparent: true, opacity: 0.7 },
  rug:        { color: '#ffffff', roughness: 1, map: 'rug' },
  tile:       { color: '#ffffff', roughness: 0.2, map: 'tile' },
  pot:        { color: '#e9e4dc', roughness: 0.6 },
  soil:       { color: '#3b2a1e', roughness: 1 },
  leaf:       { color: '#3f6e34', roughness: 0.7, side: 2 },
  leaf2:      { color: '#5b8a42', roughness: 0.7, side: 2 },
  stem:       { color: '#5a4630', roughness: 0.9 },
  book1:      { color: '#8c3b2e', roughness: 0.8 },
  book2:      { color: '#2f4a6b', roughness: 0.8 },
};
const FMAT = {};
function fm(k) {
  if (FMAT[k]) return FMAT[k];
  const { map, ...def } = FMAT_DEF[k] || FMAT_DEF.white;
  const m = new THREE.MeshStandardMaterial(def);
  if (map) m.map = ftex(map);
  return (FMAT[k] = m);
}

// Eşyanın ana malzemesini krokideki rengine boyar (kumaş / ahşap / halı); önbellekli
function tinted(k, hex) {
  const key = k + '|' + hex;
  if (FMAT[key]) return FMAT[key];
  const m = fm(k).clone();
  const c = new THREE.Color(hex);
  if (k === 'fabric2') c.offsetHSL(0, -0.03, 0.06);
  m.color = c;
  return (FMAT[key] = m);
}
function buildFurniture(type, w, d, color = null, bare = false) {
  const g = new THREE.Group();
  const tints = color ? new Set(TYPE_TINT[type] || []) : null;
  const mat = (m) => (tints?.has(m) ? tinted(m, color) : fm(m));
  const mesh = (geo, m, parent = g, shadow = true) => {
    const o = new THREE.Mesh(geo, mat(m)); o.castShadow = shadow; o.receiveShadow = true; parent.add(o); return o;
  };
  // Düz kutu / yuvarlatılmış kutu / silindir / küre (hepsi merkezden konumlanır)
  const B = (bw, bh, bd, x, y, z, m, p = g, sh = true) => { const o = mesh(new THREE.BoxGeometry(bw, bh, bd), m, p, sh); o.position.set(x, y, z); return o; };
  const R = (bw, bh, bd, x, y, z, m, r = 0.03, p = g) => {
    const rr = Math.max(0.002, Math.min(r, bw / 2 - 0.001, bh / 2 - 0.001, bd / 2 - 0.001));
    const o = mesh(new RoundedBoxGeometry(bw, bh, bd, 3, rr), m, p); o.position.set(x, y, z); return o;
  };
  const C = (rt, rb, h, x, y, z, m, p = g, seg = 24, open = false) => {
    const o = mesh(new THREE.CylinderGeometry(rt, rb, h, seg, 1, open), m, p); o.position.set(x, y, z); return o;
  };
  const S = (r, x, y, z, sx, sy, sz, m, p = g) => {
    const o = mesh(new THREE.SphereGeometry(r, 24, 16), m, p); o.position.set(x, y, z); o.scale.set(sx, sy, sz); return o;
  };
  const legs4 = (lw, ld, h, inset, m = 'walnut', taper = true, p = g) => {
    for (const sx of [-1, 1]) for (const sz of [-1, 1])
      C(0.018, taper ? 0.012 : 0.018, h, sx * (lw / 2 - inset), h / 2, sz * (ld / 2 - inset), m, p, 12);
  };
  const handleBar = (x, y, z, len, vertical = true, p = g) => {
    const o = C(0.007, 0.007, len, x, y, z, 'steel', p, 10);
    if (!vertical) o.rotation.z = Math.PI / 2;
    return o;
  };
  const pillow = (pw, ph, pd, x, y, z, m, tilt = -0.25, p = g) => {
    const o = R(pw, ph, pd, x, y, z, m, Math.min(ph, pd) * 0.45, p); o.rotation.x = tilt; return o;
  };
  const chair = (x, z, ry) => {           // döşemeli yemek sandalyesi; oturan kişi yerel +Z'ye bakar
    const c = new THREE.Group();
    R(0.44, 0.07, 0.44, 0, 0.47, 0.01, 'fabricGrey', 0.03, c);
    R(0.42, 0.36, 0.05, 0, 0.74, -0.2, 'fabricGrey', 0.02, c).rotation.x = -0.1;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const l = C(0.016, 0.011, 0.45, sx * 0.18, 0.225, sz * 0.18, 'walnut', c, 10);
      l.rotation.z = sx * 0.04; l.rotation.x = -sz * 0.04;
    }
    c.position.set(x, 0, z); c.rotation.y = ry; g.add(c);
  };
  const officeChair = (x, z, ry) => {
    const c = new THREE.Group();
    for (let i = 0; i < 5; i++) {                                // 5 kollu ayak + tekerlek
      const a = (i / 5) * Math.PI * 2;
      const arm = B(0.28, 0.03, 0.04, Math.cos(a) * 0.14, 0.08, Math.sin(a) * 0.14, 'black', c); arm.rotation.y = -a;
      S(0.025, Math.cos(a) * 0.28, 0.03, Math.sin(a) * 0.28, 1, 1, 1, 'black', c);
    }
    C(0.025, 0.025, 0.36, 0, 0.27, 0, 'chrome', c, 12);
    R(0.5, 0.08, 0.48, 0, 0.48, 0, 'fabricGrey', 0.035, c);
    R(0.46, 0.55, 0.06, 0, 0.85, -0.24, 'fabricGrey', 0.03, c).rotation.x = -0.12;
    c.position.set(x, 0, z); c.rotation.y = ry; g.add(c);
  };
  const lamp = (x, z, y0 = 0) => {          // komodin / masa lambası
    C(0.06, 0.07, 0.03, x, y0 + 0.015, z, 'ceramic');
    S(0.075, x, y0 + 0.11, z, 1, 1.1, 1, 'ceramic');
    C(0.008, 0.008, 0.12, x, y0 + 0.24, z, 'steel', g, 8);
    C(0.025, 0.025, 0.04, x, y0 + 0.3, z, 'bulb', g, 10);
    C(0.09, 0.13, 0.17, x, y0 + 0.34, z, 'shade', g, 28, true);
  };
  const drawers = (cw, ch, cz, x0, y0, rows, m = 'lacquer') => {   // çekmece cepheleri + kulplar
    const rh = ch / rows;
    for (let i = 0; i < rows; i++) {
      const y = y0 + rh * (i + 0.5);
      R(cw - 0.02, rh - 0.012, 0.02, x0, y, cz, m, 0.004);
      handleBar(x0, y + rh * 0.2, cz + 0.02, Math.min(0.18, cw * 0.4), false);
    }
  };

  switch (type) {
    case 'yatak': case 'tekyatak': {
      const baseH = 0.3;
      R(w, baseH - 0.06, d - 0.05, 0, 0.06 + (baseH - 0.06) / 2, 0.02, 'fabricBed', 0.03);          // döşemeli baza
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) B(0.05, 0.06, 0.05, sx * (w / 2 - 0.08), 0.03, sz * (d / 2 - 0.1), 'walnut');
      const hbH = type === 'yatak' ? 1.15 : 1.0;                                                     // kapitoneli başlık
      R(w + 0.06, hbH, 0.09, 0, hbH / 2, -d / 2 + 0.045, 'fabricBed', 0.035);
      const nP = Math.max(2, Math.round(w / 0.32));
      for (let i = 0; i < nP; i++) R((w - 0.04) / nP - 0.015, hbH - 0.45, 0.04, -w / 2 + 0.02 + ((w - 0.04) / nP) * (i + 0.5), 0.34 + (hbH - 0.45) / 2 + 0.06, -d / 2 + 0.1, 'fabricBed', 0.018);
      R(w - 0.06, 0.24, d - 0.16, 0, baseH + 0.12, 0.04, 'linen', 0.05);                             // yatak (şilte)
      const dz = d * 0.68;                                                                            // yorgan, kenarlardan sarkar
      R(w + 0.02, 0.07, dz, 0, baseH + 0.25, d / 2 - dz / 2 - 0.02, 'duvet', 0.035);
      for (const sx of [-1, 1]) R(0.03, 0.26, dz, sx * (w / 2 + 0.005), baseH + 0.12, d / 2 - dz / 2 - 0.02, 'duvet', 0.012);
      R(w + 0.02, 0.26, 0.03, 0, baseH + 0.12, d / 2 - 0.02, 'duvet', 0.012);
      R(w + 0.04, 0.03, 0.42, 0, baseH + 0.3, d / 2 - 0.3, 'throwBed', 0.012);                        // ayak ucunda şal
      const n = type === 'yatak' ? 2 : 1, pw = (w - 0.16) / n - 0.04;
      for (let i = 0; i < n; i++) {
        const x = -w / 2 + 0.08 + (pw + 0.04) * (i + 0.5) + 0.02;
        pillow(pw, 0.16, 0.42, x, baseH + 0.34, -d / 2 + 0.36, 'linen', -0.35);
      }
      pillow(Math.min(0.45, w * 0.3), 0.12, 0.35, 0, baseH + 0.34, -d / 2 + 0.62, 'cushionA', -0.5);
      break;
    }
    case 'kanepe': case 'koltuk': {
      const arm = 0.18, seatW = w - arm * 2, legH = 0.12;
      R(w, 0.22, d, 0, legH + 0.11, 0, 'fabric', 0.04);                                              // gövde
      for (const sx of [-1, 1]) R(arm, 0.42, d, sx * (w / 2 - arm / 2), legH + 0.21, 0, 'fabric', 0.06); // kolçaklar
      R(w, 0.48, 0.2, 0, legH + 0.32, -d / 2 + 0.1, 'fabric', 0.06);                                // sırt
      const n = type === 'koltuk' ? 1 : Math.max(2, Math.round(seatW / 0.7)), cw = seatW / n;
      for (let i = 0; i < n; i++) {
        const x = -seatW / 2 + cw * (i + 0.5);
        R(cw - 0.015, 0.15, d - 0.24, x, legH + 0.29, 0.1, 'fabric2', 0.05);                        // oturma minderi
        R(cw - 0.03, 0.42, 0.17, x, legH + 0.54, -d / 2 + 0.27, 'fabric2', 0.07).rotation.x = -0.18; // sırt minderi
      }
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        const l = C(0.02, 0.013, legH, sx * (w / 2 - 0.08), legH / 2, sz * (d / 2 - 0.08), 'walnut', g, 10);
        l.rotation.z = sx * 0.12; l.rotation.x = -sz * 0.12;
      }
      if (type === 'kanepe') {
        pillow(0.42, 0.42, 0.13, -seatW / 2 + 0.26, legH + 0.57, -d / 2 + 0.4, 'cushionA', -0.28).rotation.z = 0.1;
        pillow(0.42, 0.42, 0.13, seatW / 2 - 0.26, legH + 0.57, -d / 2 + 0.4, 'cushionB', -0.28).rotation.z = -0.1;
      }
      break;
    }
    case 'kose': {                       // L koltuk: arkada uzun kol + solda şezlong
      const p = 0.95, legH = 0.12, sd = d - p;
      R(w, 0.22, p, 0, legH + 0.11, -d / 2 + p / 2, 'fabric', 0.04);
      R(p, 0.22, sd + 0.02, -w / 2 + p / 2, legH + 0.11, -d / 2 + p + sd / 2 - 0.01, 'fabric', 0.04);
      R(w, 0.48, 0.2, 0, legH + 0.32, -d / 2 + 0.1, 'fabric', 0.06);                              // arka sırt
      R(0.2, 0.48, d, -w / 2 + 0.1, legH + 0.32, 0, 'fabric', 0.06);                              // sol sırt
      R(0.18, 0.42, p, w / 2 - 0.09, legH + 0.21, -d / 2 + p / 2, 'fabric', 0.06);               // sağ kolçak
      const runW = w - 0.2 - 0.18 - (p - 0.2), n = Math.max(1, Math.round(runW / 0.7)), cw = runW / n;
      const x0 = -w / 2 + p;
      for (let i = 0; i < n; i++) {
        const x = x0 + cw * (i + 0.5);
        R(cw - 0.015, 0.15, p - 0.22, x, legH + 0.29, -d / 2 + 0.2 + (p - 0.22) / 2, 'fabric2', 0.05);
        R(cw - 0.03, 0.42, 0.17, x, legH + 0.54, -d / 2 + 0.27, 'fabric2', 0.07).rotation.x = -0.18;
      }
      R(p - 0.22, 0.15, p - 0.22, -w / 2 + 0.2 + (p - 0.2) / 2, legH + 0.29, -d / 2 + 0.2 + (p - 0.22) / 2, 'fabric2', 0.05); // köşe minderi
      R(p - 0.22, 0.15, sd - 0.02, -w / 2 + 0.2 + (p - 0.2) / 2, legH + 0.29, -d / 2 + p + sd / 2 - 0.02, 'fabric2', 0.05); // şezlong
      R(0.42, 0.42, 0.17, -w / 2 + 0.2 + (p - 0.2) / 2, legH + 0.54, -d / 2 + 0.27, 'fabric2', 0.07).rotation.x = -0.18;
      for (const [x, z] of [[-w / 2 + 0.08, -d / 2 + 0.08], [w / 2 - 0.08, -d / 2 + 0.08], [w / 2 - 0.08, -d / 2 + p - 0.08], [-w / 2 + 0.08, d / 2 - 0.08], [-w / 2 + p - 0.08, d / 2 - 0.08]])
        C(0.02, 0.013, legH, x, legH / 2, z, 'walnut', g, 10);
      pillow(0.42, 0.42, 0.13, -w / 2 + 0.5, legH + 0.57, -d / 2 + 0.4, 'cushionA', -0.28).rotation.z = 0.12;
      pillow(0.42, 0.42, 0.13, w / 2 - 0.5, legH + 0.57, -d / 2 + 0.4, 'cushionB', -0.28).rotation.z = -0.12;
      pillow(0.38, 0.38, 0.12, x0 + 0.45, legH + 0.55, -d / 2 + 0.4, 'fabricGrey', -0.28);
      break;
    }
    case 'sehpa': {
      R(w, 0.04, d, 0, 0.4, 0, 'oak', 0.015);                                                      // masif meşe tabla
      B(w - 0.1, 0.02, d - 0.1, 0, 0.12, 0, 'oak');                                                 // alt raf
      legs4(w, d, 0.38, 0.05, 'blackMetal', false);
      R(0.22, 0.03, 0.16, -w * 0.2, 0.435, 0.02, 'book2', 0.004);                                   // kitaplar + vazo
      R(0.2, 0.025, 0.15, -w * 0.2, 0.462, 0.02, 'book1', 0.004).rotation.y = 0.2;
      C(0.045, 0.035, 0.16, w * 0.22, 0.5, -0.03, 'ceramic', g, 20);
      break;
    }
    case 'masa': {
      R(w, 0.035, d, 0, 0.74, 0, 'oak', 0.012);
      B(w - 0.16, 0.07, d - 0.16, 0, 0.685, 0, 'oak');                                              // etek
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) C(0.025, 0.016, 0.72, sx * (w / 2 - 0.09), 0.36, sz * (d / 2 - 0.09), 'oak', g, 12);
      const n = bare ? 0 : Math.max(1, Math.floor(w / 0.6)), step = w / Math.max(1, n);   // bare: sandalyeler ayrı eşya
      for (let i = 0; i < n; i++) {
        const x = -w / 2 + step * (i + 0.5);
        chair(x, d / 2 + 0.2, Math.PI);
        chair(x, -d / 2 - 0.2, 0);
      }
      C(0.06, 0.04, 0.2, 0, 0.86, 0, 'ceramic', g, 20);                                             // vazo + dal
      S(0.08, 0, 1.0, 0, 1, 0.6, 1, 'leaf2');
      break;
    }
    case 'tv': {
      const h = 0.42, legH = 0.1;
      R(w, h, d, 0, legH + h / 2, 0, 'walnut', 0.01);                                               // TV ünitesi
      const nd = Math.max(2, Math.round(w / 0.6)), dw = w / nd;
      for (let i = 0; i < nd; i++) R(dw - 0.012, h - 0.03, 0.012, -w / 2 + dw * (i + 0.5), legH + h / 2, d / 2 + 0.004, 'oak', 0.003);
      legs4(w, d, legH, 0.06, 'blackMetal', false);
      const tvW = Math.min(w * 0.75, 1.65), tvH = tvW * 0.5625, top = legH + h;
      B(0.3, 0.012, 0.2, 0, top + 0.006, -d / 2 + 0.16, 'blackMetal');                              // ayak
      B(0.05, 0.08, 0.03, 0, top + 0.05, -d / 2 + 0.12, 'blackMetal');
      R(tvW, tvH, 0.03, 0, top + 0.09 + tvH / 2, -d / 2 + 0.1, 'black', 0.006);                    // panel
      B(tvW - 0.02, tvH - 0.02, 0.002, 0, top + 0.09 + tvH / 2, -d / 2 + 0.116, 'screen', g, false);
      R(Math.min(0.9, tvW * 0.6), 0.06, 0.08, 0, top + 0.03, -d / 2 + 0.33, 'black', 0.02);        // soundbar
      lamp(w / 2 - 0.15, 0, top);
      break;
    }
    case 'gardirop': {
      const H = 2.2;
      B(w, 0.08, d - 0.04, 0, 0.04, -0.02, 'dark');                                                  // baza
      R(w, H - 0.08, d - 0.02, 0, 0.08 + (H - 0.08) / 2, -0.01, 'lacquer', 0.006);                // gövde
      const n = Math.max(2, Math.round(w / 0.5)), dw = w / n;
      for (let i = 0; i < n; i++) {
        const x = -w / 2 + dw * (i + 0.5);
        R(dw - 0.006, H - 0.1, 0.02, x, 0.09 + (H - 0.1) / 2, d / 2 - 0.01, i % 2 ? 'lacquer' : 'oak', 0.004);
        handleBar(x + (i % 2 ? -1 : 1) * (dw / 2 - 0.05), 1.1, d / 2 + 0.012, 0.6);
      }
      break;
    }
    case 'komodin': {
      const h = 0.48, legH = 0.12;
      R(w, h - legH, d, 0, legH + (h - legH) / 2, 0, 'oak', 0.01);
      drawers(w, h - legH - 0.03, d / 2 + 0.002, 0, legH + 0.015, 2, 'lacquer');
      legs4(w, d, legH, 0.04, 'walnut');
      lamp(0.02, -0.02, h);
      R(0.16, 0.025, 0.22, -w / 2 + 0.12, h + 0.013, 0.05, 'book1', 0.004);
      break;
    }
    case 'calisma': {
      R(w, 0.03, d, 0, 0.74, 0, 'oak', 0.01);
      for (const sx of [-1, 1]) {                                                                     // A-ayak metal
        B(0.04, 0.72, 0.04, sx * (w / 2 - 0.06), 0.36, 0, 'blackMetal');
        B(0.04, 0.03, d - 0.06, sx * (w / 2 - 0.06), 0.015, 0, 'blackMetal');
      }
      const mW = Math.min(0.62, w * 0.55);
      B(0.22, 0.01, 0.16, 0, 0.76, -d / 2 + 0.16, 'blackMetal');
      B(0.04, 0.2, 0.03, 0, 0.86, -d / 2 + 0.12, 'blackMetal');
      R(mW, mW * 0.58, 0.025, 0, 0.98 + mW * 0.29 - 0.1, -d / 2 + 0.14, 'black', 0.006);          // monitör
      B(mW - 0.016, mW * 0.58 - 0.016, 0.002, 0, 0.98 + mW * 0.29 - 0.1, -d / 2 + 0.154, 'screen', g, false);
      R(0.42, 0.02, 0.13, 0, 0.765, 0.04, 'lacquer', 0.006);                                         // klavye + fare
      S(0.03, 0.3, 0.765, 0.05, 0.8, 0.45, 1.2, 'lacquer');
      lamp(-w / 2 + 0.15, -d / 2 + 0.15, 0.755);
      if (!bare) officeChair(0, d / 2 + 0.32, Math.PI);
      break;
    }
    case 'tezgah': {
      const kick = 0.1, baseH = 0.86, topY = 0.9;
      B(w - 0.02, kick, d - 0.08, 0, kick / 2, -0.04, 'dark');                                        // süpürgelik
      B(w, baseH - kick, d - 0.03, 0, kick + (baseH - kick) / 2, -0.015, 'lacquer');                 // alt dolap gövdesi
      const nd = Math.max(1, Math.round(w / 0.6)), dw = w / nd;
      for (let i = 0; i < nd; i++) {
        const x = -w / 2 + dw * (i + 0.5);
        R(dw - 0.006, baseH - kick - 0.01, 0.02, x, kick + (baseH - kick) / 2, d / 2 - 0.02, 'lacquer', 0.004);
        handleBar(x, baseH - 0.06, d / 2 + 0.002, Math.min(0.3, dw * 0.5), false);
      }
      R(w + 0.02, 0.04, d + 0.02, 0, topY - 0.02 + 0.0, 0, 'stone', 0.006);                         // taş tezgah
      B(w, 0.5, 0.012, 0, topY + 0.25, -d / 2 + 0.006, 'tile');                                       // fayans
      if (w >= 1.0) {                                                                                  // eviye + batarya
        const sx = -w * 0.22;
        B(0.5, 0.005, Math.min(0.4, d - 0.18), sx, topY + 0.001, 0.02, 'steel');
        B(0.44, 0.005, Math.min(0.34, d - 0.24), sx, topY + 0.004, 0.02, 'black');
        C(0.018, 0.022, 0.03, sx, topY + 0.015, -d / 2 + 0.08, 'chrome', g, 16);
        C(0.011, 0.011, 0.3, sx, topY + 0.17, -d / 2 + 0.08, 'chrome', g, 12);
        const spout = C(0.009, 0.009, 0.2, sx, topY + 0.32, -d / 2 + 0.17, 'chrome', g, 12); spout.rotation.x = Math.PI / 2 - 0.3;
      }
      if (w >= 1.4) {                                                                                  // ankastre cam ocak
        const ox = w * 0.22;
        B(0.58, 0.008, Math.min(0.5, d - 0.08), ox, topY + 0.003, 0.02, 'glassBlack');
        for (const [bx, bz, r] of [[-0.14, -0.1, 0.09], [0.14, -0.1, 0.07], [-0.14, 0.12, 0.07], [0.14, 0.12, 0.09]]) {
          const ring = mesh(new THREE.TorusGeometry(r, 0.004, 6, 40), 'steel', g, false);
          ring.rotation.x = Math.PI / 2; ring.position.set(ox + bx, topY + 0.009, 0.02 + bz);
        }
        R(0.6, 0.12, 0.45, ox, 1.62, -d / 2 + 0.225, 'steel', 0.01);                                 // davlumbaz
        B(0.2, 0.5, 0.2, ox, 1.95, -d / 2 + 0.1, 'steel');
      }
      for (let i = 0; i < nd; i++) {                                                                   // üst dolaplar
        const x = -w / 2 + dw * (i + 0.5);
        if (w >= 1.4 && Math.abs(x - w * 0.22) < 0.35) continue;
        R(dw - 0.006, 0.7, 0.34, x, 1.85, -d / 2 + 0.17, 'lacquer', 0.006);
        handleBar(x, 1.54, -d / 2 + 0.35, Math.min(0.3, dw * 0.5), false);
      }
      break;
    }
    case 'buzdolabi': {
      const H = 1.9;
      R(w, H, d - 0.03, 0, H / 2, -0.015, 'steel', 0.02);
      R(w - 0.01, H * 0.62, 0.03, 0, H - H * 0.31 - 0.005, d / 2 - 0.02, 'steel', 0.01);             // üst kapak
      R(w - 0.01, H * 0.36, 0.03, 0, H * 0.18 + 0.005, d / 2 - 0.02, 'steel', 0.01);                 // alt kapak (dondurucu)
      handleBar(w / 2 - 0.06, H * 0.62, d / 2 + 0.02, 0.55);
      handleBar(w / 2 - 0.06, H * 0.27, d / 2 + 0.02, 0.35);
      for (const sx of [-1, 1]) {
        B(0.012, 0.012, 0.03, w / 2 - 0.06, H * 0.62 + sx * 0.25, d / 2 + 0.005, 'steel');
        B(0.012, 0.012, 0.03, w / 2 - 0.06, H * 0.27 + sx * 0.15, d / 2 + 0.005, 'steel');
      }
      break;
    }
    case 'klozet': {                                                                                   // asma klozet + gömme rezervuar paneli
      R(w + 0.1, 1.1, 0.12, 0, 0.55, -d / 2 + 0.06, 'lacquer', 0.01);
      R(0.18, 0.12, 0.012, 0, 0.98, -d / 2 + 0.125, 'chrome', 0.004);                                 // basma butonu
      const bowl = S(w * 0.48, 0, 0.32, 0.03, 1, 0.55, (d - 0.12) / (w * 0.96), 'ceramic');
      R(w * 0.88, 0.03, d - 0.14, 0, 0.42, 0.03, 'ceramic', 0.012);                                   // kapak
      void bowl;
      break;
    }
    case 'lavabo': {
      const h = 0.82;
      R(w, 0.5, d, 0, h - 0.06 - 0.25, 0, 'oak', 0.01);                                              // asma dolap
      drawers(w, 0.46, d / 2 + 0.002, 0, h - 0.06 - 0.48, 2, 'oak');
      R(w + 0.02, 0.12, d + 0.02, 0, h, 0, 'ceramic', 0.03);                                         // seramik tezgah-lavabo
      B(w * 0.6, 0.005, d * 0.55, 0, h + 0.058, 0.02, 'white', g, false);
      C(0.018, 0.022, 0.03, 0, h + 0.075, -d / 2 + 0.07, 'chrome', g, 16);
      C(0.011, 0.011, 0.14, 0, h + 0.15, -d / 2 + 0.07, 'chrome', g, 12);
      const sp = C(0.009, 0.009, 0.1, 0, h + 0.215, -d / 2 + 0.11, 'chrome', g, 12); sp.rotation.x = Math.PI / 2;
      R(w * 0.85, 0.75, 0.03, 0, 1.55, -d / 2 + 0.015, 'blackMetal', 0.012);                        // çerçeveli ayna
      B(w * 0.85 - 0.04, 0.71, 0.004, 0, 1.55, -d / 2 + 0.032, 'mirror', g, false);
      R(w * 0.6, 0.03, 0.06, 0, 1.97, -d / 2 + 0.04, 'bulb', 0.01);                                   // aplik
      break;
    }
    case 'dus': {
      R(w, 0.05, d, 0, 0.025, 0, 'ceramic', 0.01);                                                    // duş teknesi
      C(0.035, 0.035, 0.004, 0, 0.052, 0, 'chrome', g, 20);                                           // gider
      for (const [gw, gd, x, z] of [[w, 0.01, 0, d / 2 - 0.005], [0.01, d, w / 2 - 0.005, 0]]) {   // cam paneller
        B(gw, 1.95, gd, x, 0.05 + 0.975, z, 'glass', g, false);
      }
      B(w, 0.02, 0.025, 0, 2.0, d / 2 - 0.005, 'chrome');                                             // üst profiller
      B(0.025, 0.02, d, w / 2 - 0.005, 2.0, 0, 'chrome');
      B(0.02, 1.95, 0.02, w / 2 - 0.005, 1.025, d / 2 - 0.005, 'chrome');
      C(0.012, 0.012, 1.0, -w / 2 + 0.06, 1.55, -d / 2 + 0.05, 'chrome', g, 12);                     // tepe duşu
      const arm = C(0.01, 0.01, 0.3, -w / 2 + 0.06, 2.04, -d / 2 + 0.2, 'chrome', g, 10); arm.rotation.x = Math.PI / 2;
      C(0.11, 0.11, 0.015, -w / 2 + 0.06, 2.03, -d / 2 + 0.35, 'chrome', g, 32);
      R(0.08, 0.14, 0.04, -w / 2 + 0.06, 1.05, -d / 2 + 0.03, 'chrome', 0.01);                       // batarya
      break;
    }
    case 'kuvet': {
      R(w, 0.56, d, 0, 0.28, 0, 'ceramic', 0.05);                                                     // dış gövde
      R(w - 0.12, 0.06, d - 0.12, 0, 0.53, 0, 'white', 0.04);                                         // iç hazne (koyu çizgi)
      B(w - 0.16, 0.012, d - 0.16, 0, 0.5, 0, 'water', g, false);
      C(0.02, 0.02, 0.12, -w / 2 + 0.1, 0.62, 0, 'chrome', g, 12);
      const sp = C(0.012, 0.012, 0.12, -w / 2 + 0.15, 0.68, 0, 'chrome', g, 12); sp.rotation.z = Math.PI / 2;
      break;
    }
    case 'hali': {
      const o = mesh(new RoundedBoxGeometry(w, 0.012, d, 2, 0.005), 'rug', g, false);
      o.position.y = 0.006;
      break;
    }
    case 'bitki': {
      const r = Math.min(w, d) / 2;
      C(r * 0.82, r * 0.62, 0.42, 0, 0.21, 0, 'pot', g, 28);                                          // seramik saksı
      C(r * 0.76, r * 0.76, 0.02, 0, 0.405, 0, 'soil', g, 28);
      const rnd = mulberry32(Math.round(w * 1000));
      const top = 0.41;                                                                                // gür yapraklı gövdeler
      for (let i = 0; i < 14; i++) {
        const a = rnd() * Math.PI * 2, tilt = 0.1 + rnd() * 0.45, len = 0.35 + rnd() * 0.65;
        const dx = Math.sin(tilt) * Math.cos(a), dz = Math.sin(tilt) * Math.sin(a), dy = Math.cos(tilt);
        const stem = C(0.006, 0.01, len, dx * len / 2, top + dy * len / 2, dz * len / 2, 'stem', g, 6);
        stem.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(dx, dy, dz));
        for (let k = 0; k < 4; k++) {
          const t = 0.45 + k * 0.18, sz = 0.13 + rnd() * 0.05;
          const leaf = S(sz, dx * len * t + (rnd() - 0.5) * 0.08, top + dy * len * t, dz * len * t + (rnd() - 0.5) * 0.08,
            1, 0.12, 0.55, (i + k) % 2 ? 'leaf2' : 'leaf');
          leaf.rotation.set((rnd() - 0.5) * 1.2, a + (rnd() - 0.5) * 2, (rnd() - 0.5) * 0.8);
        }
      }
      break;
    }
    case 'sandalye': {
      const c = new THREE.Group(); g.add(c);
      R(w, 0.07, d * 0.9, 0, 0.47, d * 0.04, 'fabricGrey', 0.03, c);
      R(w * 0.95, 0.38, 0.05, 0, 0.75, -d / 2 + 0.04, 'fabricGrey', 0.02, c).rotation.x = -0.1;
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) C(0.016, 0.011, 0.45, sx * (w / 2 - 0.04), 0.225, sz * (d / 2 - 0.05), 'walnut', c, 10);
      break;
    }
    case 'puf': {
      const r = Math.min(w, d) / 2;
      const o = mesh(new THREE.CylinderGeometry(r, r * 0.96, 0.42, 32), 'fabric'); o.position.y = 0.21;
      const top = mesh(new THREE.SphereGeometry(r, 32, 12, 0, Math.PI * 2, 0, Math.PI / 2), 'fabric');
      top.scale.set(1, 0.12, 1); top.position.y = 0.42;
      break;
    }
    case 'ysehpa': {
      const r = Math.min(w, d) / 2;
      C(r, r, 0.035, 0, 0.45, 0, 'marble', g, 40);
      C(0.025, 0.025, 0.43, 0, 0.22, 0, 'blackMetal', g, 12);
      C(r * 0.45, r * 0.5, 0.02, 0, 0.01, 0, 'blackMetal', g, 32);
      C(0.05, 0.04, 0.14, r * 0.3, 0.54, 0, 'ceramic', g, 20);
      R(0.18, 0.03, 0.13, -r * 0.25, 0.483, 0.05, 'book2', 0.004);
      break;
    }
    case 'lambader': {
      C(0.13, 0.15, 0.025, 0, 0.0125, 0, 'blackMetal', g, 28);
      C(0.012, 0.012, 1.45, 0, 0.75, 0, 'blackMetal', g, 10);
      C(0.03, 0.03, 0.05, 0, 1.42, 0, 'bulb', g, 10);
      C(0.17, 0.22, 0.3, 0, 1.5, 0, 'shade', g, 32, true);
      break;
    }
    case 'kitaplik': {
      const H = Math.min(2.0, Math.max(0.8, w * 1.6));
      R(w, H, d, 0, H / 2, 0, 'oak', 0.006);
      const rows = Math.max(2, Math.round(H / 0.38)), rh = (H - 0.08) / rows, rnd = mulberry32(Math.round(w * 977));
      for (let i = 0; i < rows; i++) {
        const y0 = 0.05 + i * rh;
        B(w - 0.04, rh - 0.025, 0.02, 0, y0 + rh / 2, -d / 2 + 0.03, 'walnut');                       // arka panel (koyu)
        let x = -w / 2 + 0.04;
        while (x < w / 2 - 0.12) {                                                                         // kitaplar
          const bw = 0.025 + rnd() * 0.035, bh = rh * (0.6 + rnd() * 0.3);
          if (rnd() < 0.15) { x += 0.08; continue; }
          B(bw, bh, d * 0.7, x + bw / 2, y0 + bh / 2 + 0.005, 0, rnd() < 0.5 ? 'book1' : (rnd() < 0.5 ? 'book2' : 'linen'));
          x += bw + 0.004;
        }
        B(w - 0.02, 0.02, d, 0, y0, 0, 'oak');
      }
      break;
    }
    case 'vestiyer': {
      const H = 2.1;
      R(w, 0.5, d, 0, 0.25 + 0.1, 0, 'oak', 0.01);                                                      // ayakkabılık
      drawers(w, 0.46, d / 2 + 0.002, 0, 0.12, 1, 'oak');
      B(w, 0.1, d - 0.04, 0, 0.05, -0.02, 'dark');
      R(w, 1.0, 0.03, 0, 1.45, -d / 2 + 0.015, 'walnut', 0.006);                                      // askı paneli
      for (let i = 0; i < 4; i++) S(0.02, -w / 2 + (w / 5) * (i + 1), 1.75, -d / 2 + 0.07, 1, 1, 1, 'blackMetal');
      R(w * 0.5, 0.7, 0.02, w * 0.2, 1.3, -d / 2 + 0.04, 'mirror', 0.004);
      void H;
      break;
    }
    case 'camasir': {
      R(w, 0.85, d, 0, 0.425, 0, 'white', 0.02);
      const door = mesh(new THREE.TorusGeometry(0.17, 0.025, 12, 40), 'steel'); door.position.set(0, 0.42, d / 2 + 0.01);
      const glass = C(0.15, 0.15, 0.01, 0, 0.42, d / 2 + 0.005, 'glassBlack', g, 32); glass.rotation.x = Math.PI / 2;
      R(w - 0.04, 0.1, 0.01, 0, 0.78, d / 2 + 0.002, 'lacquer', 0.004);
      C(0.025, 0.025, 0.02, w / 2 - 0.1, 0.78, d / 2 + 0.01, 'steel', g, 16).rotation.x = Math.PI / 2;
      break;
    }
    default:
      R(w, 0.6, d, 0, 0.3, 0, 'fabric', 0.03);
  }
  return g;
}

// ---------- Balkon korkuluğu tespiti ----------
// Bir duvar parçasının bir yanında balkon, karşı yanında hiçbir oda yoksa (dışarısı) → korkuluk.
// Yanlardan biri balkon dışında bir odaya bakıyorsa (ör. salon) → normal duvar kalır.
function roomAtPx(x, y) {
  for (const r of project.rooms) if (pointInPolygon([x, y], r.pts)) return r;
  return null;
}
function railingByProbes(probes) {        // probes: [[a, b], ...] karşılıklı nokta çiftleri
  let rail = false;
  for (const [pa, pb] of probes) {
    const a = roomAtPx(...pa), b = roomAtPx(...pb);
    if ((a && a.type !== 'balkon') || (b && b.type !== 'balkon')) return false;
    if ((a && !b) || (b && !a)) rail = true;
  }
  return rail;
}
function isRailingRect({ x, y, w, h }) {
  const o = 0.2 / project.mpp, cx = x + w / 2, cy = y + h / 2;
  return railingByProbes([
    [[cx, y - o], [cx, y + h + o]],
    [[x - o, cy], [x + w + o, cy]],
    [[x - o, y - o], [x + w + o, y + h + o]],      // çaprazlar: balkon köşeleri de korkuluk olsun
    [[x + w + o, y - o], [x - o, y + h + o]],
  ]);
}
function isRailingSeg(wl, t) {
  const x = wl.x1 + (wl.x2 - wl.x1) * t, y = wl.y1 + (wl.y2 - wl.y1) * t;
  const L = Math.hypot(wl.x2 - wl.x1, wl.y2 - wl.y1) || 1;
  const nx = -(wl.y2 - wl.y1) / L, ny = (wl.x2 - wl.x1) / L;
  const o = (wl.t / 2 + 0.2) / project.mpp;
  return railingByProbes([[[x + nx * o, y + ny * o], [x - nx * o, y - ny * o]]]);
}

function isCutaway() { return typeof ui !== 'undefined' && ui.cutaway !== false && !three?.walking; }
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
  const mpp = project.mpp;
  // Kesit görünüm: dışarıdan bakarken duvarlar 1,2 m'de kesilir (render gibi içi görünsün); yürürken tam yükseklik
  const H = isCutaway() ? Math.min(1.2, project.wallHeight) : project.wallHeight;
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

  // Taban: yalnızca evin oturduğu alan (odalar + duvarlar) — çizim yoksa sınır kutusu
  const baseMat = new THREE.MeshStandardMaterial({ color: '#8f9297', roughness: 0.9 });
  const baseGeos = [];
  for (const r of project.rooms) {
    const sh = new THREE.Shape(r.pts.map(([x, y]) => new THREE.Vector2(X(x), -Z(y))));
    baseGeos.push(new THREE.ExtrudeGeometry(sh, { depth: 0.15, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(0, -0.15, 0));
  }
  for (const bw of project.autoWalls) baseGeos.push(new THREE.BoxGeometry(bw.w * mpp, 0.15, bw.h * mpp).translate(X(bw.x + bw.w / 2), -0.075, Z(bw.y + bw.h / 2)));
  if (!baseGeos.length) baseGeos.push(new THREE.BoxGeometry(sx + 0.6, 0.15, sz + 0.6).translate(0, -0.075, 0));
  const base = new THREE.Mesh(mergeGeometries(baseGeos.map((g2) => g2.index ? g2.toNonIndexed() : g2), false), baseMat);
  base.receiveShadow = true; base.castShadow = true;
  root.add(base); disposables.push(baseMat); baseGeos.forEach((g2) => g2.dispose());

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
      map: floorTexture(r.floor || t.floor), roughness: (r.floor || t.floor).startsWith('marble') ? 0.3 : 0.65,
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
  // Balkonun DIŞ kenarındaki duvarlar (bir yanı balkon, öbür yanı dışarı) tam duvar yerine
  // 1,10 m korkuluk olur: alçak parapet + cam panel + metal küpeşte + dikmeler.
  const wallGeos = [], capGeos = [], railGlass = [], railMetal = [];
  const hasBalcony = project.rooms.some((r) => r.type === 'balkon');
  const chunk = Math.max(1, 0.05 / mpp);                       // 5 cm'lik parçalarla sınıflandır
  const addWallBox = (x0, y0, x1, y1) => {                       // piksel dikdörtgen → tam duvar
    const w = (x1 - x0) * mpp, d = (y1 - y0) * mpp;
    if (w < 0.005 || d < 0.005) return;
    const px = X((x0 + x1) / 2), pz = Z((y0 + y1) / 2);
    wallGeos.push(new THREE.BoxGeometry(w, H, d).translate(px, H / 2, pz));
    capGeos.push(new THREE.BoxGeometry(w + 0.004, 0.025, d + 0.004).translate(px, H + 0.0125, pz));
    three.colliders.push({ type: 'box', minX: X(x0), maxX: X(x1), minZ: Z(y0), maxZ: Z(y1) });
  };
  for (const bx of project.autoWalls) {
    if (!hasBalcony) { addWallBox(bx.x, bx.y, bx.x + bx.w, bx.y + bx.h); continue; }
    const horiz = bx.w >= bx.h, len = horiz ? bx.w : bx.h;
    const n = Math.max(1, Math.round(len / chunk)), step = len / n;
    let runStart = 0, runRail = null;
    const flush = (i) => {
      const a = runStart * step, b = i * step;
      const [x0, y0, x1, y1] = horiz ? [bx.x + a, bx.y, bx.x + b, bx.y + bx.h] : [bx.x, bx.y + a, bx.x + bx.w, bx.y + b];
      if (runRail) {
        const t = (horiz ? bx.h : bx.w) * mpp;
        const [sx1, sz1, sx2, sz2] = horiz
          ? [X(x0), Z((y0 + y1) / 2), X(x1), Z((y0 + y1) / 2)]
          : [X((x0 + x1) / 2), Z(y0), X((x0 + x1) / 2), Z(y1)];
        addRailing(sx1, sz1, sx2, sz2, t);
      } else addWallBox(x0, y0, x1, y1);
    };
    for (let i = 0; i < n; i++) {
      const c = (i + 0.5) * step;
      const rect = horiz ? { x: bx.x + c - step / 2, y: bx.y, w: step, h: bx.h } : { x: bx.x, y: bx.y + c - step / 2, w: bx.w, h: step };
      const rail = isRailingRect(rect);
      if (runRail === null) runRail = rail;
      else if (rail !== runRail) { flush(i); runStart = i; runRail = rail; }
    }
    flush(n);
  }
  for (const wl of project.walls) {
    const x1 = X(wl.x1), z1 = Z(wl.y1), x2 = X(wl.x2), z2 = Z(wl.y2);
    const L = Math.hypot(x2 - x1, z2 - z1); if (L < 0.01) continue;
    // Duvarı boyunca parçalara böl; korkuluk olan kısımları ayır
    const n = hasBalcony ? Math.max(1, Math.round(L / 0.05)) : 1;
    const runs = []; let cur = null;
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      const rail = hasBalcony && isRailingSeg(wl, t);
      if (!cur || cur.rail !== rail) { cur = { rail, a: i / n, b: (i + 1) / n }; runs.push(cur); } else cur.b = (i + 1) / n;
    }
    const ang = -Math.atan2(z2 - z1, x2 - x1);
    for (const r of runs) {
      const ext0 = r.a === 0 ? wl.t / 2 : 0, ext1 = r.b === 1 ? wl.t / 2 : 0;  // uçlarda köşe payı
      const ax = x1 + (x2 - x1) * r.a, az = z1 + (z2 - z1) * r.a, bxx = x1 + (x2 - x1) * r.b, bz = z1 + (z2 - z1) * r.b;
      if (r.rail) { addRailing(ax, az, bxx, bz, wl.t); continue; }
      const len = L * (r.b - r.a) + ext0 + ext1, shift = (ext1 - ext0) / 2;
      const ux = (x2 - x1) / L, uz = (z2 - z1) / L;
      const mx = (ax + bxx) / 2 + ux * shift, mz = (az + bz) / 2 + uz * shift;
      wallGeos.push(new THREE.BoxGeometry(len, H, wl.t).rotateY(ang).translate(mx, H / 2, mz));
      capGeos.push(new THREE.BoxGeometry(len + 0.004, 0.025, wl.t + 0.004).rotateY(ang).translate(mx, H + 0.0125, mz));
      three.colliders.push({ type: 'seg', x1: ax, z1: az, x2: bxx, z2: bz, r: wl.t / 2 });
    }
  }

  // Korkuluk: metre cinsinden orta çizgi (x1,z1)→(x2,z2), t = duvar kalınlığı
  function addRailing(x1, z1, x2, z2, t) {
    const L = Math.hypot(x2 - x1, z2 - z1); if (L < 0.01) return;
    const ang = -Math.atan2(z2 - z1, x2 - x1), mx = (x1 + x2) / 2, mz = (z1 + z2) / 2;
    const ux = (x2 - x1) / L, uz = (z2 - z1) / L;
    const put = (list, w, h, d, y, ox = 0) =>
      list.push(new THREE.BoxGeometry(w, h, d).rotateY(ang).translate(mx + ux * ox, y, mz + uz * ox));
    put(wallGeos, L, 0.12, t, 0.06);                                   // alçak beton parapet
    put(capGeos, L + 0.004, 0.02, t + 0.03, 0.13);                     // parapet kapağı (taş)
    put(railGlass, L, 0.86, 0.012, 0.14 + 0.43);                       // cam panel
    put(railMetal, L, 0.045, Math.min(0.07, Math.max(0.05, t * 0.5)), 1.08);   // küpeşte
    put(railMetal, L, 0.025, 0.025, 0.155);                            // alt cam profili
    const posts = Math.max(1, Math.ceil(L / 1.2));
    for (let i = 0; i <= posts; i++) put(railMetal, 0.04, 0.96, 0.04, 0.14 + 0.48, -L / 2 + (L * i) / posts);
    three.colliders.push({ type: 'seg', x1, z1, x2, z2, r: Math.max(t, 0.06) / 2 });
  }

  // --- Kapı / pencere açıklıkları (otomatik dönüştürmeden): lento, parapet, cam, kasa ---
  const frameGeos = [], doorGeos = [];
  for (const o of project.openings || []) {
    const horiz = o.x1 - o.x0 >= o.y1 - o.y0;
    const L = ((horiz ? o.x1 - o.x0 : o.y1 - o.y0)) * mpp;
    const t = clamp(((horiz ? o.y1 - o.y0 : o.x1 - o.x0)) * mpp, 0.12, 0.3);
    if (L < 0.3) continue;
    const cxm = X((o.x0 + o.x1) / 2), czm = Z((o.y0 + o.y1) / 2), rotY = horiz ? 0 : Math.PI / 2;
    const box = (list, bw, bh, bd, y) => list.push(new THREE.BoxGeometry(bw, bh, bd).rotateY(rotY).translate(cxm, y, czm));
    const top = Math.min(o.kind === 'window' ? 2.2 : o.kind === 'balcony_door' ? 2.25 : 2.1, H);
    if (H - top > 0.01) box(wallGeos, L, H - top, t, (H + top) / 2);                // lento
    if (o.kind === 'window') {
      box(wallGeos, L, 0.9, t, 0.45);                                               // parapet
      box(capGeos, L + 0.06, 0.03, t + 0.06, 0.915);                                // mermer denizlik
      const gh = top - 0.95;
      if (gh > 0.05) {
        box(railGlass, L - 0.08, gh, 0.012, 0.95 + gh / 2);                         // cam
        box(frameGeos, L, 0.05, 0.07, 0.95);                                        // kasa alt
        if (top >= 2.2) box(frameGeos, L, 0.05, 0.07, 2.17);                        // kasa üst
        const nM = Math.max(1, Math.round(L / 0.9));
        for (let i = 0; i <= nM; i++) {
          const off = -L / 2 + 0.025 + ((L - 0.05) * i) / nM;
          frameGeos.push(new THREE.BoxGeometry(0.05, gh, 0.07).translate(off, 0.95 + gh / 2, 0).rotateY(rotY).translate(cxm, 0, czm));
        }
      }
      three.colliders.push(horiz
        ? { type: 'box', minX: cxm - L / 2, maxX: cxm + L / 2, minZ: czm - t / 2, maxZ: czm + t / 2 }
        : { type: 'box', minX: cxm - t / 2, maxX: cxm + t / 2, minZ: czm - L / 2, maxZ: czm + L / 2 });
    } else if (o.kind === 'balcony_door') {
      box(railGlass, L - 0.08, top - 0.06, 0.012, top / 2);                         // sürme cam kapı
      for (const yy of [0.025, top - 0.025]) box(frameGeos, L, 0.05, 0.07, yy);
      for (const off of [-L / 2 + 0.025, 0, L / 2 - 0.025])
        frameGeos.push(new THREE.BoxGeometry(0.05, top, 0.07).translate(off, top / 2, 0).rotateY(rotY).translate(cxm, 0, czm));
    } else {                                                                         // iç kapı / giriş: kasa
      for (const off of [-L / 2 + 0.03, L / 2 - 0.03])
        doorGeos.push(new THREE.BoxGeometry(0.06, top, t + 0.03).translate(off, top / 2, 0).rotateY(rotY).translate(cxm, 0, czm));
      if (top >= 2.1) box(doorGeos, L, 0.06, t + 0.03, top - 0.03);
    }
  }
  if (frameGeos.length) {
    const frameMat = new THREE.MeshStandardMaterial({ color: '#2f3134', roughness: 0.4, metalness: 0.5 });
    const fmesh = new THREE.Mesh(mergeGeometries(frameGeos, false), frameMat);
    fmesh.castShadow = true; fmesh.receiveShadow = true;
    root.add(fmesh); disposables.push(frameMat); frameGeos.forEach((g2) => g2.dispose());
  }
  if (doorGeos.length) {                                                         // iç kapı kasaları: beyaz lake
    const dMat = new THREE.MeshStandardMaterial({ color: '#f4f2ee', roughness: 0.45 });
    const dmesh = new THREE.Mesh(mergeGeometries(doorGeos, false), dMat);
    dmesh.castShadow = true; dmesh.receiveShadow = true;
    root.add(dmesh); disposables.push(dMat); doorGeos.forEach((g2) => g2.dispose());
  }

  // --- Balkon kenarları: duvar çizilmemiş/algılanmamış dış kenarlara korkuluk ---
  const wallNear = (x, y, r) => project.autoWalls.some((b) => x > b.x - r && x < b.x + b.w + r && y > b.y - r && y < b.y + b.h + r)
    || project.walls.some((wl) => distToSegment(x, y, wl.x1, wl.y1, wl.x2, wl.y2) < wl.t / mpp / 2 + r);
  for (const r of project.rooms.filter((q) => q.type === 'balkon')) {
    const P = r.pts;
    for (let i = 0; i < P.length; i++) {
      const [ax, ay] = P[i], [bx2, by2] = P[(i + 1) % P.length];
      const Lpx = Math.hypot(bx2 - ax, by2 - ay); if (Lpx * mpp < 0.2) continue;
      const ux = (bx2 - ax) / Lpx, uy = (by2 - ay) / Lpx;
      let nx = -uy, ny = ux;                                                       // dışa bakan normal
      const mx = (ax + bx2) / 2, my = (ay + by2) / 2, o = 0.25 / mpp;
      if (pointInPolygon([mx + nx * o, my + ny * o], P)) { nx = -nx; ny = -ny; }
      const n = Math.max(1, Math.round((Lpx * mpp) / 0.05));
      let run = null;
      const flushRun = () => {
        if (!run) return;
        const t0 = run[0] / n, t1 = run[1] / n, inset = 0.05 / mpp;
        const p0 = [ax + (bx2 - ax) * t0 + nx * -inset, ay + (by2 - ay) * t0 + ny * -inset];
        const p1 = [ax + (bx2 - ax) * t1 + nx * -inset, ay + (by2 - ay) * t1 + ny * -inset];
        addRailing(X(p0[0]), Z(p0[1]), X(p1[0]), Z(p1[1]), 0.1);
        run = null;
      };
      for (let k = 0; k < n; k++) {
        const t = (k + 0.5) / n, px = ax + (bx2 - ax) * t, py = ay + (by2 - ay) * t;
        const out = [px + nx * o, py + ny * o];
        const rail = !roomAtPx(...out) && !wallNear(px, py, 0.12 / mpp);
        if (rail) { if (run) run[1] = k + 1; else run = [k, k + 1]; } else flushRun();
      }
      flushRun();
    }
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
  if (railGlass.length) {
    const glassMat = new THREE.MeshPhysicalMaterial({ color: '#d6ecf2', roughness: 0.05, metalness: 0, transmission: 0,
      transparent: true, opacity: 0.32, depthWrite: false, side: THREE.DoubleSide });
    const metalMat = new THREE.MeshStandardMaterial({ color: '#3a3d42', roughness: 0.35, metalness: 0.85 });
    const glassMesh = new THREE.Mesh(mergeGeometries(railGlass, false), glassMat);
    const metalMesh = new THREE.Mesh(mergeGeometries(railMetal, false), metalMat);
    metalMesh.castShadow = true; metalMesh.receiveShadow = true;
    root.add(glassMesh, metalMesh); disposables.push(glassMat, metalMat);
    railGlass.forEach((g) => g.dispose()); railMetal.forEach((g) => g.dispose());
  }

  // --- Eşyalar ---
  for (const f of project.furniture) {
    const grp = buildFurniture(f.type, f.w, f.d, f.color, f.bare);
    const a = (f.rot * Math.PI) / 180;
    grp.position.set(X(f.x), 0.012, Z(f.y));
    grp.rotation.y = -a;                          // 2D'de saat yönü = 3D'de -Y ekseni etrafında
    if (isCutaway()) {                            // kesitte kesim yüksekliğinin üstündeki parçaları (üst dolap, davlumbaz…) gizle
      grp.traverse((o) => {
        if (!o.isMesh) return;
        o.geometry.computeBoundingBox();
        let y = o.position.y + o.geometry.boundingBox.min.y * o.scale.y;
        for (let q = o.parent; q && q !== grp; q = q.parent) y += q.position.y;
        if (y > H + 0.05) o.visible = false;
      });
    }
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
  $('#toolRow').classList.toggle('hidden', v !== '2d');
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

// ---------- Paneller: sol panel, tam ekran (odak) modu, katlanır bölümler ----------
const UI_KEY = 'kroki3d-ui-v1';
const ui = (() => { try { return JSON.parse(localStorage.getItem(UI_KEY) || '{}') || {}; } catch { return {}; } })();
const saveUI = () => { try { localStorage.setItem(UI_KEY, JSON.stringify(ui)); } catch { /* yoksay */ } };
function setSidebar(open) {
  ui.sidebar = open; saveUI();
  document.body.classList.toggle('no-sidebar', !open);
  $('#btnSidebar').classList.toggle('active', open);
}
function setFocus(on) {
  document.body.classList.toggle('focus', on);
  const fs = document.fullscreenElement;
  if (on && !fs) document.documentElement.requestFullscreen?.().catch(() => {});
  if (!on && fs) document.exitFullscreen?.().catch(() => {});
}
$('#btnSidebar').addEventListener('click', () => setSidebar(document.body.classList.contains('no-sidebar')));
$('#btnFocus').addEventListener('click', () => setFocus(true));
$('#btnFocusExit').addEventListener('click', () => setFocus(false));
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) document.body.classList.remove('focus'); });
$('#btnOverlay').addEventListener('click', () => {
  ui.overlay = !$('#overlay3d').classList.toggle('collapsed'); saveUI();
});
$('#cutaway').checked = ui.cutaway !== false;
$('#cutaway').addEventListener('change', (e) => { ui.cutaway = e.target.checked; saveUI(); if (three) build3D(); });
$('#btnShowHelp').addEventListener('click', () => { $('#help3d').hidden = !$('#help3d').hidden; });
ui.panels ||= {};
$$('.sidebar .panel').forEach((sec, i) => {
  const h = sec.querySelector('h3'); if (!h) return;
  if (ui.panels[i]) sec.classList.add('collapsed');
  h.addEventListener('click', () => { ui.panels[i] = sec.classList.toggle('collapsed'); saveUI(); });
});
setSidebar(ui.sidebar !== false);
if (ui.overlay === false) $('#overlay3d').classList.add('collapsed');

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
  if (!three?.walking) {
    if (e.code === 'KeyP') { setSidebar(document.body.classList.contains('no-sidebar')); return; }
    if (e.code === 'KeyF' && e.shiftKey) { setFocus(!document.body.classList.contains('focus')); return; }
  }

  if (currentView === '3d') {
    if (!three) return;
    three.keys.add(e.code);
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
    if (e.code === 'KeyY' && !e.repeat) toggleWalk();
    if (e.code === 'KeyT' && !three.walking) topView();
    if (e.code === 'KeyC' && !three.walking) { const c = $('#cutaway'); c.checked = !c.checked; c.dispatchEvent(new Event('change')); }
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
      editFurn((f) => { f.x += arrows[e.key][0] * step; f.y += arrows[e.key][1] * step; }, { nudge: false });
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
  loadProject(p, async () => {
    if (getKey() || (await askKey())) { autoConvert(); return; }
    setTool('scale');
    toast('Elle mod: önce ölçek — uzunluğunu bildiğin bir duvarın iki ucuna tıkla.', 6000);
  });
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
// 11b. Otomatik dönüştürme: kroki görseli → Claude analizi → 3D
// =====================================================================
// Akış: görsel yüklenir → Claude odaları (ad, tip, m², sınır), eşyaları (tip, kutu, yön, renk) ve
// kapı/pencereleri döndürür → ölçek m² etiketlerinden hesaplanır → duvarlar görüntüden algılanır
// (eşya kutuları ve oda içleri hariç) → oda sınırları gerçek duvar yüzlerine oturtulur → 3D.
// API anahtarı yalnızca bu tarayıcıda (localStorage) saklanır; istek doğrudan api.anthropic.com'a gider.
const KEY_LS = 'kroki3d-anthropic-key';
const getKey = () => { try { return localStorage.getItem(KEY_LS) || ''; } catch { return ''; } };
const setKey = (k) => { try { k ? localStorage.setItem(KEY_LS, k) : localStorage.removeItem(KEY_LS); } catch { /* yoksay */ } };

const AI_FLOORS = ['wood', 'woodLight', 'woodGrey', 'tile', 'marbleLight', 'marbleDark'];
const AI_OPENINGS = ['door', 'entrance', 'window', 'balcony_door'];
const AI_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['plan_width_m', 'rooms', 'furniture', 'openings'],
  properties: {
    plan_width_m: { type: 'number', description: 'Best estimate of the real-world width covered by the full image, in meters.' },
    rooms: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['name', 'type', 'area_m2', 'floor', 'polygon'],
        properties: {
          name: { type: 'string' },
          type: { type: 'string', enum: Object.keys(ROOM_TYPES) },
          area_m2: { type: 'number', description: 'Area printed on the plan for this room, 0 if none is printed.' },
          floor: { type: 'string', enum: AI_FLOORS },
          polygon: {
            type: 'array', description: 'Vertices [x, y] in normalized 0-1000 coordinates, following the inner faces of the walls.',
            items: { type: 'array', items: { type: 'integer' } },
          },
        },
      },
    },
    furniture: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['type', 'box', 'facing', 'color'],
        properties: {
          type: { type: 'string', enum: Object.keys(FURNITURE) },
          box: { type: 'array', description: '[x0, y0, x1, y1] normalized 0-1000, tight around the drawn object.', items: { type: 'integer' } },
          facing: { type: 'string', enum: ['up', 'down', 'left', 'right'] },
          color: { type: 'string', description: 'Dominant color of the main material as #rrggbb.' },
        },
      },
    },
    openings: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        required: ['kind', 'box'],
        properties: {
          kind: { type: 'string', enum: AI_OPENINGS },
          box: { type: 'array', description: '[x0, y0, x1, y1] normalized 0-1000 covering the gap in the wall.', items: { type: 'integer' } },
        },
      },
    },
  },
};

function aiPrompt(w, h) {
  const cat = Object.entries(FURNITURE).map(([k, f]) => `- ${k}: ${f.label} (tipik ${f.w}×${f.d} m)`).join('\n');
  return `This is an architectural floor plan image (${w}×${h} px), possibly a photorealistic top-down render with furniture.
Describe it precisely so it can be rebuilt as a 3D model.

COORDINATES: normalized integers 0–1000 on each axis: x = 0 left edge → 1000 right edge, y = 0 top edge → 1000 bottom edge.
Each axis is normalized by its own image dimension. Be as precise as you can; positions are used directly.

ROOMS: every enclosed or logically separate space, including balconies/terraces, halls/corridors (koridor) and open-plan parts.
- polygon: clockwise vertices tracing the INNER faces of the surrounding walls. Use axis-aligned rectangles or L-shapes when walls are orthogonal.
  Where two spaces flow into each other without a wall (e.g. hall into living room), split them along the most logical straight line so they share that edge.
- name: the label written on the plan (keep original language), area_m2: the number printed for that room (0 if none).
- type: salon (living), yatak (bedroom), mutfak (kitchen), banyo (bathroom/WC/shower), balkon (balcony/terrace), koridor (hall/entrance/corridor), diger.
- floor: the floor finish you see: wood (medium/dark planks), woodLight (light planks), woodGrey (grey/beige washed planks), tile, marbleLight, marbleDark.

FURNITURE: every movable or built-in item you can see, using only these types:
${cat}
- box: tight bounding box of the item as drawn (for a dining table, box only the table; list each chair separately as sandalye).
- facing: the direction the FRONT of the item points in the image: the side you sit on (sofa, armchair, chair), the foot end of a bed (opposite the headboard),
  the doors of a wardrobe/cabinet, the screen of a TV unit, the side you stand at for a counter, sink, toilet, washing machine or fridge.
- color: dominant color of the main material (fabric of a sofa, duvet of a bed, wood of a table...).
- An L-shaped sofa is kose; a straight 2–3 seat sofa is kanepe; a single armchair is koltuk. Kitchen runs of base cabinets are tezgah (one entry per straight run).

OPENINGS: gaps in the walls: door (interior door, usually with a swing arc), entrance (main entrance door), window (gap in an exterior wall, often with thin parallel lines),
balcony_door (opening between an interior room and a balcony). box covers the gap.

Return only the JSON.`;
}

async function imageForAI(img) {           // en fazla 1568 px, JPEG (token ve süre tasarrufu)
  const max = 1568, s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const cv = document.createElement('canvas');
  cv.width = Math.round(img.naturalWidth * s); cv.height = Math.round(img.naturalHeight * s);
  const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(img, 0, 0, cv.width, cv.height);
  return cv.toDataURL('image/jpeg', 0.9).split(',')[1];
}

let AnthropicSDK = null;
async function analyzeWithClaude(img, onProgress) {
  const key = getKey();
  if (!key) throw new Error('API anahtarı yok.');
  AnthropicSDK ||= (await import('@anthropic-ai/sdk')).default;
  const client = new AnthropicSDK({ apiKey: key, dangerouslyAllowBrowser: true });
  const data = await imageForAI(img);
  onProgress?.('Claude krokiyi inceliyor (odalar, eşyalar, kapı/pencereler)…');
  const body = {
    model: 'claude-opus-5-5',
    max_tokens: 64000,
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: AI_SCHEMA } },
    messages: [{
      role: 'user',
      content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } },
        { type: 'text', text: aiPrompt(img.naturalWidth, img.naturalHeight) },
      ],
    }],
  };
  const run = async (withFallback) => {
    const stream = withFallback
      ? client.beta.messages.stream({ ...body, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' })
      : client.messages.stream(body);
    let chars = 0;
    stream.on('text', (t) => { chars += t.length; onProgress?.(`Claude yanıt yazıyor… (${Math.round(chars / 1000)} bin karakter)`); });
    return stream.finalMessage();
  };
  let msg;
  try { msg = await run(true); }
  catch (err) {                                   // yedek model parametresi reddedilirse onsuz bir kez dene
    if (err?.status !== 400) throw err;
    console.warn('Fallback parametresiz yeniden deneniyor:', err?.message);
    msg = await run(false);
  }
  if (msg.stop_reason === 'refusal') throw new Error('Claude bu isteği yanıtlamadı (güvenlik reddi).');
  if (msg.stop_reason === 'max_tokens') throw new Error('Yanıt çok uzun olduğu için yarıda kesildi.');
  const text = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  try { return JSON.parse(text); } catch { throw new Error('Claude yanıtı okunamadı (geçersiz JSON).'); }
}

function aiErrorText(err) {
  const st = err?.status;
  if (st === 401) return 'API anahtarı geçersiz. 🔑 düğmesinden yeniden gir.';
  if (st === 403) return 'Bu API anahtarının bu modele erişimi yok.';
  if (st === 429) return 'Hız sınırına takıldı, biraz sonra tekrar dene.';
  if (st === 529 || st >= 500) return 'Claude şu an yoğun, biraz sonra tekrar dene.';
  if (err?.name === 'APIConnectionError' || /fetch|network/i.test(err?.message || '')) return 'Bağlantı hatası: internetini kontrol et.';
  return err?.message || String(err);
}

// ---------- Claude çıktısını projeye uygula ----------
const TYPE_TINT = {                  // eşyanın rengi hangi ana malzemeye uygulanır
  yatak: ['duvet'], tekyatak: ['duvet'],
  kanepe: ['fabric', 'fabric2'], koltuk: ['fabric', 'fabric2'], kose: ['fabric', 'fabric2'], puf: ['fabric'],
  sandalye: ['fabricGrey'], masa: ['oak'], sehpa: ['oak'], ysehpa: ['oak'], tv: ['walnut'], komodin: ['oak'],
  gardirop: ['oak', 'lacquer'], calisma: ['oak'], kitaplik: ['oak'], vestiyer: ['oak'], hali: ['rug'], tezgah: ['lacquer'],
};

function applyAnalysis(res) {
  const W = project.imgW, Hh = project.imgH;
  const P = ([x, y]) => [clamp(x, 0, 1000) / 1000 * W, clamp(y, 0, 1000) / 1000 * Hh];
  const B = (b) => {
    const [a, c] = [P([b[0], b[1]]), P([b[2], b[3]])];
    return { x0: Math.min(a[0], c[0]), y0: Math.min(a[1], c[1]), x1: Math.max(a[0], c[0]), y1: Math.max(a[1], c[1]) };
  };
  // 1) Odalar
  const rooms = (res.rooms || []).filter((r) => r.polygon?.length >= 3).map((r) => ({
    id: uid(), name: (r.name || '').trim() || ROOM_TYPES[r.type]?.label || 'Oda',
    type: ROOM_TYPES[r.type] ? r.type : 'diger',
    floor: AI_FLOORS.includes(r.floor) ? r.floor : null,
    labelArea: +r.area_m2 > 0 ? +r.area_m2 : 0,
    pts: r.polygon.filter((p) => p.length >= 2).map(P),
  })).filter((r) => r.pts.length >= 3 && Math.abs(polygonArea(r.pts)) > 25);
  // 2) Ölçek: m² etiketlerinden (oranların medyanı) → yoksa tahmini plan genişliği
  const scaleFromAreas = () => {
    const ratios = rooms.filter((r) => r.labelArea > 0).map((r) => Math.sqrt(r.labelArea / Math.abs(polygonArea(r.pts)))).sort((a, b) => a - b);
    return ratios.length ? ratios[Math.floor(ratios.length / 2)] : 0;
  };
  let mpp = scaleFromAreas();
  if (!(mpp > 0) && res.plan_width_m > 1) mpp = res.plan_width_m / W;
  if (!(mpp > 0)) mpp = 12 / W;
  project.mpp = mpp; project.scaleSet = true;
  project.rooms = rooms;
  // 3) Duvarlar: eşya kutularını ve oda içlerini yok sayarak algıla, sonra oda kenarlarını duvar yüzüne oturt
  const boxes = (res.furniture || []).filter((f) => f.box?.length === 4).map((f) => B(f.box));
  project.detect = { ...project.detect, mode: 'dark', threshold: 90, minCells: 30, ignoreRooms: true, roomMargin: 0.35 };
  project.excludeBoxes = boxes;
  detectWalls({ quiet: true });
  snapRoomsToWalls();
  const m2 = scaleFromAreas(); if (m2 > 0) project.mpp = m2;
  project.rooms.forEach((r) => { delete r.labelArea; });
  // 4) Eşyalar: kutu + yön → merkez, genişlik/derinlik, açı; ev içinde kalacak şekilde düzelt
  const ROT = { down: 0, left: 90, up: 180, right: 270 };
  project.furniture = [];
  for (const f of res.furniture || []) {
    if (!FURNITURE[f.type] || f.box?.length !== 4) continue;
    const b = B(f.box), bw = (b.x1 - b.x0) * project.mpp, bh = (b.y1 - b.y0) * project.mpp;
    const side = f.facing === 'left' || f.facing === 'right';
    const it = {
      id: uid(), type: f.type, x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2, rot: ROT[f.facing] ?? 0,
      w: clamp(+(side ? bh : bw).toFixed(2), 0.2, 6), d: clamp(+(side ? bw : bh).toFixed(2), 0.15, 6),
      color: /^#[0-9a-f]{6}$/i.test(f.color || '') ? f.color.toLowerCase() : null,
      bare: f.type === 'masa' || f.type === 'calisma' || undefined,   // sandalyeleri Claude ayrıca listeler
    };
    fitNear(it, 0.4);
    project.furniture.push(it);
  }
  // 5) Kapı / pencere açıklıkları
  project.openings = (res.openings || []).filter((o) => AI_OPENINGS.includes(o.kind) && o.box?.length === 4)
    .map((o) => ({ id: uid(), kind: o.kind, ...B(o.box) }));
  delete project.excludeBoxes;
  project.detect.roomMargin = 0.12;
}

// Oda kenarlarını en yakın duvar bandının iç yüzüne kaydır (yalnızca yatay/dikey kenarlar)
function snapRoomsToWalls() {
  const M = lastWallMask; if (!M) return;
  const { mask, gw, gh, cellPx } = M;
  const win = Math.max(2, Math.round(0.45 / project.mpp / cellPx));
  const cellAt = (gx, gy) => (gx >= 0 && gy >= 0 && gx < gw && gy < gh ? mask[gy * gw + gx] : 0);
  const rowFrac = (gy, gx0, gx1) => { let n = 0, t = 0; for (let x = gx0; x <= gx1; x++) { t++; n += cellAt(x, gy); } return t ? n / t : 0; };
  const colFrac = (gx, gy0, gy1) => { let n = 0, t = 0; for (let y = gy0; y <= gy1; y++) { t++; n += cellAt(gx, y); } return t ? n / t : 0; };
  for (const r of project.rooms) {
    const pts = r.pts, n = pts.length, [cx, cy] = polygonCentroid(pts);
    const target = pts.map((p) => [...p]);
    for (let i = 0; i < n; i++) {
      const a = pts[i], b = pts[(i + 1) % n];
      const horiz = Math.abs(a[1] - b[1]) < 2 && Math.abs(a[0] - b[0]) > 4;
      const vert = Math.abs(a[0] - b[0]) < 2 && Math.abs(a[1] - b[1]) > 4;
      if (!horiz && !vert) continue;
      const along0 = Math.min(horiz ? a[0] : a[1], horiz ? b[0] : b[1]), along1 = Math.max(horiz ? a[0] : a[1], horiz ? b[0] : b[1]);
      const L = along1 - along0, s0 = Math.floor((along0 + L * 0.2) / cellPx), s1 = Math.floor((along1 - L * 0.2) / cellPx);
      const pos = (horiz ? a[1] : a[0]) / cellPx, g0 = Math.round(pos);
      const inward = Math.sign((horiz ? cy : cx) / cellPx - pos) || 1;
      const frac = (g) => (horiz ? rowFrac(g, s0, s1) : colFrac(g, s0, s1));
      let best = null;
      for (let d = 0; d <= win && best === null; d++) for (const g of [g0 - d, g0 + d]) if (frac(g) >= 0.55) { best = g; break; }
      if (best === null) continue;
      let g = best; while (frac(g + inward) >= 0.55 && Math.abs(g - g0) <= win * 2) g += inward;  // duvarın içinden oda tarafına yürü
      const face = (inward > 0 ? g + 1 : g) * cellPx;
      if (horiz) { target[i][1] = face; target[(i + 1) % n][1] = face; } else { target[i][0] = face; target[(i + 1) % n][0] = face; }
    }
    r.pts = target;
  }
}

// ---------- İlerleme penceresi + akış ----------
function progress(text) {
  let el = $('#aiProgress');
  if (!el) {
    el = document.createElement('div'); el.id = 'aiProgress'; el.className = 'ai-progress';
    el.innerHTML = '<div class="spinner"></div><div class="ai-text"></div>';
    document.body.appendChild(el);
  }
  el.hidden = !text; if (text) el.querySelector('.ai-text').textContent = text;
}

async function askKey() {
  const res = await modal('Otomatik 3D için Claude API anahtarı', `
    <p class="hint">Kroki yüklediğinde odaları, eşyaları, kapı ve pencereleri <b>Claude</b> otomatik tanır ve 3D'ye çevirir.
    Bunun için bir Anthropic API anahtarı gerekir (<a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noopener">console.anthropic.com</a>).
    Her dönüştürme senin hesabından ücretlendirilir.</p>
    <div class="field"><label>API anahtarı</label><input name="key" type="password" autocomplete="off" placeholder="sk-ant-..." value="${esc(getKey())}"></div>
    <p class="hint">Anahtar yalnızca bu tarayıcıda saklanır ve sadece api.anthropic.com'a gönderilir. Boş bırakıp kaydedersen silinir.</p>`);
  if (!res) return null;
  setKey((res.key || '').trim());
  return getKey();
}

async function autoConvert() {
  if (!planImg) return toast('Önce bir kroki görseli yükle.');
  if (!getKey() && !(await askKey())) { toast('Otomatik dönüştürme için API anahtarı gerekli. Elle de çizebilirsin.', 4500); return; }
  snapshot();
  try {
    progress('Kroki hazırlanıyor…');
    const res = await analyzeWithClaude(planImg, progress);
    progress('Duvarlar algılanıyor, ölçek hesaplanıyor…');
    await new Promise((r) => setTimeout(r, 30));
    applyAnalysis(res);
    selected = null; needFit3D = true; syncInputs(); changed();
    progress(null);
    setView('3d');
    toast(`✓ ${project.rooms.length} oda, ${project.furniture.length} eşya, ${project.openings.length} kapı/pencere · ölçek 1 m = ${fmt(1 / project.mpp, 0)} px`, 6000);
  } catch (err) {
    console.error(err); progress(null); history.pop();
    toast('Otomatik dönüştürme başarısız: ' + aiErrorText(err), 7000);
  }
}
$('#btnAuto').addEventListener('click', () => autoConvert());
$('#btnKey').addEventListener('click', () => askKey().then((k) => k !== null && toast(k ? 'API anahtarı kaydedildi ✓' : 'API anahtarı silindi.')));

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


