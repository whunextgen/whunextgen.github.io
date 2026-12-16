// 徽章图样（docs/zhengze-badge-system.md 定稿，图样 docs/zhengze-badges-set.html、zhengze-badges-events.html）：楚风，银、黑漆、朱三色，不用金色（金只给实际币）。
//   Medal       个人圆章：黑漆底、朱纹、错银边；一阶一道朱纹带，二阶加错银带，三阶再加朱齿带、外缘起齿，四阶只给最高一档；未得的灰章加往下一阶的进度环
//   LectureBadge 周日讲座圆章：按场次生成（底色、楚纹由题目和第几讲决定），中心是题字；主讲人是朱底「主讲」版
//   SeminarSlip 主题研讨会简牍：简首刻专属字，下面刻第几次和日期；报告人是朱底「报告」版
//   UnitBi      研究单元玉璧：银白玉色底、朱色谷纹，中心朱色圆章刻字；成果章用纹带圈数分一到四级，分阶的用璧缘朱点；未得的灰璧加进度；毕业论文单元带「论」角标
//   TopicDing   课题年章：银鼎，腹上朱铭刻年份和当年最高成果等级
// 页面只用这几个组件，以后换图样只改这里。SVG 里的渐变 id 每个实例唯一（useId），同一页放多枚不会串色。
import { useId } from 'react';
import { t } from '../i18n';

const Z = '#d8472f', SV = '#d9dde2', INK = '#1b1210';
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// 渐变：ag 银边、lq 黑漆、jade 玉、zh/zr 朱、sv 银地、gl 高光
const defs = (p: string) => `<defs>
<linearGradient id="${p}ag" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset=".3" stop-color="#e4e7eb"/><stop offset=".55" stop-color="#a6abb3"/><stop offset=".78" stop-color="#f1f2f4"/><stop offset="1" stop-color="#b7bcc4"/></linearGradient>
<radialGradient id="${p}lq" cx=".36" cy=".28" r=".9"><stop offset="0" stop-color="#3b2723"/><stop offset=".45" stop-color="#1c1210"/><stop offset="1" stop-color="#0a0605"/></radialGradient>
<radialGradient id="${p}jade" cx=".38" cy=".3" r=".9"><stop offset="0" stop-color="#ffffff"/><stop offset=".5" stop-color="#eef0ee"/><stop offset="1" stop-color="#cfd4d6"/></radialGradient>
<linearGradient id="${p}zh" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ec6a52"/><stop offset=".55" stop-color="#cf3f2c"/><stop offset="1" stop-color="#9c271b"/></linearGradient>
<radialGradient id="${p}zr" cx=".36" cy=".3" r=".9"><stop offset="0" stop-color="#e8634c"/><stop offset=".55" stop-color="#c63a2a"/><stop offset="1" stop-color="#8e2318"/></radialGradient>
<radialGradient id="${p}sv" cx=".36" cy=".28" r=".9"><stop offset="0" stop-color="#ffffff"/><stop offset=".55" stop-color="#e6e8ec"/><stop offset="1" stop-color="#c2c7ce"/></radialGradient>
<linearGradient id="${p}gl" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".22"/><stop offset=".45" stop-color="#fff" stop-opacity="0"/></linearGradient>
</defs>`;

