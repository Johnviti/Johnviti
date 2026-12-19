// Desenha todos os cards (claro e escuro) em profile/cards/, escreve o README.md
// e uma página de preview local. Só usa CSS keyframes dentro de cada SVG.
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import sharp from 'sharp';
import subsetFont from 'subset-font';
import * as si from 'simple-icons';

const ROOT = path.resolve(import.meta.dirname, '..');
const require = createRequire(import.meta.url);
const OUT = process.env.CARDS_OUT ? path.resolve(process.env.CARDS_OUT) : path.join(ROOT, 'profile/cards');
const STATIC = process.env.STATIC === '1'; // só para conferir visualmente (sem animação)
const cfg = JSON.parse(await fs.readFile(path.join(ROOT, 'profile/config.json'), 'utf8'));

/* ---------- cores ---------- */
const THEMES = {
  light: { bg: '#FBF3EC', border: '#EAD3CC', text: '#1E0B0C', sub: '#7A5E5A', sq: ['#F1E2DD', '#F7C6BF', '#F08A80', '#E1141A', '#9A0B10'], page: '#ffffff' },
  dark: { bg: '#140A0B', border: '#2E1A1C', text: '#FBF3EC', sub: '#A98F8B', sq: ['#24100F', '#5A0D12', '#9A1218', '#E1141A', '#FF5A5E'], page: '#0d1117' }
};
const mix = (a, b, t) => {
  const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('');
};
// 7 tons do acento (0 = vazio)
const shades7 = (T) => [T.sq[0], T.sq[1], T.sq[2], mix(T.sq[2], T.sq[3], 0.5), T.sq[3], mix(T.sq[3], T.sq[4], 0.5), T.sq[4]];

/* ---------- utilidades ---------- */
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const unesc = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
const f2 = (n) => Math.round(n * 100) / 100;
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hash7 = (s) => {
  let h = 2166136261;
  for (const ch of s) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619) >>> 0; }
  return h.toString(16).padStart(8, '0').slice(0, 7);
};
function wrapText(text, max, lines = 3) {
  const out = []; let cur = '';
  for (const w of text.split(/\s+/)) {
    if ((cur + ' ' + w).trim().length > max) { out.push(cur); cur = w; } else cur = (cur + ' ' + w).trim();
  }
  if (cur) out.push(cur);
  if (out.length > lines) { out.length = lines; out[lines - 1] = out[lines - 1].replace(/.{1}$/, '…'); }
  return out;
}

/* ---------- animação: o card constrói, segura, limpa e repete ---------- */
const FROM = { pop: 'scale(.2)', flip: 'scaleX(0)', drop: 'translateY(-34px)', grow: 'scaleY(0)', slide: 'translateX(-28px)', fade: 'none' };
class Anim {
  constructor(D, hold, kind = 'pop') { this.D = D; this.hold = hold; this.kind = kind; this.map = new Map(); }
  c(delay = 0, kind = this.kind) {
    const s = Math.round(delay * 20) / 20;
    const key = `${kind}${s}`;
    if (!this.map.has(key)) this.map.set(key, { id: this.map.size, s, kind });
    return `an k${this.map.get(key).id}`;
  }
  css() {
    const p = (t) => f2((t / this.D) * 100);
    let out = '';
    for (const { id, s, kind } of this.map.values()) {
      const t0 = s, t1 = s + 0.45, t2 = Math.max(t1, this.hold + s * 0.5), t3 = t2 + 0.6;
      if (t3 > this.D) throw new Error(`Animação longa demais (${t3}s > ${this.D}s)`);
      const F = FROM[kind];
      out += `@keyframes k${id}{0%,${p(t0)}%{opacity:0;transform:${F}}${p(t1)}%,${p(t2)}%{opacity:1;transform:none}${p(t3)}%,100%{opacity:0;transform:${F}}}`;
      out += `.k${id}{animation:k${id} ${this.D}s cubic-bezier(.2,.8,.2,1) infinite both}`;
    }
    return out;
  }
}

/* ---------- fonte (JetBrains Mono, só com as letras usadas) ---------- */
const fontDir = path.join(path.dirname(require.resolve('@fontsource/jetbrains-mono/package.json')), 'files');
const fontSrc = {
  JB: await fs.readFile(path.join(fontDir, 'jetbrains-mono-latin-400-normal.woff2')),
  JBB: await fs.readFile(path.join(fontDir, 'jetbrains-mono-latin-700-normal.woff2'))
};
async function fontCss(chars) {
  let css = '';
  for (const [fam, buf] of Object.entries(fontSrc)) {
    const sub = await subsetFont(buf, chars, { targetFormat: 'woff2' });
    css += `@font-face{font-family:${fam};src:url(data:font/woff2;base64,${Buffer.from(sub).toString('base64')}) format('woff2')}`;
  }
  return css;
}

