#!/usr/bin/env node
/**
 * Generates the animated diagrams used in README.md (docs/readme/*.svg).
 *
 *   npm run readme:art
 *
 * GitHub shows README images through <img>, which plays CSS and SMIL
 * animation but runs no JavaScript and loads no web fonts. Everything here
 * is therefore plain SVG with system font stacks, and every animation is a
 * fixed loop that starts when the image loads.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'readme');

// ---------------------------------------------------------------- palette
// One theme, taken from the app: ink, bahi red, marigold, paper.
const C = {
  ink: '#1B2340',
  paper: '#FAFBF7',
  red: '#8C1C2B',
  redHi: '#C23246',
  gold: '#E3B341',
  goldDeep: '#B8871B',
  ok: '#2E9E64',
  okDeep: '#1F7A4D',
  bad: '#C62828',
  muted: '#A7B1D1',
  dim: '#6C77A3',
  wire: '#3D4882',
  rule: '#D5E0EE',
};

const SIDE = { ink: '#10162F', red: '#4E0E19', gold: '#6E500F', ghost: '#121836' };
const EDGE = { ink: '#46528F', red: '#D9566A', gold: '#F3D27D', ghost: '#5A669E' };

const SANS =
  "'Segoe UI', 'Helvetica Neue', system-ui, -apple-system, Roboto, Arial, 'Noto Sans', 'Noto Sans Devanagari', 'Nirmala UI', 'Kohinoor Devanagari', 'Noto Sans Tamil', 'Noto Sans Kannada', sans-serif";
const MONO = "ui-monospace, 'SFMono-Regular', Menlo, Consolas, 'Liberation Mono', monospace";

// ---------------------------------------------------------------- helpers
const r2 = (n) => Math.round(n * 100) / 100;
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** CSS keyframes from [seconds, declarations] stops on a loop of `total` seconds. */
function kf(name, total, stops) {
  const body = stops.map(([t, css]) => `${r2((t / total) * 100)}%{${css}}`).join('');
  return `@keyframes ${name}{${body}}`;
}

/** Opacity keyframes that are 1 inside each [start, end] window and 0 outside. */
function windowKf(name, total, windows, fade = 0.25, on = 1, off = 0) {
  const stops = new Map();
  const put = (t, v) => stops.set(r2(Math.min(Math.max(t, 0), total)), v);
  put(0, off);
  put(total, off);
  for (const [s, e] of windows) {
    if (s <= 0) put(0, on);
    else {
      put(s - fade, off);
      put(s, on);
    }
    if (e >= total) put(total, on);
    else {
      put(e, on);
      put(e + fade, off);
    }
  }
  const sorted = [...stops.entries()].sort((a, b) => a[0] - b[0]);
  return kf(name, total, sorted.map(([t, v]) => [t, `opacity:${v}`]));
}

const loop = (name, total, delay = 0) =>
  `animation:${name} ${total}s linear ${delay ? `${delay}s ` : ''}infinite`;

/** SMIL <animate> over a loop, from [seconds, value] stops. */
function smil(attr, total, stops) {
  const keyTimes = stops.map(([t]) => r2(t / total)).join(';');
  const values = stops.map(([, v]) => v).join(';');
  return `<animate attributeName="${attr}" dur="${total}s" repeatCount="indefinite" keyTimes="${keyTimes}" values="${values}"/>`;
}

/** Polyline path builder that also measures its length. */
function polyline(points) {
  let d = '';
  let len = 0;
  const marks = [0];
  points.forEach(([x, y], i) => {
    if (i === 0) d += `M${x} ${y}`;
    else {
      const [px, py] = points[i - 1];
      len += Math.hypot(x - px, y - py);
      d += ` L${x} ${y}`;
    }
    if (i > 0) marks.push(len);
  });
  return { d, len, marks };
}

/** Orthogonal wire with rounded corners. */
function orth(points, radius = 10) {
  let d = `M${points[0][0]} ${points[0][1]}`;
  for (let i = 1; i < points.length; i++) {
    const [x, y] = points[i];
    if (i === points.length - 1) {
      d += ` L${x} ${y}`;
      break;
    }
    const [px, py] = points[i - 1];
    const [nx, ny] = points[i + 1];
    const inLen = Math.hypot(x - px, y - py);
    const outLen = Math.hypot(nx - x, ny - y);
    const r = Math.min(radius, inLen / 2, outLen / 2);
    const ax = x - ((x - px) / inLen) * r;
    const ay = y - ((y - py) / inLen) * r;
    const bx = x + ((nx - x) / outLen) * r;
    const by = y + ((ny - y) / outLen) * r;
    d += ` L${r2(ax)} ${r2(ay)} Q${x} ${y} ${r2(bx)} ${r2(by)}`;
  }
  return d;
}

/** Cubic bezier length by sampling. */
function cubicLen(p0, p1, p2, p3) {
  let len = 0;
  let prev = p0;
  for (let i = 1; i <= 40; i++) {
    const t = i / 40;
    const u = 1 - t;
    const pt = [0, 1].map(
      (k) => u * u * u * p0[k] + 3 * u * u * t * p1[k] + 3 * u * t * t * p2[k] + t * t * t * p3[k]
    );
    len += Math.hypot(pt[0] - prev[0], pt[1] - prev[1]);
    prev = pt;
  }
  return len;
}

/** Path built from line and cubic segments, measuring each segment. */
class Track {
  constructor(x, y) {
    this.d = `M${x} ${y}`;
    this.at = [x, y];
    this.lengths = [];
  }
  L(x, y) {
    this.lengths.push(Math.hypot(x - this.at[0], y - this.at[1]));
    this.d += ` L${x} ${y}`;
    this.at = [x, y];
    return this;
  }
  C(x1, y1, x2, y2, x, y) {
    this.lengths.push(cubicLen(this.at, [x1, y1], [x2, y2], [x, y]));
    this.d += ` C${x1} ${y1} ${x2} ${y2} ${x} ${y}`;
    this.at = [x, y];
    return this;
  }
  /** Many line segments counted as one step (for orthogonal lanes). */
  lane(points) {
    let len = 0;
    for (const [x, y] of points) {
      len += Math.hypot(x - this.at[0], y - this.at[1]);
      this.d += ` L${x} ${y}`;
      this.at = [x, y];
    }
    this.lengths.push(len);
    return this;
  }
}

// ---------------------------------------------------------------- shared defs and css
function baseDefs() {
  const faces = {
    ink: ['#33407A', '#222B57'],
    red: ['#C7384C', '#8C1C2B'],
    gold: ['#F0CC6A', '#C9971F'],
    ghost: ['#1E2750', '#161D3F'],
  };
  const grads = Object.entries(faces)
    .map(
      ([k, [a, b]]) =>
        `<linearGradient id="g-${k}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`
    )
    .join('');
  const cyl = {
    ink: ['#151C3D', '#3A4785', '#0D1230'],
    red: ['#5A1020', '#C7384C', '#3E0A15'],
    ghost: ['#121836', '#26305E', '#0C1129'],
  };
  const cyls = Object.entries(cyl)
    .map(
      ([k, [a, b, c]]) =>
        `<linearGradient id="c-${k}" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${a}"/><stop offset=".38" stop-color="${b}"/><stop offset="1" stop-color="${c}"/></linearGradient>`
    )
    .join('');
  return `
<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#18204A"/><stop offset=".55" stop-color="#111737"/><stop offset="1" stop-color="#0A0E24"/></linearGradient>
${grads}${cyls}
<filter id="glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="3.2" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
<filter id="halo" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="6"/></filter>
<filter id="blur" x="-20%" y="-50%" width="140%" height="200%"><feGaussianBlur stdDeviation="5"/></filter>
<radialGradient id="shadow"><stop offset="0" stop-color="#000" stop-opacity=".6"/><stop offset=".6" stop-color="#000" stop-opacity=".25"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>
<marker id="arr" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="${C.muted}"/></marker>
<marker id="arr-gold" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="${C.gold}"/></marker>`;
}

const BASE_CSS = `
text{font-family:${SANS}}
.mono{font-family:${MONO};white-space:pre}
.t{fill:${C.paper};font-weight:700}
.s{fill:${C.muted}}
.g{fill:${C.gold}}
.wire{fill:none;stroke:${C.wire};stroke-width:2}
.flow{fill:none;stroke:${C.gold};stroke-width:2;stroke-dasharray:3 15;stroke-linecap:round;opacity:.75;animation:march 1.4s linear infinite}
.flow.slow{animation-duration:2.6s;opacity:.45}
.dashed{stroke-dasharray:7 6}
@keyframes march{to{stroke-dashoffset:-18}}
@media (prefers-reduced-motion: reduce){*{animation:none!important}.motion{display:none}.rm-hide{opacity:0!important}}`;

