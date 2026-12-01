/* ══════════════════════════════════════════════════════════════════
   果果 GUIDE · Cloudflare Worker
   反向代理 GitHub Pages → www.guoguo.tw/guide/
   ＋ .html 容錯（有無 .html 都能開）
   ＋ 導外版共用 chrome 注入（頂部回賣場麵包屑 / 頁尾 / 浮動鈕）
   ＋ GA4 流量分析注入（導外版；與賣場同一資源，含回賣場/LINE/電話等點擊事件）

   ▸ 部署：Cloudflare 後台 → Workers & Pages → 貼上此檔 → Deploy
   ▸ Route：*guoguo.tw/guide/*  和  guoguo.tw/guide/*
   ▸ 改「chrome」＝改這一支＝全站導外版一起變（免 rebuild）
   ▸ 無導外版走中性網域、不經這支 Worker，天生沒有導外資訊
   ══════════════════════════════════════════════════════════════════ */

const ORIGIN = 'https://neilhuang01428.github.io/guoguo-customer-service'

/* ── GA4 流量分析（只注入導外版；與賣場同一個資源 → 可追「看教學→回賣場→下單」導購全貌）
   含事件：shop_click / related_click / line_click / call_click / mail_click / map_click
   related_click 的 slot 是 related-1／2／3（版位順序）＋ source=manual｜auto，
   用來回答「手動設定的那些，點擊率有沒有真的比自動遞補高」。
   site_platform:'guide' 掛在 config 上 → 每個事件都帶平台標籤
   （庫存網站＝stock_com、官網 Duda＝(not set)；GA4 需註冊成「事件範圍」自訂維度才看得到）。 ── */
const GA4_ID = 'G-8R0EYJ91SJ'
const ANALYTICS = `<script async src="https://www.googletagmanager.com/gtag/js?id=${GA4_ID}"></script>
<script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}gtag('js',new Date());gtag('config','${GA4_ID}',{site_platform:'guide'});
document.addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('a');if(!a)return;var h=a.getAttribute('href')||'';var slot=a.getAttribute('data-slot')||'other';if(a.classList.contains('gg-back')||a.classList.contains('gg-shop'))gtag('event','shop_click',{link_url:h,slot:slot});else if(a.classList.contains('gg-rr-card'))gtag('event','related_click',{link_url:h,slot:slot,source:a.getAttribute('data-source')||''});else if(a.classList.contains('gg-guidehome'))gtag('event','guide_home_click',{link_url:h});else if(h.indexOf('lin.ee')>-1)gtag('event','line_click',{link_url:h});else if(h.indexOf('tel:')===0)gtag('event','call_click',{link_url:h});else if(h.indexOf('mailto:')===0)gtag('event','mail_click',{link_url:h});else if(h.indexOf('maps.')>-1)gtag('event','map_click',{link_url:h})},true);</script>`

/* ── 官方聯絡資料（只出現在導外版）────────────────────────────── */
const C = {
  line:  'https://lin.ee/TOSchgh',
  lineId:'@guoguo.tw',
  tel:   '0906-536-833',
  email: 'superior.ipad.tw@gmail.com',
  map:   'https://maps.app.goo.gl/kWKVVK7V8JtQ4vHa9',
  addr:  '11685 臺北市文山區景興路23巷6弄11號4樓',
  shop:  'https://www.guoguo.tw/shop',
  fb:    'https://www.facebook.com/profile.php?id=100070652028382',
  stock: 'https://www.guoguostock.com/',
  hours: '平日 11:00–18:00',
}

addEventListener('fetch', event => event.respondWith(handle(event.request)))

async function handle(request) {
  const url = new URL(request.url)
  const p = url.pathname

  if (p !== '/guide' && !p.startsWith('/guide/')) return fetch(request)      // 放行官網
  if (p === '/guide') return Response.redirect(url.origin + '/guide/', 301)   // 補斜線

  let sub = p.slice(6)                          // 去掉 '/guide'
  if (sub === '' || sub === '/') sub = '/index.html'

  // 舊網址 301（改版後文章搬進 articles/，兩種舊網址都導到 /guide/articles/<slug>/）：
  //   ① 舊 .html：/guide/<slug>/<檔>.html（兩層、結尾 .html、非 index.html；檔案已隨改版移走）
  //   ② T7 舊 flat：/guide/<slug>/（單層、結尾 /、且 <slug> 是已知文章）
  //   一律用 articles.some(slug 命中) 把關 → 天生排除 /guide/（首頁）、/tag/、/articles/（新網址本身，防迴圈）、/assets、/pagefind。
  const oldHtml = sub.match(/^\/([^/]+)\/([^/]+)\.html$/)   // 兩層、結尾 .html
  const flatOld = sub.match(/^\/([^/]+)\/$/)                // 單層、結尾 /（含 index.html 那種另有 .html 副檔名，不會命中）
  if ((oldHtml && oldHtml[2] !== 'index') || flatOld) {
    const targetSlug = oldHtml ? oldHtml[1] : flatOld[1]
    const { articles } = await getShopData()
    if (articles && articles.some(a => a && a.slug === targetSlug)) {
      return Response.redirect(url.origin + '/guide/articles/' + targetSlug + '/', 301)
    }
  }

  const res = await fetchWithFallback(sub)
  const ct = res.headers.get('content-type') || ''
  if (!ct.includes('text/html')) return res                                   // 非 HTML 原樣回

  const isHome = /(^|\/)index\.html$/.test(sub)                                 // 教學總覽首頁
  const isTag  = sub.startsWith('/tag/')                                        // 靜態標籤頁 /guide/tag/<slug>/
  // 文章網址現為 /guide/articles/<slug>/ → sub=/articles/<slug>/：第一段是 'articles' 就取第二段當 slug；
  // 否則取第一段（相容其他情形）。slug 用來對應 guide-map.json／articles.json。
  const _segs = sub.split('/').filter(Boolean)
  const slug = (_segs[0] === 'articles' ? _segs[1] : _segs[0]) || ''
  const promo = (isHome || isTag) ? '' : await buildPromo(slug)         // 文末導購卡（無對應則空字串）
  // 同一份商品的另外兩個版位：桌機側欄（≥1400px）與手機吸底列（≤860px）。
  // 兩者都 append 進 body：.gg-rail 會成為 body flex 的第三欄（排在 main 右邊），
  // .gg-mbar 是 fixed 不佔位。中間寬度（861–1399）兩者都不出現，只剩文末卡。
  const rail = (isHome || isTag) ? '' : await buildRail(slug)
  const mbar = (isHome || isTag) ? '' : await buildMobileBar(slug)
  // 首頁的 OG/canonical 已由 build-homepage.py 寫進 index.html；文章頁在這裡注入（無對應 slug 則空）；
  // 標籤頁只補 canonical（指向導外正式網址），不做文章 OG/breadcrumb。
  const headMeta = isTag ? buildTagHead(sub) : (isHome ? '' : await buildArticleHead(slug))
  // 標籤頁的膠囊麵包屑（末段＝主題名；查不到名字就退回自帶那條，不硬塞空白）
  const tagTopbar = isTag ? await (async () => {
    const name = await tagNameFromSub(sub)
    return name ? topbarTag(name) : ''
  })() : ''
  const tags = (isHome || isTag) ? '' : await buildTags(slug) // 文章頁尾「相關主題」標籤（連到標籤頁，逛得比較廣）
  const rr = (isHome || isTag) ? '' : await buildRelated(slug) // 文章頁尾「延伸閱讀」三張圖卡（連到指定的其他文章）
  const faq = (isHome || isTag) ? '' : await buildFaq(slug)   // 文章頁尾「常見問題」（可見內容；schema 由 buildArticleHead 出）
  // seoTitle：有設才改寫 <title>，讓 articles.json 成為標題的單一真實來源
  //（＝與 JSON-LD headline 同一個字串，不會各寫各的）。沒設就完全不動 HTML 原本的 <title>。
  const _art = (isHome || isTag) ? null : await articleBySlug(slug)
  const newTitle = (_art && _art.seoTitle) ? _art.seoTitle : ''
  const rw = new HTMLRewriter()
    .on('head', { element(el) { el.prepend(ANALYTICS, { html: true }); el.append(CHROME_CSS + headMeta, { html: true }) } })
    .on('body', { element(el) { el.append(rail + mbar + FLOATING + (mbar ? PROMO_JS : ''), { html: true }) } })   // 側欄（flex 第三欄）＋吸底列＋右下浮動鈕
  // 選擇器限定 head 底下，避免誤中 <svg><title>（頁面與注入的 chrome 都有大量內嵌 SVG）
  if (newTitle) rw.on('head title', { element(el) { el.setInnerContent(newTitle) } })

  if (isHome) {
    // 首頁沒有 <main>、有自己的頁首頁尾 → 用 header tag（最穩）把「回賣場」麵包屑插在 masthead 之前
    rw.on('header', { element(el) { el.before('<span id="gg-top"></span>' + TOPBAR_HOME, { html: true }) } })
    // 首頁自帶的頁尾只有一句「有 iPad 使用問題？隨時找果果客服」，沒有聯絡方式／門市／CTA。
    // 保留那句話，把與文章頁、標籤頁同一份的完整頁尾接在它下面 → 三種頁面一致，且只維護這一份。
    rw.on('footer', { element(el) { el.after(FOOTER, { html: true }) } })
  } else if (isTag) {
    // 靜態標籤頁：注入與文章頁同一套的膠囊麵包屑（末段換成主題名），並在 <main> 尾端補上賣場頁尾。
    // 頁面自帶的 .crumb（純文字小字、不 sticky、無賣場入口）由 CHROME_CSS 隱藏；
    // 中性版不經 Worker，會繼續用自帶那條，所以它不能刪。
    // 不注入導購版位 / 文章延伸標籤 / 文章 OG。
    rw.on('main', {
      element(el) {
        el.prepend('<span id="gg-top"></span>' + tagTopbar, { html: true })
        el.append(FOOTER, { html: true })
      }
    })
  } else {
    // 一般文章：注入完整麵包屑（賣場 › 教學 › 本篇）＋頁尾
    rw.on('main', {
      element(el) {
        el.prepend('<span id="gg-top"></span>' + TOPBAR, { html: true })         // 頂部麵包屑
        // 常見問題 › 延伸閱讀 › 相關主題標籤 › 導購 › 頁尾
        // 延伸閱讀排在標籤前面：先給三篇具體的「接下來看這個」，再給逛得比較廣的標籤，最後才導購。
        el.append(faq + rr + tags + promo + FOOTER, { html: true })
      }
    })
  }
  return rw.transform(res)
}