/* ---------- moldura comum ---------- */
async function wrap({ w, h, body, theme, anim, sample = false, label, extraCss = '', noFrame = false }) {
  const T = THEMES[theme];
  const sh = shades7(T);
  const texts = [...body.matchAll(/>([^<>]+)</g)].map((m) => unesc(m[1])).join('') + ' Sample data0123456789';
  const chars = [...new Set(texts)].join('');
  const css =
    (await fontCss(chars)) +
    `text{font-family:JB,'JetBrains Mono',ui-monospace,Menlo,Consolas,monospace;fill:${T.text}}` +
    `.b{font-family:JBB,JB,'JetBrains Mono',ui-monospace,monospace;font-weight:700}.s{fill:${T.sub}}.m{text-anchor:middle}.e{text-anchor:end}` +
    sh.map((c, i) => `.c${i}{fill:${c}}`).join('') +
    `.t{fill:${T.text}}.bg{fill:${T.bg}}` +
    `.an{transform-box:fill-box;transform-origin:center}.og{transform-origin:50% 100%}` +
    (anim ? anim.css() : '') +
    extraCss +
    `@media (prefers-reduced-motion:reduce){.an,.rm{animation:none!important;opacity:1!important;transform:none!important}}` +
    (STATIC ? `.an,.rm{animation:none!important;opacity:1!important;transform:none!important}` : '');
  const frame = noFrame ? '' : `<rect x=".5" y=".5" width="${w - 1}" height="${h - 1}" rx="16" fill="${T.bg}" stroke="${T.border}"/>`;
  const tag = sample ? `<text class="s e" x="${w - 24}" y="34" font-size="14">Sample data</text>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}"><title>${esc(label)}</title><style>${css}</style>${frame}${body}${tag}</svg>`;
}
const sq = (x, y, s, cls, rx = 2.5) => `<rect x="${f2(x)}" y="${f2(y)}" width="${s}" height="${s}" rx="${rx}" class="${cls}"/>`;

/* ---------- dados (reais ou de exemplo) ---------- */
let data = null;
try { data = JSON.parse(await fs.readFile(path.join(ROOT, 'profile/data/github.json'), 'utf8')); } catch {}
const sample = !data;
if (!data) {
  const r = rng(7);
  const weeks = [];
  const end = new Date(); end.setUTCHours(0, 0, 0, 0);
  const start = new Date(end); start.setUTCDate(start.getUTCDate() - 52 * 7 - end.getUTCDay());
  let total = 0;
  for (let w = 0; w < 53; w++) {
    const days = [];
    for (let d = 0; d < 7; d++) {
      const dt = new Date(start); dt.setUTCDate(start.getUTCDate() + w * 7 + d);
      if (dt > end) continue;
      const burst = Math.sin(w / 4) > -0.3 ? 0.7 : 0.35;
      const count = r() < burst ? Math.floor(r() * r() * 14) : 0;
      total += count;
      days.push({ date: dt.toISOString().slice(0, 10), count, level: count === 0 ? 0 : count < 3 ? 1 : count < 6 ? 2 : count < 10 ? 3 : 4 });
    }
    weeks.push(days);
  }
  data = {
    totals: { commits: 1250, prs: 87, issues: 14, stars: 8, repos: 42, followers: 6 },
    calendar: { total, weeks },
    languages: [{ name: 'JavaScript', size: 34 }, { name: 'PHP', size: 22 }, { name: 'TypeScript', size: 18 }, { name: 'Python', size: 14 }, { name: 'Outras', size: 12 }]
  };
}

/* ---------- ícones ---------- */
function icon(key, x, y, size, cls) {
  const k = size / 24;
  if (key === 'linkedin') return `<g><rect x="${x}" y="${y}" width="${size}" height="${size}" rx="${f2(size * 0.16)}" class="${cls}"/><text class="b bgf" x="${f2(x + size / 2)}" y="${f2(y + size * 0.72)}" font-size="${f2(size * 0.62)}" text-anchor="middle" style="fill:var(--bgc)">in</text></g>`;
  if (key === 'portfolio') {
    return `<g transform="translate(${x} ${y}) scale(${f2(k)})" fill="none" stroke-width="2" stroke-linecap="round" class="strk ${cls}"><circle cx="12" cy="12" r="9.5"/><ellipse cx="12" cy="12" rx="4" ry="9.5"/><path d="M2.5 12h19"/></g>`;
  }
  const i = si[key];
  if (!i) throw new Error(`Ícone não encontrado: ${key}`);
  return `<path transform="translate(${x} ${y}) scale(${f2(k)})" d="${i.path}" class="${cls}"/>`;
}

