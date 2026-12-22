/*
 * Amor Searcher (web) - service worker içinde çalışan "sunucu" (server.py + repo.py karşılığı)
 * Havuz ve ayarlar bu tarayıcının IndexedDB'sinde durur. Kişiler private GitHub reposuna yazılır;
 * repo biçimi ve şifreleme yerel sürümle aynıdır (PBKDF2-SHA256 → AES-256-GCM, 12 bayt IV + veri + etiket).
 * Parola saklanmaz; ondan türetilen, dışarı aktarılamayan anahtar saklanır.
 */
const GH_API = 'https://api.github.com';
const CHECK_TEXT = 'amor-check';
const KDF_ITER = 250000;
const MAX_SIDE = 1080, WEBP_Q = 0.82;

// repo.py'deki PHENOTYPE ile aynı tutulmalı. multi: birden çok değer seçilebilir.
const PHENOTYPE = {
  hair_color: { label: 'Saç rengi', values: { blonde: 'Sarı', light_brown: 'Açık kahve', brown: 'Kahverengi', dark: 'Koyu', black: 'Siyah', red: 'Kızıl', dyed: 'Boyalı' } },
  hair_length: { label: 'Saç boyu', values: { short: 'Kısa', shoulder: 'Omuz', long: 'Uzun' } },
  hair_type: { label: 'Saç tipi', values: { straight: 'Düz', wavy: 'Dalgalı', curly: 'Kıvırcık' } },
  eye_color: { label: 'Göz rengi', values: { blue: 'Mavi', green: 'Yeşil', hazel: 'Ela', brown: 'Kahverengi', dark: 'Koyu' } },
  skin_tone: { label: 'Ten', values: { fair: 'Çok açık', light: 'Açık', medium: 'Buğday', tan: 'Bronz', dark: 'Koyu' } },
  build: { label: 'Vücut', values: { slim: 'İnce', average: 'Orta', athletic: 'Atletik', curvy: 'Dolgun' } },
  height_feel: { label: 'Boy', values: { petite: 'Minyon', average: 'Orta', tall: 'Uzun' } },
  age_look: { label: 'Yaş görünümü', values: { '18-20': '18-20', '20-25': '20-25', '25-30': '25-30', '30-35': '30-35', '35+': '35+' } },
  style: { label: 'Stil', multi: true, values: { casual: 'Günlük', sporty: 'Sportif', elegant: 'Şık', minimal: 'Minimal', alternative: 'Alternatif', boho: 'Boho', street: 'Sokak' } },
};
const GENDERS = { f: 'Kadın', m: 'Erkek' };

class RepoError extends Error {
  constructor(msg, code) { super(msg); this.code = code; }
}
class Conflict extends Error {}