// 楚纹六种：卷云、涡纹、菱纹、谷纹、羽纹、齿纹
const PAT: Record<string, (c: string) => string> = {
  cloud: (c) => `<path d="M-9 1c0-4 5.5-4 5.5 0c0 2.2-3.2 2.2-3.2 0M-3.5 1C-1 4.5 1.5-3.5 4-.5M4-.5c0 4 5.5 4 5.5 0c0-2.2-3.2-2.2-3.2 0" fill="none" stroke="${c}" stroke-width="1.7" stroke-linecap="round"/>`,
  whirl: (c) => `<path d="M0 3C-4 3-5-2-1.5-3.2C1.5-4 3-1 .8 0C-.6.6-1.4-.6-.6-1.2" fill="none" stroke="${c}" stroke-width="1.6" stroke-linecap="round"/><circle cx="6" cy="0" r="1" fill="${c}"/><circle cx="-6" cy="0" r="1" fill="${c}"/>`,
  lozenge: (c) => `<path d="M-9 0L-4.5-3.5L0 0L-4.5 3.5ZM0 0L4.5-3.5L9 0L4.5 3.5Z" fill="none" stroke="${c}" stroke-width="1.4"/><circle cx="-4.5" cy="0" r=".9" fill="${c}"/><circle cx="4.5" cy="0" r=".9" fill="${c}"/>`,
  grain: (c) => `<path d="M-6 1.5c-1.6-2.4.6-4.6 2.6-3.2M2 1.5c-1.6-2.4.6-4.6 2.6-3.2" fill="none" stroke="${c}" stroke-width="1.6" stroke-linecap="round"/><circle cx="-4.6" cy="1.4" r="1.2" fill="${c}"/><circle cx="3.4" cy="1.4" r="1.2" fill="${c}"/>`,
  feather: (c) => `<path d="M-9 3C-6-3-2-3 0 0M0 0C2 3 6 3 9-3M-5 3.5l1-2.5M4 -.5l1-2.5" fill="none" stroke="${c}" stroke-width="1.5" stroke-linecap="round"/>`,
  tooth: (c) => `<path d="M-9 3L-6-3L-3 3L0-3L3 3L6-3L9 3" fill="none" stroke="${c}" stroke-width="1.5" stroke-linejoin="round"/>`,
};
const PK = Object.keys(PAT);
const band = (r: number, n: number, k: string, c: string, sc = 1) => {
  let g = '';
  for (let i = 0; i < n; i++) g += `<g transform="rotate(${i * 360 / n} 60 60) translate(60 ${60 - r}) scale(${sc})">${PAT[k](c)}</g>`;
  return g;
};
const ring = (r: number, v: number, w: number) => {
  const L = 2 * Math.PI * r;
  return `<circle cx="60" cy="60" r="${r}" fill="none" stroke="#c9382c" stroke-width="${w}" stroke-linecap="round" stroke-dasharray="${L * Math.max(0, Math.min(1, v))} ${L}" transform="rotate(-90 60 60)"/>`;
};
const toothEdge = () => {
  let p = ''; const n = 48;
  for (let i = 0; i <= 2 * n; i++) { const a = -Math.PI / 2 + i * Math.PI / n, r = i % 2 ? 59.5 : 57; p += (i ? 'L' : 'M') + (60 + r * Math.cos(a)).toFixed(2) + ',' + (60 + r * Math.sin(a)).toFixed(2); }
  return p + 'Z';
};

