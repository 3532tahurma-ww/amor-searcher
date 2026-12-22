/*
 * Amor Searcher - zar önerileri
 * tr: arayüzde görünen ad, q: Pinterest'te aranacak İngilizce ifade.
 * Zar: rastgele görünüm + özellik + stil birleştirir.
 */
const PHENOTYPES = [
  { tr: 'Akdeniz esmeri', q: 'mediterranean brunette woman' },
  { tr: 'Türk esmer', q: 'turkish brunette woman' },
  { tr: 'Balkan esmer', q: 'balkan brunette woman' },
  { tr: 'İtalyan', q: 'italian woman' },
  { tr: 'İspanyol', q: 'spanish woman' },
  { tr: 'Yunan', q: 'greek woman' },
  { tr: 'Fransız doğal', q: 'french girl natural' },
  { tr: 'İskandinav sarışın', q: 'scandinavian blonde woman' },
  { tr: 'İskandinav kumral', q: 'nordic light brown hair woman' },
  { tr: 'Slav sarışın', q: 'slavic blonde woman' },
  { tr: 'Doğu Avrupa esmer', q: 'eastern european brunette woman' },
  { tr: 'İrlandalı kızıl', q: 'irish redhead woman' },
  { tr: 'İngiliz açık ten', q: 'english rose pale woman' },
  { tr: 'Kafkas (Gürcü/Ermeni)', q: 'georgian armenian woman' },
  { tr: 'İranlı', q: 'persian woman' },
  { tr: 'Arap', q: 'arab woman' },
  { tr: 'Levanten', q: 'lebanese woman' },
  { tr: 'Orta Asyalı', q: 'central asian woman' },
  { tr: 'Güney Asyalı', q: 'south asian woman' },
  { tr: 'Doğu Asyalı', q: 'east asian woman' },
  { tr: 'Koreli', q: 'korean woman' },
  { tr: 'Japon', q: 'japanese woman' },
  { tr: 'Çinli', q: 'chinese woman' },
  { tr: 'Güneydoğu Asyalı', q: 'southeast asian woman' },
  { tr: 'Filipinli', q: 'filipina woman' },
  { tr: 'Latina', q: 'latina woman' },
  { tr: 'Brezilyalı', q: 'brazilian woman' },
  { tr: 'Afro-Latina', q: 'afro latina woman' },
  { tr: 'Siyahi', q: 'black woman' },
  { tr: 'Doğu Afrikalı', q: 'east african woman' },
  { tr: 'Batı Afrikalı', q: 'west african woman' },
  { tr: 'Polinezyalı', q: 'polynesian woman' },
  { tr: 'Karışık köken', q: 'mixed race woman' },
];

const FEATURES = [
  { tr: 'yeşil göz', q: 'green eyes' },
  { tr: 'mavi göz', q: 'blue eyes' },
  { tr: 'ela göz', q: 'hazel eyes' },
  { tr: 'koyu göz', q: 'dark eyes' },
  { tr: 'çil', q: 'freckles' },
  { tr: 'kıvırcık saç', q: 'curly hair' },
  { tr: 'dalgalı saç', q: 'wavy hair' },
  { tr: 'düz saç', q: 'straight hair' },
  { tr: 'kahkül', q: 'bangs' },
  { tr: 'uzun saç', q: 'long hair' },
  { tr: 'kısa saç', q: 'short hair' },
  { tr: 'bronz ten', q: 'tan skin' },
  { tr: 'gülümseyen', q: 'smiling' },
];

const STYLES = [
  { tr: 'estetik', q: 'aesthetic' },
  { tr: 'ayna selfie', q: 'mirror selfie' },
  { tr: 'portre', q: 'portrait' },
  { tr: 'doğal makyaj', q: 'natural makeup' },
  { tr: 'günlük foto', q: 'casual photo' },
  { tr: 'instagram', q: 'instagram photo' },
];