/* ── 導購版位：讀 products.json + guide-map.json 組商品卡（只在導外版；
   資料全在 JSON，破百篇 Worker 不用改；含 UTM 供 GA4 追蹤導購）── */
let _shopCache = { at: 0, products: null, map: null, articles: null, related: null }
async function getShopData() {
  if (_shopCache.products && Date.now() - _shopCache.at < 300000) return _shopCache   // 快取 5 分鐘
  try {
    const [products, map, articles, related] = await Promise.all([
      fetch(ORIGIN + '/products.json').then(r => r.ok ? r.json() : null),
      fetch(ORIGIN + '/guide-map.json').then(r => r.ok ? r.json() : null),
      fetch(ORIGIN + '/articles.json').then(r => r.ok ? r.json() : null),
      // 延伸閱讀對應表：還沒建檔（404）也不影響，buildRelated 會整篇走自動遞補
      fetch(ORIGIN + '/related-map.json').then(r => r.ok ? r.json() : null).catch(() => null),
    ])
    if (products && map) _shopCache = { at: Date.now(), products, map, articles, related }
  } catch (e) { /* 抓失敗沿用舊快取 */ }
  return _shopCache
}

/* ── 文章頁 <head> 注入：meta description + canonical + OG/Twitter
   + Article／Organization／BreadcrumbList JSON-LD（只導外版，做 SEO / AIO / LINE 分享）
   標題與描述取自 articles.json；canonical 一律指向該篇的正式 url（-navy/原版等替代檔也會收斂到正式版）。
   找不到該 slug 就回空字串、不硬塞。── */
const OG_IMAGE = 'https://www.guoguo.tw/guide/assets/og/guoguo-ipad-tutorial-home-cover.png'  // 文章沒設 ogImage 時的站台預設分享圖
// 果果國際的知識圖譜 ID：文章頁（此檔）與總覽首頁（build-homepage.py）必須用同一個字串，改要一起改。
const ORG_ID = 'https://www.guoguo.tw/#organization'

/* ── 兩個 SEO 欄位（後台『文章 SEO』維護，皆選填）──────────────
   seoTitle：搜尋結果用的完整標題（長、含關鍵字）。有設就同時用於頁面 <title> 與
             JSON-LD headline，確保兩者一致；沒設就退回短標 title，且不改寫 <title>。
   updated ：內容最後修訂日（YYYY-MM-DD）→ JSON-LD dateModified、sitemap lastmod。
             沒設就退回 date（＝發佈日）。 */
function seoTitle(a) { return (a && (a.seoTitle || a.title)) || '' }

/* 依 slug 取 articles.json 那一筆（handle() 要用來決定改不改寫 <title>）。找不到回 null。 */
async function articleBySlug(slug) {
  const { articles } = await getShopData()
  if (!articles) return null
  return articles.find(x => x && x.slug === slug) || null
}

async function buildArticleHead(slug) {
  const { articles } = await getShopData()
  if (!articles) return ''
  const a = articles.find(x => x && x.slug === slug)
  if (!a) return ''
  const canonical = 'https://www.guoguo.tw/guide/' + a.url
  const ogimg = a.ogImage ? 'https://www.guoguo.tw/guide/' + a.ogImage : OG_IMAGE  // 逐篇首圖，沒有就用站台預設
  const title = esc(a.title || '')
  const desc = esc(a.summary || '')
  const logo = 'https://www.guoguo.tw/guide/assets/og/guoguo-logo.png'
  const faqs = Array.isArray(a.faq) ? a.faq.filter(x => x && x.q && x.a) : []   // 與 buildFaq() 同一份來源、同一組過濾條件
  const ld = JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Article',
        '@id': canonical + '#article',
        mainEntityOfPage: { '@type': 'WebPage', '@id': canonical },
        // headline 要與頁面上的 <title> 一致（Google 規範）→ 兩者同取 seoTitle；
        // og:title／twitter:title 則刻意仍用短標 a.title（分享卡片要短而有勾子）。
        headline: seoTitle(a),
        description: a.summary || '',
        image: [ogimg],                                   // 逐篇首圖（首圖管理設定；沒設用站台預設）
        inLanguage: 'zh-TW',
        datePublished: a.date || undefined,               // JSON.stringify 會自動略過 undefined
        dateModified: a.updated || a.date || undefined,   // 內容有修訂就填 updated（後台『文章 SEO』維護）
        articleSection: a.category || 'iPad 教學',
        keywords: (a.tags || []).join(', '),
        author: { '@id': ORG_ID },                        // 指向下方同一個 Organization（與首頁共用 @id → Google 併成同一實體）
        publisher: { '@id': ORG_ID },
      },
      {
        // 果果國際本體：與 build-homepage.py 首頁那份用同一個 @id，
        // 讓「文章」「總覽首頁」「賣場」在知識圖譜上收斂成同一間公司（AI 才認得出品牌）。
        '@type': 'Organization',
        '@id': ORG_ID,
        name: '果果國際 GUOGUO INTERNATIONAL',
        url: 'https://www.guoguo.tw/',
        logo: { '@type': 'ImageObject', url: logo },
        telephone: '+886-906-536-833',
        email: C.email,
        address: {
          '@type': 'PostalAddress',
          streetAddress: '景興路23巷6弄11號4樓',
          addressLocality: '文山區',
          addressRegion: '臺北市',
          postalCode: '11685',
          addressCountry: 'TW',
        },
        sameAs: [C.fb, C.stock],
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'iPad 使用教學', item: 'https://www.guoguo.tw/guide/' },
          { '@type': 'ListItem', position: 2, name: a.title || '' },
        ],
      },
      // FAQPage：只有這篇真的有 faq 才加。內容必須與 buildFaq() 印在頁面上的一字不差
      // （Google 規範：結構化資料不得包含頁面上看不到的內容）。沒 faq → undefined，JSON.stringify 會略過。
      faqs.length ? {
        '@type': 'FAQPage',
        '@id': canonical + '#faq',
        mainEntity: faqs.map(x => ({
          '@type': 'Question',
          name: x.q,
          acceptedAnswer: { '@type': 'Answer', text: x.a },
        })),
      } : undefined,
    ].filter(Boolean),
  }).replace(/</g, '\\u003c')
  return `<meta name="description" content="${desc}">
<meta name="robots" content="max-image-preview:large">
<link rel="canonical" href="${esc(canonical)}">
<meta property="og:type" content="article">
<meta property="og:site_name" content="果果國際">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${desc}">
<meta property="og:url" content="${esc(canonical)}">
<meta property="og:image" content="${ogimg}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${title}">
<meta name="twitter:description" content="${desc}">
<meta name="twitter:image" content="${ogimg}">
<script type="application/ld+json">${ld}</script>`
}

