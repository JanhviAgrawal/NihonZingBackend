// What each side is allowed to see. The right answer leaves the server only through `reveal`.
const R = require('./rules');
const { CHARACTERS } = require('./words');

module.exports = function views({ M, host, photos }) {
  const bare = (m) => (m ? { kind: m.kind, url: m.url, name: '' } : null); // file names can give the answer away

  function step(z, i) {
    const q = z.questions[i];
    return {
      id: q.id,
      index: i,
      type: q.type,
      prompt: q.prompt,
      media: bare(q.media),
      pics: (q.pics || []).map(bare),
      options: q.type === 'typed' ? [] : q.type === 'pictures' ? q.options.map(() => '') : q.options,
      chat: q.chat,
      answer: q.answer,
      talk: q.talk,
      build: q.build,
      buildup: (q.buildup || []).map((b) => (b.gif ? { ...b, gif: bare(b.gif) } : b)),
      reveal: null,
    };
  }
  const reveal = (q, votes) => ({
    mark: R.rightOf(q),
    options: q.type === 'typed' ? [q.options[0], 'Other answers'] : q.options,
    why: q.why,
    votes,
  });
  const live = (z) => ({
    index: z.live.index,
    phase: z.status === 'live' ? z.live.phase : 'done',
    running: !!z.live.running,
    endsAt: z.live.endsAt ? +new Date(z.live.endsAt) : null,
    leftMs: z.live.leftMs ?? null,
    seq: z.live.seq,
    now: Date.now(),
  });

  async function votes(quizId, q) {
    const v = Array(R.rowCount(q)).fill(0);
    if (!R.isScored(q)) return [];
    for (const r of await M.Answer.aggregate([
      { $match: { quizId: String(quizId), stepId: q.id } },
      { $group: { _id: '$slot', n: { $sum: 1 } } },
    ]))
      if (v[r._id] != null) v[r._id] = r.n;
    return v;
  }
  async function counts(quizId, stepId) {
    const rows = await M.Reaction.aggregate([
      { $match: { quizId: String(quizId), stepId } },
      { $group: { _id: '$key', n: { $sum: 1 } } },
    ]);
    return Object.fromEntries(rows.map((r) => [r._id, r.n]));
  }

  const HOST = { id: 'host', name: host.name, about: host.about, photo: host.photo || null, char: null, tint: null, host: true };
  const face = (id, p, u) => ({
    id,
    name: (p && p.name) || (u && u.name) || 'Learner',
    char: p && CHARACTERS.includes(p.char) ? p.char : null,
    tint: (p && p.tint) || 'ink-200',
    photo: photos ? (p && p.photo) || (u && u.photo) || null : null,
    about: (p && p.about) || '',
    level: u ? u.level : null,
    showScore: !!(p && p.showScore),
  });
  async function people(ids) {
    const list = await M.Profile.find({ userId: { $in: [...new Set(ids)] } }).lean(),
      by = new Map(list.map((p) => [p.userId, p]));
    return new Map(ids.map((id) => [id, face(id, by.get(id))]));
  }
  // The name from your login is kept the first time someone joins, so others can see it.
  async function me(user) {
    const p = await M.Profile.findOneAndUpdate(
      { userId: user.id },
      { $setOnInsert: { name: user.name } },
      { upsert: true, returnDocument: 'after' },
    ).lean();
    return { ...face(user.id, p, user), muted: p.muted || [] };
  }
  async function stats(userId) {
    const [blocks, all, right] = await Promise.all([
      M.Player.countDocuments({ userId }),
      M.Answer.countDocuments({ userId }),
      M.Answer.countDocuments({ userId, right: true }),
    ]);
    return { blocks, right: all ? Math.round((right * 100) / all) : 0 };
  }
  async function posts(quizId, stepId) {
    const list = await M.Post.find({ quizId: String(quizId), stepId, removed: false })
        .sort({ at: -1 })
        .limit(200)
        .lean(),
      who = await people(list.map((p) => p.userId));
<<<<<<< HEAD
    return list.reverse().map((p) => ({ id: String(p._id), by: p.host ? HOST : who.get(p.userId), text: p.text, at: +p.at }));
=======
    return list.reverse().map((p) => ({ id: String(p._id), by: p.host ? HOST : who.get(p.userId), text: p.text || '', ...(p.sticker ? { sticker: p.sticker } : {}), ...(p.gif ? { gif: p.gif } : {}), at: +p.at }));
>>>>>>> 0b9f4cc (Quiz Upadets)
  }
  // Right answers so far, out of the questions that count for this learner.
  function score(z, player, answers, done = z.status !== 'live') {
    const last = done ? z.reached - 1 : z.live.index,
      mine = new Map(answers.map((a) => [a.stepId, a]));
    const counted = z.questions.filter(
      (q, i) =>
        R.isScored(q) &&
        i >= player.from &&
        i <= last &&
        q.id !== player.skip &&
        (done || i < last || z.live.phase !== 'answer' || mine.has(q.id)),
    );
    return { got: counted.filter((q) => mine.get(q.id)?.right).length, asked: counted.length };
  }
  return { step, reveal, live, votes, counts, HOST, face, people, me, stats, posts, score };
};
