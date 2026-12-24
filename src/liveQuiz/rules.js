// The rules of a quiz, with no database and no network in them.
const isSay = (q) => q.type === 'say'; // the host talking between questions
const isScored = (q) => q.type !== 'say' && q.type !== 'discuss';
const asks = (qs) => qs.filter((q) => !isSay(q));
const numberOf = (qs, i) => asks(qs.slice(0, i + 1)).length;
const secondsOf = (q) => q.answer + q.talk + q.build;
const minutesOf = (qs) => Math.max(1, Math.ceil(qs.reduce((a, q) => a + secondsOf(q), 0) / 60));

const isEmpty = (q) =>
  isSay(q)
    ? !q.prompt.trim() && !q.media
    : !q.prompt.trim() || (q.type === 'pictures' ? q.pics.some((p) => !p) : q.options.some((o) => !o.trim()));

// Width, capitals and outer spaces do not matter. Hiragana and katakana do: that is often the question.
const plain = (s) => String(s).normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');

// Typed questions have two rows in the results: the accepted answer, and everything else.
const slotOf = (q, value) => (q.type === 'typed' ? (q.options.some((o) => plain(o) === plain(value)) ? 0 : 1) : value);
const rightOf = (q) => (q.type === 'typed' ? 0 : q.mark);
const rowCount = (q) => (q.type === 'typed' ? 2 : q.options.length);

const PHASES = ['answer', 'talk', 'build'];
const firstPhase = (q) => PHASES.find((p) => q[p] > 0) || 'talk';
// Where the round goes after this moment, or null when it is over.
function nextStop(questions, index, phase) {
  const q = questions[index];
<<<<<<< HEAD
  for (const p of PHASES.slice(PHASES.indexOf(phase) + 1)) if (q[p] > 0) return { index, phase: p, seconds: q[p] };
  const n = questions[index + 1];
=======
  const n = questions[index + 1];
  // After the last step nothing comes next, so there is no build up to it.
  for (const p of PHASES.slice(PHASES.indexOf(phase) + 1)) if (q[p] > 0 && (n || p !== 'build')) return { index, phase: p, seconds: q[p] };
>>>>>>> 0b9f4cc (Quiz Upadets)
  if (!n) return null;
  const p = firstPhase(n);
  return { index: index + 1, phase: p, seconds: n[p] || 5 };
}
module.exports = {
  isSay,
  isScored,
  asks,
  numberOf,
  secondsOf,
  minutesOf,
  isEmpty,
  slotOf,
  rightOf,
  rowCount,
  firstPhase,
  nextStop,
};