/* ========== 1. HEADER ========== */
const FONT5 = {
  A: '.###.|#...#|#...#|#####|#...#|#...#|#...#', B: '####.|#...#|#...#|####.|#...#|#...#|####.', C: '.####|#....|#....|#....|#....|#....|.####',
  D: '####.|#...#|#...#|#...#|#...#|#...#|####.', E: '#####|#....|#....|####.|#....|#....|#####', F: '#####|#....|#....|####.|#....|#....|#....',
  G: '.####|#....|#....|#..##|#...#|#...#|.###.', H: '#...#|#...#|#...#|#####|#...#|#...#|#...#', I: '#####|..#..|..#..|..#..|..#..|..#..|#####',
  J: '..###|...#.|...#.|...#.|...#.|#..#.|.##..', K: '#...#|#..#.|#.#..|##...|#.#..|#..#.|#...#', L: '#....|#....|#....|#....|#....|#....|#####',
  M: '#...#|##.##|#.#.#|#.#.#|#...#|#...#|#...#', N: '#...#|##..#|##..#|#.#.#|#..##|#..##|#...#', O: '.###.|#...#|#...#|#...#|#...#|#...#|.###.',
  P: '####.|#...#|#...#|####.|#....|#....|#....', Q: '.###.|#...#|#...#|#...#|#.#.#|#..#.|.##.#', R: '####.|#...#|#...#|####.|#.#..|#..#.|#...#',
  S: '.####|#....|#....|.###.|....#|....#|####.', T: '#####|..#..|..#..|..#..|..#..|..#..|..#..', U: '#...#|#...#|#...#|#...#|#...#|#...#|.###.',
  V: '#...#|#...#|#...#|#...#|#...#|.#.#.|..#..', W: '#...#|#...#|#...#|#.#.#|#.#.#|##.##|#...#', X: '#...#|#...#|.#.#.|..#..|.#.#.|#...#|#...#',
  Y: '#...#|#...#|.#.#.|..#..|..#..|..#..|..#..', Z: '#####|....#|...#.|..#..|.#...|#....|#####', ' ': '.....|.....|.....|.....|.....|.....|.....'
};

async function avatarLevels(file, theme) {
  const img = sharp(path.join(ROOT, file));
  const { width: iw, height: ih, hasAlpha } = await img.metadata();
  const side = Math.round(Math.min(iw, ih) * 0.86);
  const crop = { left: Math.round((iw - side) / 2), top: Math.round((ih - side) * (hasAlpha ? 0.2 : 0.4)), width: side, height: side };
  const ext = img.extract(crop).resize(40, 40);
  const { data: rgb } = await ext.clone().ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const px = new Uint8Array(1600), keep = new Uint8Array(1600);
  const inside = (i) => { const x = (i % 40) - 19.5, y = ((i / 40) | 0) - 20.5; return (x / 20) ** 2 + (y / 20.5) ** 2 <= 1; };
  for (let i = 0; i < 1600; i++) {
    const R = rgb[i * 4], G = rgb[i * 4 + 1], B = rgb[i * 4 + 2], A = rgb[i * 4 + 3];
    const lum = 0.299 * R + 0.587 * G + 0.114 * B, sat = Math.max(R, G, B) - Math.min(R, G, B);
    px[i] = lum;
    // rosto = pele (saturada, quente) ou cabelo/barba (escuro); parede cinza e claridade saem
    keep[i] = hasAlpha ? (A > 140 ? 1 : 0) : inside(i) && lum < 235 && ((sat > 24 && R >= G && G >= B - 6) || lum < 120) ? 1 : 0;
  }
  // limpeza: remove pixels isolados e preenche buracos de 1 pixel
  for (let pass = 0; pass < 2; pass++) {
    const next = keep.slice();
    for (let i = 0; i < 1600; i++) {
      const x = i % 40, y = (i / 40) | 0; let n = 0;
      for (const [dx, dy] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,-1],[1,-1],[-1,1]]) { const xx = x + dx, yy = y + dy; if (xx >= 0 && xx < 40 && yy >= 0 && yy < 40) n += keep[yy * 40 + xx]; }
      if (keep[i] && n < 3) next[i] = 0; else if (!keep[i] && n >= 6 && inside(i)) next[i] = 1;
    }
    keep.set(next);
  }
  const fg = [...px].filter((v, i) => keep[i]).sort((a, b) => a - b);
  const lo = fg[Math.floor(fg.length * 0.04)] ?? 0, hi = fg[Math.floor(fg.length * 0.96)] ?? 255;
  return [...px].map((v, i) => {
    if (!keep[i]) return 0;
    const n = Math.min(1, Math.max(0, (v - lo) / Math.max(1, hi - lo)));
    // claro: o escuro vira mais forte; escuro: o claro vira mais forte (sempre lê como rosto)
    return 1 + Math.round((theme === 'dark' ? n : 1 - n) * 5);
  });
}