// 个人九枚的中心图案（f 朱，s 银）
const EM: Record<string, (f: string, s: string) => string> = {
  draft: (f, s) => `${[47, 56, 65].map((x, i) => `<rect x="${x}" y="${38 + (i === 1 ? -2 : 0)}" width="8" height="${42 + (i === 1 ? 2 : 0)}" rx="2.2" fill="${f}"/>`).join('')}<path d="M43 50q17 3 34 0M43 70q17 3 34 0" fill="none" stroke="${s}" stroke-width="2" stroke-linecap="round"/>`,
  answer: (f, s) => `<path d="M60 30C65 38 68 44 64.5 50C62.8 53 57.2 53 55.5 50C52 44 55 38 60 30Z" fill="${f}"/><path d="M44 55Q60 63 76 55Z" fill="${s}"/><path d="M60 59V76" stroke="${s}" stroke-width="3"/><path d="M51 80Q60 75 69 80Z" fill="${s}"/>`,
  four: (f, s) => [0, 90, 180, 270].map((a) => `<path transform="rotate(${a} 60 60)" d="M60 58C50 50 49 38 60 29C71 38 70 50 60 58Z" fill="${f}"/>`).join('') + `<circle cx="60" cy="60" r="5" fill="${s}"/>`
    + ([['理', 60, 46], ['据', 74, 60], ['体', 60, 74], ['用', 46, 60]] as const).map(([c, x, y]) => `<text x="${x}" y="${y + 3.4}" text-anchor="middle" font-family="PingFang SC,Songti SC,serif" font-weight="700" font-size="9.5" fill="${INK}">${c}</text>`).join(''),
  steady: (f, s) => {
    let g = `<path d="M33 38H87" stroke="${s}" stroke-width="3" stroke-linecap="round"/>`; const H = [24, 22, 20, 18, 16, 14];
    for (let i = 0; i < 6; i++) { const x = 37.5 + i * 9, h = H[i], w = 7.4, y = 43; g += `<path d="M${x} 38v5" stroke="${s}" stroke-width="1.2"/><path d="M${x - w * .36} ${y}H${x + w * .36}L${x + w / 2} ${y + h}Q${x} ${y + h - 3.2} ${x - w / 2} ${y + h}Z" fill="${f}"/>`; }
    return g;
  },
  guide: (f, s) => `<path d="M47 74C43 61 50 53 60 52C68 51 72 47 71 41" fill="none" stroke="${f}" stroke-width="5.5" stroke-linecap="round"/><circle cx="71" cy="38.5" r="4" fill="${f}"/><path d="M74.5 37.5l6 1.2-6 2z" fill="${s}"/><path d="M69 35C64 27 71 22 76 26C78.5 28 76.5 31.5 74 30.5" fill="none" stroke="${f}" stroke-width="2.4" stroke-linecap="round"/><path d="M53 61C57 51 69 48 81 55C72 56 66 60 62 67Z" fill="${f}"/><path d="M47 74C37 78 30 71 34 65C36 62 40 63 39.5 66.5M49 77C44 86 34 87 31 81C30 78 33 77 34.5 79M51 78C52 88 45 93 40 90C38 89 39 86 41 87" fill="none" stroke="${f}" stroke-width="2.6" stroke-linecap="round"/><path d="M57 66l-2 10M62 66l2 10" stroke="${s}" stroke-width="1.6" stroke-linecap="round"/>`,
  lecture: (f, s) => `<path d="M34 36H86" stroke="${s}" stroke-width="3" stroke-linecap="round"/>${([[42, 1], [60, .9], [77, .8]] as const).map(([x, k]) => `<path d="M${x} 36v6" stroke="${s}" stroke-width="1.2"/><path transform="translate(${x} 42) scale(${k})" d="M-2 0L-12 14Q-13 17-10 17L10 23Q13 24 13 21L6 6Z" fill="${f}"/>`).join('')}<path d="M40 82Q60 74 80 82" stroke="${s}" stroke-width="1.6" fill="none" stroke-linecap="round"/>`,
  seminar: (f, s) => {
    const c = (x: number, fl: number) => `<g transform="translate(${x} 60) scale(${fl} 1)"><ellipse cx="0" cy="0" rx="13" ry="8" fill="${f}"/><ellipse cx="0" cy="-1.5" rx="9" ry="4.5" fill="${INK}" opacity=".55"/><path d="M-13-1Q-19-3-17 3Q-15 5-12 3M13-1Q19-3 17 3Q15 5 12 3" fill="${f}"/></g>`;
    return c(44, 1) + c(76, -1) + `<path d="M44 74Q60 84 76 74" stroke="${s}" stroke-width="1.6" fill="none" stroke-linecap="round"/><circle cx="60" cy="44" r="2.6" fill="${s}"/>`;
  },
  speak: (f, s) => `<path d="M42 30C36 44 36 76 42 90M78 30C84 44 84 76 78 90" fill="none" stroke="${s}" stroke-width="2.4" stroke-linecap="round"/><circle cx="60" cy="58" r="17" fill="${f}"/><circle cx="60" cy="58" r="11.5" fill="none" stroke="${INK}" stroke-width="1.2" opacity=".5"/><circle cx="60" cy="58" r="3.5" fill="${s}"/><path d="M60 41v-8M60 75v8" stroke="${s}" stroke-width="2"/><path d="M47 88h26" stroke="${s}" stroke-width="2.4" stroke-linecap="round"/>`,
  council: (f, s) => `<path d="M32 58H88" stroke="${f}" stroke-width="6" stroke-linecap="round"/><path d="M38 61l-3 18M82 61l3 18M50 61v14M70 61v14" stroke="${s}" stroke-width="2.4" stroke-linecap="round"/>${[46, 60, 74].map((x) => `<ellipse cx="${x}" cy="50" rx="5.5" ry="3.4" fill="${f}"/>`).join('')}<path d="M44 40h32" stroke="${s}" stroke-width="1.4" stroke-dasharray="2 3" stroke-linecap="round"/>`,
};
export const MEDAL_CODES = Object.keys(EM);
const TIER = ['', t('一阶'), t('二阶'), t('三阶'), t('四阶')];
export const tierName = (n: number) => TIER[n] ?? '';

function Svg({ html, size, label, className }: { html: string; size: number; label: string; className?: string }) {
  return <svg viewBox="0 0 120 120" width={size} height={size} role="img" aria-label={label} className={className} dangerouslySetInnerHTML={{ __html: html }} />;
}
const usePrefix = () => `b${useId().replace(/[^a-zA-Z0-9]/g, '')}`;