/* ── 標籤 → slug：與 build-tags.py 的 tag_slug() 同規則
   （strip → 小寫 ASCII → 空白換 '-' → 中日文原樣保留）。
   例：'防詐騙'→'防詐騙'、'App 下載'→'app-下載'、'Apple Pencil'→'apple-pencil'。── */
function tagSlug(t) { return String(t).trim().toLowerCase().replace(/\s+/g, '-') }

/* ── 標籤頁 <head>：只補 canonical，指向導外正式網址 /guide/tag/<slug>/。
   sub 形如 /tag/<slug>/（可能已 percent-encoded）；去掉尾端 index.html、補斜線。
   （OG title 需 slug→標籤名反查，靜態檔又已含 noindex，此處先只做 canonical。）── */
/* 由 /tag/<slug>/ 反查原始標籤名：slug 是 tagSlug() 產的（小寫、空白換 -、中日文保留），
   中文會是 URL-encoded，先 decode 再比對 articles.json 裡所有 tags。查不到就回空字串。 */
async function tagNameFromSub(sub) {
  const seg = sub.split('/').filter(Boolean)[1] || ''
  let want = seg
  try { want = decodeURIComponent(seg) } catch (e) { /* 壞編碼就用原字串比 */ }
  const { articles } = await getShopData()
  if (!articles) return ''
  for (const a of articles) {
    for (const t of (a.tags || [])) {
      if (t && tagSlug(t) === want) return t
    }
  }
  return ''
}

function buildTagHead(sub) {
  let path = sub.replace(/index\.html$/, '')
  if (!path.endsWith('/')) path += '/'
  const canonical = 'https://www.guoguo.tw/guide' + path
  return `<link rel="canonical" href="${esc(canonical)}">`
}

/* ── 文章頁尾「相關主題」標籤：讀 articles.json 的 tags，做成可點膠囊 →
   連到對應「靜態標籤頁」（相對 ../../tag/<slug>/：文章在 /guide/articles/<art>/ → /guide/tag/<slug>/；
   中性版 /articles/<art>/ → /tag/<slug>/，文章深一層故 ../../，同一份注入雙版都對）。取代手動維護的「延伸閱讀」。
   找不到 slug 或沒 tags 就回空字串、不硬塞。── */
async function buildTags(slug) {
  const { articles } = await getShopData()
  if (!articles) return ''
  const a = articles.find(x => x && x.slug === slug)
  if (!a || !a.tags || !a.tags.length) return ''
  const chips = a.tags
    .filter(Boolean)
    .map(t => `<a class="gg-tag" href="../../tag/${encodeURIComponent(tagSlug(t))}/">${esc(t)}</a>`)
    .join('')
  if (!chips) return ''
  return `<nav class="gg-tags" aria-label="相關主題標籤">
  <div class="gg-tags-h">想看更多同主題的教學？點標籤逛逛 👇</div>
  <div class="gg-tags-list">${chips}</div>
</nav>`
}
/* ── 文章頁尾「延伸閱讀」：三張圖卡，連到站內其他文章（SEO 內鏈；只導外版）──────
   資料來源分兩層，後台『延伸閱讀』頁維護的是第一層：
     ① related-map.json 的 items（手動指定，最多三篇）——找不到的 slug 靜默跳過，
        絕不輸出壞連結；後台會把它標成「⚠ 失效」等人來修。
     ② 不足三篇就用「稀有度加權」自動遞補：共同標籤的權重＝log(總篇數/該標籤篇數)，
        共同「Procreate」（4 篇）遠重於共同「觀念」（18 篇）。
   卡片上的標題／首圖／分類／摘要一律當下從 articles.json 撈（map 只存 slug），
   所以到後台改了首圖或標題，這裡下次載入就跟著換，不用回頭改 related-map.json。
   一篇都配不出來就整區不顯示，不硬塞。── */
const RR_N = 3                       // 版位數：桌機一行剛好三張卡

/* 標籤稀有度權重 log(N/df)；跟著 _shopCache.at 失效，articles 換了才重算。 */
let _idf = { at: -1, w: null }
function idfMap(articles) {
  if (_idf.w && _idf.at === _shopCache.at) return _idf.w
  const df = {}
  articles.forEach(a => new Set(a && a.tags || []).forEach(t => { df[t] = (df[t] || 0) + 1 }))
  const n = articles.length || 1
  const w = {}
  for (const t in df) w[t] = Math.log(n / df[t])
  _idf = { at: _shopCache.at, w }
  return w
}

/* 自動遞補：回傳最多 need 篇（沒有任何共同標籤的不算候選）。
   同分時用 slug 排序當決勝，讓同一篇文章每次算出來的結果都一樣（連結穩定，SEO 才有累積）。 */
function autoRelated(a, articles, exclude, need) {
  if (need <= 0) return []
  const w = idfMap(articles)
  const mine = new Set(a.tags || [])
  if (!mine.size) return []
  const scored = []
  for (const b of articles) {
    if (!b || !b.slug || b.slug === a.slug || exclude.has(b.slug)) continue
    let s = 0, hit = 0
    for (const t of new Set(b.tags || [])) if (mine.has(t)) { s += (w[t] || 0); hit++ }
    if (!hit) continue
    if (b.category && b.category === a.category) s += 0.3   // 同分類的小加權（與後台排序同一條公式）
    scored.push({ b, s })
  }
  scored.sort((x, y) => (y.s - x.s) || (x.b.slug < y.b.slug ? -1 : 1))
  return scored.slice(0, need).map(x => x.b)
}

function rrCard(b, i, source) {
  const href = '../../' + b.url
  const media = b.ogImage
    ? `<span class="gg-rr-img"><img src="../../${esc(b.ogImage)}" alt="" loading="lazy"></span>`
    : `<span class="gg-rr-img gg-rr-noimg">${esc(b.icon || '📄')}</span>`   // 還沒設首圖就用文章圖示頂著
  return `<a class="gg-rr-card" data-slot="related-${i + 1}" data-source="${source}" href="${esc(href)}">
  ${media}
  <span class="gg-rr-body">
    <span class="gg-rr-cat">${esc(b.category || 'iPad 教學')}</span>
    <span class="gg-rr-title">${esc(b.title || '')}</span>
    <span class="gg-rr-sum">${esc(b.summary || '')}</span>
  </span>
</a>`
}

async function buildRelated(slug) {
  const { articles, related } = await getShopData()
  if (!articles) return ''
  const a = articles.find(x => x && x.slug === slug)
  if (!a) return ''
  const bySlug = {}
  articles.forEach(x => { if (x && x.slug) bySlug[x.slug] = x })
  const entry = (related && related[slug]) || null
  const items = (entry && Array.isArray(entry.items)) ? entry.items : []
  const picked = [], seen = new Set([slug])
  for (const s of items) {
    if (picked.length >= RR_N) break
    const b = bySlug[s]
    if (!b || seen.has(s)) continue          // 找不到＝已改名或下架 → 靜默跳過這一格
    seen.add(s)
    picked.push({ b, source: 'manual' })
  }
  autoRelated(a, articles, seen, RR_N - picked.length)
    .forEach(b => { seen.add(b.slug); picked.push({ b, source: 'auto' }) })
  if (!picked.length) return ''
  const cards = picked.map((p, i) => rrCard(p.b, i, p.source)).join('')
  return `<section class="gg-rr" aria-labelledby="gg-rr-h">
  <h2 class="gg-rr-h" id="gg-rr-h">延伸閱讀</h2>
  <p class="gg-rr-sub">同主題的其他教學，順著看下去</p>
  <div class="gg-rr-grid">${cards}</div>
</section>`
}

