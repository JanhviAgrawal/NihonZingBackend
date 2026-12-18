// Runs the clock. The state lives in MongoDB, so a restart picks the round up where it was.
const R = require('./rules');
const LATE = 10 * 60 * 1000; // a quiz that could not start within this time goes back to drafts
const AFTER = { returnDocument: 'after' };

class Refused extends Error {
  constructor(message, status = 409) {
    super(message);
    this.status = status;
  }
}

module.exports = function engine({ M, emit, onStart, log }) {
  const timers = new Map();
  // The last live quiz this server told its learners about. During a deploy, or while the backend also runs on
  // your computer, another server may move the round. Then this one notices and tells its own learners.
  let told = null;
  let poll = null,
    busy = false;

  const disarm = (id) => {
    const t = timers.get(String(id));
    if (t) clearTimeout(t.handle);
    timers.delete(String(id));
  };
  function arm(z) {
    disarm(z._id);
    if (!poll || z.status !== 'live' || !z.live.running || !z.live.endsAt) return;
    const wait = Math.max(0, +new Date(z.live.endsAt) - Date.now());
    timers.set(String(z._id), { seq: z.live.seq, handle: setTimeout(() => advance(z._id, z.live.seq).catch(log), wait) });
  }

  // Applies a change only if nothing else moved the round first.
  async function change(z, set, more = {}) {
    const n = await M.Quiz.findOneAndUpdate(
      { _id: z._id, status: 'live', 'live.seq': z.live.seq },
      { $set: set, $inc: { 'live.seq': 1 }, ...more },
      AFTER,
    ).lean();
    if (n) {
      arm(n);
      told = n;
    }
    return n;
  }

  async function advance(id, seq) {
    const z = await M.Quiz.findById(id).lean();
    if (!z || z.status !== 'live' || (seq != null && z.live.seq !== seq)) return null;
    const to = R.nextStop(z.questions, z.live.index, z.live.phase);
    if (!to) return finish(z);
    const ms = to.seconds * 1000,
      on = z.live.running;
    const n = await change(z, {
      'live.index': to.index,
      'live.phase': to.phase,
      'live.endsAt': on ? new Date(Date.now() + ms) : null,
      'live.leftMs': on ? null : ms,
    });
    if (n) emit.moved(n, z);
    return n;
  }

  async function finish(z) {
    const stayed = await emit.present(z._id);
    const n = await M.Quiz.findOneAndUpdate(
      { _id: z._id, status: 'live', 'live.seq': z.live.seq },
      {
        $set: {
          status: 'done',
          practice: true,
          hidden: false,
          endedAt: new Date(),
          reached: z.live.index + 1,
          joined: await M.Player.countDocuments({ quizId: String(z._id) }),
          'live.phase': 'done',
          'live.running': false,
          'live.endsAt': null,
          'live.leftMs': null,
        },
        $inc: { 'live.seq': 1 },
      },
      AFTER,
    ).lean();
    if (!n) return null;
    told = null;
    disarm(z._id);
    await M.Player.updateMany({ quizId: String(z._id), userId: { $in: stayed } }, { $set: { stayed: true } });
    await M.Quiz.updateOne({ _id: z._id }, { $set: { stayed: stayed.length } });
    emit.ended({ ...n, stayed: stayed.length }, z);
    return { ...n, stayed: stayed.length };
  }

  async function start(id, { planned = false } = {}) {
    const z = await M.Quiz.findById(id).lean();
    if (!z) throw new Refused('That quiz no longer exists.', 404);
    if (!z.questions.length || z.questions.some(R.isEmpty)) throw new Refused('This quiz has unfinished steps.');
    if (await M.Quiz.exists({ status: 'live' })) throw new Refused('Another quiz is live.');
    const q = z.questions[0],
      phase = R.firstPhase(q),
      t = Date.now();
    let n;
    try {
      n = await M.Quiz.findOneAndUpdate(
        { _id: id, status: planned ? 'scheduled' : { $in: ['draft', 'scheduled'] } },
        {
          $set: {
            status: 'live',
            hidden: false,
            missed: false,
            startAt: new Date(t),
            live: {
              index: 0,
              phase,
              running: true,
              endsAt: new Date(t + (q[phase] || 5) * 1000),
              leftMs: null,
              seq: 1,
              late: true,
              notes: [],
            },
          },
        },
        AFTER,
      ).lean();
    } catch (e) {
      if (e.code === 11000) throw new Refused('Another quiz is live.');
      throw e;
    }
    if (!n) throw new Refused('That quiz has already started.');
    arm(n);
    told = n;
    emit.started(n);
    const waiting = await M.Reminder.find({ quizId: String(id) }).lean();
    if (waiting.length && onStart)
      Promise.resolve()
        .then(() => onStart({ quiz: { id: String(id), title: n.title }, userIds: waiting.map((r) => r.userId) }))
        .catch(log);
    return n;
  }

  async function control(id, x) {
    const z = await M.Quiz.findById(id).lean();
    if (!z || z.status !== 'live') throw new Refused('This quiz is not live any more.');
    const left = z.live.running ? Math.max(0, +new Date(z.live.endsAt) - Date.now()) : z.live.leftMs;
    let n = null;
    if (x.do === 'skip') n = await advance(id, Number.isInteger(x.seq) ? x.seq : z.live.seq);
    else if (x.do === 'end') n = await finish(z);
    else if (x.do === 'pause')
      n = z.live.running ? await change(z, { 'live.running': false, 'live.endsAt': null, 'live.leftMs': left }) : z;
    else if (x.do === 'resume')
      n = z.live.running
        ? z
        : await change(z, { 'live.running': true, 'live.endsAt': new Date(Date.now() + left), 'live.leftMs': null });
    else if (x.do === 'time')
      n = await change(
        z,
        z.live.running ? { 'live.endsAt': new Date(+new Date(z.live.endsAt) + 15000) } : { 'live.leftMs': left + 15000 },
      );
    else if (x.do === 'late') n = await change(z, { 'live.late': !!x.on });
    else if (x.do === 'chat' && R.isScored(z.questions[z.live.index]))
      n = await change(z, { [`questions.${z.live.index}.chat`]: !!x.on });
    else if (x.do === 'note') {
      n = await change(z, {}, { $push: { 'live.notes': x.note } });
      if (n) emit.note(n, x.note);
    } else throw new Refused('Unknown control.', 400);
    if (!n) throw new Refused('The round moved on just before that. Try again.');
    if (['pause', 'resume', 'time', 'chat', 'late'].includes(x.do)) emit.moved(n, null);
    return n;
  }

  async function tick() {
    if (busy) return;
    busy = true;
    try {
      const before = told;
      const live = await M.Quiz.findOne({ status: 'live' }).lean();
      if (before === told) {
        if (before && (!live || String(live._id) !== String(before._id))) {
          told = null;
          disarm(before._id);
          const over = await M.Quiz.findById(before._id).lean();
          if (over) emit.ended(over, before);
        }
        if (live && !before) emit.started(live);
        if (live && before && String(live._id) === String(before._id) && live.live.seq > before.live.seq) {
          for (const note of live.live.notes.slice(before.live.notes.length)) emit.note(live, note);
          emit.moved(live, before);
        }
        if (live) told = live;
      }
      if (live) {
        const t = timers.get(String(live._id));
        if (live.live.running && (!t || t.seq !== live.live.seq)) arm(live);
      }
      const due = await M.Quiz.find({ status: 'scheduled', startAt: { $lte: new Date() } })
        .sort({ startAt: 1 })
        .lean();
      for (const z of due) {
        if (await M.Quiz.exists({ status: 'live' })) {
          await M.Quiz.updateOne({ _id: z._id, status: 'scheduled' }, { $set: { heldAt: new Date() } });
          continue;
        }
        if (Date.now() - Math.max(+new Date(z.startAt), +new Date(z.heldAt || 0)) > LATE || z.questions.some(R.isEmpty)) {
          await M.Quiz.updateOne({ _id: z._id, status: 'scheduled' }, { $set: { status: 'draft', missed: true } });
          emit.lobby();
          continue;
        }
        await start(z._id, { planned: true }).catch((e) => {
          if (!(e instanceof Refused)) throw e;
        });
      }
    } catch (e) {
      log(e);
    } finally {
      busy = false;
    }
  }
  return {
    Refused,
    start,
    control,
    advance,
    tick,
    run() {
      if (!poll) {
        poll = setInterval(tick, 1000);
        tick();
      }
    },
    stop() {
      clearInterval(poll);
      poll = null;
      for (const id of [...timers.keys()]) disarm(id);
    },
  };
};
