// The live connection: joining, answering, reacting and talking.
const { Server } = require('socket.io');
const R = require('./rules');
const { reqFromSocket, readUser } = require('./auth');
const { isReaction, isSticker } = require('./words');

module.exports = function live({ M, V, engine, getUser, allowed, log }) {
  let space = null;
  const room = (id) => `quiz:${id}`,
    hosts = (id) => `host:${id}`,
    inside = (id, step) => `in:${id}:${step}`,
    own = (id, user) => `own:${id}:${user}`;
  const nobody = { emit() {} }; // after shutdown
  const to = (...rooms) => (space ? rooms.reduce((a, r) => a.to(r), space) : nobody);

  // Joins many quick changes into one message every 400 ms.
  const waiting = new Map();
  function soon(key, fn) {
    if (waiting.has(key)) return;
    waiting.set(
      key,
      setTimeout(() => {
        waiting.delete(key);
        Promise.resolve().then(fn).catch(log);
      }, 400),
    );
  }
  // A simple limit for each person: at most `n` in `ms`.
  const used = new Map();
  function often(key, n, ms) {
    const t = Date.now(),
      a = (used.get(key) || []).filter((x) => t - x < ms);
    a.push(t);
    used.set(key, a);
    if (used.size > 5000) for (const [k, v] of used) if (t - v[v.length - 1] > 60000) used.delete(k);
    return a.length > n;
  }

  async function present(id) {
    if (!space) return [];
    return [...new Set((await space.in(room(id)).fetchSockets()).map((s) => s.data.user && s.data.user.id).filter(Boolean))];
  }
  const here = (id) =>
    soon(`here:${id}`, async () =>
      to(room(id), hosts(id)).emit('here', { quizId: String(id), here: (await present(id)).length }),
    );
  const tally = (id, q) =>
    soon(`tally:${id}:${q.id}`, async () =>
      to(inside(id, q.id), hosts(id)).emit('tally', { quizId: String(id), stepId: q.id, votes: await V.votes(id, q) }),
    );
  const counts = (id, stepId) =>
    soon(`counts:${id}:${stepId}`, async () =>
      to(room(id), hosts(id)).emit('counts', { quizId: String(id), stepId, counts: await V.counts(id, stepId) }),
    );
  const refreshHosts = (id) => space && space.to(hosts(id)).emit('host', { quizId: String(id) });

  // What the clock tells everyone.
  const emit = {
    present,
    lobby: () => space && space.emit('lobby', {}),
    started: (z) => {
      if (space) space.emit('lobby', { started: { id: String(z._id), title: z.title } });
    },
    note: (z, note) => space && to(room(z._id), hosts(z._id)).emit('note', { quizId: String(z._id), note }),
    moved(z, before) {
      if (!space) return;
      const id = String(z._id);
      space.to(room(id)).emit('live', { quizId: id, live: V.live(z), step: V.step(z, z.live.index) });
      space.to(hosts(id)).emit('live', { quizId: id, live: V.live(z) });
      if (before) closing(z, before);
      if (!before || before.live.index !== z.live.index) {
        refreshHosts(id);
        emit.lobby();
      }
    },
    ended(z, before) {
      if (!space) return;
      const id = String(z._id);
      closing(z, before);
      to(room(id), hosts(id)).emit('live', { quizId: id, live: V.live(z) });
      emit.lobby();
    },
  };
  // Answers just closed, so now everyone may see the right one.
  function closing(z, before) {
    const q = before.questions[before.live.index],
      id = String(z._id);
    if (before.live.phase !== 'answer' || !R.isScored(q)) return;
    V.votes(id, q)
      .then((votes) => space.to(room(id)).emit('reveal', { quizId: id, stepId: q.id, reveal: V.reveal(q, votes) }))
      .catch(log);
  }

  const liveQuiz = async (id) => {
    const z = /^[a-f0-9]{24}$/.test(id) ? await M.Quiz.findById(id).lean() : null;
    if (!z || z.status !== 'live') throw new engine.Refused('This quiz is not live any more.');
    return z;
  };
  const playing = async (z, user) => {
    const p = await M.Player.findOne({ quizId: String(z._id), userId: user.id }).lean();
    if (!p) throw new engine.Refused('Join the quiz first.');
    return p;
  };

  async function join(socket, user, quizId) {
    const z = await liveQuiz(quizId),
      id = String(z._id),
      i = z.live.index,
      q = z.questions[i];
    let p = await M.Player.findOne({ quizId: id, userId: user.id }).lean();
    if (!p) {
      if (!z.live.late && i > 0) throw new engine.Refused('This quiz is closed to new learners. Practise it once it ends.');
      // Someone who arrives after a question closed is not marked down for it.
      const skip = z.live.phase !== 'answer' && R.isScored(q) ? q.id : '';
      await M.Player.updateOne({ quizId: id, userId: user.id }, { $setOnInsert: { from: i, skip } }, { upsert: true }).catch(
        (e) => {
          if (e.code !== 11000) throw e;
        },
      );
      soon(`host:${id}`, () => refreshHosts(id)); // the admin's "joined" number
      p = await M.Player.findOne({ quizId: id, userId: user.id }).lean();
    }
    const steps = z.questions.slice(p.from, i + 1),
      ids = steps.map((s) => s.id);
    const [answers, mine, postList, me] = await Promise.all([
      M.Answer.find({ quizId: id, userId: user.id }).lean(),
      M.Reaction.find({ quizId: id, userId: user.id }).lean(),
      M.Post.find({ quizId: id, stepId: { $in: ids }, removed: false }, { stepId: 1 }).lean(),
      V.me(user),
    ]);
    const done = new Map(answers.map((a) => [a.stepId, a])),
      out = { picks: {}, right: {}, mine: {}, counts: {}, sent: {}, replies: {}, notes: {} };
    const views = await Promise.all(
      steps.map(async (s, k) => {
        const closed = p.from + k < i || z.live.phase !== 'answer',
          v = V.step(z, p.from + k);
        out.counts[s.id] = await V.counts(id, s.id);
        if (R.isScored(s) && (closed || done.has(s.id))) v.reveal = V.reveal(s, await V.votes(id, s));
        return v;
      }),
    );
    for (const a of answers) {
      out.picks[a.stepId] = a.value;
      out.right[a.stepId] = a.right;
    }
    for (const r of mine) (out.mine[r.stepId] ||= []).push(r.key);
    for (const s of p.sent) (out.sent[s.stepId] ||= []).push(s.id);
    for (const x of postList) out.replies[x.stepId] = (out.replies[x.stepId] || 0) + 1;
    for (const n of z.live.notes) if (ids.includes(n.stepId)) (out.notes[n.stepId] ||= []).push(n);
    await socket.join([room(id), own(id, user.id), ...(done.has(q.id) ? [inside(id, q.id)] : [])]);
    here(id);
    return {
      quiz: { id, title: z.title, trail: z.questions.map((s) => ({ id: s.id, type: s.type })) },
      skip: p.skip,
      live: V.live(z),
      steps: views,
      me,
      host: V.HOST,
      here: (await present(id)).length,
      ...out,
    };
  }

  async function pick(socket, user, { quizId, stepId, value }) {
    const z = await liveQuiz(quizId),
      id = String(z._id),
      q = z.questions[z.live.index];
    await playing(z, user);
    const typed = q.type === 'typed';
    if (
      !R.isScored(q) ||
      (typed ? typeof value !== 'string' || !value.trim() : !Number.isInteger(value) || value < 0 || value >= q.options.length)
    )
      throw new engine.Refused('That is not one of the answers.', 400);
    let a = await M.Answer.findOne({ quizId: id, stepId: String(stepId), userId: user.id }).lean();
    if (!a) {
      if (q.id !== stepId || z.live.phase !== 'answer') throw new engine.Refused('Time is up for this question.');
      const v = typed ? value.trim().slice(0, 80) : value,
        slot = R.slotOf(q, v);
      try {
        await M.Answer.create({ quizId: id, stepId: q.id, userId: user.id, value: v, slot, right: slot === R.rightOf(q) });
      } catch (e) {
        if (e.code !== 11000) throw e;
      }
      a = await M.Answer.findOne({ quizId: id, stepId: q.id, userId: user.id }).lean(); // the first one wins, also from two tabs
    }
    const asked = z.questions.find((s) => s.id === a.stepId);
    await socket.join(inside(id, asked.id));
    tally(id, asked);
    socket.to(own(id, user.id)).emit('again', { quizId: id });
    return { value: a.value, right: a.right, reveal: V.reveal(asked, await V.votes(id, asked)) };
  }

  async function react(user, { quizId, stepId, key, on }) {
    const z = await liveQuiz(quizId),
      id = String(z._id);
    await playing(z, user);
    if (!isReaction(key) || !z.questions.slice(0, z.live.index + 1).some((q) => q.id === stepId))
      throw new engine.Refused('That reaction cannot be used here.', 400);
    const one = { quizId: id, stepId, key, userId: user.id };
    if (!on) await M.Reaction.deleteOne(one);
    else {
      if ((await M.Reaction.countDocuments({ quizId: id, stepId, userId: user.id })) >= 8)
        throw new engine.Refused('Eight reactions is the most for one question.');
      await M.Reaction.updateOne(one, { $setOnInsert: one }, { upsert: true }).catch((e) => {
        if (e.code !== 11000) throw e;
      });
    }
    counts(id, stepId);
    return {};
  }

  async function sticker(user, { quizId, stepId, id: name }) {
    const z = await liveQuiz(quizId),
      id = String(z._id),
      p = await playing(z, user);
    if (!isSticker(name) || !z.questions.slice(0, z.live.index + 1).some((q) => q.id === stepId))
      throw new engine.Refused('That sticker cannot be used here.', 400);
    if (p.sent.filter((s) => s.stepId === stepId).length >= 5)
      throw new engine.Refused('Five stickers is the most for one question.');
    await M.Player.updateOne({ quizId: id, userId: user.id }, { $push: { sent: { stepId, id: name } } });
    soon(`host:${id}`, () => refreshHosts(id));
    return {};
  }

  const answered = (id, stepId, user) => M.Answer.exists({ quizId: id, stepId, userId: user.id });
  // Threads stay closed to anyone who could still answer, so nobody reads a spoiler.
  async function mayRead(z, user, stepId) {
    const i = z.questions.findIndex((q) => q.id === stepId),
      q = z.questions[i];
    if (!q || i > z.live.index || !q.chat) throw new engine.Refused('This question has no thread.');
    const open = user.admin || i < z.live.index || z.live.phase !== 'answer' || (await answered(String(z._id), stepId, user));
    if (!open) throw new engine.Refused('The thread opens after you answer.');
    return { i, q };
  }
  async function thread(user, { quizId, stepId }) {
    const z = await liveQuiz(quizId);
    await mayRead(z, user, stepId);
    return { posts: await V.posts(z._id, stepId) };
  }
<<<<<<< HEAD
  async function post(user, { quizId, stepId, text }, host) {
=======
  // Words are for discussions and the host. After a question, learners reply with a sticker or a GIF from the host's library.
  async function post(user, { quizId, stepId, text, sticker, gif }, host) {
>>>>>>> 0b9f4cc (Quiz Upadets)
    const z = await liveQuiz(quizId),
      id = String(z._id),
      { i } = await mayRead(z, user, stepId);
    if (!host && (await playing(z, user)).muted) throw new engine.Refused('The host has turned off your replies in this quiz.');
    if (i !== z.live.index || z.live.phase === 'build') throw new engine.Refused('This thread is closed.');
<<<<<<< HEAD
    const t = typeof text === 'string' ? text.trim().slice(0, 500) : '';
    if (!t) throw new engine.Refused('Write something first.', 400);
    const p = await M.Post.create({ quizId: id, stepId, userId: user.id, host, text: t });
    const by = host ? V.HOST : (await V.people([user.id])).get(user.id),
      seen = { id: String(p._id), by, text: t, at: +p.at };
=======
    const words = host || z.questions[i].type === 'discuss';
    const t = words && typeof text === 'string' ? text.trim().slice(0, 500) : '';
    const s = isSticker(sticker) ? sticker : '';
    const g = !s && typeof gif === 'string' && /^[a-f0-9]{24}$/.test(gif) ? await M.Gif.findById(gif).lean() : null;
    const media = g ? { kind: 'gif', id: String(g._id), url: g.url, name: g.name } : null;
    if (!t && !s && !media) throw new engine.Refused(words ? 'Write something first.' : 'Pick a sticker or a GIF.', 400);
    const p = await M.Post.create({ quizId: id, stepId, userId: user.id, host, text: t, ...(s ? { sticker: s } : {}), ...(media ? { gif: media } : {}) });
    const by = host ? V.HOST : (await V.people([user.id])).get(user.id),
      seen = { id: String(p._id), by, text: t, ...(s ? { sticker: s } : {}), ...(media ? { gif: media } : {}), at: +p.at };
>>>>>>> 0b9f4cc (Quiz Upadets)
    to(z.live.phase === 'answer' ? inside(id, stepId) : room(id), hosts(id)).emit('post', { quizId: id, stepId, post: seen });
    return { post: seen };
  }
  async function who(user, { quizId, stepId, key }) {
    const z = await liveQuiz(quizId);
    const rows = await M.Reaction.find({
      quizId: String(z._id),
      stepId: String(stepId),
      key: String(key),
      userId: { $ne: user.id },
    })
      .sort({ at: 1 })
      .limit(3)
      .lean();
    const by = await V.people(rows.map((r) => r.userId));
    return { people: rows.map((r) => by.get(r.userId)) };
  }
  async function report(user, { quizId, postId }) {
    const p = /^[a-f0-9]{24}$/.test(postId) ? await M.Post.findById(postId).lean() : null;
    if (!p || p.host || p.quizId !== String(quizId)) throw new engine.Refused('That reply is gone.', 404);
    await M.Post.updateOne({ _id: p._id }, { $addToSet: { reports: user.id } });
    refreshHosts(p.quizId);
    return {};
  }

  function connect(socket) {
    const user = socket.data.user;
    // on(name, limit, window, handler): every message gets an answer, either the result or { error } in plain words.
    const on = (name, n, ms, fn, admin) =>
      socket.on(name, async (x, ack) => {
        const reply = typeof ack === 'function' ? ack : () => {};
        try {
          if (!user) return reply({ error: 'Log in to take part.', login: true });
          if (admin && !user.admin) return reply({ error: 'Only a host can do that.' });
          if (often(`${name}:${user.id}`, n, ms)) return reply({ error: 'A little slower, please.' });
          const a = x && typeof x === 'object' ? x : {};
          for (const k of ['quizId', 'stepId', 'postId']) if (k in a) a[k] = String(a[k]);
          reply({ ok: true, ...(await fn(a)) });
        } catch (e) {
          if (!(e instanceof engine.Refused)) log(e);
          reply({ error: e instanceof engine.Refused ? e.message : 'Something went wrong. Try again.' });
        }
      });
    on('join', 20, 10000, (x) => join(socket, user, x.quizId));
    on('leave', 20, 10000, async ({ quizId }) => {
      for (const r of [...socket.rooms])
        if (r === room(quizId) || r === own(quizId, user.id) || r.startsWith(`in:${quizId}:`)) socket.leave(r);
      here(quizId);
    });
    on('pick', 10, 5000, (x) => pick(socket, user, x));
    on('react', 20, 5000, (x) => react(user, x));
    on('sticker', 6, 5000, (x) => sticker(user, x));
    on('thread', 20, 5000, (x) => thread(user, x));
    on('post', 4, 8000, (x) => post(user, x, false));
<<<<<<< HEAD
=======
    on('gifs', 10, 10000, async () => ({ gifs: (await M.Gif.find().sort({ star: -1, at: -1 }).limit(200).lean()).map((g) => ({ kind: 'gif', id: String(g._id), name: g.name, folder: g.folder, star: g.star, url: g.url, size: 0 })) }));
>>>>>>> 0b9f4cc (Quiz Upadets)
    on('who', 40, 10000, (x) => who(user, x));
    on('report', 10, 60000, (x) => report(user, x));
    on(
      'host:watch',
      20,
      10000,
      async ({ quizId }) => {
        await socket.join(hosts(quizId));
      },
      true,
    );
    on(
      'host:leave',
      20,
      10000,
      async ({ quizId }) => {
        await socket.leave(hosts(quizId));
      },
      true,
    );
    on('host:post', 20, 10000, (x) => post(user, x, true), true);
    socket.on('disconnecting', () => {
      for (const r of socket.rooms) if (r.startsWith('quiz:')) here(r.slice(5));
    });
  }

  return {
    emit,
    refreshHosts,
    gone: (id, stepId, postId) => space && to(room(id), hosts(id)).emit('gone', { quizId: id, stepId, postId }),
    attach(server, io) {
      const s =
        io ||
        new Server(server, {
          path: '/quiz-live',
          cors: { origin: (o, cb) => cb(null, !o || allowed(o)), credentials: true },
          allowRequest: (req, cb) => cb(null, !req.headers.origin || allowed(req.headers.origin, req.headers.host)),
        });
      space = s.of('/quiz');
      space.use((socket, next) => {
        readUser(getUser, reqFromSocket(socket)).then(
          (u) => {
            socket.data.user = u;
            next();
          },
          (e) => {
            log(e);
            next();
          },
        );
      });
      space.on('connection', connect);
      return s;
    },
    close() {
      for (const t of waiting.values()) clearTimeout(t);
      waiting.clear();
      space = null;
    },
  };
};