/* ── 文章頁尾「常見問題」：讀 articles.json 的 faq（[{q,a}]，由後台『FAQ 管理』維護）。
   ▸ 答案「全部展開、不用點」——AI 答案引擎是段落級擷取，收進 <details> 或 JS 展開會降低被引用機率。
   ▸ 每則 q/a 自成一段、語意自足 → 一篇文章＝多個可被單獨引用的片段。
   ▸ 對應的 FAQPage JSON-LD 由 buildArticleHead() 產出（可見內容與結構化資料必須一致，否則違反 Google 規範）。
   ▸ 中性版由 build-neutral.sh 注入同樣內容（樣式相同、無導外資訊）。
   沒設 faq 就回空字串、不硬塞。── */
async function buildFaq(slug) {
  const { articles } = await getShopData()
  if (!articles) return ''
  const a = articles.find(x => x && x.slug === slug)
  const list = (a && Array.isArray(a.faq)) ? a.faq.filter(x => x && x.q && x.a) : []
  if (!list.length) return ''
  const items = list.map(x => `<div class="gg-faq-item">
    <h3 class="gg-faq-q">${esc(x.q)}</h3>
    <div class="gg-faq-a">${esc(x.a)}</div>
  </div>`).join('')
  return `<section class="gg-faq" aria-labelledby="gg-faq-h">
  <h2 class="gg-faq-h" id="gg-faq-h">常見問題</h2>
  ${items}
</section>`
}

async function buildPromo(slug) {
  const { products, map } = await getShopData()
  if (!products || !map) return ''
  const entry = map[slug]
  if (!entry || !entry.products || !entry.products.length) return ''
  const byId = {}; products.forEach(p => { byId[p.id] = p })
  const cards = entry.products.map(id => byId[id]).filter(Boolean).map(cardHTML).join('')
  if (!cards) return ''
  return `<section class="gg-promo" aria-label="果果精選商品">
  <div class="gg-promo-head"><span class="gg-promo-tag">果果嚴選</span><h3>${esc(entry.heading || '這篇的相關好物')}</h3></div>
  <div class="gg-promo-grid">${cards}</div>
  <a class="gg-promo-more gg-shop" data-slot="promo-more" href="${C.shop}?utm_source=guide&utm_medium=promo&utm_campaign=${encodeURIComponent(slug)}" target="_blank" rel="noopener">看更多果果好物 →</a>
</section>`
}
function cardHTML(p) {
  const nt = n => 'NT$' + Number(n).toLocaleString('en-US')
  const price = p.price ? nt(p.price) : ''
  const was = (p.compare_at_price && p.compare_at_price > p.price) ? ` <span class="gg-was"><s>${nt(p.compare_at_price)}</s></span>` : ''
  const url = p.url + (p.url.includes('?') ? '&' : '?') + 'utm_source=guide&utm_medium=promo'
  return `<a class="gg-pcard gg-shop" data-slot="promo-end" href="${url}" target="_blank" rel="noopener">
  <span class="gg-pcard-img"><img src="${p.image}" alt="${esc(p.title)}" loading="lazy"></span>
  <span class="gg-pcard-body"><span class="gg-pcard-title">${esc(p.title)}</span><span class="gg-pcard-price">${price}${was}</span><span class="gg-pcard-btn">進來逛逛</span></span>
</a>`
}
/* ── 側欄與吸底列：與文末卡共用同一份 guide-map 商品，只是擺在不同版位。
   每個連結都帶 data-slot，GA4 才分得出點擊來自哪一個版位（rail / mbar / msheet / promo-end）。── */
function promoItems(entry, products) {
  const byId = {}; products.forEach(p => { byId[p.id] = p })
  return entry.products.map(id => byId[id]).filter(Boolean)
}
function slotUrl(p, slot) {
  return p.url + (p.url.includes('?') ? '&' : '?') + 'utm_source=guide&utm_medium=' + slot
}
function money(n) { return 'NT$' + Number(n).toLocaleString('en-US') }

async function buildRail(slug) {
  const { products, map } = await getShopData()
  if (!products || !map) return ''
  const entry = map[slug]
  if (!entry || !entry.products || !entry.products.length) return ''
  const list = promoItems(entry, products)
  if (!list.length) return ''
  const rows = list.map(p => `<a class="gg-rail-item gg-shop" data-slot="rail" href="${slotUrl(p, 'rail')}" target="_blank" rel="noopener">
  <img src="${p.image}" alt="" loading="lazy">
  <span><span class="gg-rt">${esc(p.title)}</span><span class="gg-rp">${p.price ? money(p.price) : ''}</span></span>
</a>`).join('')
  return `<aside class="gg-rail" aria-label="果果精選商品">
  <div class="gg-rail-card">
    <div class="gg-rail-head"><b>${esc(entry.heading || '這篇的相關好物')}</b><span class="gg-rail-pin">果果嚴選</span></div>
    <div class="gg-rail-list">${rows}</div>
    ${list.length > 5 ? `<p class="gg-rail-count">共 ${list.length} 件，可往下捲</p>` : ''}
    <a class="gg-rail-cta gg-shop" data-slot="rail-more" href="${C.shop}?utm_source=guide&utm_medium=rail&utm_campaign=${encodeURIComponent(slug)}" target="_blank" rel="noopener">回賣場看全部 →</a>
  </div>
</aside>`
}

async function buildMobileBar(slug) {
  const { products, map } = await getShopData()
  if (!products || !map) return ''
  const entry = map[slug]
  if (!entry || !entry.products || !entry.products.length) return ''
  const list = promoItems(entry, products)
  if (!list.length) return ''
  const lead = list[0]
  const rows = list.map(p => `<a class="gg-mrow gg-shop" data-slot="msheet" href="${slotUrl(p, 'msheet')}" target="_blank" rel="noopener">
  <img src="${p.image}" alt="" loading="lazy">
  <span><span class="gg-rt">${esc(p.title)}</span><span class="gg-rp">${p.price ? money(p.price) : ''}</span></span>
</a>`).join('')
  return `<div class="gg-mbar" id="ggMbar">
  <img src="${lead.image}" alt="" loading="lazy">
  <span class="gg-mbar-info"><span class="gg-mbar-t">${esc(lead.title)}</span><span class="gg-mbar-p">${lead.price ? money(lead.price) : ''}</span></span>
  <button type="button" class="gg-mbar-exp" id="ggMbarExp" aria-label="展開全部商品" aria-expanded="false">⌃</button>
  <a class="gg-mbar-go gg-shop" data-slot="mbar" href="${slotUrl(lead, 'mbar')}" target="_blank" rel="noopener">看商品</a>
</div>
<div class="gg-scrim" id="ggScrim"></div>
<div class="gg-msheet" id="ggMsheet" role="dialog" aria-label="這篇的相關好物">
  <div class="gg-msheet-h"><b>這篇的相關好物（${list.length}）</b><button type="button" id="ggMsheetX" aria-label="關閉">✕</button></div>
  <div class="gg-msheet-l">${rows}</div>
</div>`
}

/* 吸底列的行為：向下捲收起、向上捲冒出（展開清單時不收）；展開／關閉 bottom sheet。 */
const PROMO_JS = `<script>
(function(){
  var bar=document.getElementById('ggMbar'); if(!bar) return;
  var sheet=document.getElementById('ggMsheet'), scrim=document.getElementById('ggScrim'),
      exp=document.getElementById('ggMbarExp'), x=document.getElementById('ggMsheetX'), last=0;
  function open(){sheet.classList.add('gg-open');scrim.classList.add('gg-on');exp.setAttribute('aria-expanded','true')}
  function close(){sheet.classList.remove('gg-open');scrim.classList.remove('gg-on');exp.setAttribute('aria-expanded','false')}
  if(exp) exp.addEventListener('click',function(){sheet.classList.contains('gg-open')?close():open()});
  if(x) x.addEventListener('click',close);
  if(scrim) scrim.addEventListener('click',close);
  document.addEventListener('keydown',function(e){if(e.key==='Escape')close()});
  addEventListener('scroll',function(){
    var y=window.scrollY||document.documentElement.scrollTop;
    if(sheet && sheet.classList.contains('gg-open')){last=y;return}
    if(y>last+4 && y>90) bar.classList.add('gg-hide');
    else if(y<last-4) bar.classList.remove('gg-hide');
    last=y;
  },{passive:true});
})();
<\/script>`