function doc({ w, h, title, desc, css = '', defs = '', body }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-labelledby="title desc">
<title id="title">${esc(title)}</title>
<desc id="desc">${esc(desc)}</desc>
<defs>${baseDefs()}${defs}</defs>
<style>${BASE_CSS}${css}</style>
<rect width="${w}" height="${h}" rx="20" fill="url(#bg)"/>
<rect x=".5" y=".5" width="${w - 1}" height="${h - 1}" rx="20" fill="none" stroke="#2A3466"/>
${body}
</svg>
`;
}

/** Extruded block: front face with depth toward the lower right and a floor shadow. */
function slab({ x, y, w, h, d = 10, tone = 'ink', rx = 12, dashed = false, cls = '' }) {
  let s = `<g${cls ? ` class="${cls}"` : ''}>`;
  s += `<ellipse cx="${x + w / 2 + d * 0.5}" cy="${y + h + d + 8}" rx="${w * 0.52}" ry="11" fill="url(#shadow)"/>`;
  if (!dashed) {
    for (let i = d; i > 0; i -= 1.5) {
      s += `<rect x="${r2(x + i * 0.5)}" y="${r2(y + i)}" width="${w}" height="${h}" rx="${rx}" fill="${SIDE[tone]}"/>`;
    }
  }
  s += `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="url(#g-${tone})" stroke="${EDGE[tone]}" stroke-width="1.3"${dashed ? ' stroke-dasharray="6 5"' : ''}/>`;
  s += `<path d="M${x + rx} ${y + 1.6}H${x + w - rx}" stroke="#fff" stroke-opacity="${dashed ? 0.06 : 0.22}" stroke-width="1.6"/>`;
  return `${s}</g>`;
}

/** A labelled block. */
function node({ x, y, w, h, tone = 'ink', title, sub, sub2, dashed = false, d, titleSize = 16, cls = '', mono = false }) {
  const cx = x + w / 2;
  const lines = [sub, sub2].filter(Boolean).length;
  const ty = y + h / 2 + (lines === 0 ? 6 : lines === 1 ? -3 : -10);
  let s = slab({ x, y, w, h, tone, dashed, d: d ?? (dashed ? 0 : 10), cls });
  s += `<text x="${cx}" y="${ty}" text-anchor="middle" class="t" font-size="${titleSize}">${esc(title)}</text>`;
  const subFill = tone === 'gold' ? '#3A2A05' : tone === 'red' ? '#F6D9DD' : C.muted;
  if (sub)
    s += `<text x="${cx}" y="${ty + 19}" text-anchor="middle" font-size="12.5" fill="${subFill}"${mono ? ` class="mono"` : ''}>${esc(sub)}</text>`;
  if (sub2) s += `<text x="${cx}" y="${ty + 36}" text-anchor="middle" font-size="12.5" fill="${subFill}">${esc(sub2)}</text>`;
  return s;
}

/** Database cylinder with a lit body and a floor shadow. */
function cylinder({ cx, y, rx, ry = 18, h, tone = 'ink', title, sub, sub2, dashed = false, rings = 3 }) {
  let s = `<ellipse cx="${cx + 6}" cy="${y + h + ry + 6}" rx="${rx * 1.05}" ry="${ry * 0.9}" fill="url(#shadow)"/>`;
  s += `<path d="M${cx - rx} ${y}V${y + h}A${rx} ${ry} 0 0 0 ${cx + rx} ${y + h}V${y}Z" fill="url(#c-${tone})" stroke="${EDGE[tone]}" stroke-width="1.2"${dashed ? ' stroke-dasharray="6 5"' : ''}/>`;
  for (let i = 1; i <= rings; i++) {
    const yy = y + (h * i) / (rings + 1);
    s += `<path d="M${cx - rx} ${yy}A${rx} ${ry} 0 0 0 ${cx + rx} ${yy}" fill="none" stroke="#fff" stroke-opacity=".09"/>`;
  }
  s += `<ellipse cx="${cx}" cy="${y}" rx="${rx}" ry="${ry}" fill="${tone === 'red' ? '#D4485B' : tone === 'ghost' ? '#2A3466' : '#4A58A0'}" stroke="${EDGE[tone]}" stroke-width="1.2"${dashed ? ' stroke-dasharray="6 5"' : ''}/>`;
  s += `<ellipse cx="${cx - rx * 0.18}" cy="${y - 2}" rx="${rx * 0.55}" ry="${ry * 0.38}" fill="#fff" opacity=".1"/>`;
  const mid = y + h / 2 + ry / 2;
  s += `<text x="${cx}" y="${mid - 8}" text-anchor="middle" class="t" font-size="17">${esc(title)}</text>`;
  if (sub) s += `<text x="${cx}" y="${mid + 12}" text-anchor="middle" font-size="12.5" class="s">${esc(sub)}</text>`;
  if (sub2) s += `<text x="${cx}" y="${mid + 29}" text-anchor="middle" font-size="12.5" class="s">${esc(sub2)}</text>`;
  return s;
}

function wire(d, { dashed = false, flow = true, slow = false, arrow = true, gold = false } = {}) {
  let s = `<path d="${d}" class="wire${dashed ? ' dashed' : ''}"${gold ? ` style="stroke:${C.goldDeep}"` : ''}${arrow ? ` marker-end="url(#${gold ? 'arr-gold' : 'arr'})"` : ''}/>`;
  if (flow) s += `<path d="${d}" class="flow${slow ? ' slow' : ''}"/>`;
  return s;
}

/** Rounded label sitting on a wire. */
function pill(cx, cy, text, { size = 12, fill = '#141A3A', stroke = C.wire, color = C.muted, mono = false } = {}) {
  const w = Math.round(text.length * size * (mono ? 0.62 : 0.56) + 22);
  return `<g><rect x="${cx - w / 2}" y="${cy - size}" width="${w}" height="${size * 2}" rx="${size}" fill="${fill}" stroke="${stroke}"/><text x="${cx}" y="${cy + size * 0.36}" text-anchor="middle" font-size="${size}" fill="${color}"${mono ? ' class="mono"' : ''}>${esc(text)}</text></g>`;
}

/** Glowing dot that loops along a path. */
function packet(d, dur, begin = 0, { color = C.gold, r = 5.5, extra = '' } = {}) {
  return `<g class="motion"><circle r="${r * 2.2}" fill="${color}" opacity=".22" filter="url(#halo)"><animateMotion dur="${dur}s" begin="${begin}s" repeatCount="indefinite" path="${d}"/></circle><circle r="${r}" fill="${color}" filter="url(#glow)"><animateMotion dur="${dur}s" begin="${begin}s" repeatCount="indefinite" path="${d}"/>${extra}</circle></g>`;
}

const ICONS = {
  mic: 'M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3z M5.5 11a6.5 6.5 0 0 0 13 0 M12 17.5V21',
  book: 'M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z M5 17a3 3 0 0 1 3-3h11 M9 8h6',
  bell: 'M6 16v-5a6 6 0 0 1 12 0v5l2 2H4z M10 20.5a2 2 0 0 0 4 0',
  box: 'M3 7.5 12 3l9 4.5-9 4.5z M3 7.5v9L12 21l9-4.5v-9 M12 12v9',
  bag: 'M5 8h14l-1.2 12H6.2z M9 8V6.5a3 3 0 0 1 6 0V8',
  chart: 'M4 20V11 M10 20V5 M16 20v-6 M2.5 20h19',
  lock: 'M6 11h12v9H6z M8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  key: 'M14.5 4a5.5 5.5 0 1 1-4.9 8L3 18.6V21h3v-2h2v-2h2l1.6-1.6A5.5 5.5 0 0 1 14.5 4z M16 8.5h.01',
  phone: 'M7 2.5h10a1.5 1.5 0 0 1 1.5 1.5v16a1.5 1.5 0 0 1-1.5 1.5H7A1.5 1.5 0 0 1 5.5 20V4A1.5 1.5 0 0 1 7 2.5z M11 18.5h2',
  qr: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h3v3h-3z M19 19h2v2h-2z M6 6h1v1H6z M17 6h1v1h-1z M6 17h1v1H6z',
  speaker: 'M4 9h4l5-4v14l-5-4H4z M16.5 8.5a5 5 0 0 1 0 7 M19 6a8.5 8.5 0 0 1 0 12',
  type: 'M3 6h18v12H3z M7 10h.01 M11 10h.01 M15 10h.01 M7 14h10',
  wave: 'M3 12h2 M7 8v8 M11 5v14 M15 9v6 M19 11v2',
};

function icon(name, x, y, size = 24, color = C.gold, width = 2) {
  return `<g transform="translate(${x} ${y}) scale(${size / 24})" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"><path d="${ICONS[name]}"/></g>`;
}

/** Small round badge with an icon, sitting on a block's top-left corner. */
function badge(name, x, y) {
  return `<circle cx="${x}" cy="${y}" r="15" fill="#141A3A" stroke="${C.gold}" stroke-width="1.3"/>${icon(name, x - 9, y - 9, 18, C.gold, 2.2)}`;
}

function heading(title, sub) {
  return `<text x="32" y="52" class="t" font-size="25">${esc(title)}</text><text x="32" y="79" font-size="14.5" class="s">${esc(sub)}</text>`;
}

