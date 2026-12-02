# Kroki3D — 2D Krokiden 3D Ev Modeli

2D kat krokisini yükle → duvarları algıla / çiz → odaları işaretle → 3D maketi fare ve klavyeyle incele.
Her odanın **m²**, çevre, ölçü ve hacim bilgisi otomatik hesaplanır.

Saf HTML + CSS + JavaScript. **Derleme, npm, sunucu gerekmez** — GitHub Pages'e dosyaları yüklemen yeterli.
3D için [Three.js](https://threejs.org) CDN'den yüklenir.

---

## Nasıl çalışır? (kavram)

```
 ┌──────────────┐   ┌─────────────┐   ┌──────────────────┐   ┌──────────────────┐
 │ 2D kroki     │──►│ 1. ÖLÇEK    │──►│ 2. DUVARLAR      │──►│ 3. ODALAR        │
 │ (PNG / JPG)  │   │ px → metre  │   │ otomatik + elle  │   │ çokgen / dikdörtgen│
 └──────────────┘   └─────────────┘   └──────────────────┘   └────────┬─────────┘
                                                                      │
                          ┌───────────────────────────────────────────┘
                          ▼
              ┌───────────────────────────────┐
              │ 3D SAHNE (Three.js, metre)    │
              │ • duvar kutuları (yükseltilir)│
              │ • oda zeminleri (parke/mermer)│
              │ • m² etiketleri               │
              │ • Orbit + WASD + Yürüme modu  │
              └───────────────────────────────┘
```

**Benzetme:** Krokiyi masaya koyup üstüne aydınger kâğıdı serdiğini düşün. Ölçek cetvelinle 1 metrenin kaç piksel olduğunu
buluyorsun, duvarların üstünden kalınca geçiyorsun, odaların sınırını çiziyorsun. Sonra bu aydıngeri "şişiriyoruz":
duvar çizgileri 2,8 m yüksekliğinde kutulara, oda sınırları zemin kaplamalarına dönüşüyor.

- **Ölçek:** Tüm çizimler görselin *piksel* koordinatında saklanır. `metre = piksel × mpp` (meter-per-pixel).
  Ölçeği sonradan değiştirsen çizimler bozulmaz, sadece m² değerleri güncellenir.
- **Otomatik duvar algılama:** Görsel küçük hücrelere bölünür; hücrenin yarısından fazlası "koyu" (veya seçtiğin
  duvar rengine yakın) ise duvar sayılır. Küçük lekeler (yazılar, mobilya çizgileri) *gürültü filtresi* ile elenir,
  kalan hücreler dikdörtgen bloklara birleştirilip 3D'de kutu olarak yükseltilir.
- **Alan:** Oda köşelerinden **Shoelace (ayakkabı bağı) formülü** ile hesaplanır: `A = ½ |Σ (xᵢ·yᵢ₊₁ − xᵢ₊₁·yᵢ)|`.

---

## Otomatik dönüştürme (önerilen)

1. Sağ üstteki **🔑** ile bir kez Anthropic API anahtarını gir ([console.anthropic.com](https://console.anthropic.com/settings/keys)).
   Anahtar yalnızca bu tarayıcıda saklanır ve sadece `api.anthropic.com`'a gönderilir; her dönüştürme senin hesabından ücretlendirilir.
2. **📁 Kroki Yükle** ile krokiyi (render'lı, eşyalı kat planı bile olur) seç. Uygulama otomatik olarak:
   - **Claude** (`claude-opus-5-5`) ile odaları (ad, tip, m², zemin), eşyaları (tip, konum, yön, renk) ve kapı/pencereleri tanır,
   - **ölçeği** krokideki m² etiketlerinden hesaplar,
   - **duvarları** görüntüden algılar (eşyalar ve oda içleri duvar sayılmaz), oda sınırlarını gerçek duvar yüzlerine oturtur,
   - pencereleri (parapet + cam + denizlik), balkon kapılarını, kapı kasalarını ve balkon cam korkuluğunu kurar,
   - ve doğrudan **3D**'ye geçer. **✂ Kesit** (`C`) duvarları 1,2 m'de keserek içeriyi render gibi gösterir.
3. Sonuçta düzeltmek istediğin bir şey varsa 2D'de oda / duvar / eşyayı elle düzenleyebilirsin. Yüklü krokiyi tekrar
   çevirmek için **✨ Otomatik 3D**.

## Kullanım (elle)

1. **Kroki Yükle** ile görseli seç (PNG/JPG). Siyah-beyaz, net çizgili krokiler en iyi sonucu verir.
2. **Ölçek:** Uzunluğunu bildiğin bir duvarın iki ucuna tıkla, gerçek uzunluğu metre olarak yaz.
3. **Duvarlar:** "Otomatik Duvar Algıla"ya bas. Kırmızı alanlar algılanan duvarlardır.
   - Çok fazla şey duvar sanıldıysa **eşiği düşür**, yazılar duvar olduysa **gürültü filtresini artır**.
   - Renkli / render krokilerde (gri duvar, ahşap zemin gibi) yöntemi **"Seçilen renk"** yap ve 🎯 ile bir duvara tıkla.
   - Eksik duvarları **Elle Duvar Çiz** ile tamamla.
4. **Odalar:** Çokgen ya da dikdörtgen araçla odaları çiz, ad ve tip ver (tip, 3D zemin malzemesini belirler).
5. **Eşyalar:** Sol paneldeki listeden eşyayı seç (yatak, koltuk, TV, tezgah, klozet…), planda yerine tıkla.
   Sürükleyerek taşı, `R` ile 90° döndür, ölçülerini panelden değiştir. Sarı kalın kenar eşyanın ön yüzüdür.
   Eşyalar **çizilmiş odaların içinde kalır**: dış (ve iç) duvarlara gelince durur, duvar boyunca kayar; evin
   dışına konamaz. Masa sandalyeleri ve çalışma sandalyesi de bu hesaba dahildir.
6. Üst bardaki **3D İncele** sekmesine geç.

**Balkon korkuluğu:** Tipi *Balkon / Teras* olan odanın dışarıya bakan duvarları 3D'de otomatik olarak
1,10 m'lik **cam korkuluk** (alçak parapet + cam panel + metal küpeşte) olur. Balkonla salon arasındaki duvar normal kalır.

**Tam ekran:** Sol üstteki `☰` (veya `P`) sol paneli açar/kapatır, sol paneldeki her başlık tıklayınca katlanır,
3D'deki kontrol çubuğu `☰` ile gizlenir. **⛶ Tam ekran** (`Shift+F`) tüm panelleri gizler; sağ üstteki küçük
çubuktan 2D/3D arasında geçip `✕ Çık` (veya `Esc`) ile dönersin.

### Krokinde eşya çizimleri varsa (önerilen sıra)

```
Ölçek  →  Odaları çiz  →  Duvar algıla  →  Silgiyle kalan hataları temizle  →  Eşyaları yerleştir
```

- **"Oda içindeki çizgileri yok say"** açıkken (varsayılan), çizdiğin odaların içinde kalıp oda kenarına 12 cm'den
  uzak olan koyu çizgiler (yatak, koltuk, masa çizimleri) duvar sayılmaz. Bu yüzden **önce odaları** çiz.
- Yine de duvar sanılan bir eşya kalırsa **🧽 Duvar Silgisi** (`X`) ile üzerinden dikdörtgen sürükle.
- Krokideki eşyalar 3D'ye kendiliğinden dönüşmez; listeden aynı eşyayı aynı yere koyman gerekir
  (krokiyi altlık olarak kullanıp üstüne yerleştirmek birkaç dakika sürer).

### 3D kontroller

| Fare | Klavye | Yürüme modu (`Y`) |
|---|---|---|
| Sol sürükle: döndür | `W A S D` / oklar: hareket | Fare: etrafa bak |
| Sağ sürükle: kaydır | `Q` `E`: döndür | `W A S D`: yürü |
| Tekerlek: yakınlaş | `R` `F`: yakınlaş / uzaklaş | `Shift`: koş |
| Odaya tıkla: bilgi paneli | `T`: üstten görünüm | `Esc`: çık |

### 2D kısayollar

`P` sol paneli aç/kapat · `Shift+F` tam ekran · `V` seç · `O` çokgen oda · `D` dikdörtgen oda · `W` duvar · `S` ölçek · `X` silgi · `M` eşya · `F` sığdır ·
Seçili eşya: `R` döndür (`Shift+R` ters) · `[` `]` 15° · oklar kaydır (`Shift` ile hızlı) ·
`Enter` odayı bitir · `Backspace` son noktayı sil · `Esc` iptal · `Delete` seçiliyi sil · `Ctrl+Z` geri al · `Ctrl+S` projeyi kaydet ·
`Boşluk`+sürükle veya sağ tık sürükle: kaydır · `Shift`: 90° kilidini tersine çevir

Proje tarayıcıda otomatik saklanır (localStorage). **Projeyi Kaydet** ile `.json` dosyası olarak indirip
**Proje Aç** ile başka bilgisayarda açabilirsin.

---

## GitHub Pages'te yayınlama (5 dakika)

1. GitHub'da **New repository** → isim: `kroki3d` → **Public** → *Create repository*.
2. Açılan sayfada **uploading an existing file** bağlantısına tıkla.
3. `index.html`, `style.css`, `app.js`, `README.md` dosyalarını sürükle-bırak → **Commit changes**.
4. Repo'da **Settings → Pages** → *Source*: **Deploy from a branch** → *Branch*: `main` / `(root)` → **Save**.
5. 1–2 dakika sonra site şu adreste açılır: `https://KULLANICI_ADIN.github.io/kroki3d/`

Terminal tercih edersen:

```bash
git init && git add . && git commit -m "Kroki3D ilk sürüm"
git branch -M main
git remote add origin https://github.com/KULLANICI_ADIN/kroki3d.git
git push -u origin main
# sonra Settings → Pages'ten main / (root) seç
```

### Bilgisayarında denemek

ES modülleri `file://` ile açılınca çalışmaz; küçük bir yerel sunucu başlat:

```bash
cd kroki3d
python3 -m http.server 8000
# tarayıcıda: http://localhost:8000
```

---

## Dosya yapısı

```
kroki3d/
├── index.html   # arayüz iskeleti + Three.js importmap
├── style.css    # koyu tema arayüz
├── app.js       # tüm mantık (bölümler numaralı: 2D editör, algılama, 3D sahne, yürüme…)
└── README.md
```

## Bilinen sınırlar / sonraki adımlar

- Otomatik algılama "çizgi okuma" yapar; fotoğrafı çekilmiş, eğik veya çok renkli krokilerde elle düzeltme gerekir.
- Kapı ve pencereler ayrı nesne değil (duvardaki boşluk olarak algılanır).
- Krokideki eşya çizimleri otomatik tanınmaz; eşyalar listeden elle yerleştirilir.
- Fikirler: kapı/pencere aracı, gerçekçi mobilya modelleri (GLTF), krokideki eşyaları ML ile otomatik tanıma, çoklu kat, ölçü çizgileri,
  ML ile oda segmentasyonu (ör. bir ONNX modelini tarayıcıda `onnxruntime-web` ile çalıştırmak), PDF rapor çıktısı.