function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])) }

/* ── .html 容錯：依序試多種可能路徑 ──────────────────────────── */
async function fetchWithFallback(sub) {
  const hasExt = /\.[a-z0-9]+$/i.test(sub)
  let tries
  if (hasExt) {
    tries = [sub]
  } else if (sub.endsWith('/')) {
    const base = sub.slice(0, -1)
    const seg = base.split('/').filter(Boolean).pop() || 'index'
    tries = [sub + 'index.html', base + '/' + seg + '.html']
  } else {
    const seg = sub.split('/').filter(Boolean).pop()
    tries = [sub, sub + '.html', sub + '/index.html', sub + '/' + seg + '.html']
  }
  for (const t of tries) {
    const r = await fetch(ORIGIN + t)
    if (r.ok) return r
  }
  return fetch(ORIGIN + tries[0])
}

/* ══ 以下為「共用 chrome」，改這裡＝全站導外版一起變 ══════════════ */

const LOGO = '<svg viewBox="0 0 40 40" aria-hidden="true"><rect width="40" height="40" rx="11" fill="#17345f"/><circle cx="15.5" cy="24.5" r="7" fill="#fff"/><circle cx="24.5" cy="24.5" r="7" fill="#fff" opacity=".85"/><path d="M20 7.8c3.3-2.1 7.6-1.3 8.4 1.8-2.9 2.5-7.1 1.6-8.4-1.8z" fill="#3fbf6f"/><rect x="19.1" y="8.2" width="1.8" height="6.6" rx=".9" fill="#3fbf6f"/></svg>'

/* 小型線性 icon（頁尾用，16px、吃 currentColor） */
const I = {
  chat: '<svg class="gg-i" viewBox="0 0 24 24"><path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 9 9 0 0 1-3.8-.8L3 21l1.9-4.1A8.4 8.4 0 1 1 21 11.5z"/></svg>',
  phone:'<svg class="gg-i" viewBox="0 0 24 24"><path d="M22 16.9v2.6a2 2 0 0 1-2.2 2 19.6 19.6 0 0 1-8.5-3 19.3 19.3 0 0 1-6-6 19.6 19.6 0 0 1-3-8.5A2 2 0 0 1 4.7 2h2.6a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.6a2 2 0 0 1-.5 2.1L8.3 9.8a16 16 0 0 0 6 6l1.4-1.2a2 2 0 0 1 2.1-.4c.8.3 1.7.5 2.6.6a2 2 0 0 1 1.7 2z"/></svg>',
  mail: '<svg class="gg-i" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3.5 6.5 12 12l8.5-5.5"/></svg>',
  pin:  '<svg class="gg-i" viewBox="0 0 24 24"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z"/><circle cx="12" cy="10" r="2.8"/></svg>',
  clock:'<svg class="gg-i" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7.5V12l3 1.8"/></svg>',
  box:  '<svg class="gg-i" viewBox="0 0 24 24"><path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="M3 8l9 5 9-5M12 13v8"/></svg>',
  fb:   '<svg class="gg-i" viewBox="0 0 24 24"><path d="M17 2h-3a4.5 4.5 0 0 0-4.5 4.5V10H7v4h2.5v8h4v-8H16l.8-4h-3.3V6.6c0-.7.4-1.1 1.1-1.1H17z"/></svg>',
}