// ================================================================ 1. hero
function hero() {
  const W = 1200;
  const H = 420;
  const VX = 860;
  const HZ = 232;
  const R = 1.35;

  // Perspective floor: verticals meet at the vanishing point; horizontals are
  // spaced geometrically, so scaling them by R about the vanishing point loops.
  let verticals = '';
  for (let k = -14; k <= 14; k++) verticals += `<line x1="${VX}" y1="${HZ}" x2="${VX + k * 95}" y2="${H}" />`;
  let horizontals = '';
  for (let dy = 3; dy < (H - HZ) * R; dy *= R) {
    horizontals += `<line x1="-400" y1="${r2(HZ + dy)}" x2="${W + 400}" y2="${r2(HZ + dy)}" vector-effect="non-scaling-stroke"/>`;
  }

  // Isometric ledger book.
  const iso = (X, Y, Z, cx = VX, cy = 300) => [r2(cx + (X - Y) * 0.866), r2(cy + (X + Y) * 0.5 - Z)];
  const pts = (arr) => arr.map((p) => p.join(',')).join(' ');
  const L = 105;
  const B = 72;
  const T = 38;
  const top = [iso(-L, -B, T), iso(L, -B, T), iso(L, B, T), iso(-L, B, T)];
  const faceY = (z0, z1) => [iso(-L, B, z1), iso(L, B, z1), iso(L, B, z0), iso(-L, B, z0)];
  const faceX = (z0, z1) => [iso(L, B, z1), iso(L, -B, z1), iso(L, -B, z0), iso(L, B, z0)];
  let pageLines = '';
  for (let z = 7; z < T - 6; z += 3.2) {
    pageLines += `<polyline points="${pts([iso(-L + 4, B, z), iso(L, B, z), iso(L, -B + 4, z)])}" fill="none" stroke="#C9C1A6" stroke-width=".8"/>`;
  }
  const inset = [iso(-L + 13, -B + 11, T), iso(L - 13, -B + 11, T), iso(L - 13, B - 11, T), iso(-L + 13, B - 11, T)];
  const inset2 = [iso(-L + 18, -B + 16, T), iso(L - 18, -B + 16, T), iso(L - 18, B - 16, T), iso(-L + 18, B - 16, T)];
  const [ox, oy] = iso(0, 0, T);
  const coverText = `matrix(0.866 0.5 -0.866 0.5 ${ox} ${oy})`;

  const book = `
<ellipse cx="${VX + 18}" cy="${376}" rx="200" ry="38" fill="url(#shadow)"/>
<polygon points="${pts(faceY(0, 4))}" fill="#5A0F1C"/><polygon points="${pts(faceX(0, 4))}" fill="#3E0A15"/>
<polygon points="${pts(faceY(4, T - 4))}" fill="#F3EEDC"/><polygon points="${pts(faceX(4, T - 4))}" fill="#DCD5BD"/>
${pageLines}
<polygon points="${pts(faceY(T - 4, T))}" fill="#7A1626"/><polygon points="${pts(faceX(T - 4, T))}" fill="#5A0F1C"/>
<polygon points="${pts(top)}" fill="url(#g-red)" stroke="#D9566A" stroke-width="1"/>
<polygon points="${pts(inset)}" fill="none" stroke="${C.gold}" stroke-width="2"/>
<polygon points="${pts(inset2)}" fill="none" stroke="${C.gold}" stroke-width=".8" opacity=".7"/>
<g transform="${coverText}">
  <text x="0" y="-6" text-anchor="middle" font-size="25" font-weight="800" fill="${C.gold}">बही खाता</text>
  <text x="0" y="16" text-anchor="middle" font-size="11" letter-spacing="3" fill="#F0CC6A" opacity=".85">BOLMUNIM</text>
  <g class="stamp"><circle cx="66" cy="34" r="25" fill="${C.okDeep}" fill-opacity=".9" stroke="#BFF0D3" stroke-width="2"/><text x="66" y="31" text-anchor="middle" font-size="12" font-weight="800" fill="#fff">✓ ₹350</text><text x="66" y="45" text-anchor="middle" font-size="7.5" font-weight="700" fill="#DDF7E8">LIKH DIYA</text></g>
</g>`;

  const orb = { x: VX, y: 92 };
  let bars = '';
  const barXs = [758, 776, 794, 812, 908, 926, 944, 962];
  barXs.forEach((bx, i) => {
    const hgt = [18, 30, 44, 26, 34, 46, 28, 16][i];
    bars += `<rect x="${bx - 3.5}" y="${orb.y - hgt / 2}" width="7" height="${hgt}" rx="3.5" fill="${C.gold}" class="bar" style="animation-delay:${-(i * 0.17).toFixed(2)}s"/>`;
  });
  let rings = '';
  for (let i = 0; i < 3; i++) {
    rings += `<circle cx="${orb.x}" cy="${orb.y}" r="26" fill="none" stroke="${C.gold}" stroke-width="2" class="ring" style="animation-delay:${-i}s"/>`;
  }

  const chips = [
    ['+ ₹350 udhaar · Sharma ji', 0],
    ['− 2 kg cheeni', 3],
    ['₹200 jama · Verma ji', 6],
  ]
    .map(
      ([label, delay]) =>
        `<g class="chip" style="animation-delay:${delay - 9}s"><rect x="${1176 - (label.length * 7.3 + 26)}" y="226" width="${label.length * 7.3 + 26}" height="30" rx="15" fill="#141A3A" stroke="${C.gold}" stroke-opacity=".7"/><text x="${1176 - (label.length * 7.3 + 26) + 13}" y="246" font-size="13.5" fill="${C.paper}">${esc(label)}</text></g>`
    )
    .join('');

  const langs = ['हिन्दी', 'Hinglish', 'English', 'தமிழ்', 'ಕನ್ನಡ', 'मराठी'];
  const langCss = langs.map((_, i) => `.lang${i}{${loop('lang', 12, -12 + i * 2)};opacity:0}`).join('');
  const langText = langs
    .map((l, i) => `<text x="150" y="324" font-size="18" font-weight="700" class="g lang${i}">${esc(l)}</text>`)
    .join('');

  const css = `
.floor{transform-origin:${VX}px ${HZ}px;animation:floor 2.6s linear infinite}
@keyframes floor{from{transform:scale(1)}to{transform:scale(${R})}}
.grid line{stroke:#8F9CE0;stroke-opacity:.55;stroke-width:1}
.bar{transform-box:fill-box;transform-origin:center;animation:bar 1.1s ease-in-out infinite alternate}
@keyframes bar{from{transform:scaleY(.25)}to{transform:scaleY(1)}}
.ring{transform-box:fill-box;transform-origin:center;animation:ring 3s ease-out infinite}
@keyframes ring{from{transform:scale(1);opacity:.8}to{transform:scale(2.9);opacity:0}}
.beam{stroke:${C.gold};stroke-width:2.5;stroke-dasharray:2 10;stroke-linecap:round;animation:march .9s linear infinite}
.stamp{transform-box:fill-box;transform-origin:center;${loop('stamp', 6)}}
${kf('stamp', 6, [
  [0, 'opacity:0;transform:scale(1.8) rotate(-18deg)'],
  [1.2, 'opacity:0;transform:scale(1.8) rotate(-18deg)'],
  [1.55, 'opacity:1;transform:scale(.92) rotate(-8deg)'],
  [1.75, 'opacity:1;transform:scale(1) rotate(-8deg)'],
  [4.6, 'opacity:1;transform:scale(1) rotate(-8deg)'],
  [5.2, 'opacity:0;transform:scale(1) rotate(-8deg)'],
  [6, 'opacity:0;transform:scale(1.8) rotate(-18deg)'],
])}
.chip{${loop('chip', 9)};opacity:0}
${kf('chip', 9, [
  [0, 'opacity:0;transform:translateY(0)'],
  [0.6, 'opacity:1;transform:translateY(-14px)'],
  [3.4, 'opacity:1;transform:translateY(-84px)'],
  [4.2, 'opacity:0;transform:translateY(-100px)'],
  [9, 'opacity:0;transform:translateY(-100px)'],
])}
${windowKf('lang', 12, [[0, 2]], 0.35)}
${langCss}`;

  const defs = `
<radialGradient id="floorFade" cx="${VX / W}" cy="1" r=".62" gradientTransform="translate(${VX / W} 1) scale(1 .55) translate(${-VX / W} -1)"><stop offset="0" stop-color="#fff"/><stop offset=".7" stop-color="#fff" stop-opacity=".35"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
<linearGradient id="horizonFade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".25" stop-color="#fff" stop-opacity=".6"/><stop offset="1" stop-color="#fff"/></linearGradient>
<mask id="floorMask"><rect x="0" y="${HZ}" width="${W}" height="${H - HZ}" fill="url(#floorFade)"/></mask>
<mask id="horizonMask"><rect x="0" y="${HZ}" width="${W}" height="${H - HZ}" fill="url(#horizonFade)"/></mask>
<clipPath id="floorClip"><rect x="0" y="${HZ}" width="${W}" height="${H - HZ}" rx="20"/></clipPath>
<radialGradient id="sun" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="${C.red}" stop-opacity=".55"/><stop offset="1" stop-color="${C.red}" stop-opacity="0"/></radialGradient>`;

  const body = `
<ellipse cx="${VX}" cy="${HZ}" rx="380" ry="120" fill="url(#sun)"/>
<g clip-path="url(#floorClip)"><g mask="url(#floorMask)"><g mask="url(#horizonMask)" class="grid">
  ${verticals}
  <g class="floor">${horizontals}</g>
</g></g></g>
<line x1="${VX - 420}" y1="${HZ}" x2="${VX + 330}" y2="${HZ}" stroke="${C.gold}" stroke-opacity=".25"/>
${rings}
<circle cx="${orb.x}" cy="${orb.y}" r="27" fill="url(#g-red)" stroke="${C.gold}" stroke-width="2"/>
${icon('mic', orb.x - 12, orb.y - 12, 24, '#fff', 2.2)}
${bars}
<line x1="${orb.x}" y1="${orb.y + 30}" x2="${orb.x}" y2="${200}" class="beam"/>
${book}
${chips}
<text x="56" y="148" font-size="70" font-weight="800" fill="${C.paper}" letter-spacing="-1.5">BolMunim</text>
<text x="60" y="196" font-size="31" font-weight="700" class="g">बोलमुनीम</text>
<text x="60" y="248" font-size="21.5" font-weight="600" fill="${C.paper}">Bolo, aur dukaan ka poora hisaab ho jaye.</text>
<text x="60" y="278" font-size="15.5" class="s">A voice-first, offline-first operating system for India's kirana stores.</text>
<text x="60" y="324" font-size="16" class="s">Speak in</text>
${langText}
<text x="60" y="384" font-size="14.5" class="s"><tspan class="g" font-weight="700">5</tspan> languages  ·  <tspan class="g" font-weight="700">46</tspan> voice intents  ·  <tspan class="g" font-weight="700">22</tspan> local tables  ·  works <tspan class="g" font-weight="700">offline</tspan>  ·  <tspan class="g" font-weight="700">42</tspan> unit + <tspan class="g" font-weight="700">11</tspan> E2E tests</text>`;

  return doc({
    w: W,
    h: H,
    title: 'BolMunim',
    desc: 'BolMunim: a voice-first, offline-first operating system for kirana stores. A microphone turns speech into entries in a red bahi khata ledger book.',
    css,
    defs,
    body,
  });
}