/** 个人圆章。tier 0 是未得（灰章）；progress 是往下一阶的进度（0–1），画成外圈朱色进度环 */
export function Medal({ code, tier, progress = 0, size = 72, label, dark = false, className }: { code: string; tier: number; progress?: number; size?: number; label?: string; dark?: boolean; className?: string }) {
  const p = usePrefix(), u = (k: string) => `url(#${p}${k})`;
  const lock = tier <= 0;
  let s = defs(p);
  if (lock) {
    // 未得：空心灰章，中心图案描灰
    const b = 'rgba(140,146,155,.14)', ln = '#9aa0a8';   // 半透明，浅色、深色底上都是淡灰章
    s += `<circle cx="60" cy="60" r="56" fill="${b}" stroke="${ln}" stroke-width="1.2"/><circle cx="60" cy="60" r="44" fill="none" stroke="${ln}" stroke-width="1" stroke-dasharray="2 3"/>`;
    s += `<g opacity=".55" transform="translate(60 60) scale(.92) translate(-60 -60)">${(EM[code] ?? EM.draft)(ln, ln)}</g>`;
    if (progress > 0) s += ring(58.6, progress, 2.2);
    return <Svg html={s} size={size} label={label ?? code} className={className} />;
  }
  s += tier >= 3 ? `<path d="${toothEdge()}" fill="${u('ag')}"/>` : `<circle cx="60" cy="60" r="58" fill="${u('ag')}"/>`;
  s += `<circle cx="60" cy="60" r="55" fill="${u('lq')}"/><circle cx="60" cy="60" r="51.5" fill="none" stroke="${Z}" stroke-width="1.2"/>` + band(46.6, 12, 'cloud', Z) + `<circle cx="60" cy="60" r="41.5" fill="none" stroke="${Z}" stroke-width="1.2"/>`;
  let inner = 41.5;
  if (tier >= 2) { s += `<circle cx="60" cy="60" r="39.5" fill="none" stroke="${SV}" stroke-width="1"/>` + band(36, 14, 'grain', SV) + `<circle cx="60" cy="60" r="32.5" fill="none" stroke="${SV}" stroke-width="1"/>`; inner = 32.5; }
  if (tier >= 3) { s += band(29.5, 12, 'tooth', Z) + `<circle cx="60" cy="60" r="26" fill="none" stroke="${Z}" stroke-width="1"/>`; inner = 26; }
  if (tier >= 4) s += `<circle cx="60" cy="60" r="${inner - 1.5}" fill="#c63a2a" opacity=".28"/>`;
  const sc = Math.min(1, (inner - 2) / 38);
  s += `<g transform="translate(60 60) scale(${sc}) translate(-60 -60)">${(EM[code] ?? EM.draft)(u('zh'), SV)}</g>`;
  s += `<ellipse cx="52" cy="30" rx="34" ry="18" fill="${u('gl')}" transform="rotate(-18 52 30)"/>`;
  if (dark) s += `<circle cx="60" cy="60" r="57.6" fill="none" stroke="#fff" stroke-opacity=".25" stroke-width=".8"/>`;
  if (progress > 0 && tier < 4) s += ring(59.6, progress, 1.6);
  return <Svg html={s} size={size} label={label ?? code} className={className} />;
}

// 场次章的底色：黑漆朱纹、银地朱纹、朱地黑纹（主讲、报告专用）
const GROUND = (p: string) => ({
  lq: { fill: `url(#${p}lq)`, pat: '#d8472f', ink: '#f3e9e4', sub: '#c9cdd3' },
  sv: { fill: `url(#${p}sv)`, pat: '#c63a2a', ink: INK, sub: '#8b9098' },
  zr: { fill: `url(#${p}zr)`, pat: INK, ink: '#fff4ef', sub: '#f8d9d2' },
});
const hash = (s: string) => { let h = 0; for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h; };
const arcText = (p: string, key: string, txt: string, r: number, col: string, size: number, top: boolean) => {
  const id = `${p}${key}`;
  const d = top ? `M${60 - r},60 A${r},${r} 0 0 1 ${60 + r},60` : `M${60 - r},60 A${r},${r} 0 0 0 ${60 + r},60`;
  return `<path id="${id}" d="${d}" fill="none"/><text font-family="PingFang SC,Songti SC,serif" font-weight="700" font-size="${size}" fill="${col}" letter-spacing="1"><textPath href="#${id}" startOffset="50%" text-anchor="middle">${esc(txt)}</textPath></text>`;
};
const dotDate = (d: string) => d.slice(0, 10).replace(/-/g, '.');