const CHROME_CSS = `<style>
/* ── 頂部麵包屑：果果賣場 › iPad 使用教學 › 本篇（可點膠囊、明顯可按；sticky 置頂、捲動不消失）── */
.gg-crumb{position:sticky;top:0;z-index:50;display:flex;align-items:center;flex-wrap:wrap;gap:5px 7px;font-family:var(--sans);font-size:.94rem;color:var(--muted,#8590a6);padding:11px 0 12px;margin:0;border-bottom:1px solid var(--line,#e2e8f0);background:var(--bg,#f6f8fb)}
.gg-crumb a.gg-cr{display:inline-flex;align-items:center;gap:7px;color:var(--navy,#17345f);text-decoration:none;font-weight:700;padding:8px 16px;border:1px solid #cfdaec;border-radius:999px;background:#fff;box-shadow:0 1px 2px rgba(20,39,68,.05);transition:.14s;cursor:pointer}
.gg-crumb a.gg-cr:hover{border-color:var(--navy,#17345f);background:#f2f7fd;box-shadow:0 4px 12px rgba(20,39,68,.13);transform:translateY(-1px)}
.gg-crumb a.gg-cr:active{transform:translateY(0)}
.gg-crumb a.gg-cr svg{width:18px;height:18px;flex:none;stroke:currentColor;stroke-width:2;fill:none;stroke-linecap:round;stroke-linejoin:round}
.gg-crumb .gg-sep{color:#b8c3d4;font-size:1.05rem;line-height:1;margin:0 1px}
.gg-crumb .gg-cur{color:var(--body,#45506a);font-weight:700;padding:0 6px;font-size:.94rem}

/* ── 右下浮動鈕 ── */
.gg-fab{position:fixed;right:18px;bottom:22px;display:flex;flex-direction:column;gap:14px;z-index:60}
.gg-fab a{width:50px;height:50px;border-radius:50%;background:#fff;box-shadow:0 2px 8px rgba(20,39,68,.12),0 10px 26px rgba(20,39,68,.10);display:grid;place-items:center;text-decoration:none;transition:transform .16s cubic-bezier(.34,1.56,.64,1),box-shadow .16s}
.gg-fab a:hover{transform:translateY(-3px) scale(1.04);box-shadow:0 5px 14px rgba(20,39,68,.18),0 16px 34px rgba(20,39,68,.16)}
.gg-fab a:active{transform:translateY(-1px) scale(.98)}
.gg-fab a svg{display:block}
.gg-fab .gg-lbl{position:absolute;right:60px;top:50%;transform:translateY(-50%);background:#16223a;color:#fff;font-family:var(--sans);font-size:.74rem;font-weight:600;padding:4px 10px;border-radius:7px;white-space:nowrap;opacity:0;pointer-events:none;transition:.16s}
.gg-fab a{position:relative}
.gg-fab a:hover .gg-lbl{opacity:.96;right:62px}

/* ── 頁尾 ── */
.gg-foot{margin:64px 0 0;background:linear-gradient(180deg,#fcfdff 0%,#f2f6fc 100%);border:1px solid #e4ebf4;border-top:3px solid var(--navy,#17345f);border-radius:18px;padding:28px 32px 24px;font-family:var(--sans);box-shadow:0 8px 30px rgba(20,39,68,.05)}
.gg-foot .gg-top{display:flex;align-items:center;justify-content:space-between;gap:22px;flex-wrap:wrap;padding-bottom:20px;border-bottom:1px solid #e6ecf5}
.gg-foot .gg-brand{display:flex;align-items:center;gap:14px}
.gg-foot .gg-brand svg{width:46px;height:46px;flex:none}
.gg-foot .gg-brand b{display:block;color:var(--ink,#16223a);font-size:1.08rem;font-weight:800;line-height:1.2}
.gg-foot .gg-brand small{color:var(--muted,#8590a6);font-size:.79rem}
.gg-foot a.gg-shop{display:inline-flex;align-items:center;gap:9px;background:var(--navy,#17345f);color:#fff;text-decoration:none;font-weight:800;font-size:.95rem;padding:13px 26px;border-radius:12px;box-shadow:0 5px 16px rgba(23,52,95,.28);transition:.16s}
.gg-foot a.gg-shop:hover{background:var(--navy-deep,#0f2547);transform:translateY(-2px);box-shadow:0 9px 24px rgba(23,52,95,.34)}
.gg-foot a.gg-shop svg{width:19px;height:19px;stroke:#fff;stroke-width:1.9;fill:none;stroke-linecap:round;stroke-linejoin:round}
.gg-foot .gg-trust{display:flex;flex-wrap:wrap;gap:8px;margin:18px 0 4px}
.gg-foot .gg-trust span{font-size:.75rem;color:var(--navy,#17345f);background:#fff;border:1px solid #e2e8f0;border-radius:999px;padding:5px 14px}
.gg-foot .gg-trust span b{color:var(--green-deep,#237a43);font-weight:800}
.gg-foot .gg-cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(196px,1fr));gap:18px 30px;margin-top:18px}
.gg-foot .gg-col h5{font-size:.66rem;font-family:var(--mono);letter-spacing:.1em;color:var(--muted,#8590a6);margin:0 0 10px;font-weight:700}
.gg-foot .gg-col a,.gg-foot .gg-col .gg-line2{display:flex;align-items:center;gap:9px;color:var(--body,#45506a);text-decoration:none;font-size:.88rem;padding:4px 0;line-height:1.5;transition:.13s}
.gg-foot .gg-col a:hover{color:var(--navy,#17345f)}
.gg-foot .gg-i{width:16px;height:16px;flex:none;stroke:var(--navy,#17345f);stroke-width:1.8;fill:none;stroke-linecap:round;stroke-linejoin:round;opacity:.72}
.gg-foot .gg-col a:hover .gg-i{opacity:1}
.gg-foot .gg-copy{margin-top:22px;padding-top:15px;border-top:1px solid #e6ecf5;font-size:.76rem;color:var(--muted,#8590a6);display:flex;justify-content:space-between;flex-wrap:wrap;gap:6px}
@media(max-width:860px){.gg-foot{padding:22px 18px}.gg-foot .gg-top{flex-direction:column;align-items:flex-start;gap:14px}.gg-fab a{width:46px;height:46px}}

/* ── 文章頁尾「延伸閱讀」三張圖卡（站內內鏈；只導外版，中性版不經 Worker 就沒有）──
   ．文章頁的 main 是窄欄，卡片用 grid 三等分；≤820px 自動變單欄堆疊。
   ．圖用 1.9:1 裁切，與首頁／標籤頁的卡片語言一致。
   ．標題最多兩行、摘要最多兩行，避免長短不一把卡片撐得參差不齊。 */
.gg-rr{margin:52px 0 0;padding:24px 26px 26px;background:#fff;border:1px solid #e4ebf4;border-top:3px solid var(--teal,#1c8a9a);border-radius:18px;font-family:var(--sans);box-shadow:0 8px 30px rgba(20,39,68,.05)}
.gg-rr h2.gg-rr-h{font-size:1.24rem;font-weight:800;color:var(--ink,#16223a);margin:0;padding:0;border:0;line-height:1.4}
.gg-rr .gg-rr-sub{font-size:.9rem;color:var(--muted,#8590a6);margin:5px 0 18px;padding:0}
.gg-rr .gg-rr-grid{display:grid!important;grid-template-columns:repeat(3,1fr);gap:14px}
.gg-rr a.gg-rr-card{display:flex!important;flex-direction:column;width:auto!important;text-decoration:none;background:#fff;border:1px solid #e2e8f0;border-radius:14px;overflow:hidden;transition:.16s}
.gg-rr a.gg-rr-card:hover{border-color:var(--navy,#17345f);transform:translateY(-2px);box-shadow:0 8px 22px rgba(20,39,68,.13)}
.gg-rr .gg-rr-img{display:block;width:100%;aspect-ratio:1.9/1;background:#f0f3f8;overflow:hidden}
.gg-rr .gg-rr-img img{width:100%;height:100%;object-fit:cover;display:block;margin:0;border-radius:0}
.gg-rr .gg-rr-noimg{display:grid;place-items:center;font-size:1.9rem}
.gg-rr .gg-rr-body{display:block;padding:12px 14px 14px}
.gg-rr .gg-rr-cat{display:block;font-size:.74rem;font-weight:700;color:var(--teal,#1c8a9a)}
.gg-rr .gg-rr-title{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font-size:.94rem;font-weight:800;color:var(--ink,#16223a);line-height:1.5;margin-top:3px}
.gg-rr .gg-rr-sum{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font-size:.82rem;color:var(--body,#45506a);line-height:1.65;margin-top:6px}
/* 手機改成橫式列（左圖右字）。gg-rr-body 一定要 min-width:0——
   flex 子項預設不會縮到比內文的 min-content 還窄，少了這行長標題會把整張卡撐出畫面。 */
@media(max-width:820px){.gg-rr{padding:20px 17px 18px}.gg-rr .gg-rr-grid{grid-template-columns:1fr;gap:12px}.gg-rr a.gg-rr-card{flex-direction:row;align-items:stretch}.gg-rr .gg-rr-img{width:118px;flex:none;aspect-ratio:1.35/1}.gg-rr .gg-rr-body{flex:1;min-width:0;padding:10px 12px}.gg-rr .gg-rr-title{-webkit-line-clamp:3;font-size:.9rem}.gg-rr .gg-rr-sum{display:none}}

/* ── 文章頁尾「相關主題」標籤（連回首頁 #tag= 篩選）── */
nav.gg-tags{display:block!important;width:auto!important;min-width:0!important;position:static!important;height:auto!important;overflow:visible;margin:52px 0 0;padding:22px 26px;background:linear-gradient(180deg,#ffffff,#f4f8fd);border:1px solid #e4ebf4;border-top:3px solid var(--teal,#1c8a9a);border-radius:18px;font-family:var(--sans);box-shadow:0 8px 30px rgba(20,39,68,.05)}
nav.gg-tags .gg-tags-h{font-size:.98rem;font-weight:800;color:var(--ink,#16223a);margin:0 0 14px}
nav.gg-tags .gg-tags-list{display:flex!important;flex-direction:row!important;flex-wrap:wrap!important;align-items:center;gap:9px}
nav.gg-tags a.gg-tag{display:inline-flex!important;width:auto!important;align-items:center;text-decoration:none;font-size:.9rem;font-weight:700;color:var(--navy,#17345f);background:#fff;border:1px solid #cfdaec;border-radius:999px;padding:8px 16px;transition:.14s}
nav.gg-tags a.gg-tag::before{content:'#';color:var(--teal,#1c8a9a);margin-right:5px;font-weight:800}
nav.gg-tags a.gg-tag:hover{border-color:var(--navy,#17345f);background:#f2f7fd;transform:translateY(-1px);box-shadow:0 4px 12px rgba(20,39,68,.13)}
@media(max-width:520px){nav.gg-tags{padding:18px 16px}nav.gg-tags .gg-tags-list{gap:8px}nav.gg-tags a.gg-tag{padding:7px 13px;font-size:.86rem}}

/* ── 常見問題（FAQ；雙版共用，build-neutral.sh 有一份同樣的樣式）── */
.gg-faq{margin:56px 0 0;padding:26px 30px 22px;background:#fff;border:1px solid #e4ebf4;border-top:3px solid var(--navy,#17345f);border-radius:18px;font-family:var(--sans);box-shadow:0 8px 30px rgba(20,39,68,.05)}
.gg-faq h2.gg-faq-h{font-size:1.24rem;font-weight:800;color:var(--ink,#16223a);margin:0 0 4px;padding:0;border:0;line-height:1.4}
.gg-faq h2.gg-faq-h::after{content:'';display:block;width:38px;height:3px;background:var(--green,#2f9e57);border-radius:3px;margin-top:12px}
.gg-faq .gg-faq-item{padding:20px 0 0;margin:18px 0 0;border-top:1px solid #eef2f8}
.gg-faq .gg-faq-item:first-of-type{border-top:0;margin-top:14px;padding-top:0}
.gg-faq h3.gg-faq-q{display:flex;gap:10px;font-size:1.02rem;font-weight:800;color:var(--navy,#17345f);margin:0 0 9px;padding:0;border:0;line-height:1.55}
.gg-faq h3.gg-faq-q::before{content:'Q';flex:none;font-family:var(--mono);font-size:.76rem;font-weight:800;color:var(--green-deep,#237a43);background:var(--green-bg,#eaf5ee);border:1px solid #cbe6d5;border-radius:7px;width:24px;height:24px;display:grid;place-items:center;margin-top:2px}
.gg-faq .gg-faq-a{font-size:.97rem;line-height:1.85;color:var(--body,#45506a);padding-left:34px}
@media(max-width:560px){.gg-faq{padding:20px 17px 18px}.gg-faq .gg-faq-a{padding-left:0}}

/* ── 導購版位（商品卡）── */
.gg-promo{margin:56px 0 0;padding:26px 28px 24px;background:linear-gradient(180deg,#ffffff,#f4f8fd);border:1px solid #e4ebf4;border-top:3px solid var(--green,#2f9e57);border-radius:18px;font-family:var(--sans);box-shadow:0 8px 30px rgba(20,39,68,.05)}
.gg-promo-head{display:flex;align-items:center;gap:11px;flex-wrap:wrap}
.gg-promo-tag{font-family:var(--mono);font-size:.64rem;letter-spacing:.14em;color:var(--green-deep,#237a43);background:var(--green-bg,#eaf5ee);border:1px solid #cbe6d5;padding:4px 10px;border-radius:999px;font-weight:700}
.gg-promo-head h3{font-size:1.1rem;font-weight:800;color:var(--ink,#16223a);margin:0;line-height:1.35}
.gg-promo-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:16px;margin:18px 0 4px}
.gg-pcard{display:flex;flex-direction:column;background:#fff;border:1px solid var(--line,#e2e8f0);border-radius:14px;overflow:hidden;text-decoration:none;box-shadow:0 2px 10px rgba(20,39,68,.04);transition:transform .16s,box-shadow .16s,border-color .16s}
.gg-pcard:hover{transform:translateY(-3px);box-shadow:0 12px 30px rgba(20,39,68,.13);border-color:#cfdaec}
.gg-pcard-img{display:block;aspect-ratio:1/1;background:#f6f8fb;padding:12px}
.gg-pcard-img img{width:100%;height:100%;object-fit:contain;display:block}
.gg-pcard-body{display:flex;flex-direction:column;gap:8px;padding:13px 15px 15px;flex:1}
.gg-pcard-title{font-size:.86rem;line-height:1.45;color:var(--body,#45506a);font-weight:600;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;min-height:2.5em}
.gg-pcard-price{font-size:1.02rem;font-weight:800;color:var(--navy,#17345f);margin-top:auto}
.gg-pcard-price .gg-was{font-size:.78rem;font-weight:500;color:var(--muted,#8590a6);margin-left:5px}
.gg-pcard-btn{display:flex;align-items:center;justify-content:center;background:var(--navy,#17345f);color:#fff;font-size:.82rem;font-weight:700;padding:8px 0;border-radius:9px;margin-top:3px;transition:background .15s}
.gg-pcard:hover .gg-pcard-btn{background:var(--navy-deep,#0f2547)}
.gg-promo-more{display:inline-block;margin-top:14px;font-size:.85rem;font-weight:700;color:var(--navy,#17345f);text-decoration:none;font-family:var(--mono)}
.gg-promo-more:hover{color:var(--navy-deep,#0f2547);text-decoration:underline}
@media(max-width:560px){.gg-promo{padding:20px 16px}.gg-promo-grid{grid-template-columns:1fr 1fr;gap:11px}.gg-pcard-body{padding:10px 11px 12px}.gg-pcard-title{font-size:.8rem}}

/* 標籤頁自帶的舊麵包屑（純文字小字）：導外版改用上面注入的膠囊版，把它藏起來。
   只有 /tag/ 頁面有 .crumb，首頁與文章頁沒有這個 class，寫在共用 CSS 無副作用。
   中性版不經 Worker → 沒有這條規則 → 自帶麵包屑照常顯示。 */
.crumb{display:none}

/* ── 導購側欄（桌機常駐）──
   body 是 flex 容器，這個 aside 由 Worker append 進 body → 自然成為 main 右邊的第三欄，
   不需要 absolute 定位，也就不會有 CLS。
   margin-top 是「起點」（對齊正文，不貼齊頁面頂端）、top 是「黏住點」。
   top 取 78＝麵包屑實測高度 68 ＋ 10px 間距：黏住後停在麵包屑正下方，不會貼到視窗頂端、也不會被它蓋住。
   寬度帳：nav 244 + main 820 + rail 300 + 間距 ≈ 1380 → 低於 1400 就藏起來，回到文末卡。 */
.gg-rail{flex:none;width:300px;align-self:flex-start;position:sticky;top:78px;margin-top:320px;padding-right:20px;font-family:var(--sans)}
.gg-rail-card{background:#fff;border:1px solid var(--line,#e2e8f0);border-radius:15px;padding:16px;box-shadow:0 6px 20px rgba(20,39,68,.06)}
.gg-rail-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:12px}
.gg-rail-head b{font-size:.92rem;color:var(--ink,#16223a);font-weight:800}
.gg-rail-pin{font-family:var(--mono);font-size:.58rem;letter-spacing:.1em;color:var(--teal,#1c8a9a);background:var(--teal-bg,#e3f3f4);border-radius:999px;padding:3px 8px;font-weight:700;flex:none}
/* 商品可能多達 20+ 件：清單限高、內部捲動（比照首頁側欄）。
   若讓它整條長下去，側欄會比視窗還高，sticky 就永遠黏不住。 */
.gg-rail-list{max-height:min(430px,48vh);overflow-y:auto;overscroll-behavior:contain;padding-right:4px;margin-right:-4px;scrollbar-width:thin;scrollbar-color:var(--line,#e2e8f0) transparent}
.gg-rail-list::-webkit-scrollbar{width:6px}
.gg-rail-list::-webkit-scrollbar-track{background:transparent}
.gg-rail-list::-webkit-scrollbar-thumb{background:var(--line,#e2e8f0);border-radius:999px}
.gg-rail-count{font-family:var(--mono);font-size:.62rem;color:var(--muted,#8590a6);margin:9px 0 0;text-align:center}
.gg-rail-item{display:flex;gap:11px;align-items:center;padding:9px 0;border-bottom:1px solid var(--grid,#edf1f6);text-decoration:none}
.gg-rail-item:last-of-type{border-bottom:0}
.gg-rail-item img{width:46px;height:46px;border-radius:9px;object-fit:contain;background:var(--panel2,#f0f3f8);flex:none}
.gg-rail-item .gg-rt{font-size:.76rem;color:var(--ink,#16223a);font-weight:700;line-height:1.4;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.gg-rail-item .gg-rp{font-size:.8rem;color:var(--red,#c0492f);font-weight:800;margin-top:3px}
.gg-rail-item:hover .gg-rt{color:var(--navy,#17345f)}
.gg-rail-cta{display:block;text-align:center;margin-top:12px;padding:10px;border-radius:10px;background:var(--navy,#17345f);color:#fff;font-size:.84rem;font-weight:700;text-decoration:none;transition:background .15s}
.gg-rail-cta:hover{background:var(--navy-deep,#0f2547)}
/* 寬度帳：nav 244 + main 820 + rail = 需要的最小視窗寬。
   300px 版需 1364，260px 版只需 1324 → 分兩段，讓 1366×768 這類筆電也看得到側欄。
   原本單一門檻 1400 只留 36px 餘裕，實際視窗扣掉捲軸就掉到門檻下，側欄整個消失。 */
@media(max-width:1399px){.gg-rail{width:260px}.gg-rail-item img{width:42px;height:42px}}
@media(max-width:1339px){.gg-rail{display:none}}

/* ── 手機吸底列 ── 向下捲收起、向上捲冒出；展開清單時不收 */
.gg-mbar{display:none;position:fixed;left:0;right:0;bottom:0;z-index:62;background:#fff;border-top:1px solid var(--line,#e2e8f0);box-shadow:0 -4px 18px rgba(20,39,68,.1);padding:9px 12px;gap:11px;align-items:center;font-family:var(--sans);transition:transform .3s cubic-bezier(.4,0,.2,1)}
.gg-mbar.gg-hide{transform:translateY(115%)}
.gg-mbar img{width:42px;height:42px;border-radius:9px;object-fit:contain;background:var(--panel2,#f0f3f8);flex:none}
.gg-mbar-info{min-width:0;flex:1;display:flex;flex-direction:column}
.gg-mbar-t{font-size:.76rem;color:var(--ink,#16223a);font-weight:700;line-height:1.35;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.gg-mbar-p{font-size:.8rem;color:var(--red,#c0492f);font-weight:800}
.gg-mbar-exp{flex:none;width:34px;height:34px;border-radius:9px;background:var(--panel2,#f0f3f8);border:1px solid var(--line,#e2e8f0);color:var(--body,#45506a);font-size:.9rem;cursor:pointer;line-height:1}
.gg-mbar-go{flex:none;background:var(--navy,#17345f);color:#fff;font-size:.8rem;font-weight:700;padding:9px 14px;border-radius:9px;text-decoration:none}
.gg-scrim{display:none;position:fixed;inset:0;background:rgba(16,24,40,.34);z-index:64;opacity:0;pointer-events:none;transition:opacity .25s}
.gg-scrim.gg-on{opacity:1;pointer-events:auto}
.gg-msheet{display:none;position:fixed;left:0;right:0;bottom:0;z-index:66;background:#fff;border-radius:16px 16px 0 0;transform:translateY(102%);transition:transform .3s cubic-bezier(.4,0,.2,1);max-height:74vh;flex-direction:column;box-shadow:0 -8px 26px rgba(20,39,68,.2);font-family:var(--sans)}
.gg-msheet.gg-open{transform:translateY(0)}
.gg-msheet-h{display:flex;align-items:center;justify-content:space-between;padding:13px 16px;border-bottom:1px solid var(--grid,#edf1f6)}
.gg-msheet-h b{font-size:.94rem;color:var(--ink,#16223a)}
.gg-msheet-h button{border:0;background:transparent;font-size:1.2rem;cursor:pointer;color:var(--muted,#8590a6);line-height:1}
.gg-msheet-l{flex:1;overflow-y:auto;padding:8px 16px 20px;-webkit-overflow-scrolling:touch}
.gg-mrow{display:flex;gap:11px;align-items:center;padding:10px 0;border-bottom:1px solid var(--grid,#edf1f6);text-decoration:none}
.gg-mrow:last-child{border-bottom:0}
.gg-mrow img{width:46px;height:46px;border-radius:9px;object-fit:contain;background:var(--panel2,#f0f3f8);flex:none}
.gg-mrow .gg-rt{font-size:.78rem;color:var(--ink,#16223a);font-weight:700;line-height:1.4;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.gg-mrow .gg-rp{font-size:.8rem;color:var(--red,#c0492f);font-weight:800;margin-top:2px}
@media(max-width:860px){
  .gg-mbar{display:flex}
  .gg-scrim,.gg-msheet{display:flex}
  .gg-scrim{display:block}
  .gg-fab{bottom:80px}            /* 讓開吸底列，避免兩層疊在一起 */
}
</style>`