// ================================================================ 2. one voice turn
function voiceTurn() {
  const W = 1200;
  const H = 640;
  const T = 14;

  const px = 92;
  const py = 34;
  const pw = 300;
  const ph = 572;
  const sx = px + 14;
  const sy = py + 18;
  const sw = pw - 28;
  const sh = ph - 36;

  // ---- phone body (extruded) and screen
  let phone = `<ellipse cx="${px + pw / 2 + 10}" cy="${py + ph + 14}" rx="${pw * 0.52}" ry="14" fill="url(#shadow)"/>`;
  for (let i = 12; i > 0; i -= 1.5) phone += `<rect x="${px + i * 0.7}" y="${py + i * 0.5}" width="${pw}" height="${ph}" rx="38" fill="#080B1C"/>`;
  phone += `<rect x="${px}" y="${py}" width="${pw}" height="${ph}" rx="38" fill="#141A36" stroke="#4A5594" stroke-width="1.5"/>`;
  phone += `<rect x="${px + pw}" y="${py + 120}" width="3" height="56" rx="1.5" fill="#4A5594"/>`;

  const cx = sx + sw / 2;
  const custRows = [
    ['Sharma ji', '12 दिन', '₹500', '#D9A21B'],
    ['Gupta ji', '25 दिन', '₹300', C.bad],
    ['Verma ji', '3 दिन', '₹120', C.okDeep],
    ['Rekha ben', '1 दिन', '₹80', C.okDeep],
  ];
  let rows = '';
  custRows.forEach(([name, age, amt, dot], i) => {
    const ry = sy + 246 + i * 50;
    rows += `<rect x="${sx + 10}" y="${ry}" width="${sw - 20}" height="42" rx="8" fill="#fff" stroke="${C.rule}"${i === 0 ? ' class="flash"' : ''}/>`;
    rows += `<circle cx="${sx + 24}" cy="${ry + 21}" r="5" fill="${dot}"/>`;
    rows += `<text x="${sx + 36}" y="${ry + 19}" font-size="13.5" font-weight="700" fill="${C.ink}">${name}</text>`;
    rows += `<text x="${sx + 36}" y="${ry + 34}" font-size="10.5" fill="#5B6485">${age}</text>`;
    if (i === 0) {
      rows += `<text x="${sx + sw - 22}" y="${ry + 26}" text-anchor="end" font-size="15" font-weight="800" fill="${C.ink}" class="before">${amt}</text>`;
      rows += `<text x="${sx + sw - 22}" y="${ry + 26}" text-anchor="end" font-size="15" font-weight="800" fill="${C.bad}" class="after rm-hide">₹850</text>`;
    } else rows += `<text x="${sx + sw - 22}" y="${ry + 26}" text-anchor="end" font-size="15" font-weight="800" fill="${C.ink}">${amt}</text>`;
  });

  const card = (x, label, val, color, cls = '') =>
    `<rect x="${x}" y="${sy + 134}" width="78" height="56" rx="8" fill="#fff" stroke="${C.rule}"/><text x="${x + 9}" y="${sy + 154}" font-size="10" fill="${C.ink}">${label}</text><text x="${x + 9}" y="${sy + 179}" font-size="16" font-weight="800" fill="${color}"${cls ? ` class="${cls}"` : ''}>${val}</text>`;

  // Waveform bars inside the listening panel.
  let bars = '';
  for (let i = 0; i < 8; i++) {
    const hgt = [14, 26, 40, 30, 44, 24, 34, 16][i];
    bars += `<rect x="${cx - 70 + i * 20 - 4}" y="${sy + 424 - hgt / 2}" width="8" height="${hgt}" rx="4" fill="${C.gold}" class="vbar" style="animation-delay:${-(i * 0.13).toFixed(2)}s"/>`;
  }

  const sheetY = sy + 236;
  const screen = `
<clipPath id="screen"><rect x="${sx}" y="${sy}" width="${sw}" height="${sh}" rx="26"/></clipPath>
<g clip-path="url(#screen)">
  <rect x="${sx}" y="${sy}" width="${sw}" height="${sh}" fill="${C.paper}"/>
  <rect x="${sx}" y="${sy}" width="${sw}" height="74" fill="${C.red}"/>
  <text x="${sx + 16}" y="${sy + 36}" font-size="17" font-weight="800" fill="#fff">Sai Kirana</text>
  <text x="${sx + 16}" y="${sy + 55}" font-size="10.5" fill="#fff" opacity=".85">सिर्फ़ इस फ़ोन पर</text>
  <rect x="${sx + sw - 76}" y="${sy + 24}" width="62" height="28" rx="7" fill="#fff" fill-opacity=".18"/>
  <text x="${sx + sw - 45}" y="${sy + 43}" text-anchor="middle" font-size="12.5" font-weight="700" fill="#fff">हिन्दी</text>
  <line x1="${sx}" y1="${sy + 74}" x2="${sx + sw}" y2="${sy + 74}" stroke="${C.gold}" stroke-width="2" stroke-dasharray="6 4"/>
  <rect x="${sx + 10}" y="${sy + 90}" width="104" height="28" rx="7" fill="#FDECEE" stroke="#F3C4C9"/>
  <text x="${sx + 62}" y="${sy + 109}" text-anchor="middle" font-size="11" font-weight="700" fill="${C.bad}">वसूली बाकी: 4</text>
  <rect x="${sx + 122}" y="${sy + 90}" width="96" height="28" rx="7" fill="#FFF7E0" stroke="#F1DFA6"/>
  <text x="${sx + 170}" y="${sy + 109}" text-anchor="middle" font-size="11" font-weight="700" fill="#9A5B00">कम स्टॉक: 2</text>
  ${card(sx + 10, 'आज की बिक्री', '₹837', C.ink)}
  ${card(sx + 97, 'उधार दिया', '₹0', C.bad, 'before')}
  <text x="${sx + 106}" y="${sy + 179}" font-size="16" font-weight="800" fill="${C.bad}" class="after rm-hide">₹350</text>
  ${card(sx + 184, 'पैसे मिले', '₹0', C.okDeep)}
  <text x="${sx + 12}" y="${sy + 232}" font-size="12.5" font-weight="800" fill="${C.ink}">उधार ग्राहक</text>
  ${rows}

  <g class="listen rm-hide">
    <rect x="${sx}" y="${sy + 370}" width="${sw}" height="${sh - 370}" fill="${C.ink}" opacity=".97"/>
    <text x="${cx}" y="${sy + 396}" text-anchor="middle" font-size="12.5" font-weight="700" class="g heard">सुन रहा हूँ…</text>
    <text x="${cx}" y="${sy + 396}" text-anchor="middle" font-size="12.5" font-weight="700" class="g think">समझ रहा हूँ…</text>
    ${bars}
    <clipPath id="typing"><rect x="${sx + 16}" y="${sy + 440}" width="0" height="30">${smil('width', T, [[0, 0], [0.9, 0], [3.3, sw - 32], [T, sw - 32]])}</rect></clipPath>
    <text x="${cx}" y="${sy + 461}" text-anchor="middle" font-size="14.5" font-weight="600" fill="${C.paper}" clip-path="url(#typing)">Sharma ji ke 350 udhaar likho</text>
  </g>

  <g class="sheet">
    <rect x="${sx}" y="${sheetY}" width="${sw}" height="${sh - 236 + 20}" rx="18" fill="${C.paper}" stroke="${C.red}" stroke-width="3"/>
    <rect x="${sx + 12}" y="${sheetY + 16}" width="${sw - 24}" height="54" rx="8" fill="#FDECEE" stroke="${C.bad}"/>
    <text x="${sx + 24}" y="${sheetY + 38}" font-size="12" font-weight="700" fill="${C.bad}">⚠ Sharma ji ka ₹500 pehle se baaki</text>
    <text x="${sx + 24}" y="${sheetY + 56}" font-size="12" font-weight="700" fill="${C.bad}">hai, 12 din se. Phir bhi likhun?</text>
    <text x="${sx + 14}" y="${sheetY + 100}" font-size="16" font-weight="800" fill="${C.ink}">Sharma ji</text>
    <text x="${sx + 14}" y="${sheetY + 146}" font-size="38" font-weight="800" fill="${C.ink}">₹350</text>
    <text x="${sx + 14}" y="${sheetY + 168}" font-size="11" fill="#5B6485">उधार · CREDIT_GIVEN</text>
    <line x1="${sx + 12}" y1="${sheetY + 182}" x2="${sx + sw - 12}" y2="${sheetY + 182}" stroke="${C.rule}"/>
    <rect x="${sx + 12}" y="${sheetY + 196}" width="118" height="48" rx="8" fill="#fff" stroke="${C.bad}" stroke-width="2"/>
    <text x="${sx + 71}" y="${sheetY + 227}" text-anchor="middle" font-size="18" font-weight="800" fill="${C.bad}">नहीं</text>
    <g class="press"><rect x="${sx + 142}" y="${sheetY + 196}" width="118" height="48" rx="8" fill="${C.okDeep}"/>
    <text x="${sx + 201}" y="${sheetY + 227}" text-anchor="middle" font-size="18" font-weight="800" fill="#fff">हाँ</text></g>
    <text x="${sx + 14}" y="${sheetY + 270}" font-size="10.5" fill="#5B6485" text-decoration="underline">क्या समझा (0.95)</text>
  </g>

  <g class="undo rm-hide">
    <rect x="${sx + 12}" y="${sy + 420}" width="${sw - 24}" height="40" rx="9" fill="${C.ink}"/>
    <text x="${sx + 26}" y="${sy + 445}" font-size="12.5" fill="${C.paper}">लिख दिया · Sharma ji ₹350</text>
    <text x="${sx + sw - 26}" y="${sy + 445}" text-anchor="end" font-size="12.5" font-weight="800" class="g">UNDO</text>
    <rect x="${sx + 12}" y="${sy + 456}" height="4" rx="2" fill="${C.gold}" width="${sw - 24}">${smil('width', T, [[0, sw - 24], [8.6, sw - 24], [12.9, 0], [T, 0]])}</rect>
  </g>

  <g class="fab">
    <circle cx="${cx}" cy="${sy + sh - 34}" r="27" fill="${C.red}" stroke="${C.gold}" stroke-width="2"/>
    ${icon('mic', cx - 11, sy + sh - 45, 22, '#fff', 2.2)}
  </g>
  <circle cx="${cx}" cy="${sy + sh - 34}" r="27" fill="none" stroke="${C.gold}" stroke-width="2.5" class="micring rm-hide"/>
</g>
<g class="stampv rm-hide" transform="translate(${cx} ${sy + 362}) rotate(-10)">
  <circle r="56" fill="#fff" fill-opacity=".88" stroke="${C.okDeep}" stroke-width="4"/>
  <circle r="48" fill="none" stroke="${C.okDeep}" stroke-width="1.5" stroke-dasharray="3 3"/>
  <text y="-6" text-anchor="middle" font-size="21" font-weight="800" fill="${C.okDeep}">लिख दिया</text>
  <text y="20" text-anchor="middle" font-size="16" font-weight="800" fill="${C.okDeep}">✓ ₹350</text>
</g>
<rect x="${sx + sw / 2 - 40}" y="${sy + 10}" width="80" height="6" rx="3" fill="#000" opacity=".25"/>
<g class="haan rm-hide">
  <path d="M${px + pw + 26} ${py + 438}h92a12 12 0 0 1 12 12v30a12 12 0 0 1-12 12h-92a12 12 0 0 1-12-12v-12l-14-8 14-6v-4a12 12 0 0 1 12-12z" fill="#141A3A" stroke="${C.gold}" stroke-width="1.5"/>
  <text x="${px + pw + 72}" y="${py + 471}" text-anchor="middle" font-size="18" font-weight="800" fill="${C.paper}">“haan”</text>
</g>`;

  // ---- steps on the right
  const steps = [
    ['Speak, in any of five languages', '“Sharma ji ke 350 udhaar likho”  ·  live transcript while you talk', false, [0.6, 3.6]],
    ['Understood on the phone, offline', 'CREDIT_GIVEN · customer=Sharma ji · amount=35000 paise · 0.95', true, [3.6, 4.6]],
    ['Read back, with a warning', 'Sharma ji already owes ₹500 for 12 days. Nothing saves before “haan”.', false, [4.6, 8.4]],
    ['Saved, and undoable for 10 seconds', 'Append-only entry + voice log. Undo writes a reversal, never a delete.', false, [8.4, 13]],
  ];
  const X0 = 486;
  const SW = 684;
  let stepSvg = '';
  let stepCss = '';
  steps.forEach(([title, detail, mono, win], i) => {
    const y = 142 + i * 114;
    stepSvg += slab({ x: X0, y, w: SW, h: 90, d: 9 });
    stepSvg += `<rect x="${X0}" y="${y}" width="${SW}" height="90" rx="12" fill="none" stroke="${C.gold}" stroke-width="2.5" filter="url(#glow)" class="st${i} rm-hide"/>`;
    stepSvg += `<circle cx="${X0 + 42}" cy="${y + 45}" r="19" fill="#141A3A" stroke="${C.gold}" stroke-width="1.5"/>`;
    stepSvg += `<circle cx="${X0 + 42}" cy="${y + 45}" r="19" fill="${C.gold}" class="st${i} rm-hide"/>`;
    stepSvg += `<text x="${X0 + 42}" y="${y + 51}" text-anchor="middle" font-size="16" font-weight="800" fill="${C.paper}">${i + 1}</text>`;
    stepSvg += `<text x="${X0 + 78}" y="${y + 39}" class="t" font-size="18.5">${esc(title)}</text>`;
    stepSvg += `<text x="${X0 + 78}" y="${y + 64}" font-size="${mono ? 13 : 14}" class="s${mono ? ' mono' : ''}">${esc(detail)}</text>`;
    stepCss += `${windowKf(`st${i}`, T, [win], 0.3)}.st${i}{${loop(`st${i}`, T)}}`;
  });

  const css = `
.vbar{transform-box:fill-box;transform-origin:center;animation:bar .9s ease-in-out infinite alternate}
@keyframes bar{from{transform:scaleY(.2)}to{transform:scaleY(1)}}
.listen{${loop('listen', T)}}${windowKf('listen', T, [[0.6, 4.2]], 0.3)}
.heard{${loop('heard', T)}}${windowKf('heard', T, [[0.6, 3.5]], 0.15)}
.think{${loop('think', T)}}${windowKf('think', T, [[3.65, 4.2]], 0.15)}
.micring{transform-box:fill-box;transform-origin:center;${loop('micring', T)}}
${kf('micring', T, [
  [0, 'opacity:0;transform:scale(1)'],
  [0.6, 'opacity:.9;transform:scale(1)'],
  [1.4, 'opacity:0;transform:scale(1.9)'],
  [1.41, 'opacity:.9;transform:scale(1)'],
  [2.2, 'opacity:0;transform:scale(1.9)'],
  [2.21, 'opacity:.9;transform:scale(1)'],
  [3.0, 'opacity:0;transform:scale(1.9)'],
  [3.01, 'opacity:.9;transform:scale(1)'],
  [3.6, 'opacity:0;transform:scale(1.6)'],
  [T, 'opacity:0;transform:scale(1)'],
])}
.sheet{${loop('sheet', T)}}
${kf('sheet', T, [
  [0, 'transform:translateY(340px)'],
  [4.2, 'transform:translateY(340px);animation-timing-function:cubic-bezier(.2,.8,.2,1)'],
  [4.75, 'transform:translateY(0)'],
  [8.3, 'transform:translateY(0);animation-timing-function:ease-in'],
  [8.75, 'transform:translateY(340px)'],
  [T, 'transform:translateY(340px)'],
])}
.press{transform-box:fill-box;transform-origin:center;${loop('press', T)}}
${kf('press', T, [
  [0, 'transform:scale(1);filter:none'],
  [7.55, 'transform:scale(1)'],
  [7.7, 'transform:scale(.92)'],
  [7.95, 'transform:scale(1)'],
  [T, 'transform:scale(1)'],
])}
.haan{${loop('haan', T)}}${windowKf('haan', T, [[7.0, 8.2]], 0.2)}
.stampv{${loop('stampv', T)}}
${kf('stampv', T, [
  [0, 'opacity:0'],
  [8.55, 'opacity:0'],
  [8.8, 'opacity:1'],
  [11.2, 'opacity:1'],
  [11.8, 'opacity:0'],
  [T, 'opacity:0'],
])}
.undo{${loop('undo', T)}}${windowKf('undo', T, [[8.6, 12.9]], 0.25)}
.after{${loop('after', T)}}${windowKf('after', T, [[8.7, 13.3]], 0.3)}
.before{${loop('before', T)}}${windowKf('before', T, [[0, 8.7], [13.3, T]], 0.3)}
.flash{${loop('flash', T)}}
${kf('flash', T, [
  [0, 'fill:#fff'],
  [8.7, 'fill:#fff'],
  [9.0, 'fill:#FFF3CF'],
  [11.5, 'fill:#FFF3CF'],
  [12.2, 'fill:#fff'],
  [T, 'fill:#fff'],
])}
.scrub{${loop('scrub', T)}}${kf('scrub', T, [[0, 'transform:translateX(0)'], [T, `transform:translateX(${SW}px)`]])}
${stepCss}`;

  const ticks = [
    [0.6, 'speak'],
    [3.6, 'parse'],
    [4.6, 'read back'],
    [7.6, 'haan'],
    [8.4, 'saved'],
  ]
    .map(([t, l]) => {
      const x = X0 + (t / T) * SW;
      return `<line x1="${x}" y1="${598}" x2="${x}" y2="${606}" stroke="${C.dim}"/><text x="${x}" y="${624}" text-anchor="middle" font-size="11.5" class="s">${l}</text>`;
    })
    .join('');

  const body = `
<text x="${X0}" y="70" class="t" font-size="26">One voice turn, live</text>
<text x="${X0}" y="98" font-size="14.5" class="s">What the shop owner sees and hears on the left; what BolMunim does on the right.</text>
${phone}
${screen}
${stepSvg}
<line x1="${X0}" y1="602" x2="${X0 + SW}" y2="602" stroke="${C.wire}" stroke-width="2"/>
${ticks}
<g class="scrub motion"><circle cx="${X0}" cy="602" r="6" fill="${C.gold}" filter="url(#glow)"/></g>`;

  return doc({
    w: W,
    h: H,
    title: 'One voice turn in BolMunim',
    desc: 'Animated walkthrough: the owner says "Sharma ji ke 350 udhaar likho", the app shows a live transcript, reads back ₹350 with a warning that Sharma ji already owes ₹500, the owner says haan, and the entry is saved with a 10-second undo.',
    css,
    body,
  });
}

