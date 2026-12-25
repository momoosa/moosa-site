// Zero-dependency static site builder.
//   node build.mjs           -> writes ./dist, leaving out anything still marked [LIKE THIS]
//   node build.mjs --serve   -> builds, serves http://localhost:4173, rebuilds on change, shows placeholders
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { readShop, readLinks, stamp } from './prints.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const P = (...a) => path.join(ROOT, ...a);
const PREVIEW = process.argv.includes('--serve');
const PORT = Number(process.env.PORT) || 4173;
const PLACEHOLDER = /\[[A-Z][A-Z0-9 &·,:\-]{2,}\]/;
// Unfinished bits show up in the preview but never in the published build.
const publish = html => (PREVIEW || !PLACEHOLDER.test(html) ? html : '');

// ---------- helpers ----------
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const list = v => (Array.isArray(v) ? v : v ? [v] : []);

// Tiny front matter parser: `key: value` and `key:` followed by `  - item` lines.
export function parse(src) {
  src = src.replace(/\r\n/g, '\n');
  const m = src.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!m) return { data: {}, body: src.trim() };
  const data = {};
  let key = null;
  for (const line of m[1].split('\n')) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const li = line.match(/^\s+-\s+(.*)$/);
    if (li && key) { (Array.isArray(data[key]) ? data[key] : (data[key] = [])).push(li[1].trim()); continue; }
    const kv = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (kv) { key = kv[1]; const v = kv[2].trim(); data[key] = v === '' ? [] : v.replace(/^["']|["']$/g, ''); }
  }
  return { data, body: m[2].trim() };
}

// Tiny markdown: paragraphs, ## headings, - lists, **bold**, *italic*, ==highlight==, [links](url)
function inline(s) {
  return esc(s)
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>')
    .replace(/==([^=]+)==/g, '<mark>$1</mark>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>');
}
function md(src) {
  return src.split(/\n{2,}/).map(block => {
    block = block.trim();
    if (!block) return '';
    if (/^##\s/.test(block)) return `<h2>${inline(block.replace(/^##\s+/, ''))}</h2>`;
    if (/^-\s/.test(block)) return `<ul>${block.split('\n').map(l => `<li>${inline(l.replace(/^-\s+/, ''))}</li>`).join('')}</ul>`;
    return `<p>${inline(block.replace(/\n/g, ' '))}</p>`;
  }).join('\n');
}

const readDir = (dir, ext = '.md') =>
  fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith(ext)).sort() : [];

// ---------- build ----------
function build() {
  const warnings = [];
  const load = dir => readDir(P(dir)).map(f => ({ slug: f.replace(/\.md$/, ''), ...parse(fs.readFileSync(P(dir, f), 'utf8')) }));
  const site = parse(fs.readFileSync(P('content/site.md'), 'utf8')).data;
  const apps = load('content/apps');
  const cards = load('content/cards').map(c => {
    if (c.data.type !== 'app') return c;
    // App cards take everything from content/apps/<app>.md; the card file can override any field.
    const app = apps.find(a => a.slug === c.data.app);
    if (!app) throw new Error(`content/cards/${c.slug}.md: no file content/apps/${c.data.app}.md`);
    return { data: { ...app.data, link: `apps/${app.slug}/`, ...c.data }, body: c.body || app.data.tagline || '' };
  });
  const nav = cards.filter(c => c.data.type === 'app').map(c => `${c.data.title} | ${c.data.link}`);

  // The print shop. The page is published only once every price, checkout link and [PLACEHOLDER] is filled in.
  const printsFile = P('content/prints.md');
  const prints = fs.existsSync(printsFile) ? parse(fs.readFileSync(printsFile, 'utf8')) : null;
  let shop = null, shopOpen = false;
  if (prints) {
    shop = readShop(prints.data);
    const links = readLinks(P('content/print-links.json'));
    for (const i of shop.items) { const l = links[i.id]; if (l && i.cents && l.stamp === stamp(i, shop)) { i.url = l.url; i.live = l.mode === 'live'; } }
    const todo = [...new Set(`${JSON.stringify(prints.data)}\n${prints.body}`.match(new RegExp(PLACEHOLDER, 'g')) || [])];
    const waiting = shop.items.filter(i => !i.live).length;
    if (waiting) todo.push(`${waiting} live checkout links (npm run stripe)`);
    if (!shop.items.length) todo.push('photos and sizes');
    shopOpen = !todo.length;
    if (!shopOpen) warnings.push(`prints page left out until it has: ${todo.join(', ')}`);
  }
  const showShop = prints && (PREVIEW || shopOpen);
  if (showShop) nav.push(`${prints.data.title} | prints/`);
  site.year = new Date().getFullYear();
  site.years = site.since ? site.year - Number(site.since) : '';

  const sub = s => String(s).replace(/\{\{(\w+)\}\}/g, (_, k) => (site[k] ?? `{{${k}}}`));
  const url = (u, root) => {
    u = sub(u);
    if (/^(https?:|mailto:|tel:|#)/.test(u) || u.startsWith('[')) return u;
    return root + u.replace(/^\//, '');
  };
  const img = (src, root, alt = '') => {
    if (!fs.existsSync(P('static', src))) warnings.push(`static/${src} is missing`);
    return `<img src="${esc(url(src, root))}" alt="${esc(alt)}">`;
  };
  // `icon: momentum` is templates/icons/momentum.svg; `icon: apps/momentum.png` is an image in static/.
  const icon = (name, root) => {
    if (!name) return '';
    if (/\.\w+$/.test(name)) return img(name, root);
    const f = P('templates/icons', `${name}.svg`);
    if (!fs.existsSync(f)) { warnings.push(`missing icon "${name}"`); return ''; }
    return fs.readFileSync(f, 'utf8');
  };
  // What fills an app's card and page header: a video, a real screenshot or a drawing from templates/visuals.
  const visual = (d, root) => {
    if (d.video) {
      // Safari only plays video from a server that sends it in parts, which Cloudflare's static hosting doesn't, so the script in shell() loads the whole file.
      // The still next to it (same name, .jpg) shows until the video plays, and instead of it for people who ask for less motion.
      const still = d.video.replace(/\.\w+$/, '.jpg');
      for (const f of [d.video, still]) if (!fs.existsSync(P('static', f))) warnings.push(`static/${f} is missing`);
      const v = `<video muted loop playsinline preload="none" poster="${esc(url(still, root))}" data-src="${esc(url(d.video, root))}" aria-label="${esc(`${d.title} in use`)}"></video>`;
      return d.frame === 'none' ? `<div class="film">${v}</div>` : `<div class="phone shot">${v}</div>`;
    }
    if (d.screenshot) return `<div class="phone shot">${img(d.screenshot, root, `${d.title} screenshot`)}</div>`;
    const name = d.visual;
    if (!name) return '';
    const f = P('templates/visuals', `${name}.html`);
    if (!fs.existsSync(f)) { warnings.push(`missing visual "${name}"`); return ''; }
    return fs.readFileSync(f, 'utf8');
  };
  const btn = (spec, root) => {
    const [label, href, style = 'secondary'] = spec.split('|').map(s => s.trim());
    if (/\.pdf$/i.test(href) && !/^https?:/.test(href) && !fs.existsSync(P('static', href))) {
      warnings.push(`static/${href} is missing, so its button is hidden`);
      return '';
    }
    const dl = /\.pdf$/i.test(href) ? ' download' : '';
    const html = `<a class="btn btn-${style}" href="${esc(url(href, root))}"${dl}>${esc(sub(label))}</a>`;
    if (!publish(html)) warnings.push(`"${label}" button left out: ${sub(href)}`);
    return publish(html);
  };
  const btns = (v, root) => { const html = list(v).map(b => btn(b, root)).join(''); return html && `<div class="btns">${html}</div>`; };
  // The frosted bar at the bottom of a card: icon, name, subtitle and a small button.
  const strip = (d, root, cta) => `<div class="st"><div class="ic">${icon(d.icon, root)}</div><div class="sn"><b>${esc(d.name || d.title)}</b><span>${esc(sub(d.strip || ''))}</span></div>${cta}</div>`;
  const pill = (label, href, root) => publish(`<a class="get" href="${esc(url(href, root))}">${esc(label)}</a>`);
  // `background: #a, #b, #c` becomes a gradient (one colour stays flat); `text: dark` is for light backgrounds.
  const paint = d => {
    const c = String(d.background || '').split(',').map(s => s.trim()).filter(Boolean);
    return c.length ? `background:${c.length > 1 ? `linear-gradient(168deg,${c.join(',')})` : c[0]};` : '';
  };

  // Until `store:` is a real link, the App Store buttons say "Coming soon" and can't be clicked.
  const inStore = d => /^https?:/.test(d.store || '');

  const look = d => `${d.text === 'dark' ? 'on-light' : 'keep-dark'}${d.glow ? ` glow-${d.glow}` : ''}`;

  // ----- shell -----
  const shell = ({ title, description, root, body, extraCss = '' }) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<link rel="icon" href="${root}favicon.svg" type="image/svg+xml">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap">
<script>(function(){var t;try{t=localStorage.getItem('theme')}catch(e){}document.documentElement.dataset.theme=t||(matchMedia('(prefers-color-scheme: light)').matches?'light':'dark')})()</script>
<link rel="stylesheet" href="${root}style.css">
${extraCss ? `<style>${extraCss}</style>` : ''}
</head>
<body>
<header class="nav"><div class="bar glass">
<a class="brand" href="${root}index.html">${esc(site.name)}</a>
<div class="navlinks"><span class="nvl">${nav.map(n => { const [l, u] = n.split('|').map(s => s.trim()); return `<a href="${esc(url(u, root))}">${esc(l)}</a>`; }).join('')}</span><button class="tt" type="button" aria-label="Switch between light and dark"><svg class="moon" viewBox="0 0 24 24"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/></svg><svg class="sun" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg></button>${site.cv ? btn(`Download CV | ${site.cv} | primary btn-sm`, root) : ''}</div>
</div></header>
${body}
<footer class="foot"><span>© ${site.year} ${esc(site.name)}</span><span>${esc(site.tagline || '')}</span></footer>
<script>if(!matchMedia('(prefers-reduced-motion: reduce)').matches){var o=new IntersectionObserver(function(es){es.forEach(function(e){var v=e.target;v.seen=e.isIntersecting;if(!v.seen)return v.pause();if(v.src)return void v.play().catch(function(){});if(v.wait)return;v.wait=1;fetch(v.dataset.src).then(function(r){if(!r.ok)throw r;return r.blob()}).then(function(b){v.src=URL.createObjectURL(b);if(v.seen)v.play().catch(function(){})}).catch(function(){})})});document.querySelectorAll('.art video,.app-visual video').forEach(function(v){o.observe(v)})}</script>
<script>document.querySelector('.tt').addEventListener('click',function(){var d=document.documentElement.dataset;d.theme=d.theme==='light'?'dark':'light';try{localStorage.setItem('theme',d.theme)}catch(e){}})</script>
</body>
</html>
`;

  // ----- drone / media card -----
  let mediaCss = '';
  const mediaCard = (d, root) => {
    // No `media:` list? Use every file in static/drone/, captioned by its file name.
    const files = fs.existsSync(P('static/drone')) ? fs.readdirSync(P('static/drone')).filter(f => /\.(jpe?g|png|webp|avif|mp4|webm|mov)$/i.test(f)).sort() : [];
    for (const f of files) {
      const mb = fs.statSync(P('static/drone', f)).size / 1e6;
      if (mb > (/\.(mp4|webm|mov)$/i.test(f) ? 10 : 1)) warnings.push(`static/drone/${f} is ${mb.toFixed(1)} MB: shrink it before publishing`);
    }
    const auto = files.map(f => { if (/^(DJI|IMG|DSC)[-_]?\d/i.test(f)) return `drone/${f}`; /* camera name: no caption */ const n = f.replace(/\.\w+$/, '').replace(/^\d+[-_ ]*/, '').replace(/[-_]+/g, ' ').trim(); return `drone/${f} | ${n.charAt(0).toUpperCase()}${n.slice(1)}`; });
    const items = (list(d.media).length ? list(d.media) : auto).map(m => { const [src, cap = ''] = m.split('|').map(s => s.trim()); return { src, cap }; });
    const placeholders = [
      'linear-gradient(160deg,#0B3A52,#1F7A9C 45%,#F2B880)', 'linear-gradient(200deg,#1B2B1F,#3E6B45 50%,#A9C48B)',
      'linear-gradient(170deg,#1D1B3A,#5A3E7A 55%,#E58A6B)', 'linear-gradient(190deg,#0A1A2B,#2A5A7A 50%,#9ED3E6)'];
    const slides = items.length ? items : placeholders.map((g, i) => ({ g, cap: `[DRONE ${i % 2 ? 'VIDEO' : 'PHOTO'} ${i + 1}]`, ph: true }));
    const N = slides.length, secs = Number(d.seconds || 6), T = N * secs;
    if (N > 1) {
      const step = 100 / N, fade = Math.min(4, step / 4);
      mediaCss = `.slide{animation:sfade ${T}s infinite;animation-delay:calc(var(--i) * ${secs}s - 1s)}.dot{animation:sdot ${T}s infinite;animation-delay:calc(var(--i) * ${secs}s - 1s)}
@keyframes sfade{0%{opacity:0}${fade}%{opacity:1}${step}%{opacity:1}${(step + fade).toFixed(2)}%{opacity:0}100%{opacity:0}}
@keyframes sdot{0%{background:rgba(255,255,255,.35)}${fade}%{background:#fff}${step}%{background:#fff}${(step + fade).toFixed(2)}%{background:rgba(255,255,255,.35)}100%{background:rgba(255,255,255,.35)}}`;
    }
    const slide = (s, i) => {
      let inner;
      if (s.ph) inner = `<span class="ph">${esc(s.cap)}</span>`;
      else if (/\.(mp4|webm|mov)$/i.test(s.src)) inner = `<video src="${esc(url(s.src, root))}" muted loop playsinline autoplay preload="metadata"></video>`;
      else inner = `<img src="${esc(url(s.src, root))}" alt="${esc(s.cap)}" loading="lazy">`;
      const kind = /VIDEO|\.(mp4|webm|mov)$/i.test(s.ph ? s.cap : s.src) ? 'VIDEO' : 'PHOTO';
      const cap = !s.ph && s.cap ? `<span class="cap glass">${esc(s.cap)}</span>` : '';
      return `<div class="slide${N === 1 ? ' on' : ''}" style="--i:${i};${s.g ? `background:${s.g}` : ''}">${inner}<span class="pill glass">${kind}</span>${cap}</div>`;
    };
    return `<div class="slides">${slides.map(slide).join('')}</div><div class="shade"></div>
<div class="tx"><p class="label">${esc(d.kicker || '')}</p><h2 class="tl">${esc(d.title || '')}</h2></div>
${N > 1 ? `<div class="dots glass">${slides.map((_, i) => `<span class="dot" style="--i:${i}"></span>`).join('')}</div>` : ''}`;
  };

  // ----- cards -----
  const card = (c, root) => {
    const d = c.data, type = d.type || 'text';
    const [w, h] = String(d.size || '4x3').split('x');
    const style = `--w:${Number(w)};--h:${Number(h)};${paint(d)}`;
    const text = c.body ? inline(sub(c.body)).replace(/\n/g, '<br>') : '';
    switch (type) {
      case 'hero':
        return `<section class="top"><div>${d.kicker ? `<p class="label">${esc(d.kicker)}</p>` : ''}<h1>${esc(d.title)}</h1><p class="lede">${text}</p>${btns(d.buttons, root)}</div>${d.avatar ? `<div class="av" aria-hidden="true">${esc(d.avatar)}</div>` : ''}</section>`;
      case 'app': {
        const cta = inStore(d) ? pill(d.cta || 'Get', d.store, root) : '<span class="get soon">Coming soon</span>';
        return `<article class="tc ${look(d)}" style="${style}"><a class="tc-link" href="${esc(url(d.link, root))}" aria-label="${esc(d.title)}"></a><div class="tx"><p class="label">${esc(d.kicker || '')}</p><h2 class="tl">${esc(d.title)}</h2><p class="sb">${text}</p></div><div class="art">${visual(d, root)}</div>${strip(d, root, cta)}</article>`;
      }
      case 'media': {
        const pills = list(d.buttons).map(b => { const [label, href] = b.split('|').map(s => s.trim()); return pill(label, href, root); });
        if (showShop) pills.unshift(pill('Buy prints', 'prints/', root));
        return `<article class="tc tc-media keep-dark" style="${style}">${mediaCard(d, root)}${strip(d, root, pills.join(''))}</article>`;
      }
      case 'contact': {
        const b = list(d.buttons).map(x => btn(x, root)).join('');
        return b && `<div class="cta-row">${b}</div>`;
      }
      default: {
        const pills = list(d.buttons).map(b => { const [label, href] = b.split('|').map(s => s.trim()); return pill(label, href, root); }).join('');
        return `<article class="tc tc-text${d.grad ? ` grad-${d.grad}` : ''}" style="${style}"><div class="tx"><p class="label">${esc(d.kicker || '')}</p><h2 class="tl">${text}</h2>${d.note ? `<p class="sb">${esc(sub(d.note))}</p>` : ''}${pills && `<div class="pills">${pills}</div>`}</div></article>`;
      }
    }
  };

  fs.rmSync(P('dist'), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); // retries: a running preview may be writing here
  fs.mkdirSync(P('dist'), { recursive: true });
  fs.cpSync(P('static'), P('dist'), { recursive: true });

  const write = (rel, html) => {
    const f = P('dist', rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, html);
    for (const m of new Set(html.match(new RegExp(PLACEHOLDER, 'g')) || [])) warnings.push(`${rel}: placeholder ${m}`);
  };

  // home
  const hasMedia = cards.some(c => c.data.type === 'media');
  mediaCss = '';
  const render = test => cards.filter(c => test(c.data.type)).map(c => {
    const html = publish(card(c, './'));
    if (!html) warnings.push(`home page: "${c.data.title || c.data.kicker || c.data.type}" left out until it is filled in`);
    return html;
  }).filter(Boolean).join('\n');
  const heroHtml = render(t => t === 'hero');
  const cardsHtml = render(t => t !== 'hero' && t !== 'contact');
  const contactHtml = render(t => t === 'contact');
  write('index.html', shell({
    title: site.title || site.name, description: site.description || '', root: './', extraCss: hasMedia ? mediaCss : '',
    body: `${heroHtml}\n<main class="wrap"><div class="grid">\n${cardsHtml}\n</div>\n${contactHtml}</main>`,
  }));

  // app pages
  for (const { slug, data: d, body } of apps) {
    const root = '../../';
    const unfinished = `${list(d.facts).join('\n')}\n${body}`.match(new RegExp(PLACEHOLDER, 'g')) || [];
    for (const m of new Set(unfinished)) warnings.push(`apps/${slug}.md: ${m} still to fill in`);
    const parts = sub(body).split(/\n(?=##\s)/);
    const intro = parts[0].startsWith('##') ? '' : parts.shift();
    const tiles = parts.map(p => { const [h, ...rest] = p.split('\n'); return publish(`<section class="tile"><h2>${inline(h.replace(/^##\s+/, ''))}</h2>${md(rest.join('\n').trim())}</section>`); }).join('\n');
    const facts = list(d.facts).map(x => { const [k, v] = x.split('|').map(s => s.trim()); return publish(`<div class="fact"><p class="label">${esc(k)}</p><p>${esc(v)}</p></div>`); }).join('');
    write(`apps/${slug}/index.html`, shell({
      title: `${d.title} · ${site.name}`, description: d.tagline || '', root,
      body: `<main class="wrap">
<section class="app-hero"><div class="app-intro"><p class="label">${esc(d.kicker || '')}</p><h1>${esc(d.title)}</h1><p class="lede">${esc(d.tagline || '')}</p>${md(intro)}
<div class="btns">${inStore(d) ? btn(`View on the App Store|${d.store}|primary`, root) : '<span class="btn btn-secondary soon">Coming soon</span>'}${btn(`All work|index.html|secondary`, root)}</div></div>
<div class="app-visual ${look(d)}" style="${paint(d)}">${visual(d, root)}</div></section>
${facts ? `<div class="facts">${facts}</div>` : ''}
<div class="sections">${tiles}</div>
</main>`,
    }));
  }

  // prints page
  if (showShop) {
    const root = '../', d = prints.data;
    const buy = i => i.url
      ? `<a class="size" href="${esc(i.url)}" aria-label="${esc(`Buy ${i.title}, ${i.size}, ${i.price}`)}"><span>${esc(i.size)}</span><b>${esc(i.price)}</b><i>Buy</i></a>`
      : `<span class="size soon"><span>${esc(i.size)}</span><b>${esc(i.price)}</b><i>Soon</i></span>`;
    const items = shop.photos.map(p => `<article class="print">${img(p.src, root, p.title).replace('<img ', '<img loading="lazy" ')}<div><h2>${esc(p.title)}</h2>${shop.items.filter(i => i.src === p.src).map(buy).join('')}</div></article>`).join('\n');
    const tiles = sub(prints.body).split(/\n(?=##\s)/).map(t => { const [h, ...rest] = t.split('\n'); return `<section class="tile"><h2>${inline(h.replace(/^##\s+/, ''))}</h2>${md(rest.join('\n').trim())}</section>`; }).join('\n');
    write('prints/index.html', shell({
      title: `${d.title} · ${site.name}`, description: d.tagline || '', root,
      body: `<section class="top"><div><p class="label">${esc(d.kicker || '')}</p><h1>${esc(d.title)}</h1><p class="lede">${esc(d.tagline || '')}</p></div></section>
<main class="wrap"><div class="prints">
${items}
</div>
<div class="sections">${tiles}</div>
</main>`,
    }));
  }

  console.log(`built ${cards.length} cards, ${apps.length} app pages -> dist/`);
  for (const w of [...new Set(warnings)]) console.log('  ! ' + w);
}

// ---------- cli ----------
const RUN = process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
if (RUN) build();
if (RUN && PREVIEW) {
  const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.mp4': 'video/mp4', '.webm': 'video/webm', '.svg': 'image/svg+xml' };
  http.createServer((req, res) => {
    let p = decodeURIComponent(req.url.split('?')[0]);
    if (p.endsWith('/')) p += 'index.html';
    const f = path.join(P('dist'), p);
    if (!f.startsWith(P('dist')) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  }).listen(PORT, () => console.log(`serving http://localhost:${PORT}`));
  let t;
  for (const d of ['content', 'templates', 'static']) {
    try { fs.watch(P(d), { recursive: true }, () => { clearTimeout(t); t = setTimeout(() => { try { build(); } catch (e) { console.error(e.message); } }, 150); }); } catch { /* no recursive watch: restart to rebuild */ }
  }
}
