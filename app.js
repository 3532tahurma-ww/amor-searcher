/*
 * Amor Searcher (web) - arayüz
 * api/ ve pool/ istekleri ağa çıkmaz; service worker (sw.js + backend.js) yanıtlar.
 */
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const state = { files: [], poolFolder: null };

async function api(path, opts = {}) {
  const r = await fetch(path, opts);
  const j = await r.json();
  if (!r.ok || j.error) throw new Error(j.error || r.statusText);
  return j;
}
const post = (path, body) => api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), 2600);
}

function say(sel, msg, err = false) {
  $(sel).textContent = msg;
  $(sel).classList.toggle('err', err);
}

const toBase64 = f => new Promise((ok, fail) => {
  const r = new FileReader();
  r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1));
  r.onerror = () => fail(r.error);
  r.readAsDataURL(f);
});
const onlyImages = list => [...list].filter(f => f && f.type.startsWith('image/'));

// Fotoğrafları tek tek havuza yazar (büyük klasörlerde bellek şişmesin)
async function addToPool(folder, files, progress) {
  const sum = { saved: 0, skipped: 0, invalid: 0, folder };
  for (const [i, f] of files.entries()) {
    progress(`${folder} · ${i + 1}/${files.length}`);
    const r = await post('api/pool/add', { folder, images: [{ data: await toBase64(f) }] });
    for (const k of ['saved', 'skipped', 'invalid']) sum[k] += r[k];
  }
  return sum;
}
const poolMessage = r => `${r.saved} görsel kaydedildi`
  + (r.skipped ? ` · ${r.skipped} tanesi zaten havuzda` : '')
  + (r.invalid ? ` · ${r.invalid} dosya desteklenmiyor (jpg, png, webp, gif)` : '');

// Seçilen klasör → [[ad, dosyalar; profil ilk]]. characters/<set>/photos/ yapısını da tanır.
function folderSets(list) {
  const sets = new Map(), root = [];
  let rootName = '';
  for (const f of onlyImages(list)) {
    const p = f.webkitRelativePath.split('/');
    rootName = p[0];
    if (p.length === 2) { root.push(f); continue; }
    const s = sets.get(p[1]) || { direct: [], photos: [] };
    sets.set(p[1], s);
    if (p.length === 3) s.direct.push(f);
    else if (p.length === 4 && p[2] === 'photos') s.photos.push(f);
  }
  const order = files => {
    files.sort((a, b) => a.name.localeCompare(b.name));
    const i = files.findIndex(f => f.name.toLowerCase().includes('profile'));
    if (i > 0) files.unshift(...files.splice(i, 1));
    return files;
  };
  const out = [...sets].map(([name, s]) => [name, order(s.photos.length ? s.photos : s.direct)]).filter(([, f]) => f.length);
  if (!out.length && root.length) out.push([rootName, order(root)]);
  return out.sort((a, b) => a[0].localeCompare(b[0]));
}

// --- Ekle: fotoğraf seçimi ---
function renderThumbs() {
  document.querySelectorAll('#thumbs img').forEach(img => URL.revokeObjectURL(img.src));
  $('#thumbs').innerHTML = state.files.map((f, i) =>
    `<div class="thumb"><img src="${URL.createObjectURL(f)}" alt=""><button data-i="${i}" title="Kaldır">✕</button></div>`).join('');
  $('#dropHint').textContent = state.files.length
    ? `${state.files.length} fotoğraf · eklemek için tıkla, sürükle ya da yapıştır`
    : 'Fotoğrafları sürükle, yapıştır (Ctrl+V) ya da tıkla — birden çok seçebilirsin';
  $('#saveBtn').textContent = `Havuza kaydet (${state.files.length})`;
}
function pickFiles(list) {
  const imgs = onlyImages(list);
  if (!imgs.length) return;
  state.files.push(...imgs);
  renderThumbs();
}
function setupDrop(el, input, onFiles) {
  input.onchange = () => { onFiles(input.files); input.value = ''; };
  el.ondragover = e => { e.preventDefault(); el.classList.add('over'); };
  el.ondragleave = () => el.classList.remove('over');
  el.ondrop = e => { e.preventDefault(); el.classList.remove('over'); onFiles(e.dataTransfer.files); };
}
setupDrop($('#drop'), $('#fileInput'), pickFiles);
$('#thumbs').onclick = e => {
  const b = e.target.closest('button[data-i]');
  if (!b) return;
  e.preventDefault();
  state.files.splice(+b.dataset.i, 1);
  renderThumbs();
};
document.addEventListener('paste', e => {
  const files = onlyImages(e.clipboardData.files);
  if (!files.length) return;
  if (!$('#tab-add').hidden) pickFiles(files);
  else if (!$('#tab-repo').hidden && $('#pSource').value === 'manual') addRepoFiles(files);
});

