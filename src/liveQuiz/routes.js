const express = require('express');
const path = require('path');
const R = require('./rules');
const clean = require('./clean');
const { readUser } = require('./auth');
const { CHARACTERS, TINTS, FOLDERS, isSticker } = require('./words');

module.exports = function routes({ M, V, engine, live, files, getUser, allowed, uploadDir, photos, log }) {
  const { Refused } = engine,
    r = express.Router(),
    AFTER = { returnDocument: 'after' };
  const run = (fn) => (req, res, next) =>
    Promise.resolve(fn(req, res))
      .then((x) => {
        if (!res.headersSent) res.json(x ?? { ok: true });
      })
      .catch(next);
  const refuse = (m, s) => {
    throw new Refused(m, s);
  };

  // Pictures may be shown on your website and dashboard, which can be on other addresses.
  const open = (res) => {
    res.set({
      'Access-Control-Allow-Origin': '*',
      'Cross-Origin-Resource-Policy': 'cross-origin',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
    });
    res.removeHeader('Access-Control-Allow-Credentials');
    res.removeHeader('Cache-Control'); // pictures may be kept by the browser; express.static sets how long
  };
  const still = { index: false, fallthrough: false, setHeaders: open };
  r.use('/assets', express.static(path.join(__dirname, 'assets'), { ...still, maxAge: '30d' }));
  r.use('/files/tmp', (req, res) => res.sendStatus(404));
  r.use('/files', express.static(uploadDir, { ...still, maxAge: '365d', immutable: true }));

  r.use((req, res, next) => {
    const o = req.headers.origin;
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && o && !allowed(o, req.headers.host))
      return res.status(403).json({ error: `Add ${o} to "origins" in createQuiz.` });
    next();
  });
  r.use(express.json({ limit: '2mb' }));
  r.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    readUser(getUser, req).then(
      (u) => {
        req.quizUser = u;
        next();
      },
      (e) => {
        log(e);
        req.quizUser = null;
        next();
      },
    );
  });
  const login = (req, res, next) =>
    req.quizUser ? next() : res.status(401).json({ error: 'Log in to take part.', login: true });
  const admin = (req, res, next) =>
    req.quizUser && req.quizUser.admin
      ? next()
      : res.status(req.quizUser ? 403 : 401).json({ error: 'Only a host can do that.' });

  // ————— website
  // For the Live now badge on the home screen
  r.get(
    '/live',
    run(async () => ({ live: !!(await M.Quiz.exists({ status: 'live' })) })),
  );
  r.get(
    '/lobby',
    run(async (req) => {
      const u = req.quizUser;
      const [on, up, past] = await Promise.all([
        M.Quiz.findOne({ status: 'live' }).lean(),
        M.Quiz.find({ status: 'scheduled', hidden: false }).sort({ startAt: 1 }).limit(24).lean(),
        M.Quiz.find({ status: 'done', practice: true }).sort({ startAt: -1 }).limit(30).lean(),
      ]);
      const mine = u
        ? await Promise.all([
            M.Reminder.find({ userId: u.id }).lean(),
            M.Player.find({
              userId: u.id,
              quizId: { $in: [...past.map((z) => String(z._id)), on ? String(on._id) : ''] },
            }).lean(),
          ])
        : [[], []];
      const rem = new Set(mine[0].map((x) => x.quizId)),
        play = new Map(mine[1].map((p) => [p.quizId, p]));
      const answers = play.size ? await M.Answer.find({ userId: u.id, quizId: { $in: [...play.keys()] } }).lean() : [];
      let now = null;
      if (on) {
        const some = await M.Player.find({ quizId: String(on._id) })
            .sort({ at: -1 })
            .limit(4)
            .lean(),
          by = await V.people(some.map((p) => p.userId));
        now = {
          id: String(on._id),
          title: on.title,
          number: R.numberOf(on.questions, on.live.index),
          total: R.asks(on.questions).length,
          players: (await live.emit.present(on._id)).length,
          minutes: R.minutesOf(on.questions.slice(on.live.index)),
          joined: play.has(String(on._id)),
          open: on.live.late || on.live.index === 0,
          faces: some.map((p) => by.get(p.userId)),
        };
      }
      return {
        now: Date.now(),
        signedIn: !!u,
        live: now,
        upcoming: up.map((z) => ({
          id: String(z._id),
          title: z.title,
          about: z.about,
          start: +z.startAt,
          questions: R.asks(z.questions).length,
          minutes: R.minutesOf(z.questions),
          reminded: rem.has(String(z._id)),
        })),
        past: past
          .map((z) => {
            const p = play.get(String(z._id));
            return {
              id: String(z._id),
              title: z.title,
              start: +z.startAt,
              questions: z.questions.filter(R.isScored).length,
              score: p
                ? V.score(
                    z,
                    p,
                    answers.filter((a) => a.quizId === String(z._id)),
                  )
                : null,
            };
          })
          .filter((z) => z.questions),
      };
    }),
  );
  r.get(
    '/practice/:id',
    run(async (req) => {
      const z = await M.Quiz.findOne({ _id: req.params.id, status: 'done', practice: true }).lean();
      if (!z) refuse('This quiz is not open for practice.', 404);
<<<<<<< HEAD
      const list = z.questions.filter(R.isScored);
      return {
        id: String(z._id),
        title: z.title,
        questions: await Promise.all(list.map(async (q) => ({ ...q, chat: false, votes: await V.votes(z._id, q) }))),
=======
      const list = z.questions.filter(R.isScored),
        u = req.quizUser,
        id = String(z._id);
      // Someone who played it live sees their own answers, locked. Practice never changes a score.
      const player = u ? await M.Player.findOne({ quizId: id, userId: u.id }).lean() : null;
      const answers = player ? await M.Answer.find({ quizId: id, userId: u.id }).lean() : [];
      return {
        id,
        title: z.title,
        live: player ? { ...V.score(z, player, answers), answers: Object.fromEntries(answers.map((a) => [a.stepId, { value: a.value, right: a.right }])) } : null,
        questions: await Promise.all(list.map(async (q) => ({ ...q, chat: false, buildup: [], votes: await V.votes(id, q), counts: await V.counts(id, q.id) }))),
>>>>>>> 0b9f4cc (Quiz Upadets)
      };
    }),
  );
  r.put(
    '/reminders/:id',
    login,
    run(async (req) => {
      const one = { quizId: req.params.id, userId: req.quizUser.id };
      if (!req.body.on) return void (await M.Reminder.deleteOne(one));
      if (!(await M.Quiz.exists({ _id: req.params.id, status: 'scheduled' }))) refuse('This quiz is no longer scheduled.', 404);
      await M.Reminder.updateOne(one, { $setOnInsert: one }, { upsert: true });
    }),
  );
  r.get(
    '/me',
    login,
    run(async (req) => ({ ...(await V.me(req.quizUser)), ...(await V.stats(req.quizUser.id)), photos })),
  );
  r.patch(
    '/me',
    login,
    run(async (req) => {
      const b = req.body,
        set = {};
      if (typeof b.name === 'string' && b.name.trim()) set.name = b.name.trim().slice(0, 20);
      if (typeof b.about === 'string') set.about = b.about.slice(0, 80);
      if (b.char === null || CHARACTERS.includes(b.char)) set.char = b.char;
      if (TINTS.includes(b.tint)) set.tint = b.tint;
      if (typeof b.showScore === 'boolean') set.showScore = b.showScore;
      if (b.photo === null) set.photo = null;
      if (Array.isArray(b.muted)) set.muted = b.muted.map(String).slice(0, 500);
      await V.me(req.quizUser);
      await M.Profile.updateOne({ userId: req.quizUser.id }, { $set: set });
      return V.me(req.quizUser);
    }),
  );
  r.post(
    '/me/photo',
    login,
    files.receive.single('file'),
    run(async (req) => {
      if (!photos) {
        await files.keep([req.file].filter(Boolean), []);
        refuse('Photos are turned off.', 403);
      }
      const { made, skipped } = await files.keep([req.file].filter(Boolean), ['image']);
      if (!made[0]) refuse(skipped[0] || 'Choose a picture first.', 400);
      const old = await M.Profile.findOneAndUpdate(
        { userId: req.quizUser.id },
        { $set: { photo: made[0].url } },
        { returnDocument: 'before' },
      ).lean();
      if (old) await files.remove(old.photo);
      return V.me(req.quizUser);
    }),
  );
  r.get(
    '/people/:id',
    login,
    run(async (req) => {
      const p = (await V.people([req.params.id])).get(req.params.id);
      return p.showScore ? { ...p, ...(await V.stats(p.id)) } : p;
    }),
  );

  // ————— dashboard
  const a = express.Router();
  r.use('/admin', admin, a);
  const full = (z) => ({
    id: String(z._id),
    title: z.title,
    about: z.about,
    status: z.status,
    startAt: z.startAt ? +z.startAt : null,
    missed: !!z.missed,
    hidden: !!z.hidden,
    practice: !!z.practice,
    questions: z.questions,
    joined: z.joined ?? 0,
    stayed: z.stayed ?? 0,
    reached: z.reached ?? z.questions.length,
  });
  const find = async (id) => (await M.Quiz.findById(id).lean()) || refuse('That quiz no longer exists.', 404);
  const ready = (z) => {
    if (!z.questions.length || z.questions.some(R.isEmpty)) refuse('Finish every step before you schedule.');
    if (!(z.startAt > Date.now())) refuse('Pick a start time that has not passed.');
  };

  a.get(
    '/quizzes',
    run(async () => ({ now: Date.now(), quizzes: (await M.Quiz.find().sort({ startAt: -1 }).limit(300).lean()).map(full) })),
  );
  a.post(
    '/quizzes',
    run(async (req) => {
      const q = clean.quiz(req.body);
      if (!q.questions.length) refuse('A quiz needs at least one step.', 400);
      return full((await M.Quiz.create({ ...q, status: 'draft' })).toObject());
    }),
  );
  a.put(
    '/quizzes/:id',
    run(async (req) => {
      const z = await find(req.params.id),
        q = clean.quiz(req.body);
      if (!['draft', 'scheduled'].includes(z.status))
        refuse(
          z.status === 'live'
            ? 'This quiz just went live, so it can no longer be edited.'
            : 'A finished quiz cannot be edited. Duplicate it instead.',
        );
      if (!q.questions.length) refuse('A quiz needs at least one step.', 400);
      if (z.status === 'scheduled') ready({ ...q, startAt: +(q.startAt || 0) });
      const n = await M.Quiz.findOneAndUpdate({ _id: z._id, status: z.status }, { $set: { ...q, heldAt: null } }, AFTER).lean();
      if (!n) refuse('This quiz just went live, so it can no longer be edited.');
      if (z.status === 'scheduled') live.emit.lobby();
      return full(n);
    }),
  );
  a.post(
    '/quizzes/:id/schedule',
    run(async (req) => {
      const z = await find(req.params.id),
        at = new Date(req.body.startAt || z.startAt);
      if (!['draft', 'scheduled'].includes(z.status)) refuse('This quiz can no longer be scheduled.');
      ready({ ...z, startAt: +at });
      const n = await M.Quiz.findOneAndUpdate(
        { _id: z._id, status: z.status },
        { $set: { status: 'scheduled', startAt: at, heldAt: null, missed: false } },
        AFTER,
      ).lean();
      live.emit.lobby();
      return full(n || (await find(z._id)));
    }),
  );
  a.post(
    '/quizzes/:id/unschedule',
    run(async (req) => {
      const n = await M.Quiz.findOneAndUpdate(
        { _id: req.params.id, status: 'scheduled' },
        { $set: { status: 'draft' } },
        AFTER,
      ).lean();
      if (!n) refuse('This quiz has already started.');
      live.emit.lobby();
      return full(n);
    }),
  );
  a.post(
    '/quizzes/:id/start',
    run(async (req) => full(await engine.start(req.params.id))),
  );
  a.patch(
    '/quizzes/:id',
    run(async (req) => {
      const set = {};
      for (const k of ['hidden', 'practice']) if (typeof req.body[k] === 'boolean') set[k] = req.body[k];
      const n = await M.Quiz.findOneAndUpdate({ _id: req.params.id }, { $set: set }, AFTER).lean();
      if (!n) refuse('That quiz no longer exists.', 404);
      live.emit.lobby();
      return full(n);
    }),
  );
  a.post(
    '/quizzes/:id/copy',
    run(async (req) => {
      const z = await find(req.params.id),
        t = new Date(Date.now() + 864e5);
      t.setMinutes(0, 0, 0);
      const q = clean.quiz({ ...z, title: `${z.title} copy`, startAt: t });
      return full((await M.Quiz.create({ ...q, status: 'draft' })).toObject());
    }),
  );
  a.delete(
    '/quizzes/:id',
    run(async (req) => {
      const z = await M.Quiz.findOneAndDelete({ _id: req.params.id, status: { $in: ['draft', 'done'] } }).lean();
      if (!z) refuse('End or cancel this quiz before you delete it.');
      const quizId = String(z._id);
      await Promise.all([M.Player, M.Answer, M.Reaction, M.Post, M.Reminder].map((m) => m.deleteMany({ quizId })));
      live.emit.lobby();
    }),
  );

  async function reports() {
    const list = await M.Post.find({ 'reports.0': { $exists: true }, removed: false, settled: false })
      .sort({ at: -1 })
      .limit(50)
      .lean();
    const by = await V.people(list.flatMap((p) => [p.userId, p.reports[0]])),
      zs = new Map((await M.Quiz.find({ _id: { $in: list.map((p) => p.quizId) } }).lean()).map((z) => [String(z._id), z]));
    return list
      .filter((p) => zs.has(p.quizId))
      .map((p) => {
        const z = zs.get(p.quizId);
        return {
          id: String(p._id),
          quizId: p.quizId,
          quiz: z.title,
          who: by.get(p.userId),
          by: by.get(p.reports[0]).name,
          more: p.reports.length - 1,
          number: R.numberOf(
            z.questions,
            z.questions.findIndex((q) => q.id === p.stepId),
          ),
<<<<<<< HEAD
          text: p.text,
=======
          text: p.text || (p.sticker ? 'Sent a sticker' : 'Sent a GIF'),
>>>>>>> 0b9f4cc (Quiz Upadets)
        };
      });
  }
  a.get(
    '/reports',
    run(async () => ({ reports: await reports() })),
  );
  a.post(
    '/reports/:id',
    run(async (req) => {
      const p = await M.Post.findById(req.params.id).lean(),
        how = req.body.how;
      if (!p) refuse('That reply is gone.', 404);
      await M.Post.updateOne({ _id: p._id }, { $set: how === 'keep' ? { settled: true } : { removed: true } });
      if (how === 'mute') await M.Player.updateOne({ quizId: p.quizId, userId: p.userId }, { $set: { muted: true } });
      if (how !== 'keep') live.gone(p.quizId, p.stepId, String(p._id));
      return { reports: await reports() };
    }),
  );

  // Everything the live screen needs, read again whenever the server says something changed.
  a.get(
    '/quizzes/:id/live',
    run(async (req) => {
      const z = await find(req.params.id),
        id = String(z._id),
        q = z.questions[z.live.index || 0];
      const list = await M.Player.find({ quizId: id }, { sent: 1 }).lean(),
        stickers = {};
      for (const s of list.flatMap((p) => p.sent)) if (s.stepId === q.id) stickers[s.id] = (stickers[s.id] || 0) + 1;
      const steps = z.questions.slice(0, (z.live.index || 0) + 1);
      const [votes, counts] = await Promise.all([
        Promise.all(steps.map((s) => V.votes(id, s))),
        Promise.all(steps.map((s) => V.counts(id, s.id))),
      ]);
      return {
        quiz: full(z),
        live: V.live(z),
        late: z.live.late !== false,
        notes: z.live.notes || [],
        here: (await live.emit.present(id)).length,
        joined: list.length,
        stickers,
        host: V.HOST,
        votes: Object.fromEntries(steps.map((s, i) => [s.id, votes[i]])),
        counts: Object.fromEntries(steps.map((s, i) => [s.id, counts[i]])),
      };
    }),
  );
  a.post(
    '/quizzes/:id/control',
    run(async (req) => {
      const b = req.body,
        x = { do: String(b.do), on: b.on, seq: b.seq };
      if (x.do === 'note') {
        const z = await find(req.params.id),
          n = b.note || {},
          text = clean.text(n.text, 500).trim(),
          [gif] = clean.quiz({ questions: [{ media: n.gif }] }).questions.map((q) => q.media);
        if (!text && !gif && !isSticker(n.sticker)) refuse('Write something first.', 400);
        x.note = {
          id: `${Date.now()}${Math.random().toString(36).slice(2, 6)}`,
          stepId: z.questions[z.live.index || 0].id,
          ...(text ? { text } : {}),
          ...(gif ? { gif } : {}),
          ...(isSticker(n.sticker) ? { sticker: n.sticker } : {}),
        };
      }
      return { live: V.live(await engine.control(req.params.id, x)) };
    }),
  );
  a.get(
    '/quizzes/:id/thread/:step',
    run(async (req) => ({ posts: await V.posts(req.params.id, req.params.step) })),
  );
  a.get(
    '/quizzes/:id/results',
    run(async (req) => {
      const z = await find(req.params.id),
        seen = z.questions.slice(0, z.reached ?? z.questions.length);
      return {
        quiz: full(z),
        votes: Object.fromEntries(await Promise.all(seen.filter(R.isScored).map(async (q) => [q.id, await V.votes(z._id, q)]))),
      };
    }),
  );

  // ————— files and the GIF library
  a.post(
    '/media',
    files.receive.single('file'),
    run(async (req) => {
      const { made, skipped } = await files.keep([req.file].filter(Boolean), ['image', 'gif', 'video']);
      return made[0] || refuse(skipped[0] || 'Choose a file first.', 400);
    }),
  );
  const folders = async () => {
    const s = await M.Setting.findOne({ key: 'gifFolders' }).lean();
    return s ? s.value : FOLDERS;
  };
  const gif = (g) => ({ kind: 'gif', id: String(g._id), name: g.name, folder: g.folder, star: g.star, url: g.url, size: g.size });
  const library = async () => ({ gifs: (await M.Gif.find().sort({ at: -1 }).lean()).map(gif), folders: await folders() });
  a.get('/gifs', run(library));
  a.post(
    '/gifs',
    files.receive.array('files', 20),
    run(async (req) => {
      const { made, skipped } = await files.keep(req.files, ['gif']),
        folder = clean.text(req.body.folder, 18),
        name = clean.text(req.body.name, 50).trim();
      const added = [];
      for (const m of made)
        added.push(
          gif(
            await M.Gif.create({
              name:
                name ||
                m.name
                  .replace(/\.gif$/i, '')
                  .replace(/[_-]+/g, ' ')
                  .slice(0, 50) ||
                'GIF',
              folder,
              url: m.url,
              size: m.size,
            }),
          ),
        );
      return { added, skipped, ...(await library()) };
    }),
  );
  a.post(
    '/gifs/folders',
    run(async (req) => {
      const name = clean.text(req.body.name, 18).trim(),
        list = await folders();
      if (name && list.length < 40 && !list.some((f) => f.toLowerCase() === name.toLowerCase()))
        await M.Setting.updateOne({ key: 'gifFolders' }, { $set: { value: [...list, name] } }, { upsert: true });
      return library();
    }),
  );
  a.patch(
    '/gifs/:id',
    run(async (req) => {
      const b = req.body,
        set = {};
      if (typeof b.name === 'string' && b.name.trim()) set.name = b.name.trim().slice(0, 50);
      if (typeof b.folder === 'string') set.folder = b.folder.slice(0, 18);
      if (typeof b.star === 'boolean') set.star = b.star;
      const g = await M.Gif.findOneAndUpdate({ _id: req.params.id }, { $set: set }, AFTER).lean();
      return g ? gif(g) : refuse('That GIF is gone.', 404);
    }),
  );
  a.delete(
    '/gifs/:id',
    run(async (req) => {
      const g = await M.Gif.findOneAndDelete({ _id: req.params.id }).lean();
      // Quizzes keep the file if they still use it.
      if (
        g &&
        !(await M.Quiz.exists({
          $or: [{ 'questions.media.url': g.url }, { 'questions.buildup.gif.url': g.url }, { 'live.notes.gif.url': g.url }],
        }))
      )
        await files.remove(g.url);
      return library();
    }),
  );

  r.use((req, res) => res.status(404).json({ error: 'Nothing here.' }));
  r.use((e, req, res, next) => {
    // eslint-disable-line no-unused-vars
    const known = e instanceof Refused,
      big = e.code === 'LIMIT_FILE_SIZE',
      lost = e.name === 'CastError',
      status = e.status || e.statusCode;
    if (!known && !big && !lost && !(status >= 400 && status < 500)) log(e);
    if (res.headersSent) return res.end();
    res.status(known ? e.status : big ? 413 : lost ? 404 : status >= 400 && status < 500 ? status : 500).json({
      error: known
        ? e.message
        : big
          ? 'That file is too big.'
          : lost
            ? 'That quiz no longer exists.'
            : 'Something went wrong. Try again.',
    });
  });
  return r;
};