async function headerCard(theme) {
  const a = new Anim(14, 9.5);
  const W = 1280, H = 420;
  let b = '';
  const lv = await avatarLevels(cfg.avatar, theme);
  for (let i = 0; i < 1600; i++) {
    if (!lv[i]) continue;
    const x = i % 40, y = (i / 40) | 0;
    b += sq(30 + x * 10, 10 + y * 10, 9, `${a.c((x + y) * 0.03)} c${lv[i]}`, 2);
  }
  const name = cfg.name.toUpperCase().slice(0, 8);
  const nameCols = name.length * 6 - 1;
  const cols = Math.max(nameCols + 2, 37), rows = 15, gx = 450, gy = 40;
  const pitch = Math.min(17, Math.floor(800 / cols));
  const off = Math.floor((cols - nameCols) / 2);
  const lit = new Set();
  [...name].forEach((ch, ci) => (FONT5[ch] ?? FONT5[' ']).split('|').forEach((row, ry) => [...row].forEach((v, rx) => { if (v === '#') lit.add(`${off + ci * 6 + rx},${4 + ry}`); })));
  const r = rng(42);
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const on = lit.has(`${x},${y}`);
    const base = r();
    const level = on ? 6 : base < 0.55 ? 0 : base < 0.82 ? 1 : 2;
    const d = on ? 1.1 + x * 0.045 : r() * 1.0;
    b += sq(gx + x * pitch, gy + y * pitch, 14, `${a.c(d)} c${level}`, 3);
  }
  const gw = cols * pitch;
  b += `<clipPath id="gc"><rect x="${gx}" y="${gy}" width="${gw}" height="${rows * pitch}"/></clipPath>`;
  b += `<linearGradient id="sw" x1="0" x2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="${theme === 'dark' ? '#ffffff' : '#E1141A'}" stop-opacity="${theme === 'dark' ? 0.28 : 0.3}"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>`;
  b += `<g clip-path="url(#gc)"><rect class="sweep" x="${gx - 160}" y="${gy}" width="160" height="${rows * pitch}" fill="url(#sw)"/></g>`;
  b += `<text class="b" x="${gx}" y="345" font-size="26">${esc(cfg.role)}</text>`;
  b += `<text class="s" x="${gx}" y="382" font-size="20">${esc(cfg.location)}</text>`;
  const extra = `.sweep{animation:sweep 14s linear infinite both}@keyframes sweep{0%,34%{transform:translateX(0)}60%,100%{transform:translateX(${gw + 160}px)}}` + (STATIC ? '.sweep{display:none}' : '') + `@media (prefers-reduced-motion:reduce){.sweep{display:none}}`;
  return wrap({ w: W, h: H, body: b, theme, anim: a, label: `Cabeçalho: ${cfg.name}`, extraCss: extra });
}

/* ========== 2. ABOUT (git log) ========== */
async function aboutCard(theme) {
  const a = new Anim(14, 9.5, 'slide');
  const items = cfg.about;
  const rowH = 74, top = 118, W = 1280, H = top + items.length * rowH - 8;
  let b = `<text class="s" x="40" y="54" font-size="22">~/${esc(cfg.username.toLowerCase())} $ git log --graph --oneline --decorate</text>`;
  const y0 = top, y1 = top + (items.length - 1) * rowH;
  const L = y1 - y0;
  b += `<line class="gl" x1="62" x2="62" y1="${y0}" y2="${y1}" stroke-width="3" style="stroke:var(--lc)" stroke-dasharray="${L}" stroke-dashoffset="${L}"/>`;
  items.forEach((it, i) => {
    const y = top + i * rowH;
    const d = 0.4 + i * 0.7;
    b += `<g class="${a.c(d)}"><circle cx="62" cy="${y - 7}" r="10" class="c4 bgs"/>`;
    b += `<text class="b c4" x="100" y="${y}" font-size="24" style="fill:var(--lc)">${hash7(it.msg + i)}</text>`;
    let x = 100 + 7 * 14.4 + 22;
    if (i === 0) { b += `<text class="b" x="${f2(x)}" y="${y}" font-size="22" style="fill:var(--lc)">(HEAD -&gt; main)</text>`; x += 14 * 13.2 + 18; }
    b += `<text x="${f2(x)}" y="${y}" font-size="22">${esc(it.msg)}</text>`;
    b += `<text class="s e" x="1240" y="${y}" font-size="20">${esc(it.when)}</text></g>`;
  });
  const lc = THEMES[theme].sq[3];
  const extra = `:root{--lc:${lc}}.gl{stroke:${lc};animation:gl 14s ease-out infinite both}.bgs{stroke:${THEMES[theme].bg};stroke-width:3}` +
    `@keyframes gl{0%,2%{stroke-dashoffset:${L}}30%,68%{stroke-dashoffset:0}76%,100%{stroke-dashoffset:${L}}}` +
    (STATIC ? '.gl{animation:none!important;stroke-dashoffset:0!important}' : '') + `@media (prefers-reduced-motion:reduce){.gl{animation:none;stroke-dashoffset:0}}`;
  return wrap({ w: W, h: H, body: b, theme, anim: a, sample: false, label: 'Sobre mim em formato de git log', extraCss: extra });
}