$('#saveBtn').onclick = async () => {
  const folder = $('#folder').value.trim();
  if (!folder) return toast('Önce hedef klasör adını yaz.');
  if (!state.files.length) return toast('Kaydedilecek fotoğraf seçmedin.');
  $('#saveBtn').disabled = true;
  const batch = [...state.files];
  try {
    const r = await addToPool(folder, batch, s => say('#status', s));
    state.files = state.files.filter(f => !batch.includes(f));
    renderThumbs();
    say('#status', poolMessage(r));
    await loadFolderList();
  } catch (e) { say('#status', e.message, true); }
  $('#saveBtn').disabled = false;
};

async function loadFolderList() {
  const folders = await api('api/pool');
  $('#folderList').innerHTML = folders.map(f => `<option value="${esc(f.name)}">`).join('');
  return folders;
}

// --- Zar: fenotip önerisi + Pinterest ---
const pick = arr => arr[Math.floor(Math.random() * arr.length)];
$('#phenoList').innerHTML = PHENOTYPES.map(p => `<option value="${esc(p.q)}">${esc(p.tr)}</option>`).join('');
$('#dice').onclick = () => {
  const p = pick(PHENOTYPES), f = pick(FEATURES), s = pick(STYLES);
  $('#q').value = `${p.q} ${f.q} ${s.q}`;
  $('#diceHint').textContent = `🎲 ${p.tr} · ${f.tr} · ${s.tr}`;
  const d = $('#dice');
  d.classList.remove('roll');
  void d.offsetWidth;
  d.classList.add('roll');
};
$('#searchBtn').onclick = () => {
  const q = $('#q').value.trim();
  if (!q) return toast('Anahtar kelime gir.');
  window.open('https://www.pinterest.com/search/pins/?q=' + encodeURIComponent(q), '_blank', 'noopener,noreferrer');
};
$('#q').onkeydown = e => { if (e.key === 'Enter') $('#searchBtn').click(); };

// --- Havuz ---
const poolUrl = (folder, file) => `pool/${encodeURIComponent(folder)}/${encodeURIComponent(file)}`;

async function loadPool() {
  const folders = await loadFolderList();
  if (!folders.length) {
    $('#folders').innerHTML = '<p class="empty">Havuz boş. Ekle sekmesinden görsel kaydet ya da klasör içe aktar.</p>';
    $('#poolGrid').innerHTML = '';
    return;
  }
  if (!folders.some(f => f.name === state.poolFolder)) state.poolFolder = folders[0].name;
  $('#folders').innerHTML = folders.map(f =>
    `<button class="${f.name === state.poolFolder ? 'active' : ''}" data-folder="${esc(f.name)}">${esc(f.name)} · ${f.files.length}</button>`).join('');
  const cur = folders.find(f => f.name === state.poolFolder);
  $('#poolGrid').innerHTML = cur.files.map(f => `
    <div class="card" data-f="${esc(f)}">
      <img src="${esc(poolUrl(cur.name, f))}" loading="lazy" alt="">
      <button class="act" title="Sil">✕</button>
    </div>`).join('');
}