// ================================================================ 3. architecture
function architecture() {
  const W = 1200;
  const H = 780;
  const bw = 190;
  const bh = 74;
  const col = [30, 275, 520, 765];
  const cxs = col.map((x) => x + bw / 2);
  const rowY = [140, 300, 460];
  const cy = rowY.map((y) => y + bh / 2);

  const modules = [
    ['Bol-Khata', 'credit · payments · sales'],
    ['Bol-Vasooli', 'dues · reminders · trust'],
    ['Bol-Stock', 'stock · expiry · suppliers'],
    ['Bol-Order', 'inbox · QR · delivery'],
    ['Bol-Hisaab', 'profit · day close · GST'],
  ];
  const mh = 56;
  const mY = modules.map((_, i) => 140 + i * 82);
  const mC = mY.map((y) => y + mh / 2);
  const dex = { cx: 1088, y: 168, rx: 80, h: 160 };
  const sup = { cx: 1088, y: 488, rx: 80, h: 96 };
  const dexIn = 250;

  const stages = ['HEAR', 'UNDERSTAND', 'DECIDE', 'ACT', 'REMEMBER'];
  const stageX = [...cxs, dex.cx];
  const stageSvg = stages
    .map((s, i) => {
      const label = `0${i + 1}  ${s}`;
      const w = label.length * 8.2 + 28;
      return `<rect x="${stageX[i] - w / 2}" y="94" width="${w}" height="26" rx="13" fill="#141A3A" stroke="${C.wire}"/><text x="${stageX[i]}" y="112" text-anchor="middle" font-size="12.5" font-weight="700" letter-spacing="1.5" fill="${C.paper}"><tspan class="g">0${i + 1}</tspan>  ${s}</text>`;
    })
    .join('');

  const busIn = 247;
  const busParse = 492;
  const busAct = 737;
  const busStore = 981;

  const wires = [
    wire(`M${col[0] + bw} ${cy[0]} H${col[1]}`),
    wire(orth([[col[0] + bw, cy[1]], [busIn, cy[1]], [busIn, 195], [col[1], 195]])),
    wire(orth([[col[0] + bw, cy[2]], [busIn, cy[2]], [busIn, 195], [col[1], 195]])),
    wire(`M${cxs[1]} ${rowY[0] + bh} V${rowY[1]}`),
    wire(orth([[col[1] + bw, cy[1]], [busParse, cy[1]], [busParse, cy[0]], [col[2], cy[0]]])),
    wire(`M${cxs[1]} ${rowY[1] + bh} V${rowY[2]}`, { dashed: true }),
    wire(orth([[col[1] + bw, cy[2]], [busParse, cy[2]], [busParse, cy[0]], [col[2], cy[0]]]), { dashed: true }),
    wire(`M${cxs[2]} ${rowY[0] + bh} V${rowY[1]}`),
    wire(`M${cxs[2]} ${rowY[1] + bh} V${rowY[2]}`),
    ...mC.map((y) => wire(orth([[col[2] + bw, cy[1]], [busAct, cy[1]], [busAct, y], [col[3], y]]), { gold: true })),
    ...mC.map((y) => wire(orth([[col[3] + bw, y], [busStore, y], [busStore, dexIn], [dex.cx - dex.rx, dexIn]]), { gold: true })),
    wire(`M${dex.cx} ${dex.y + dex.h + 20} V${sup.y - 22}`, { dashed: true, slow: true }),
    wire(orth([[cxs[2], rowY[2] + bh], [cxs[2], 637], [col[0] + bw, 637]])),
  ].join('');

  const labels = [
    pill(busParse, 258, 'confident'),
    pill(cxs[1], 417, 'unsure + online'),
    pill(dex.cx, 414, 'opt-in backup'),
    pill(420, 637, 'spoken reply'),
    `<text x="${cxs[0]}" y="${rowY[1] + bh + 22}" text-anchor="middle" font-size="12" class="s">back online → /api/stt-file</text>`,
  ].join('');

  const nodes = [
    node({ x: col[0], y: rowY[0], w: bw, h: bh, title: 'Mic · Web Speech', sub: 'hi · en · ta · kn · mr' }),
    node({ x: col[0], y: rowY[1], w: bw, h: bh, title: 'Offline recorder', sub: 'audio → pending tray' }),
    node({ x: col[0], y: rowY[2], w: bw, h: bh, title: 'Type what I said', sub: 'quick entry · help phrases' }),
    node({ x: col[1], y: rowY[0], w: bw, h: bh, title: 'Normaliser', sub: 'digits · scripts · units' }),
    node({ x: col[1], y: rowY[1], w: bw, h: bh, title: 'Rule parser', sub: '46 intents · offline' }),
    node({ x: col[1], y: rowY[2], w: bw, h: bh, title: '/api/parse', sub: 'Claude, structured JSON', dashed: true, tone: 'ghost' }),
    node({ x: col[2], y: rowY[0], w: bw, h: bh, title: 'Resolver', sub: 'fuzzy names · aliases' }),
    `<rect x="${col[2] - 4}" y="${rowY[1] - 4}" width="${bw + 8}" height="${bh + 8}" rx="15" fill="none" stroke="${C.gold}" stroke-width="2" class="core"/>`,
    node({ x: col[2], y: rowY[1], w: bw, h: bh, tone: 'red', title: 'Dialogue manager', sub: 'read-back · risk · undo' }),
    node({ x: col[2], y: rowY[2], w: bw, h: bh, title: 'Reply templates', sub: '5 languages · fixed text' }),
    ...modules.map(([t, s], i) =>
      node({ x: col[3], y: mY[i], w: bw, h: mh, tone: 'red', title: t, sub: s, titleSize: 15, d: 8 })
    ),
    node({ x: col[0], y: 600, w: bw, h: bh, title: 'Speaker', sub: 'hears the read-back' }),
    badge('speaker', col[0] + 6, 604),
    badge('mic', col[0] + 6, rowY[0] + 4),
    badge('wave', col[0] + 6, rowY[1] + 4),
    badge('type', col[0] + 6, rowY[2] + 4),
    cylinder({ cx: dex.cx, y: dex.y, rx: dex.rx, h: dex.h, title: 'IndexedDB', sub: '22 tables', sub2: 'paise · append-only' }),
    cylinder({ cx: sup.cx, y: sup.y, rx: sup.rx, h: sup.h, tone: 'ghost', dashed: true, title: 'Supabase', sub: 'vault-scoped · RLS' }),
  ].join('');

  // Ledger writes landing in IndexedDB.
  let writes = '';
  for (let i = 0; i < 4; i++) {
    const y = dex.y + 130 + i * 7;
    writes += `<rect x="${dex.cx - 40}" y="${y}" width="80" height="4" rx="2.5" fill="${C.gold}" class="w${i}"/>`;
  }

  const pathA = polyline([
    [cxs[0], cy[0]], [cxs[1], cy[0]], [cxs[1], cy[1]], [busParse, cy[1]], [busParse, cy[0]], [cxs[2], cy[0]],
    [cxs[2], cy[1]], [busAct, cy[1]], [busAct, mC[0]], [cxs[3], mC[0]], [busStore, mC[0]], [busStore, dexIn], [dex.cx, dexIn],
  ]).d;
  const pathB = polyline([
    [cxs[0], cy[2]], [busIn, cy[2]], [busIn, 195], [cxs[1], 195], [cxs[1], cy[1]], [cxs[1], cy[2]], [busParse, cy[2]],
    [busParse, cy[0]], [cxs[2], cy[0]], [cxs[2], cy[1]], [busAct, cy[1]], [busAct, mC[2]], [cxs[3], mC[2]], [busStore, mC[2]],
    [busStore, dexIn], [dex.cx, dexIn],
  ]).d;
  const pathC = polyline([
    [cxs[0], cy[1]], [busIn, cy[1]], [busIn, 195], [cxs[1], 195], [cxs[1], cy[1]], [busParse, cy[1]], [busParse, cy[0]],
    [cxs[2], cy[0]], [cxs[2], cy[1]], [busAct, cy[1]], [busAct, mC[4]], [cxs[3], mC[4]], [busStore, mC[4]], [busStore, dexIn],
    [dex.cx, dexIn],
  ]).d;
  const pathReply = polyline([[cxs[2], cy[1]], [cxs[2], cy[2]], [cxs[2], 637], [cxs[0], 637]]).d;
  const pathBackup = polyline([[dex.cx, dex.y + dex.h], [dex.cx, sup.y + 40]]).d;

  const packets = [
    packet(pathA, 8, 0),
    packet(pathB, 9.5, -3.2),
    packet(pathC, 9, -6.1),
    packet(pathReply, 4.5, -1.5, { color: C.paper, r: 4.5 }),
    packet(pathReply, 4.5, -3.75, { color: C.paper, r: 4.5 }),
    packet(pathBackup, 4, 0, { color: C.muted, r: 4 }),
  ].join('');

  const css = `
.core{animation:core 2.4s ease-in-out infinite}
@keyframes core{0%,100%{opacity:.15}50%{opacity:.95}}
${[0, 1, 2, 3].map((i) => `.w${i}{opacity:.15;animation:w 4s linear ${-4 + i * 0.6}s infinite}`).join('')}
@keyframes w{0%,8%{opacity:.15}14%{opacity:1}40%{opacity:.5}100%{opacity:.15}}`;

  const legend = `
<text x="${col[3]}" y="640" font-size="13" class="s">Replies are fixed templates in five</text>
<text x="${col[3]}" y="659" font-size="13" class="s">languages. The model only reads</text>
<text x="${col[3]}" y="678" font-size="13" class="s">speech; it never writes what the</text>
<text x="${col[3]}" y="697" font-size="13" class="s">shop or a customer hears.</text>
<g transform="translate(32 742)">
  <rect width="26" height="16" rx="4" fill="url(#g-ink)" stroke="${EDGE.ink}"/><text x="36" y="13" font-size="13" class="s">on the phone, works offline</text>
  <rect x="236" width="26" height="16" rx="4" fill="url(#g-ghost)" stroke="${EDGE.ghost}" stroke-dasharray="4 3"/><text x="272" y="13" font-size="13" class="s">optional server help</text>
  <circle cx="452" cy="8" r="5" fill="${C.gold}" filter="url(#glow)"/><text x="466" y="13" font-size="13" class="s">a sentence moving through</text>
  <circle cx="672" cy="8" r="4.5" fill="${C.paper}" filter="url(#glow)"/><text x="686" y="13" font-size="13" class="s">a spoken reply</text>
</g>`;

  const body = `
${heading('From a spoken sentence to a ledger entry', 'Five stages, all on the phone. The server only helps with hard sentences and, if the owner opts in, backup.')}
${stageSvg}
${wires}
${packets}
${nodes}
${writes}
${labels}
${legend}`;

  return doc({
    w: W,
    h: H,
    title: 'BolMunim architecture',
    desc: 'Animated architecture: speech, offline audio or typed text goes through the normaliser and rule parser (with an optional LLM parse), the resolver and the dialogue manager, then into the five modules and the IndexedDB ledger; replies come from templates; backup to Supabase is optional.',
    css,
    body,
  });
}