/* ========== 3. STACK ========== */
async function stackCard(theme) {
  const a = new Anim(14, 9.5, 'flip');
  const W = 1280, pad = 28, gap = 14, per = 8, th = 140;
  const tw = (W - pad * 2 - gap * (per - 1)) / per;
  const rows = Math.ceil(cfg.stack.length / per);
  const H = 76 + rows * (th + gap) + 4;
  let b = `<text class="b" x="${pad + 4}" y="48" font-size="24">// stack</text>`;
  cfg.stack.forEach((t, i) => {
    const x = pad + (i % per) * (tw + gap), y = 76 + ((i / per) | 0) * (th + gap);
    b += `<g class="${a.c(i * 0.17)}"><rect x="${f2(x)}" y="${y}" width="${f2(tw)}" height="${th}" rx="14" class="c0"/>`;
    b += icon(t.icon, f2(x + tw / 2 - 28), y + 24, 56, 'c3');
    b += `<text class="m" x="${f2(x + tw / 2)}" y="${y + th - 24}" font-size="17">${esc(t.label)}</text></g>`;
  });
  return wrap({ w: W, h: H, body: b, theme, anim: a, label: 'Tecnologias que uso', extraCss: `.strk{stroke:${THEMES[theme].sq[3]}}` });
}

/* ========== 4. STATS ========== */
async function statsCard(theme) {
  const a = new Anim(14, 9.5, 'drop');
  const W = 630, H = 390;
  const t = data.totals;
  const items = [['commits', t.commits], ['PRs', t.prs], ['issues', t.issues], ['stars', t.stars], ['repos', t.repos]];
  const max = Math.max(...items.map(([, v]) => v), 10);
  let b = `<text class="b" x="32" y="48" font-size="24">// stats</text>`;
  const base = 320, bh = 18, bg = 3, pitch = 108, x0 = 52, bw = 72;
  items.forEach(([label, v], i) => {
    const n = v <= 0 ? 0 : Math.max(1, Math.round((Math.log10(v + 1) / Math.log10(max + 1)) * 10));
    const x = x0 + i * pitch;
    for (let k = 0; k < n; k++) b += `<rect x="${x}" y="${base - (k + 1) * (bh + bg) + bg}" width="${bw}" height="${bh}" rx="3" class="${a.c(i * 0.25 + k * 0.08)} ${k === n - 1 ? 'c4' : k > n - 4 ? 'c3' : 'c2'}"/>`;
    const topY = base - n * (bh + bg) - 10;
    b += `<text class="b m ${a.c(i * 0.25 + n * 0.08 + 0.1, 'fade')}" x="${x + bw / 2}" y="${topY}" font-size="22">${v.toLocaleString('en-US')}</text>`;
    b += `<text class="s m" x="${x + bw / 2}" y="${base + 30}" font-size="16">${label}</text>`;
  });
  return wrap({ w: W, h: H, body: b, theme, anim: a, sample, label: 'Estatísticas do GitHub' });
}