/* ── 頂部麵包屑：果果賣場 › iPad 使用教學 › 本篇（購物袋圖示=賣場、書本圖示=教學首頁，靠圖示與層級區分）── */
/* 麵包屑共用前段：果果賣場 › iPad 使用教學 ›。文章頁與標籤頁只差最後一段，
   抽出來共用，兩處才不會各留一份 SVG 各自演化。 */
const CRUMB_HEAD = `<div class="gg-crumb" aria-label="麵包屑導覽">
  <a class="gg-cr gg-shop" href="${C.shop}" target="_blank" rel="noopener" aria-label="前往果果賣場">
    <svg viewBox="0 0 24 24"><path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>果果賣場
  </a>
  <span class="gg-sep" aria-hidden="true">›</span>
  <a class="gg-cr gg-guidehome" href="/guide/" aria-label="回 iPad 使用教學總覽首頁">
    <svg viewBox="0 0 24 24"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>iPad 使用教學
  </a>
  <span class="gg-sep" aria-hidden="true">›</span>
`
const TOPBAR = CRUMB_HEAD + `  <span class="gg-cur">本篇教學</span>
</div>`
/* 標籤頁麵包屑：末段換成主題名（例：果果賣場 › iPad 使用教學 › Apple Pencil）。
   原本頁面自帶的 .crumb 是純文字小字、不 sticky、也沒有賣場入口，
   由 CHROME_CSS 隱藏（只在導外版；中性版不經 Worker，繼續用自帶那條）。 */