/** 周日讲座圆章：一场一枚。no 第几讲，date 开会日（YYYY-MM-DD），glyph 题字，theme 题目（决定底色和纹样）；speaker 是主讲人版 */
export function LectureBadge({ no, date, glyph, theme, speaker = false, size = 72, dark = false, className }: { no: number; date: string; glyph: string; theme?: string | null; speaker?: boolean; size?: number; dark?: boolean; className?: string }) {
  const p = usePrefix();
  const h = hash(`${theme ?? ''}${no}`), G = GROUND(p), g = speaker ? G.zr : h % 3 === 0 ? G.sv : G.lq, kind = PK[(no + h) % PK.length], n = [10, 12, 14][h % 3];
  let s = defs(p);
  s += `<circle cx="60" cy="60" r="58" fill="url(#${p}ag)"/><circle cx="60" cy="60" r="55" fill="${g.fill}"/>`;
  s += `<circle cx="60" cy="60" r="51.5" fill="none" stroke="${g.pat}" stroke-width="1.2"/>` + band(46.6, n, kind, g.pat) + `<circle cx="60" cy="60" r="41.5" fill="none" stroke="${g.pat}" stroke-width="1.2"/>`;
  s += `<text x="60" y="${speaker ? 63 : 66}" text-anchor="middle" font-family="Songti SC,STSong,PingFang SC,serif" font-weight="900" font-size="30" fill="${g.ink}">${esc(glyph)}</text>`;
  s += arcText(p, 'top', t('第 {0} 讲', { 0: no }), 33, g.sub, 7.5, true) + arcText(p, 'bot', dotDate(date), 33.5, g.sub, 6.5, false);
  if (speaker) s += `<rect x="45" y="70" width="30" height="10" rx="2" fill="${INK}"/><text x="60" y="77.6" text-anchor="middle" font-family="PingFang SC" font-weight="700" font-size="7" fill="#fff4ef" letter-spacing="1">${esc(t('主讲'))}</text>`;
  s += `<ellipse cx="52" cy="30" rx="34" ry="18" fill="url(#${p}gl)" transform="rotate(-18 52 30)"/>`;
  if (dark) s += `<circle cx="60" cy="60" r="57.6" fill="none" stroke="#fff" stroke-opacity=".25" stroke-width=".8"/>`;
  return <Svg html={s} size={size} label={t('第 {0} 讲', { 0: no })} className={className} />;
}

/** 主题研讨会简牍：一场一枚。glyph 研讨会的专属字，no 第几次，date 开会日；speaker 是报告人版 */
export function SeminarSlip({ no, date, glyph, speaker = false, size = 72, className }: { no: number; date: string; glyph: string; speaker?: boolean; size?: number; className?: string }) {
  const p = usePrefix(), G = GROUND(p), g = speaker ? G.zr : G.lq;
  const R = 'M38 8H82Q90 8 90 16V104Q90 112 82 112H38Q30 112 30 104V16Q30 8 38 8Z';
  let s = defs(p);
  s += `<path d="M36 5H84Q93 5 93 14V106Q93 115 84 115H36Q27 115 27 106V14Q27 5 36 5Z" fill="url(#${p}ag)"/><path d="${R}" fill="${g.fill}"/>`;
  s += `<path d="M36 22H84M36 98H84" stroke="${g.pat}" stroke-width="1.2"/>`;
  for (let i = 0; i < 4; i++) s += `<g transform="translate(${42 + i * 12} 15) scale(.62)">${PAT.cloud(g.pat)}</g><g transform="translate(${42 + i * 12} 105) scale(.62)">${PAT.cloud(g.pat)}</g>`;
  s += `<rect x="44" y="30" width="32" height="32" rx="4" fill="none" stroke="${g.pat}" stroke-width="1.4"/>`;
  s += `<text x="60" y="56" text-anchor="middle" font-family="Songti SC,STSong,serif" font-weight="900" font-size="24" fill="${g.ink}">${esc(glyph)}</text>`;
  s += `<text x="60" y="76" text-anchor="middle" font-family="PingFang SC" font-weight="700" font-size="8" fill="${g.sub}">${esc(t('第 {0} 次', { 0: no }))}</text>`;
  s += `<text x="60" y="88" text-anchor="middle" font-family="PingFang SC" font-weight="600" font-size="6.5" fill="${g.sub}">${dotDate(date)}</text>`;
  if (speaker) s += `<text x="60" y="96" text-anchor="middle" font-family="PingFang SC" font-weight="700" font-size="6.5" fill="${INK}">${esc(t('报告'))}</text>`;
  s += `<path d="${R}" fill="url(#${p}gl)" opacity=".6"/>`;
  return <Svg html={s} size={size} label={t('第 {0} 次', { 0: no })} className={className} />;
}