// ================================================================ 4. dialogue state machine
function stateMachine() {
  const W = 1200;
  const H = 750;
  const T = 13.2;
  const nw = 200;
  const nh = 66;
  const N = {
    IDLE: { c: [150, 330], title: 'Idle', code: 'IDLE' },
    LISTENING: { c: [400, 180], title: 'Listening', code: 'LISTENING' },
    PROCESSING: { c: [640, 330], title: 'Understanding', code: 'PROCESSING' },
    CONFIRM: { c: [890, 180], title: 'Read-back', code: 'AWAITING_CONFIRM' },
    UNDO: { c: [1070, 330], title: 'Saved · undo window', code: 'UNDO_WINDOW' },
    SPEAKING: { c: [150, 520], title: 'Answering', code: 'SPEAKING' },
    SLOT: { c: [600, 560], title: 'Asking for a detail', code: 'AWAITING_SLOT' },
    PICK: { c: [900, 520], title: 'Which one?', code: 'AWAITING_DISAMBIGUATION' },
  };
  const box = (k) => {
    const [x, y] = N[k].c;
    return { l: x - nw / 2, r: x + nw / 2, t: y - nh / 2, b: y + nh / 2, x, y };
  };
  const I = box('IDLE');
  const Li = box('LISTENING');
  const P = box('PROCESSING');
  const Cf = box('CONFIRM');
  const U = box('UNDO');
  const S = box('SPEAKING');
  const Sl = box('SLOT');
  const Pk = box('PICK');

  const e = [];
  const lbl = [];
  // main loop
  e.push(wire(`M${I.l + 165} ${I.t} C${I.l + 165} ${Li.y} ${I.l + 165} ${Li.y} ${Li.l} ${Li.y}`));
  lbl.push(pill(258, 222, 'tap or hold mic'));
  e.push(wire(`M${Li.r} ${Li.y} C${P.x} ${Li.y} ${P.x} ${Li.y} ${P.x} ${P.t}`));
  lbl.push(pill(560, 180, 'silence or stop'));
  e.push(wire(`M${P.r} ${P.y} C${Cf.x - 30} ${P.y} ${Cf.x - 30} ${P.y} ${Cf.x - 30} ${Cf.b}`));
  lbl.push(pill(800, 300, 'write ready + risk check'));
  e.push(wire(`M${Cf.r} ${Cf.y} C${U.x - 30} ${Cf.y} ${U.x - 30} ${Cf.y} ${U.x - 30} ${U.t}`));
  lbl.push(pill(1060, 228, '“haan” or tap'));
  const lane1 = [[U.x + 50, U.t], [U.x + 50, 68], [I.l + 40, 68], [I.l + 40, I.t]];
  e.push(wire(orth(lane1, 14)));
  lbl.push(pill(640, 68, '10 seconds pass · the entry stays · undo writes a reversal'));
  e.push(wire(orth([[Cf.x, Cf.t], [Cf.x, 112], [I.l + 100, 112], [I.l + 100, I.t]], 12), { slow: true }));
  lbl.push(pill(520, 112, '“nahi” · cancel · 8 s of silence'));
  // self loop on read-back
  e.push(wire(`M${Cf.r - 30} ${Cf.t} C${Cf.r - 30} ${Cf.t - 46} ${Cf.r + 40} ${Cf.t - 30} ${Cf.r} ${Cf.t + 16}`));
  lbl.push(pill(1010, 132, '“nahi, 300” · next intent'));
  // side states
  e.push(wire(`M${I.r} ${I.y + 8} H${P.l}`, { slow: true }));
  lbl.push(pill(395, I.y + 8, 'typed or quick entry'));
  e.push(wire(`M${P.l + 20} ${P.b} C${P.l + 20} ${S.y} ${P.l + 20} ${S.y} ${S.r} ${S.y}`, { slow: true }));
  lbl.push(pill(400, S.y, 'question or language'));
  e.push(wire(`M${S.x} ${S.t} V${I.b}`, { slow: true }));
  lbl.push(pill(S.x, 425, 'card closed'));
  e.push(wire(`M${P.x - 40} ${P.b} V${Sl.t}`, { slow: true }));
  e.push(wire(`M${P.x - 10} ${Sl.t} V${P.b}`, { slow: true }));
  lbl.push(pill(540, 450, 'missing detail'));
  lbl.push(pill(690, 470, 'answered'));
  e.push(wire(`M${P.r - 20} ${P.b} C${P.r - 20} ${Pk.y} ${P.r - 20} ${Pk.y} ${Pk.l} ${Pk.y}`, { slow: true }));
  e.push(wire(`M${Pk.x + 30} ${Pk.t} V${Cf.b}`, { slow: true }));
  lbl.push(pill(Pk.x + 30, 418, 'picked'));
  lbl.push(pill(770, 560, 'two close names'));

  // ---- the token: interior traversal = time spent in a state
  const tr = new Track(I.x, I.y)
    .L(I.l + 165, I.t) // IDLE (dwell)
    .C(I.l + 165, Li.y, I.l + 165, Li.y, Li.l, Li.y) // edge
    .L(Li.r, Li.y) // LISTENING
    .C(P.x, Li.y, P.x, Li.y, P.x, P.t) // edge
    .L(P.r, P.y) // PROCESSING
    .C(Cf.x - 30, P.y, Cf.x - 30, P.y, Cf.x - 30, Cf.b) // edge
    .L(Cf.r, Cf.y) // CONFIRM
    .C(U.x - 30, Cf.y, U.x - 30, Cf.y, U.x - 30, U.t) // edge
    .L(U.x + 50, U.t) // UNDO
    .lane(lane1.slice(1)) // back to idle
    .L(I.x, I.y); // IDLE again
  const durs = [0.6, 0.7, 2.2, 0.6, 1.4, 0.6, 2.6, 0.5, 1.8, 1.6, 0.6];
  const total = tr.lengths.reduce((a, b) => a + b, 0);
  let accL = 0;
  let accT = 0;
  const kp = ['0'];
  const kt = ['0'];
  tr.lengths.forEach((l, i) => {
    accL += l;
    accT += durs[i];
    kp.push(r2(accL / total).toString());
    kt.push(r2(accT / T).toString());
  });
  kp[kp.length - 1] = '1';
  kt[kt.length - 1] = '1';
  const token = `<g class="motion"><circle r="15" fill="${C.gold}" opacity=".3" filter="url(#halo)"><animateMotion dur="${T}s" repeatCount="indefinite" path="${tr.d}" keyPoints="${kp.join(';')}" keyTimes="${kt.join(';')}" calcMode="linear"/></circle><circle r="7" fill="${C.gold}" filter="url(#glow)"><animateMotion dur="${T}s" repeatCount="indefinite" path="${tr.d}" keyPoints="${kp.join(';')}" keyTimes="${kt.join(';')}" calcMode="linear"/></circle></g>`;

  // state windows (seconds) derived from the same durations
  const starts = durs.reduce((a, d) => [...a, a[a.length - 1] + d], [0]);
  const win = {
    IDLE: [[0, starts[1]], [starts[10], T]],
    LISTENING: [[starts[2], starts[3]]],
    PROCESSING: [[starts[4], starts[5]]],
    CONFIRM: [[starts[6], starts[7]]],
    UNDO: [[starts[8], starts[9]]],
  };

  let nodesSvg = '';
  let css = '';
  for (const [k, n] of Object.entries(N)) {
    const b = box(k);
    const main = ['IDLE', 'LISTENING', 'PROCESSING', 'CONFIRM', 'UNDO'].includes(k);
    nodesSvg += slab({ x: b.l, y: b.t, w: nw, h: nh, tone: main ? 'ink' : 'ghost', d: main ? 10 : 6 });
    if (win[k]) {
      nodesSvg += `<rect x="${b.l}" y="${b.t}" width="${nw}" height="${nh}" rx="12" fill="url(#g-red)" stroke="${C.gold}" stroke-width="2.5" class="on-${k} rm-hide"/>`;
      css += `${windowKf(`on-${k}`, T, win[k], 0.2)}.on-${k}{${loop(`on-${k}`, T)}}`;
    }
    nodesSvg += `<text x="${b.x}" y="${b.y - 3}" text-anchor="middle" class="t" font-size="16.5">${esc(n.title)}</text>`;
    nodesSvg += `<text x="${b.x}" y="${b.y + 17}" text-anchor="middle" font-size="11.5" class="mono" fill="${C.muted}">${n.code}</text>`;
  }

  // captions synced to the token
  const caps = [
    [[[0, starts[1] - 0.3]], 'Idle', 'The mic waits. Nothing is listening in the background.'],
    [[[starts[1], starts[3] - 0.3]], 'Listening', '“Sharma ji ke 350 udhaar likho”'],
    [[[starts[3], starts[5] - 0.3]], 'Understanding', 'CREDIT_GIVEN · Sharma ji · ₹350 · Sharma ji already owes ₹500'],
    [[[starts[5], starts[7] - 0.3]], 'Read-back', '“Sharma ji ka ₹500 pehle se baaki hai. Phir bhi likhun?” → “haan”'],
    [[[starts[7], starts[9] - 0.3]], 'Saved', 'Entry written to the ledger. Undo stays open for 10 seconds.'],
    [[[starts[9], T - 0.3]], 'Back to idle', 'Undo window closed; the entry stays, and the mic is free again.'],
  ];
  let capSvg = '';
  caps.forEach(([w, head, text], i) => {
    capSvg += `<g class="cap${i}"><text x="74" y="702" font-size="13" font-weight="700" letter-spacing="1.2" class="g">${esc(head.toUpperCase())}</text><text x="230" y="702" font-size="15" fill="${C.paper}">${esc(text)}</text></g>`;
    css += `${windowKf(`cap${i}`, T, w, 0.15)}.cap${i}{${loop(`cap${i}`, T)}}`;
  });

  const body = `
${heading('The dialogue manager', 'Every write waits for a read-back and a “haan”. Questions answer straight away. The gold dot walks one real turn.')}
<g transform="translate(0 50)">
${e.join('')}
${token}
${nodesSvg}
${lbl.join('')}
</g>
<rect x="30" y="672" width="${W - 60}" height="48" rx="12" fill="#121836" stroke="${C.wire}"/>
<circle cx="52" cy="696" r="6" fill="${C.gold}" filter="url(#glow)"/>
${capSvg}`;

  return doc({
    w: W,
    h: H,
    title: 'BolMunim dialogue state machine',
    desc: 'Animated state machine: Idle, Listening, Understanding, Read-back (AWAITING_CONFIRM) and the Undo window form the main loop; Answering, Asking for a detail and Which one? are side states. A dot walks through one turn while captions explain each step.',
    css,
    body,
  });
}