$('#folders').onclick = e => {
  const b = e.target.closest('button[data-folder]');
  if (b) { state.poolFolder = b.dataset.folder; loadPool(); }
};
$('#poolGrid').onclick = async e => {
  const card = e.target.closest('.card');
  if (!card) return;
  if (!e.target.closest('.act')) return window.open(card.querySelector('img').src, '_blank');
  if (!confirm('Bu görsel havuzdan silinsin mi?')) return;
  try {
    await post('api/delete', { folder: state.poolFolder, file: card.dataset.f });
    await loadPool();
  } catch (err) { toast(err.message); }
};

$('#poolImport').onclick = () => $('#poolDir').click();
$('#poolDir').onchange = async () => {
  const sets = folderSets($('#poolDir').files);
  $('#poolDir').value = '';
  if (!sets.length) return say('#poolStatus', 'Klasörde görsel bulunamadı.', true);
  $('#poolImport').disabled = true;
  const sum = { saved: 0, skipped: 0, invalid: 0 };
  try {
    for (const [name, files] of sets) {
      const r = await addToPool(name, files, s => say('#poolStatus', s));
      for (const k in sum) sum[k] += r[k];
    }
    say('#poolStatus', poolMessage(sum));
  } catch (e) { say('#poolStatus', e.message, true); }
  $('#poolImport').disabled = false;
  loadPool();
};

// --- Repo (private amor-data) ---
const rs = { meta: null, folders: [], items: [] };

// Arka plan işini bitene kadar izler; düzenli yoklama service worker'ı da ayakta tutar
async function waitJob(id, onStatus) {
  for (;;) {
    const r = await fetch('api/job/' + id).then(r => r.json()).catch(() => null);
    if (r) onStatus(r.error || r.status, !!r.error);
    if (r && r.done) return r;
    await new Promise(ok => setTimeout(ok, 800));
  }
}

async function loadRepo() {
  const s = await api('api/repo/status');
  rs.meta = s;
  const c = s.conf;
  $('#rOwner').value = c.owner; $('#rRepo').value = c.repo; $('#rBranch').value = c.branch;
  $('#rToken').placeholder = c.hasToken ? '•••••• kayıtlı (değiştirmek için yaz)' : 'github_pat_…';
  $('#rPass').placeholder = c.hasPassword ? '•••••• kayıtlı' : 'boş bırakılırsa şifresiz';
  const b = $('#repoBadge');
  b.textContent = s.connected ? (s.encrypted ? 'bağlı · şifreli 🔒' : 'bağlı · şifresiz') : 'bağlı değil';
  b.className = 'badge ' + (s.connected ? 'ok' : 'bad');
  const msg = s.warning || s.message || '';
  say('#rStatus', msg, !!msg);
  if (!$('#pGender').options.length) {
    $('#pGender').innerHTML = Object.entries(s.genders).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
    renderPhen();
  }
  renderPeople(s.connected ? s.people : []);
  await loadRepoFolders();
}

async function loadRepoFolders() {
  rs.folders = await loadFolderList();
  const cur = $('#pFolder').value;
  $('#pFolder').innerHTML = rs.folders.map(f => `<option value="${esc(f.name)}">${esc(f.name)} · ${f.files.length}</option>`).join('')
    || '<option value="">(havuz boş)</option>';
  if (rs.folders.some(f => f.name === cur)) $('#pFolder').value = cur;
  if ($('#pSource').value === 'pool') loadFolderItems();
}

function renderPhen() {
  $('#pPhen').innerHTML = Object.entries(rs.meta.phenotype).map(([k, spec]) => spec.multi
    ? `<div class="multi">${esc(spec.label)}: ${Object.entries(spec.values).map(([v, l]) =>
        `<label><input type="checkbox" data-phen="${k}" value="${v}"> ${esc(l)}</label>`).join('')}</div>`
    : `<label>${esc(spec.label)}<select data-phen="${k}"><option value="">—</option>${Object.entries(spec.values).map(([v, l]) =>
        `<option value="${v}">${esc(l)}</option>`).join('')}</select></label>`).join('');
}

function readPhen() {
  const out = {};
  document.querySelectorAll('#pPhen select[data-phen]').forEach(s => { if (s.value) out[s.dataset.phen] = s.value; });
  document.querySelectorAll('#pPhen input[data-phen]:checked').forEach(i => (out[i.dataset.phen] = out[i.dataset.phen] || []).push(i.value));
  return out;
}