/* ========== 5. LANGUAGES ========== */
function langPercents() {
  const list = data.languages.filter((l) => l.name !== 'Outras');
  const other = data.languages.filter((l) => l.name === 'Outras').reduce((s, l) => s + l.size, 0);
  const top = list.slice(0, 4);
  const rest = list.slice(4).reduce((s, l) => s + l.size, 0) + other;
  const all = [...top, ...(rest > 0 ? [{ name: 'Outras', size: rest }] : [])];
  const total = all.reduce((s, l) => s + l.size, 0) || 1;
  const raw = all.map((l) => (l.size / total) * 100);
  const cnt = raw.map(Math.floor);
  let left = 100 - cnt.reduce((s, v) => s + v, 0);
  raw.map((v, i) => [v - Math.floor(v), i]).sort((x, y) => y[0] - x[0]).forEach(([, i]) => { if (left > 0) { cnt[i]++; left--; } });
  return all.map((l, i) => ({ name: l.name, pct: cnt[i] }));
}
async function langsCard(theme) {
  const a = new Anim(14, 9.5, 'pop');
  const W = 630, H = 390;
  const langs = langPercents();
  const levelOf = [4, 3, 2, 1, 0];
  let b = `<text class="b" x="32" y="48" font-size="24">// languages</text>`;
  const cells = [];
  langs.forEach((l, li) => { for (let k = 0; k < l.pct; k++) cells.push(li); });
  while (cells.length < 100) cells.push(langs.length - 1);
  cells.slice(0, 100).forEach((li, i) => {
    const x = i % 10, y = (i / 10) | 0;
    b += sq(32 + x * 27, 76 + y * 27, 23, `${a.c(i * 0.035)} c${levelOf[Math.min(li, 4)]}`, 4);
  });
  langs.forEach((l, i) => {
    const y = 110 + i * 46;
    b += `<g class="${a.c(1 + i * 0.3, 'fade')}">${sq(340, y - 16, 20, `c${levelOf[Math.min(i, 4)]}`, 4)}<text x="372" y="${y}" font-size="18">${esc(l.name)}</text><text class="b e" x="598" y="${y}" font-size="18">${l.pct}%</text></g>`;
  });
  b += `<text class="s" x="340" y="${110 + langs.length * 46 + 6}" font-size="14">1 quadrado = 1%</text>`;
  return wrap({ w: W, h: H, body: b, theme, anim: a, sample, label: 'Linguagens mais usadas' });
}

/* ========== 6. STREAK ========== */
function streaks() {
  const days = data.calendar.weeks.flat();
  let best = { len: 0, s: 0, e: -1 }, cur = null;
  days.forEach((d, i) => {
    if (d.count > 0) { if (!cur) cur = { s: i, len: 0 }; cur.len++; if (cur.len > best.len) best = { len: cur.len, s: cur.s, e: i }; } else cur = null;
  });
  let e = days.length - 1;
  if (days[e] && days[e].count === 0) e--;
  let c = 0, i = e;
  while (i >= 0 && days[i].count > 0) { c++; i--; }
  return { days, best, current: { len: c, s: i + 1, e } };
}
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const fmtD = (d) => `${d.slice(8, 10)} ${MESES[+d.slice(5, 7) - 1]}`;
async function streakCard(theme) {
  const a = new Anim(15, 10.5, 'pop');
  const W = 1280, H = 345, p = 15, x0 = 40, y0 = 92;
  const { days, best, current } = streaks();
  let b = `<text class="b" x="40" y="48" font-size="24">// streak</text>`;
  let idx = 0;
  const pos = [];
  data.calendar.weeks.forEach((wk, w) => wk.forEach((d, dayIdx) => {
    const y = new Date(d.date + 'T00:00:00Z').getUTCDay();
    pos.push([x0 + w * p, y0 + y * p]);
    b += sq(x0 + w * p, y0 + y * p, 12, `${a.c(w * 0.04)} c${d.level}`, 2.5);
    idx++;
  }));
  if (best.len > 0) {
    const step = Math.min(0.07, 3.8 / best.len);
    for (let k = best.s; k <= best.e; k++) {
      b += `<rect x="${pos[k][0] - 1}" y="${pos[k][1] - 1}" width="14" height="14" rx="3" class="${a.c(3.3 + (k - best.s) * step)} c3 hl"/>`;
    }
  }
  const rx = 900;
  const blocks = [
    [data.calendar.total.toLocaleString('en-US'), 'contribuições no último ano', `${fmtD(days[0].date)} – ${fmtD(days[days.length - 1].date)}`],
    [`${current.len} dias`, 'sequência atual', current.len ? `${fmtD(days[current.s].date)} – ${fmtD(days[current.e].date)}` : '—'],
    [`${best.len} dias`, 'maior sequência', best.len ? `${fmtD(days[best.s].date)} – ${fmtD(days[best.e].date)}` : '—']
  ];
  blocks.forEach(([n, l, d], i) => {
    const y = 100 + i * 88;
    b += `<g class="${a.c(0.5 + i * 0.4, 'slide')}"><text class="b" x="${rx}" y="${y}" font-size="38">${esc(n)}</text><text x="${rx}" y="${y + 24}" font-size="16">${esc(l)}</text><text class="s" x="${rx}" y="${y + 44}" font-size="14">${esc(d)}</text></g>`;
  });
  return wrap({ w: W, h: H, body: b, theme, anim: a, sample, label: 'Contribuições do último ano e maior sequência', extraCss: `.hl{stroke:${THEMES[theme].text};stroke-width:1.2}` });
}

