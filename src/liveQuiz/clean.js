// Everything the admin dashboard sends is rebuilt here field by field, so nothing unexpected reaches the database.
const crypto = require('crypto');
const { CHARACTERS, LETTERING } = require('./words');

const text = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const whole = (v, min, max, or) => (Number.isFinite(+v) ? Math.min(max, Math.max(min, Math.round(+v))) : or);
const TYPES = ['choice', 'pictures', 'truefalse', 'typed', 'discuss', 'say'];

// Files are either ours ("/files/…", "/assets/…") or a normal web address.
const address = (u) =>
  typeof u === 'string' && u.length < 600 && (/^\/(files|assets)\/[\w./-]+$/.test(u) ? !u.includes('..') : /^https?:\/\//.test(u))
    ? u
    : null;

function media(m) {
  if (!m || typeof m !== 'object' || !['image', 'video', 'gif'].includes(m.kind) || !address(m.url)) return null;
  return { kind: m.kind, url: m.url, name: text(m.name, 120), ...(m.id ? { id: text(String(m.id), 40) } : {}) };
}
function buildItem(b, max) {
  if (!b || typeof b !== 'object') return null;
  const at = whole(b.at, 1, Math.max(1, max), 1);
  if (b.kind === 'count') return { kind: 'count', at };
  if (b.kind === 'message') return { kind: 'message', at, text: text(b.text, 200) };
  if (b.kind === 'sticker' && (CHARACTERS.includes(b.id) || LETTERING.includes(b.id))) return { kind: 'sticker', at, id: b.id };
  if (b.kind === 'gif' && media(b.gif)) return { kind: 'gif', at, gif: media(b.gif) };
  return null;
}
function question(q, used) {
  const type = TYPES.includes(q && q.type) ? q.type : 'choice';
  let id = /^[\w-]{6,40}$/.test(q && q.id) ? q.id : '';
  if (!id || used.has(id)) id = crypto.randomUUID();
  used.add(id);
  const scored = type !== 'say' && type !== 'discuss';
  const list = Array.isArray(q.options) ? q.options.slice(0, 6).map((o) => text(o, 200)) : [];
  const options = !scored ? [] : type === 'truefalse' ? ['True', 'False'] : list;
  const least = type === 'typed' ? 1 : 2;
  while (scored && options.length < least) options.push('');
  const build = type === 'say' ? 0 : whole(q.build, 0, 600, 10);
  return {
    id,
    type,
    options,
    prompt: text(q.prompt, 1000),
    pics: type === 'pictures' ? options.map((_, i) => media((q.pics || [])[i])) : [],
    mark: scored && type !== 'typed' ? whole(q.mark, 0, options.length - 1, 0) : 0,
    why: scored ? text(q.why, 600) : '',
    media: media(q.media),
    chat: type === 'discuss' || (scored && !!q.chat),
    answer: scored ? whole(q.answer, 5, 1800, 30) : 0,
    talk: whole(q.talk, type === 'say' ? 5 : type === 'discuss' ? 15 : 0, 3600, 20),
    build,
    buildup:
      type === 'say' || !Array.isArray(q.buildup)
        ? []
        : q.buildup
            .slice(0, 12)
            .map((b) => buildItem(b, build || 1))
            .filter(Boolean),
  };
}
function quiz(body) {
  const b = body || {},
    used = new Set(),
    start = new Date(b.startAt);
  return {
    title: text(b.title, 120),
    about: text(b.about, 160),
    startAt: isNaN(start) ? null : start,
    questions: (Array.isArray(b.questions) ? b.questions : [])
      .slice(0, 80)
      .filter((q) => q && typeof q === 'object')
      .map((q) => question(q, used)),
  };
}
module.exports = { quiz, text, whole };