function renderPeople(people) {
  $('#peopleCount').textContent = people.length;
  const label = (k, v) => { const s = rs.meta.phenotype[k]; return s ? [].concat(v).map(x => s.values[x] || x).join('/') : v; };
  $('#people').innerHTML = [...people].reverse().map(p => `
    <div class="person" data-id="${esc(p.id)}">
      <img src="api/repo/photo/${encodeURIComponent(p.id)}/${encodeURIComponent(p.photos[0].file)}" loading="lazy" alt="">
      <button class="act" title="Repodan sil">✕</button>
      <div><b>${esc(p.id)}</b> · ${p.photos.length} foto · ${esc(p.added)}<br>
        ${esc(Object.entries(p.phenotype || {}).map(([k, x]) => label(k, x.v)).join(', ') || 'fenotip yok')}</div>
    </div>`).join('') || '<p class="empty">Repoda henüz kişi yok.</p>';
}

$('#people').onclick = async e => {
  const card = e.target.closest('.person');
  if (!card || !e.target.closest('.act')) return;
  if (!confirm(`${card.dataset.id} repodan silinsin mi? (fotoğrafları da silinir)`)) return;
  try { await post('api/repo/delete', { id: card.dataset.id }); toast('Silindi'); await loadRepo(); } catch (err) { toast(err.message); }
};

$('#rSave').onclick = async () => {
  $('#rSave').disabled = true;
  say('#rStatus', 'Bağlanıyor…');
  try {
    const { warning } = await post('api/repo/config', {
      owner: $('#rOwner').value, repo: $('#rRepo').value, branch: $('#rBranch').value,
      token: $('#rToken').value, password: $('#rPass').value,
    });
    $('#rToken').value = ''; $('#rPass').value = '';
    await loadRepo();
    if (warning) say('#rStatus', warning, true);
  } catch (e) { say('#rStatus', e.message, true); }
  $('#rSave').disabled = false;
};
$('#rForget').onclick = async () => {
  if (!confirm('Token ve şifreleme anahtarı bu tarayıcıdan silinsin mi? (repodaki veriler etkilenmez)')) return;
  try { await post('api/repo/forget', {}); await loadRepo(); } catch (e) { toast(e.message); }
};

// Gönderilecek fotoğraflar: havuz klasöründen ya da elle seçilen dosyalar (ilki profil)
function renderItems() {
  $('#pThumbs').innerHTML = rs.items.map((it, i) =>
    `<div class="thumb" data-i="${i}"><img src="${esc(it.src)}" alt=""><button data-x="${i}" title="Çıkar">✕</button></div>`).join('');
  $('#pSend').textContent = `Repoya gönder (${rs.items.length})`;
}
function clearItems() {
  rs.items.forEach(it => it.file && URL.revokeObjectURL(it.src));
  rs.items = [];
}
function loadFolderItems() {
  clearItems();
  const f = rs.folders.find(x => x.name === $('#pFolder').value);
  if (f) rs.items = f.files.map(n => ({ name: n, src: poolUrl(f.name, n) }));
  renderItems();
}
$('#pSource').onchange = () => {
  const pool = $('#pSource').value === 'pool';
  $('#pFolderWrap').hidden = $('#pRemoveWrap').hidden = !pool;
  $('#pDrop').hidden = pool;
  pool ? loadFolderItems() : (clearItems(), renderItems());
};
$('#pFolder').onchange = loadFolderItems;
$('#pThumbs').onclick = e => {
  const x = e.target.closest('button[data-x]');
  const t = e.target.closest('.thumb');
  if (!t) return;
  const [it] = rs.items.splice(+t.dataset.i, 1);
  if (x) { if (it.file) URL.revokeObjectURL(it.src); } else rs.items.unshift(it);
  renderItems();
};
function addRepoFiles(list) {
  rs.items.push(...onlyImages(list).map(f => ({ file: f, src: URL.createObjectURL(f) })));
  renderItems();
}
setupDrop($('#pDrop'), $('#pFileInput'), addRepoFiles);