/* ========== 7. PROJECTS ========== */
async function projectsHeader(theme) {
  const a = new Anim(14, 9.5, 'slide');
  const W = 1280, H = 100;
  let b = `<text class="b ${a.c(0.2)}" x="40" y="58" font-size="30">// projects</text><text class="s ${a.c(0.5)}" x="40" y="84" font-size="16">repositórios em destaque</text>`;
  const r = rng(3);
  for (let i = 0; i < 14; i++) b += sq(W - 40 - 14 * 20 + i * 20, 40, 16, `${a.c(i * 0.06)} c${Math.floor(r() * 5)}`, 3);
  return wrap({ w: W, h: H, body: b, theme, anim: a, label: 'Projetos' });
}
async function projectCard(theme, p, n) {
  const a = new Anim(14, 9.5, 'slide');
  const W = 630, H = 200;
  let b = `<g class="${a.c(0.2)}"><text class="b" x="32" y="62" font-size="26">${esc(p.name.length > 24 ? p.name.slice(0, 23) + '…' : p.name)}</text></g>`;
  wrapText(p.description, 50, 3).forEach((ln, i) => { b += `<text class="${a.c(0.5 + i * 0.2)}" x="32" y="${96 + i * 26}" font-size="18">${esc(ln)}</text>`; });
  const r = rng(11 + n * 5);
  for (let i = 0; i < 8; i++) b += sq(W - 32 - 8 * 15 + i * 15, 36, 11, `${a.c(i * 0.08)} c${Math.floor(r() * 5)}`, 2.5);
  b += `<circle cx="38" cy="${H - 38}" r="6" class="c3 ${a.c(1.2, 'pop').replace('an ', 'an ')}"/>`;
  b += `<text x="54" y="${H - 32}" font-size="16" class="${a.c(1.2, 'fade')}">${esc(p.language)}</text>`;
  let x = 54 + p.language.length * 9.6 + 24;
  p.tags.slice(0, 3).forEach((t, i) => {
    const w = t.length * 9 + 20;
    b += `<g class="${a.c(1.4 + i * 0.15, 'pop')}"><rect x="${f2(x)}" y="${H - 54}" width="${f2(w)}" height="28" rx="14" class="c0"/><text class="m s" x="${f2(x + w / 2)}" y="${H - 35}" font-size="14">${esc(t)}</text></g>`;
    x += w + 8;
  });
  return wrap({ w: W, h: H, body: b, theme, anim: a, label: `Projeto ${p.name}` });
}

/* ========== 8. LINKS ========== */
async function linkCard(theme, l, n) {
  const a = new Anim(14, 9.5, 'pop');
  const W = 300, H = 100;
  let b = `<g class="${a.c(0.2 + n * 0.15, 'slide')}">`;
  b += icon(l.icon, 36, 32, 36, 'c3');
  b += `<text class="b" x="88" y="62" font-size="24">${esc(l.label)}</text></g>`;
  const r = rng(n + 90);
  for (let i = 0; i < 4; i++) b += sq(W - 28 - 4 * 13 + i * 13, 16, 9, `${a.c(i * 0.1 + n * 0.15)} c${1 + Math.floor(r() * 4)}`, 2);
  return wrap({ w: W, h: H, body: b, theme, anim: a, label: l.label, extraCss: `:root{--bgc:${THEMES[theme].bg}}.strk{stroke:${THEMES[theme].sq[3]}}` });
}

/* ========== 9. FOOTER ========== */
async function footerCard(theme) {
  const a = new Anim(14, 9.5, 'fade');
  const W = 1280, H = 210;
  const cmd = 'git push origin main';
  let b = `<text class="s" x="40" y="56" font-size="22">$</text>`;
  [...cmd].forEach((ch, i) => { if (ch !== ' ') b += `<text x="${f2(70 + i * 13.2)}" y="56" font-size="22" class="b ${a.c(0.3 + i * 0.07)}">${esc(ch)}</text>`; });
  const n = 40, w = 24, g = 6;
  for (let i = 0; i < n; i++) b += sq(40 + i * (w + g), 92, w, `${a.c(1.9 + i * 0.065, 'pop')} c${i < n - 1 ? 3 : 4}`, 4);
  b += `<text class="s ${a.c(1.9 + 0.5, 'fade')}" x="40" y="156" font-size="18">100% (done)</text>`;
  b += `<text class="b c3 ${a.c(4.6, 'slide')}" x="40" y="188" font-size="24">Everything up-to-date</text>`;
  return wrap({ w: W, h: H, body: b, theme, anim: a, label: 'git push origin main: Everything up-to-date' });
}