/** 研究单元玉璧。ch 中心刻的字；tier 分阶章的阶（璧缘朱点），rings 成果章的纹带圈数（一到四级）；earned=false 是未得的灰璧，progress 往下一阶的进度；thesis 带「论」角标 */
export function UnitBi({ ch, tier = 0, rings = 1, earned = true, progress = 0, thesis = false, size = 72, label, className }: { ch: string; tier?: number; rings?: number; earned?: boolean; progress?: number; thesis?: boolean; size?: number; label?: string; className?: string }) {
  const p = usePrefix(), u = (k: string) => `url(#${p}${k})`;
  let s = defs(p);
  if (!earned) {
    const b = '#efebe5', ln = '#d6cec3';
    s += `<circle cx="60" cy="60" r="56" fill="${b}" stroke="${ln}" stroke-width="1.2"/>` + band(44, 16, 'grain', ln, .9) + `<circle cx="60" cy="60" r="21" fill="none" stroke="${ln}" stroke-width="1.6"/><text x="60" y="68" text-anchor="middle" font-family="Songti SC,STSong,serif" font-weight="900" font-size="22" fill="${ln}">${esc(ch)}</text>`;
    if (progress > 0) s += ring(58.6, progress, 2.2);
    return <Svg html={s} size={size} label={label ?? ch} className={className} />;
  }
  const rg = Math.max(1, Math.min(4, rings));
  s += `<circle cx="60" cy="60" r="58" fill="${u('ag')}"/><circle cx="60" cy="60" r="55.5" fill="${u('jade')}"/><circle cx="60" cy="60" r="52" fill="none" stroke="${Z}" stroke-width="1"/>`;
  for (let k = 0; k < rg; k++) { const r = 46 - k * 6.5; s += band(r, Math.round(r * .36), 'grain', Z, .85); }
  s += `<circle cx="60" cy="60" r="${Math.min(24, 46 - rg * 6.5 + 3)}" fill="none" stroke="${Z}" stroke-width="1"/>`;
  s += `<circle cx="60" cy="60" r="${Math.min(20, 46 - rg * 6.5)}" fill="${u('zr')}"/>`;
  const fs = Math.min(22, (46 - rg * 6.5) * 1.05);
  s += `<text x="60" y="${60 + fs * .36}" text-anchor="middle" font-family="Songti SC,STSong,serif" font-weight="900" font-size="${fs}" fill="#fff4ef">${esc(ch)}</text>`;
  for (let i = 0; i < tier; i++) { const a = -Math.PI / 2 + (i - (tier - 1) / 2) * .16; s += `<circle cx="${60 + 55.5 * Math.cos(a)}" cy="${60 + 55.5 * Math.sin(a)}" r="2.2" fill="${Z}" stroke="#fff" stroke-width=".6"/>`; }
  if (thesis) s += `<circle cx="98" cy="98" r="13" fill="${u('zr')}" stroke="#fff" stroke-width="1.6"/><text x="98" y="102.5" text-anchor="middle" font-family="Songti SC,serif" font-weight="900" font-size="12" fill="#fff4ef">${esc(t('论'))}</text>`;
  s += `<ellipse cx="50" cy="30" rx="34" ry="16" fill="${u('gl')}" transform="rotate(-18 50 30)" opacity=".8"/>`;
  return <Svg html={s} size={size} label={label ?? ch} className={className} />;
}