// ================================================================ 5. modules on one ledger
function modules() {
  const W = 1200;
  const H = 600;
  const T = 10;
  const pw = 200;
  const ph = 150;
  const xs = [30, 262, 494, 726, 958];
  const py = 222;
  const mods = [
    { t: 'Bol-Khata', d: ['credit, payments, sales,', 'expenses, statements'], icon: 'book', tag: '+₹90 udhaar · Gupta ji', lit: true },
    { t: 'Bol-Vasooli', d: ['ageing, trust score,', 'polite reminders'], icon: 'bell', tag: 'ageing clock starts', lit: true },
    { t: 'Bol-Stock', d: ['stock, expiry, demand,', 'suppliers, schemes'], icon: 'box', tag: '−2 kg cheeni', lit: true },
    { t: 'Bol-Order', d: ['voice-note inbox, QR,', 'pricing, delivery'], icon: 'bag', tag: 'not needed here', lit: false },
    { t: 'Bol-Hisaab', d: ['profit, day close,', 'GST, passport'], icon: 'chart', tag: '₹90 on credit today', lit: true },
  ];

  let css = '';
  let svg = '';
  const bubble = { x: 316, y: 104, w: 568, h: 54 };
  const bus = 192;
  const ledgerY = 474;

  // wires + packets
  mods.forEach((m, i) => {
    const cx = xs[i] + pw / 2;
    svg += wire(orth([[600, bubble.y + bubble.h], [600, bus], [cx, bus], [cx, py]]), { flow: m.lit, slow: !m.lit });
    svg += wire(`M${cx} ${py + ph + 54} V${ledgerY}`, { flow: m.lit, gold: m.lit });
    if (m.lit) {
      const path = polyline([[600, 131], [600, bus], [cx, bus], [cx, py + 70], [cx, ledgerY + 40]]);
      const f = path.marks[3] / path.len;
      const kp = `0;0;${r2(f)};${r2(f)};1;1`;
      const kt = `0;0.08;0.2;0.36;0.47;1`;
      svg += `<g class="motion pk"><circle r="6" fill="${C.gold}" filter="url(#glow)"><animateMotion dur="${T}s" repeatCount="indefinite" path="${path.d}" keyPoints="${kp}" keyTimes="${kt}" calcMode="linear"/>${smil('opacity', T, [[0, 0], [0.8, 0], [0.85, 1], [2.0, 1], [2.1, 0], [3.5, 0], [3.6, 1], [4.6, 1], [4.75, 0], [T, 0]])}</circle></g>`;
    }
  });

  mods.forEach((m, i) => {
    const x = xs[i];
    const cx = x + pw / 2;
    svg += slab({ x, y: py, w: pw, h: ph, d: 12, tone: m.lit ? 'ink' : 'ghost' });
    if (m.lit) {
      svg += `<rect x="${x}" y="${py}" width="${pw}" height="${ph}" rx="12" fill="url(#g-red)" stroke="${C.gold}" stroke-width="2.5" class="lit rm-hide"/>`;
    }
    svg += `<circle cx="${cx}" cy="${py + 38}" r="22" fill="#141A3A" stroke="${m.lit ? C.gold : C.dim}" stroke-opacity=".8"/>`;
    svg += icon(m.icon, cx - 13, py + 25, 26, m.lit ? C.gold : C.dim);
    svg += `<text x="${cx}" y="${py + 90}" text-anchor="middle" class="t" font-size="18.5">${m.t}</text>`;
    svg += `<text x="${cx}" y="${py + 113}" text-anchor="middle" font-size="12.5" class="s">${m.d[0]}</text>`;
    svg += `<text x="${cx}" y="${py + 130}" text-anchor="middle" font-size="12.5" class="s">${m.d[1]}</text>`;
    const tw = m.tag.length * 7 + 24;
    svg += `<g class="${m.lit ? 'tag rm-hide' : ''}"><rect x="${cx - tw / 2}" y="${py + ph + 22}" width="${tw}" height="28" rx="14" fill="${m.lit ? '#2A2410' : '#141A3A'}" stroke="${m.lit ? C.gold : C.wire}"/><text x="${cx}" y="${py + ph + 41}" text-anchor="middle" font-size="13" fill="${m.lit ? C.gold : C.dim}" font-weight="${m.lit ? 700 : 400}">${esc(m.tag)}</text></g>`;
  });

  // speech bubble with typing
  const bub = `
${slab({ x: bubble.x, y: bubble.y, w: bubble.w, h: bubble.h, d: 9, rx: 27 })}
<circle cx="${bubble.x + 30}" cy="${bubble.y + 27}" r="17" fill="url(#g-red)" stroke="${C.gold}"/>
${icon('mic', bubble.x + 21, bubble.y + 18, 18, '#fff', 2.3)}
<clipPath id="say"><rect x="${bubble.x + 56}" y="${bubble.y}" width="0" height="${bubble.h}">${smil('width', T, [[0, 0], [0.1, 0], [0.9, bubble.w - 70], [9.4, bubble.w - 70], [9.6, 0], [T, 0]])}</rect></clipPath>
<text x="${bubble.x + 60}" y="${bubble.y + 34}" font-size="18.5" font-weight="600" fill="${C.paper}" clip-path="url(#say)">“Gupta ji ko 2 kilo cheeni udhaar, 90 rupaye”</text>`;

  // ledger slab
  const ledger = `
${slab({ x: 30, y: ledgerY, w: 1128, h: 84, d: 14, tone: 'red' })}
<rect x="30" y="${ledgerY}" width="1128" height="84" rx="12" fill="none" stroke="${C.gold}" stroke-width="3" class="lglow rm-hide" filter="url(#glow)"/>
<line x1="44" y1="${ledgerY + 10}" x2="1144" y2="${ledgerY + 10}" stroke="${C.gold}" stroke-opacity=".45"/>
<line x1="44" y1="${ledgerY + 74}" x2="1144" y2="${ledgerY + 74}" stroke="${C.gold}" stroke-opacity=".45"/>
${icon('book', 50, ledgerY + 28, 28, C.gold)}
<text x="92" y="${ledgerY + 38}" class="t" font-size="19">One shared ledger</text>
<text x="92" y="${ledgerY + 60}" font-size="13" fill="#F6D9DD">append-only · integer paise · undo = reversal</text>
<line x1="440" y1="${ledgerY + 18}" x2="440" y2="${ledgerY + 66}" stroke="${C.gold}" stroke-opacity=".4"/>
<g class="row0 rm-hide"><text x="462" y="${ledgerY + 37}" font-size="13.5" class="mono" fill="${C.paper}">CREDIT_GIVEN   Gupta ji   9000 paise   items: cheeni 2 kg</text></g>
<g class="row1 rm-hide"><text x="462" y="${ledgerY + 60}" font-size="13.5" class="mono" fill="${C.gold}">STOCK OUT      Cheeni     −2 kg        same groupId 01JDX…</text></g>`;

  css += `
.lit{${loop('lit', T)}}${windowKf('lit', T, [[2.0, 8.6]], 0.3)}
.tag{${loop('tag', T)}}${windowKf('tag', T, [[2.2, 8.6]], 0.3)}
.lglow{${loop('lglow', T)}}${windowKf('lglow', T, [[4.6, 8.8]], 0.3)}
.row0{${loop('row0', T)}}${windowKf('row0', T, [[4.8, 9.0]], 0.3)}
.row1{${loop('row1', T)}}${windowKf('row1', T, [[5.3, 9.0]], 0.3)}`;

  const body = `
${heading('One sentence, every module that needs it', 'Modules don’t keep separate books. They all read and write one append-only ledger, so one sentence updates them together.')}
${svg}
${bub}
${ledger}`;

  return doc({
    w: W,
    h: H,
    title: 'Five modules on one ledger',
    desc: 'Animated: the sentence "Gupta ji ko 2 kilo cheeni udhaar, 90 rupaye" lights up Bol-Khata (+₹90 credit), Bol-Vasooli, Bol-Stock (−2 kg sugar) and Bol-Hisaab, and both entries land in one shared append-only ledger.',
    css,
    body,
  });
}