const encodeImages = files => Promise.all(files.map(async f => ({ data: await toBase64(f) })));

$('#pSend').onclick = async () => {
  if (!rs.items.length) return toast('Gönderilecek fotoğraf yok.');
  if (!rs.meta || !rs.meta.connected) return toast('Önce repoya bağlan.');
  $('#pSend').disabled = true;
  const pool = $('#pSource').value === 'pool';
  try {
    const body = { source: pool ? 'pool' : 'manual', gender: $('#pGender').value, phenotype: readPhen() };
    if (pool) Object.assign(body, { folder: $('#pFolder').value, files: rs.items.map(it => it.name), remove: $('#pRemove').checked });
    else body.images = await encodeImages(rs.items.map(it => it.file));
    const { id } = await post('api/repo/publish', body);
    const r = await waitJob(id, (s, err) => say('#pStatus', s, err));
    if (r.person) {
      if (!pool) { clearItems(); renderItems(); }
      document.querySelectorAll('#pPhen select').forEach(s => (s.value = ''));
      document.querySelectorAll('#pPhen input').forEach(i => (i.checked = false));
      await loadRepo();
    }
  } catch (e) { say('#pStatus', e.message, true); }
  $('#pSend').disabled = false;
};

$('#iRun').onclick = () => {
  if (!rs.meta || !rs.meta.connected) return toast('Önce repoya bağlan.');
  $('#iDir').click();
};
$('#iDir').onchange = async () => {
  const sets = folderSets($('#iDir').files);
  $('#iDir').value = '';
  if (!sets.length) return say('#iStatus', 'Klasörde görsel bulunamadı.', true);
  if (!confirm(`${sets.length} klasör ayrı kişiler olarak repoya gönderilecek. Devam?`)) return;
  $('#iRun').disabled = true;
  let added = 0, skipped = 0;
  const failed = [];
  for (const [i, [name, files]] of sets.entries()) {
    try {
      const { id } = await post('api/repo/publish', { source: 'import', images: await encodeImages(files) });
      const r = await waitJob(id, s => say('#iStatus', `${i + 1}/${sets.length} · ${name} · ${s}`));
      if (r.error) throw new Error(r.error);
      r.person ? added++ : skipped++;
    } catch (e) { failed.push(`${name} (${e.message})`); }
  }
  say('#iStatus', `${added} kişi eklendi · ${skipped} zaten repodaydı` + (failed.length ? ` · hatalı: ${failed.join(', ')}` : ''), !!failed.length);
  $('#iRun').disabled = false;
  loadRepo().catch(e => toast(e.message));
};

// --- Sekmeler ---
document.querySelectorAll('.tab').forEach(t => t.onclick = () => {
  document.querySelectorAll('.tab').forEach(x => x.classList.toggle('active', x === t));
  for (const n of ['add', 'pool', 'repo']) $('#tab-' + n).hidden = t.dataset.tab !== n;
  const load = { pool: loadPool, repo: loadRepo }[t.dataset.tab];
  if (load) load().catch(e => toast(e.message));
});

// --- Başlangıç: api/ istekleri ancak sayfa service worker'ın kontrolündeyken çalışır ---
async function start() {
  renderThumbs();
  if (!('serviceWorker' in navigator)) throw new Error('Bu tarayıcı ya da gizli pencere service worker desteklemiyor.');
  const reg = await navigator.serviceWorker.register('sw.js');
  await navigator.serviceWorker.ready;
  if (!navigator.serviceWorker.controller) {
    // Ctrl+Shift+R sayfayı kontrolsüz açar: worker zaten etkinse normal yenileme düzeltir
    const claimed = await new Promise(ok => {
      navigator.serviceWorker.addEventListener('controllerchange', () => ok(true), { once: true });
      if (navigator.serviceWorker.controller) ok(true);
      setTimeout(() => ok(false), 1500);
    });
    if (!claimed && reg.active) return location.reload();
  }
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
  await loadFolderList();
}
start().catch(e => say('#status', 'Uygulama başlatılamadı: ' + e.message, true));