// --- Yardımcılar ---
const utf8 = s => new TextEncoder().encode(s);
const text = b => new TextDecoder().decode(b);
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const sha256 = async b => hex(await crypto.subtle.digest('SHA-256', b));
const random = n => crypto.getRandomValues(new Uint8Array(n));
const fromB64 = s => Uint8Array.from(atob(s.replace(/\s/g, '')), c => c.charCodeAt(0));
function toB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
const safeName = s => String(s || '').replace(/[\\/:*?"<>|\x00-\x1f]+/g, '').trim().replace(/^\.+|\.+$/g, '').slice(0, 60);
const encPath = p => p.split('/').map(encodeURIComponent).join('/');

function sniff(b) {
  const s = String.fromCharCode(...b.subarray(0, 12));
  if (s.startsWith('RIFF') && s.slice(8) === 'WEBP') return 'webp';
  if (s.startsWith('\xff\xd8\xff')) return 'jpg';
  if (s.startsWith('\x89PNG\r\n\x1a\n')) return 'png';
  if (s.startsWith('GIF8')) return 'gif';
  return null;
}
const mime = kind => 'image/' + (kind === 'jpg' ? 'jpeg' : kind);

// --- IndexedDB: pool {folder, file, type, data, added} + kv (ayarlar) ---
let dbPromise = null;
function db() {
  dbPromise = dbPromise || new Promise((ok, fail) => {
    const r = indexedDB.open('amor-searcher-web', 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('pool', { keyPath: ['folder', 'file'] });
      r.result.createObjectStore('kv');
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => { dbPromise = null; fail(r.error); };
  });
  return dbPromise;
}
async function store(name, mode, fn) {
  const tx = (await db()).transaction(name, mode);
  return new Promise((ok, fail) => {
    const req = fn(tx.objectStore(name));
    tx.oncomplete = () => ok(req && req.result);
    tx.onerror = tx.onabort = () => fail(tx.error && tx.error.name === 'QuotaExceededError'
      ? new Error('Tarayıcının depolama alanı doldu') : tx.error);
  });
}

// --- Havuz ---
async function poolList() {
  const folders = new Map();
  const rows = [];
  await store('pool', 'readonly', s => {
    s.openCursor().onsuccess = e => {
      const c = e.target.result;
      if (!c) return;
      rows.push({ folder: c.value.folder, file: c.value.file, added: c.value.added });
      c.continue();
    };
  });
  rows.sort((a, b) => b.added - a.added);
  for (const r of rows) folders.set(r.folder, [...(folders.get(r.folder) || []), r.file]);
  return [...folders].map(([name, files]) => ({ name, files })).sort((a, b) => a.name.localeCompare(b.name, 'tr'));
}

async function poolAdd({ folder, images }) {
  folder = safeName(folder);
  if (!folder) throw new Error('Klasör adı gerekli.');
  const known = new Set((await store('pool', 'readonly', s => s.getAllKeys())).map(k => k[1]));
  let saved = 0, skipped = 0, invalid = 0;
  for (const im of images || []) {
    const data = fromB64(im.data);
    const kind = sniff(data);
    if (!kind) { invalid++; continue; }
    const file = `${(await sha256(data)).slice(0, 32)}.${kind}`;
    if (known.has(file)) { skipped++; continue; }
    known.add(file);
    await store('pool', 'readwrite', s => s.put({ folder, file, type: mime(kind), data: data.buffer, added: Date.now() }));
    saved++;
  }
  return { saved, skipped, invalid, folder };
}

const poolGet = (folder, file) => store('pool', 'readonly', s => s.get([folder, file]));
const poolDelete = (folder, file) => store('pool', 'readwrite', s => s.delete([folder, file]));

// --- Görsel ---
/** {sha, data, kind} — en uzun kenar 1080 olacak şekilde webp'ye küçültür. Okunamayan görsel için null. */
async function prepare(bytes) {
  const sha = await sha256(bytes);
  try {
    const bmp = await createImageBitmap(new Blob([bytes]));
    const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
    const c = new OffscreenCanvas(Math.max(1, Math.round(bmp.width * k)), Math.max(1, Math.round(bmp.height * k)));
    const ctx = c.getContext('2d', { alpha: false });
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close();
    let blob = await c.convertToBlob({ type: 'image/webp', quality: WEBP_Q });
    // Safari webp üretemez ve sessizce png döner
    if (blob.type !== 'image/webp') blob = await c.convertToBlob({ type: 'image/jpeg', quality: WEBP_Q });
    const data = new Uint8Array(await blob.arrayBuffer());
    return { sha, data, kind: sniff(data) };
  } catch {
    return null;
  }
}

function cleanPhenotype(p) {
  const out = {};
  for (const [k, spec] of Object.entries(PHENOTYPE)) {
    const v = (p || {})[k];
    if (spec.multi) {
      const vs = [].concat(v || []).filter(x => Object.hasOwn(spec.values, x));
      if (vs.length) out[k] = { v: vs, by: 'manual' };
    } else if (typeof v === 'string' && Object.hasOwn(spec.values, v)) out[k] = { v, by: 'manual' };
  }
  return out;
}

// --- Ayarlar ---
const loadConf = async () => (await store('kv', 'readonly', s => s.get('conf'))) || {};
const saveConf = c => store('kv', 'readwrite', s => s.put(c, 'conf'));
const publicConf = c => ({
  owner: c.owner || '', repo: c.repo || '', branch: c.branch || 'main', hasToken: !!c.token, hasPassword: !!c.key,
});

async function deriveKey(password, salt, iterations) {
  const base = await crypto.subtle.importKey('raw', utf8(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

// --- Repo ---
class Repo {
  constructor(conf) {
    const missing = ['owner', 'repo', 'token'].filter(k => !conf[k]);
    if (missing.length) throw new RepoError('Repo ayarları eksik: ' + missing.join(', '));
    this.c = conf;
    this.base = `${GH_API}/repos/${encodeURIComponent(conf.owner)}/${encodeURIComponent(conf.repo)}`;
    this.branch = conf.branch || 'main';
    this.key = null;
    this.encrypted = false;
  }

  async open(method, path, body, accept = 'application/vnd.github+json') {
    let r;
    try {
      r = await fetch(this.base + path, {
        method,
        cache: 'no-store',
        headers: {
          Authorization: 'Bearer ' + this.c.token,
          Accept: accept,
          'X-GitHub-Api-Version': '2022-11-28',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new RepoError('GitHub\'a ulaşılamadı (internet bağlantısını kontrol et)');
    }
    if (r.ok) return r;
    const detail = await r.json().then(j => j.message, () => '');
    const hint = {
      401: 'token geçersiz ya da süresi dolmuş',
      403: /rate limit/i.test(detail) ? 'istek sınırı doldu, biraz sonra tekrar dene' : 'token izni yetersiz (Contents: Read and write)',
      404: 'kullanıcı, repo, branch ya da dosya bulunamadı',
      409: 'repo boş; GitHub\'da README ile başlat',
    }[r.status] || detail;
    throw new RepoError(`GitHub ${r.status}: ${hint}`, r.status);
  }

  api(method, path, body) { return this.open(method, path, body).then(r => r.json()); }

  /** Dosyanın baytları; yoksa null. */
  async raw(path, ref = this.branch) {
    try {
      const r = await this.open('GET', `/contents/${encPath(path)}?ref=${encodeURIComponent(ref)}`, null, 'application/vnd.github.raw+json');
      return new Uint8Array(await r.arrayBuffer());
    } catch (e) {
      if (e.code === 404) return null;
      throw e;
    }
  }

  // Şifreleme
  async enc(data) {
    if (!this.key) return data;
    const iv = random(12);
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, this.key, data));
    const out = new Uint8Array(12 + ct.length);
    out.set(iv);
    out.set(ct, 12);
    return out;
  }
  async dec(data) {
    if (!this.key) return data;
    try {
      return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: data.subarray(0, 12) }, this.key, data.subarray(12)));
    } catch {
      throw new RepoError('Şifre çözülemedi (parola yanlış ya da dosya bozuk)');
    }
  }

  get indexPath() { return this.key ? 'index.bin' : 'index.json'; }
  personPath(pid) { return `people/${pid}/person.${this.key ? 'bin' : 'json'}`; }

  /** password verilirse anahtar ondan türetilir, verilmezse kayıtlı anahtar kullanılır. */
  async connect(password) {
    await this.head();
    const meta = await this.raw('crypto.json');
    this.encrypted = !!meta;
    if (!meta) return this;
    const m = JSON.parse(text(meta));
    let key = password ? await deriveKey(password, fromB64(m.salt), +m.iter) : null;
    if (!key && this.c.key && this.c.keySalt === m.salt) key = this.c.key;
    if (!key) throw new RepoError('Repo şifreli; parola gir');
    this.key = key;
    const check = await this.raw('check.bin');
    const ok = check && await this.dec(check).then(b => text(b) === CHECK_TEXT, () => false);
    if (!ok) {
      this.key = null;
      throw new RepoError('Parola yanlış');
    }
    this.salt = m.salt;
    return this;
  }

  /** Boş repoda şifrelemeyi başlatır (crypto.json + check.bin). */
  async initEncryption(password) {
    const head = await this.head();
    if ((await this.loadIndex(head.commit)).people.length) {
      throw new RepoError('Repoda şifresiz kişiler var; şifreleme sadece boş repoda başlatılabilir');
    }
    const salt = random(16);
    const meta = { v: 1, kdf: 'PBKDF2-SHA256', iter: KDF_ITER, salt: toB64(salt), cipher: 'AES-256-GCM' };
    const key = await deriveKey(password, salt, KDF_ITER);
    this.key = key;
    try {
      await this.commit({ 'crypto.json': utf8(JSON.stringify(meta, null, 2)), 'check.bin': await this.enc(utf8(CHECK_TEXT)) }, head, 'Şifrelemeyi başlat');
    } catch (e) {
      this.key = null;
      throw e instanceof Conflict ? new RepoError('Repo aynı anda güncellendi; tekrar dene') : e;
    }
    this.encrypted = true;
    this.salt = meta.salt;
  }

  // Git
  async head() {
    const sha = (await this.api('GET', `/git/ref/heads/${encPath(this.branch)}`)).object.sha;
    return { commit: sha, tree: (await this.api('GET', `/git/commits/${sha}`)).tree.sha };
  }

  /** files: {yol: bayt | null(sil)} — tek commit. Branch arada ilerlediyse Conflict. */
  async commit(files, head, message) {
    const tree = [];
    for (const [path, data] of Object.entries(files)) {
      const sha = data === null ? null
        : (await this.api('POST', '/git/blobs', { content: toB64(data), encoding: 'base64' })).sha;
      tree.push({ path, mode: '100644', type: 'blob', sha });
    }
    const t = await this.api('POST', '/git/trees', { base_tree: head.tree, tree });
    const c = await this.api('POST', '/git/commits', { message, tree: t.sha, parents: [head.commit] });
    try {
      await this.api('PATCH', `/git/refs/heads/${encPath(this.branch)}`, { sha: c.sha, force: false });
    } catch (e) {
      if (e.code === 409 || e.code === 422) throw new Conflict();
      throw e;
    }
  }

  async withRetry(fn, tries = 4) {
    for (let i = 0; i < tries; i++) {
      try {
        return await fn();
      } catch (e) {
        if (!(e instanceof Conflict)) throw e;
        await new Promise(ok => setTimeout(ok, 1000 * (1 + i)));
      }
    }
    throw new RepoError('Repo aynı anda başka bir yerden güncelleniyor; tekrar dene');
  }

  // Veri
  async loadIndex(ref) {
    const data = await this.raw(this.indexPath, ref);
    return data ? JSON.parse(text(await this.dec(data))) : { v: 1, people: [] };
  }
  dumpIndex(index) {
    index.updated = new Date().toISOString().slice(0, 19);
    return this.enc(utf8(JSON.stringify(index)));
  }

  async photo(pid, file) {
    if ((pid + file).includes('/') || (pid + file).includes('..')) throw new RepoError('Geçersiz yol');
    const data = await this.raw(`people/${pid}/${file}`);
    if (!data) throw new RepoError('Fotoğraf bulunamadı', 404);
    return this.dec(data);
  }

  /** images: ham bayt listesi (ilki profil). Döner: kişi kaydı; tüm fotoğraflar zaten repodaysa null. */
  async publish(images, phenotype, gender, mode, progress) {
    progress('Fotoğraflar hazırlanıyor…');
    const prepared = new Map();
    for (const b of images) {
      const p = await prepare(b);
      if (p && !prepared.has(p.sha)) prepared.set(p.sha, p);
    }
    if (!prepared.size) throw new RepoError('Okunabilen fotoğraf yok');

    return this.withRetry(async () => {
      progress('Repo okunuyor…');
      const head = await this.head();
      const index = await this.loadIndex(head.commit);
      const known = new Set(index.people.flatMap(p => p.photos.map(ph => ph.sha256)));
      const fresh = [...prepared.values()].filter(p => !known.has(p.sha));
      if (!fresh.length) return null;
      const ids = new Set(index.people.map(p => p.id));
      let pid;
      do pid = 'p_' + hex(random(3)); while (ids.has(pid));
      const files = {}, photos = [];
      for (const [i, p] of fresh.entries()) {
        const name = `${String(i + 1).padStart(2, '0')}.${this.key ? 'bin' : p.kind}`;
        files[`people/${pid}/${name}`] = await this.enc(p.data);
        photos.push({ file: name, type: p.kind, sha256: p.sha });
      }
      const person = {
        id: pid, added: new Date().toISOString().slice(0, 10), source: { tool: 'amor-searcher', mode },
        gender: Object.hasOwn(GENDERS, gender) ? gender : 'f', photos, phenotype: cleanPhenotype(phenotype), fixed: null,
      };
      files[this.personPath(pid)] = await this.enc(utf8(JSON.stringify(person, null, 2)));
      index.people.push(person);
      files[this.indexPath] = await this.dumpIndex(index);
      progress(`${photos.length} fotoğraf gönderiliyor…`);
      await this.commit(files, head, `Kişi ekle ${pid}`);
      return person;
    });
  }

  delete(pid) {
    return this.withRetry(async () => {
      const head = await this.head();
      const index = await this.loadIndex(head.commit);
      const person = index.people.find(p => p.id === pid);
      if (!person) throw new RepoError('Kişi bulunamadı', 404);
      const files = Object.fromEntries(person.photos.map(ph => [`people/${pid}/${ph.file}`, null]));
      files[this.personPath(pid)] = null;
      index.people = index.people.filter(p => p.id !== pid);
      files[this.indexPath] = await this.dumpIndex(index);
      await this.commit(files, head, `Kişi sil ${pid}`);
    });
  }
}

// Bağlı repo; ayarlar değişene ya da worker kapanana kadar aynı nesne
let cached = null;
function openRepo() {
  if (!cached) {
    const p = loadConf().then(c => new Repo(c).connect());
    p.catch(() => { if (cached === p) cached = null; });
    cached = p;
  }
  return cached;
}

async function configRepo(data) {
  const old = await loadConf();
  const c = { ...old };
  for (const k of ['owner', 'repo', 'branch']) if (k in data) c[k] = String(data[k]).trim();
  c.branch = c.branch || 'main';
  // boş gelen token/parola eskisini korur
  if (data.token) c.token = data.token.trim();
  if (c.owner !== old.owner || c.repo !== old.repo) { delete c.key; delete c.keySalt; }
  await saveConf(c);
  cached = null;
  if (!data.password) return repoStatus();
  try {
    const r = await new Repo(c).connect(data.password);
    if (!r.encrypted) await r.initEncryption(data.password);
    await saveConf({ ...c, key: r.key, keySalt: r.salt });
  } catch (e) {
    return repoStatus(e.message);
  }
  return repoStatus();
}

async function forgetRepo() {
  cached = null;
  await store('kv', 'readwrite', s => s.delete('conf'));
  return { ok: true };
}

async function repoStatus(warning = null) {
  const out = { conf: publicConf(await loadConf()), phenotype: PHENOTYPE, genders: GENDERS, warning };
  try {
    const r = await openRepo();
    Object.assign(out, { connected: true, encrypted: r.encrypted, people: (await r.loadIndex()).people });
  } catch (e) {
    Object.assign(out, { connected: false, message: e.message });
  }
  return out;
}

// --- Arka plan işleri ---
const jobs = new Map();

function startJob(fn, keepAlive) {
  const job = { id: hex(random(6)), status: 'Başlıyor…', done: false };
  jobs.set(job.id, job);
  keepAlive(fn(s => (job.status = s)).then(
    r => Object.assign(job, r, { done: true }),
    e => Object.assign(job, { done: true, error: e.message })
  ));
  return { id: job.id };
}

const publishJob = data => async progress => {
  const r = await openRepo();
  const pool = data.source === 'pool';
  let images;
  if (pool) {
    const rows = await Promise.all((data.files || []).map(f => poolGet(data.folder, f)));
    images = rows.filter(Boolean).map(x => new Uint8Array(x.data));
  } else images = (data.images || []).map(im => fromB64(im.data));
  if (!images.length) throw new RepoError('Gönderilecek fotoğraf yok');
  const mode = pool ? 'pool' : data.source === 'import' ? 'import' : 'manual';
  const person = await r.publish(images, data.phenotype, data.gender, mode, progress);
  if (!person) return { status: 'Bu fotoğrafların hepsi zaten repoda' };
  if (pool && data.remove) for (const f of data.files) await poolDelete(data.folder, f);
  return { status: `${person.id} gönderildi · ${person.photos.length} fotoğraf`, person };
};

// --- Yönlendirme ---
const json = (obj, status = 200) => new Response(JSON.stringify(obj), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
});
const image = (data, type) => new Response(data, {
  headers: { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
});

async function handleApi(req, path, keepAlive) {
  try {
    const parts = path.split('/').map(decodeURIComponent);
    if (req.method === 'GET') {
      if (parts[0] === 'pool') {
        const row = await poolGet(parts[1], parts[2] || '');
        return row ? image(row.data, row.type) : json({ error: 'Görsel bulunamadı' }, 404);
      }
      if (path === 'api/pool') return json(await poolList());
      if (path === 'api/repo/status') return json(await repoStatus());
      if (path.startsWith('api/repo/photo/')) {
        const data = await (await openRepo()).photo(parts[3], parts.slice(4).join('/'));
        return image(data, mime(sniff(data) || 'jpg'));
      }
      if (path.startsWith('api/job/')) {
        const job = jobs.get(parts[2]);
        return job ? json(job) : json({ error: 'İş yarıda kesildi; repoyu kontrol edip tekrar dene', done: true }, 404);
      }
    }
    if (req.method === 'POST') {
      const data = await req.json();
      if (path === 'api/pool/add') return json(await poolAdd(data));
      if (path === 'api/delete') { await poolDelete(data.folder, data.file); return json({ ok: true }); }
      if (path === 'api/repo/config') return json(await configRepo(data));
      if (path === 'api/repo/forget') return json(await forgetRepo());
      if (path === 'api/repo/publish') return json(startJob(publishJob(data), keepAlive));
      if (path === 'api/repo/delete') { await (await openRepo()).delete(String(data.id)); return json({ ok: true }); }
    }
    return json({ error: 'Bilinmeyen istek' }, 404);
  } catch (e) {
    return json({ error: e.message || String(e) }, e.code >= 400 ? e.code : 400);
  }
}