// ================================================================ 6. privacy and security
function security() {
  const W = 1200;
  const H = 684;
  const T = 6;

  const lane = (y, h, label) =>
    `<rect x="20" y="${y}" width="${W - 40}" height="${h}" rx="16" fill="#0E1330" fill-opacity=".55" stroke="${C.wire}" stroke-dasharray="2 6"/><text x="42" y="${y + 30}" font-size="13" font-weight="700" letter-spacing="1.6" class="g">${label}</text>`;

  // lane 1: backup
  const l1 = 182;
  const phoneA = { x: 42, y: l1, w: 214, h: 92 };
  const apiA = { x: 330, y: l1, w: 236, h: 92 };
  const hash = { x: 640, y: l1 + 6, w: 196, h: 80 };
  const db1 = { cx: 1020, y: 170, rx: 118, h: 138 };

  // lane 2: orders
  const l2 = 462;
  const cust = { x: 42, y: l2, w: 214, h: 92 };
  const apiB = { x: 330, y: l2, w: 236, h: 92 };
  const db2 = { cx: 730, y: 454, rx: 96, h: 96 };
  const owner = { x: 924, y: l2, w: 234, h: 92 };

  const mid = (b) => b.y + b.h / 2;
  const wires = [
    wire(`M${phoneA.x + phoneA.w} ${mid(phoneA)} H${apiA.x}`),
    wire(`M${apiA.x + apiA.w} ${mid(phoneA)} H${hash.x}`),
    wire(`M${hash.x + hash.w} ${mid(phoneA)} H${db1.cx - db1.rx}`, { gold: true }),
    wire(`M${cust.x + cust.w} ${mid(cust)} H${apiB.x}`),
    wire(`M${apiB.x + apiB.w} ${mid(cust)} H${db2.cx - db2.rx}`),
    wire(`M${owner.x} ${mid(owner) - 20} H${db2.cx + db2.rx}`),
    wire(`M${db2.cx + db2.rx} ${mid(owner) + 22} H${owner.x}`, { gold: true }),
  ].join('');

  const labels = [
    pill(293, mid(phoneA) - 26, 'rows + code · TLS', { size: 11 }),
    pill(603, mid(phoneA) - 26, 'hash', { size: 11 }),
    pill(869, mid(phoneA) - 26, 'upsert', { size: 11 }),
    pill(293, mid(cust) - 26, 'order', { size: 11 }),
    pill(866, mid(owner) - 44, 'inbox key', { size: 11 }),
    pill(866, mid(owner) + 46, 'its orders only', { size: 11 }),
  ].join('');

  const nodes = [
    node({ x: phoneA.x, y: phoneA.y, w: phoneA.w, h: phoneA.h, title: 'Owner’s phone', sub: 'turns backup on', sub2: 'holds the backup code' }),
    badge('key', phoneA.x + 6, phoneA.y + 4),
    node({ x: apiA.x, y: apiA.y, w: apiA.w, h: apiA.h, title: '/api/sync push · pull', sub: '19-table allowlist', sub2: '2 MB cap · 60 / min · Zod', tone: 'ghost', dashed: true }),
    node({ x: hash.x, y: hash.y, w: hash.w, h: hash.h, title: 'sha256(code)', sub: '= vault_id, the only id', sub2: 'the server stores', tone: 'gold' }),
    cylinder({ cx: db1.cx, y: db1.y, rx: db1.rx, h: db1.h, title: 'sync_events', sub: 'RLS on · no anon grants' }),
    node({ x: cust.x, y: cust.y, w: cust.w, h: cust.h, title: 'Customer’s phone', sub: 'scans the shop QR', sub2: 'link has ?to=inboxId' }),
    badge('qr', cust.x + 6, cust.y + 4),
    node({ x: apiB.x, y: apiB.y, w: apiB.w, h: apiB.h, title: '/api/inbox/[slug]', sub: 'honeypot · 32 KB cap', sub2: '25 / min per IP', tone: 'ghost', dashed: true }),
    cylinder({ cx: db2.cx, y: db2.y, rx: db2.rx, h: db2.h, title: 'public_orders', sub: 'tagged by inbox_id' }),
    node({ x: owner.x, y: owner.y, w: owner.w, h: owner.h, title: 'Owner’s phone', sub: 'reads with the inbox key', sub2: 're-prices from own catalogue' }),
    badge('lock', owner.x + 6, owner.y + 4),
  ].join('');

  // vault rows inside sync_events
  const vaults = `
<rect x="${db1.cx - 92}" y="${db1.y + 96}" width="184" height="17" rx="5" fill="${C.gold}" fill-opacity=".85" class="vrow"/>
<text x="${db1.cx}" y="${db1.y + 108.5}" text-anchor="middle" font-size="11" class="mono" fill="#2A1E02">vault 9f3c… · this shop</text>
<rect x="${db1.cx - 92}" y="${db1.y + 118}" width="184" height="17" rx="5" fill="#2A3466"/>
<text x="${db1.cx}" y="${db1.y + 130.5}" text-anchor="middle" font-size="11" class="mono" fill="${C.muted}">vault 41ab… · another shop</text>`;

  // packets (time-windowed along each wire)
  const timed = (pts, s, e, glyph) => {
    const p = polyline(pts).d;
    const a = r2(s / T);
    const b = r2(e / T);
    return `<g class="motion"><g>${glyph}<animateMotion dur="${T}s" repeatCount="indefinite" path="${p}" keyPoints="0;0;1;1" keyTimes="0;${a};${b};1" calcMode="linear"/>${smil('opacity', T, [[0, 0], [Math.max(s - 0.01, 0), 0], [s, 1], [e, 1], [Math.min(e + 0.01, T), 0], [T, 0]])}</g></g>`;
  };
  const dot = (color) => `<circle r="6.5" fill="${color}" filter="url(#glow)"/>`;
  const keyGlyph = `<circle r="11" fill="#141A3A" stroke="${C.gold}" stroke-width="1.5"/>${icon('key', -7, -7, 14, C.gold, 2.4)}`;
  const hashGlyph = `<rect x="-17" y="-10" width="34" height="20" rx="10" fill="${C.gold}"/><text y="4.5" text-anchor="middle" font-size="11.5" font-weight="800" class="mono" fill="#2A1E02">#9f</text>`;
  const packets = [
    timed([[phoneA.x + phoneA.w - 10, mid(phoneA)], [hash.x + 20, mid(phoneA)]], 0.2, 2.4, keyGlyph),
    timed([[hash.x + hash.w - 20, mid(phoneA)], [db1.cx - 40, mid(phoneA)]], 2.8, 4.4, hashGlyph),
    timed([[cust.x + cust.w - 10, mid(cust)], [db2.cx, mid(cust)]], 0.2, 2.6, dot(C.gold)),
    timed([[owner.x + 10, mid(owner) - 20], [db2.cx + db2.rx - 10, mid(owner) - 20]], 2.6, 3.8, keyGlyph),
    timed([[db2.cx + db2.rx - 10, mid(owner) + 22], [owner.x + 30, mid(owner) + 22]], 3.9, 5.3, dot(C.paper)),
  ].join('');

  const css = `
.vrow{animation:vrow ${T}s linear infinite}
${kf('vrow', T, [[0, 'fill-opacity:.55'], [4.3, 'fill-opacity:.55'], [4.6, 'fill-opacity:1'], [5.4, 'fill-opacity:.85'], [T, 'fill-opacity:.55']])}`;

  const notes = `
<text x="${db1.cx}" y="${l1 + 160}" text-anchor="middle" font-size="12.5" class="s">Another shop’s code hashes to another</text>
<text x="${db1.cx}" y="${l1 + 177}" text-anchor="middle" font-size="12.5" class="s">vault_id, so it can never read these rows.</text>
<text x="${apiB.x + apiB.w / 2}" y="${l2 + 128}" text-anchor="middle" font-size="12.5" class="s">Totals from the customer are ignored.</text>
<text x="32" y="${H - 22}" font-size="13.5" class="s"><tspan class="g">●</tspan>  The LLM sees the transcript and names only, never phone numbers, balances or ledger rows.    <tspan class="g">●</tspan>  Keys stay on the server, never in the browser bundle.</text>`;

  const body = `
${heading('Private by default, shop by shop', 'Nothing leaves the phone until the owner turns backup on. The server stores hashes of the keys, never the keys.')}
${lane(110, 266, 'CLOUD BACKUP · OFF UNTIL THE OWNER TURNS IT ON')}
${lane(394, 238, 'CUSTOMER ORDERS · KEY-ADDRESSED INBOX')}
${wires}
${packets}
${nodes}
${vaults}
${labels}
${notes}`;

  return doc({
    w: W,
    h: H,
    title: 'BolMunim privacy and security',
    desc: 'Animated: cloud backup sends rows with the backup code; the server hashes the code into a vault id and stores rows only under that id. Customer orders go to a public inbox addressed by an inbox id; only the owner, holding the inbox key, can read them.',
    css,
    body,
  });
}

// ---------------------------------------------------------------- write
const files = {
  'hero.svg': hero(),
  'voice-turn.svg': voiceTurn(),
  'architecture.svg': architecture(),
  'state-machine.svg': stateMachine(),
  'modules.svg': modules(),
  'security.svg': security(),
};

mkdirSync(OUT, { recursive: true });
for (const [name, svg] of Object.entries(files)) {
  writeFileSync(join(OUT, name), svg);
  console.log(`docs/readme/${name}  ${(Buffer.byteLength(svg) / 1024).toFixed(1)} kB`);
}