function topbarTag(name) {
  return CRUMB_HEAD + `  <span class="gg-cur">${esc(name)}</span>
</div>`
}

/* ── 首頁專用麵包屑：果果賣場 › iPad 使用教學（教學＝目前位置，只給「回賣場」入口）── */
const TOPBAR_HOME = `<div class="gg-crumb" aria-label="麵包屑導覽">
  <a class="gg-cr gg-shop" href="${C.shop}" target="_blank" rel="noopener" aria-label="回果果賣場首頁">
    <svg viewBox="0 0 24 24"><path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>果果賣場
  </a>
  <span class="gg-sep" aria-hidden="true">›</span>
  <span class="gg-cur">iPad 使用教學</span>
</div>`

/* ── 右下浮動鈕：回頂 / LINE / Map / 電話（正規 SVG，純連結、無 JS 也可點）── */
const FLOATING = `<div class="gg-fab" aria-label="快速聯絡">
  <a href="#gg-top" aria-label="回到頂端"><span class="gg-lbl">回到頂端</span>
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#17345f" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V6"/><path d="M6 11l6-6 6 6"/></svg></a>
  <a href="${C.line}" target="_blank" rel="noopener" aria-label="官方 LINE"><span class="gg-lbl">官方 LINE ${C.lineId}</span>
    <svg width="30" height="30" viewBox="0 0 32 32"><circle cx="16" cy="16" r="16" fill="#06C755"/><text x="16" y="20.4" font-family="Arial,Helvetica,sans-serif" font-size="8.6" font-weight="800" fill="#fff" text-anchor="middle" letter-spacing=".4">LINE</text></svg></a>
  <a href="${C.map}" target="_blank" rel="noopener" aria-label="門市地圖"><span class="gg-lbl">門市地圖</span>
    <svg width="24" height="26" viewBox="0 0 24 26"><path d="M12 1C6.9 1 3 5 3 9.9c0 1.8.6 3.4 1.4 4.8L12 25l7.6-10.3c.8-1.4 1.4-3 1.4-4.8C21 5 17.1 1 12 1z" fill="#EA4335"/><circle cx="12" cy="9.9" r="3.4" fill="#fff"/></svg></a>
  <a href="tel:${C.tel.replace(/-/g,'')}" aria-label="客服電話 ${C.tel}"><span class="gg-lbl">客服 ${C.tel}</span>
    <svg width="21" height="21" viewBox="0 0 24 24" fill="#17345f"><path d="M6.6 10.8c1.4 2.8 3.8 5.2 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 1.1.4 2.3.6 3.5.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1C10.6 21 3 13.4 3 4c0-.6.4-1 1-1h3.5c.6 0 1 .4 1 1 0 1.2.2 2.4.6 3.5.1.4 0 .8-.2 1z"/></svg></a>
</div>`

/* ── 頁尾：品牌 + 回賣場 CTA + 信賴條 + 聯絡三欄 ── */
const FOOTER = `<footer class="gg-foot">
  <div class="gg-top">
    <div class="gg-brand">${LOGO}<div><b>果果國際 GUOGUO</b><small>台灣專業 Apple 福利機供應商</small></div></div>
    <a class="gg-shop" href="${C.shop}" target="_blank" rel="noopener">
      <svg viewBox="0 0 24 24"><path d="M3 4h2l2.3 11.4a1.6 1.6 0 0 0 1.6 1.3h8.3a1.6 1.6 0 0 0 1.6-1.3L20.5 7H6.2"/><circle cx="9.5" cy="20" r="1.2"/><circle cx="17.5" cy="20" r="1.2"/></svg>回果果賣場逛逛
    </a>
  </div>
  <div class="gg-trust"><span><b>40</b> 道專業檢測</span><span>資訊透明・缺點揭露</span><span>最長 <b>1 年</b> 保固</span><span>買機 <b>教你用</b>・終身售後</span></div>
  <div class="gg-cols">
    <div class="gg-col"><h5>聯絡我們</h5>
      <a href="${C.line}" target="_blank" rel="noopener">${I.chat} LINE ${C.lineId}</a>
      <a href="tel:${C.tel.replace(/-/g,'')}">${I.phone} ${C.tel}</a>
      <a href="mailto:${C.email}">${I.mail} ${C.email}</a>
    </div>
    <div class="gg-col"><h5>門市・時間</h5>
      <a href="${C.map}" target="_blank" rel="noopener">${I.pin} 台北文山・景興路23巷6弄11號4樓</a>
      <span class="gg-line2">${I.clock} 客服時間 ${C.hours}</span>
    </div>
    <div class="gg-col"><h5>更多</h5>
      <a href="${C.stock}" target="_blank" rel="noopener">${I.box} 查即時庫存</a>
      <a href="${C.fb}" target="_blank" rel="noopener">${I.fb} Facebook 粉專</a>
    </div>
  </div>
  <div class="gg-copy"><span>© 果果國際 GUOGUO INTERNATIONAL</span><span>讓消費者安心網購二手 3C，是我們的使命</span></div>
</footer>`