/* ---------- gera tudo ---------- */
await fs.mkdir(OUT, { recursive: true });
const written = [];
async function emit(name, fn) {
  for (const theme of ['light', 'dark']) {
    const svg = await fn(theme);
    await sharp(Buffer.from(svg)).metadata(); // valida o SVG
    await fs.writeFile(path.join(OUT, `${name}-${theme}.svg`), svg);
    written.push(`${name}-${theme}.svg`);
  }
}
await emit('header', headerCard);
await emit('about', aboutCard);
await emit('stack', stackCard);
await emit('stats', statsCard);
await emit('languages', langsCard);
await emit('streak', streakCard);
await emit('projects', projectsHeader);
for (const [i, p] of cfg.projects.slice(0, 4).entries()) await emit(`project-${i + 1}`, (t) => projectCard(t, p, i));
for (const [i, l] of cfg.links.slice(0, 4).entries()) await emit(`link-${i + 1}`, (t) => linkCard(t, l, i));
await emit('footer', footerCard);

/* ---------- README.md ---------- */
const rel = (n, t) => `./profile/cards/${n}-${t}.svg`;
const pic = (n, alt, width) => `<picture><source media="(prefers-color-scheme: dark)" srcset="${rel(n, 'dark')}"><img src="${rel(n, 'light')}" alt="${esc(alt)}" width="${width}"></picture>`;
const linked = (url, inner) => `<a href="${esc(url)}">${inner}</a>`;
const projs = cfg.projects.slice(0, 4);
const links = cfg.links.slice(0, 4);
const readme = `<!-- Arquivo gerado por profile/render.mjs. Edite profile/config.json e rode "npm run build". -->
<div align="center">

${pic('header', `${cfg.name}: ${cfg.role}, ${cfg.location}`, '100%')}

${pic('about', 'Sobre mim em formato de git log', '100%')}

${pic('stack', 'Tecnologias que uso: ' + cfg.stack.map((s) => s.label).join(', '), '100%')}

${pic('stats', 'Estatísticas do GitHub: commits, PRs, issues, stars e repos', '49%')}
${pic('languages', 'Linguagens mais usadas nos meus repositórios', '49%')}

${pic('streak', 'Contribuições do último ano e maior sequência', '100%')}

${pic('projects', 'Projetos em destaque', '100%')}

${projs.map((p, i) => linked(p.url, pic(`project-${i + 1}`, `${p.name}: ${p.description}`, '49%'))).reduce((acc, cur, i) => acc + (i % 2 ? '\n' : i ? '\n\n' : '') + cur, '')}

${links.map((l, i) => linked(l.url, pic(`link-${i + 1}`, l.label, '23%'))).join('\n')}

${pic('footer', 'git push origin main: Everything up-to-date', '100%')}

</div>
`;
await fs.writeFile(path.join(ROOT, 'README.md'), readme);

/* ---------- preview local ---------- */
const col = (t) => `<section style="background:${THEMES[t].page};padding:24px;"><h2 style="font:600 14px sans-serif;color:${THEMES[t].sub};margin:0 0 16px">${t}</h2><div style="width:888px;max-width:100%;margin:auto;text-align:center;line-height:0;font-size:0">` +
  readme.replace(/<!--[\s\S]*?-->/, '').replace(/<\/?div[^>]*>/g, '').replace(/<picture>[\s\S]*?<img src="([^"]+)-light\.svg"([^>]*)><\/picture>/g, (_, p, rest) => `<img src="${p.replace('./profile/cards/', './cards/')}-${t}.svg"${rest} style="vertical-align:top">`).replace(/<a href="[^"]*">/g, '<span>').replace(/<\/a>/g, '</span>') + `</div></section>`;
await fs.writeFile(path.join(ROOT, 'profile/preview.html'), `<!doctype html><meta charset="utf-8"><title>Preview do perfil</title><body style="margin:0;display:flex;flex-direction:column;gap:0">${col('light')}${col('dark')}</body>`);

console.log(`${written.length} SVGs válidos em ${path.relative(ROOT, OUT) || '.'}${sample ? ' (dados de exemplo)' : ' (dados reais)'}; README.md e profile/preview.html atualizados.`);