const CN_DIGIT = ['〇', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
const cnYear = (y: number) => String(y).split('').map((d) => CN_DIGIT[Number(d)]).join('');

/** 课题年章：银鼎，刻年份（中心年度）和当年名下最高成果等级（1–4） */
export function TopicDing({ year, level, size = 72, className }: { year: number; level: number; size?: number; className?: string }) {
  const p = usePrefix(), u = (k: string) => `url(#${p}${k})`;
  const lv = t('{0}级', { 0: CN_DIGIT[Math.max(1, Math.min(4, level))] });
  let s = defs(p);
  s += `<path d="M36 22h8v14h-8zM76 22h8v14h-8z" fill="${u('ag')}" stroke="#9aa0a8" stroke-width=".6"/>`;
  s += `<path d="M24 36H96Q98 36 97 39L92 72Q88 86 60 86Q32 86 28 72L23 39Q22 36 24 36Z" fill="${u('ag')}" stroke="#9aa0a8" stroke-width=".8"/>`;
  s += `<path d="M36 84L30 108Q29 112 33 112H37L44 86M84 84L90 108Q91 112 87 112H83L76 86M58 87L57 110Q57 113 60 113Q63 113 63 110L62 87" fill="${u('ag')}" stroke="#9aa0a8" stroke-width=".8"/>`;
  s += `<path d="M26 44H94" stroke="${Z}" stroke-width="1.2"/>`;
  for (let i = 0; i < 6; i++) s += `<g transform="translate(${33 + i * 10.8} 40) scale(.55)">${PAT.cloud(Z)}</g>`;
  s += `<text x="60" y="61" text-anchor="middle" font-family="Songti SC,STSong,serif" font-weight="900" font-size="15" fill="${Z}">${esc(lv)}</text>`;
  s += `<text x="60" y="76" text-anchor="middle" font-family="PingFang SC" font-weight="700" font-size="8" fill="${Z}" letter-spacing="1.5">${cnYear(year)}</text>`;
  s += `<path d="M30 40Q60 34 90 40L88 52Q60 46 32 52Z" fill="#fff" opacity=".22"/>`;
  return <Svg html={s} size={size} label={t('{0} 年章', { 0: year })} className={className} />;
}

// ---------- 视图的行（api.badge_mine、event_badge_mine、person_title、unit_badge、unit_badge_mine、topic_badge） ----------
export interface BadgeMine { code: string; seq: number; name: string; rule: string; n: number; tier: number; next_need: number | null; earned_on: string | null; t1: number; t2: number; t3: number; t4: number; worn: boolean }
export interface EventBadge { session_id: string; kind: 'lecture' | 'seminar'; seminar: string | null; seminar_name: string | null; no: number; held_on: string; theme: string | null; glyph: string; speaker: boolean }
export interface PersonTitle { user_id: string; code: string; name: string; tier: number }
export interface UnitBadge { project_id: string; project_name: string; thesis: boolean; code: string; seq: number; ch: string; name: string; n: number; tier: number; next_need: number | null; earned_on: string | null; rings: number | null; tiered?: boolean; owner?: boolean }
export interface TopicBadge { topic_id: string; topic_name: string; year: number; units: number; founds: number; submits: number; accepts: number; publishes: number; top_level: number | null; year_done: boolean }

/** 往下一阶的进度：从当前阶的门槛起算 */
export function medalProgress(b: Pick<BadgeMine, 'n' | 'tier' | 'next_need' | 't1' | 't2' | 't3' | 't4'>) {
  if (b.next_need == null) return 0;
  const base = [0, b.t1, b.t2, b.t3, b.t4][b.tier] ?? 0;
  return Math.max(0, Math.min(1, (b.n - base) / (b.next_need - base)));
}
/** 称号的显示名：「解惑 · 三阶」 */
export const titleLabel = (name: string, tier: number) => tier > 0 ? `${name} · ${tierName(tier)}` : name;
/** 研究单元章：分阶的用阶数，成果章用纹带圈数 */
export const unitBiProps = (b: Pick<UnitBadge, 'ch' | 'tier' | 'rings' | 'n' | 'next_need' | 'thesis' | 'code'>) => ({
  ch: b.ch, earned: b.tier > 0, rings: b.rings ?? 1, tier: b.rings ? 0 : ['push', 'submit', 'accept'].includes(b.code) ? b.tier : 0,
  progress: b.next_need ? Math.min(1, b.n / b.next_need) : 0, thesis: b.thesis,
});

/** 姓名旁的佩戴称号（小字）。没有称号的不显示 */
export function WornTitle({ title, className }: { title?: PersonTitle | null; className?: string }) {
  if (!title) return null;
  return <small className={`ml-1 text-[11px] font-normal text-brand ${className ?? ''}`}>{titleLabel(title.name, title.tier)}</small>;
}
