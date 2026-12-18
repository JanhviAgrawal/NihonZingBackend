const path = require('path');
const mongoose = require('mongoose');
const { fromMiddleware } = require('./auth');
const { STARTER_GIFS } = require('./words');

function createQuiz(options) {
  const {
    getUser,
    origins = [],
    mongoUrl,
    connection,
    uploadDir = path.join(process.cwd(), 'uploads', 'quiz'),
    saveFile,
    removeFile,
    onStart,
    photos = false,
    samples = false,
    host = {},
    log = (e) => console.error('[quiz]', e),
  } = options || {};
  if (typeof getUser !== 'function') throw new Error('createQuiz needs getUser. It says who is asking.');
  const conn = connection || (mongoUrl ? mongoose.createConnection(mongoUrl) : mongoose.connection);
  const M = require('./models')(conn);
  // `origins` is a list of addresses, or your own check.
  const list = typeof origins === 'function' ? null : origins.map((o) => String(o).replace(/\/$/, ''));
  const allowed = (origin, hostName) =>
    (list ? list.includes(origin) : origins(origin)) || (!!hostName && origin.replace(/^https?:\/\//, '') === hostName);

  const V = require('./views')({
    M,
    photos,
    host: { name: 'Nihonzing', about: 'Runs the quizzes and answers questions in threads.', ...host },
  });
  const emit = {}; // filled in below: the clock and the live connection need each other
  const engine = require('./engine')({ M, emit, onStart, log });
  const live = require('./live')({ M, V, engine, getUser, allowed, log });
  Object.assign(emit, live.emit);
  const files = require('./uploads')({ dir: uploadDir, saveFile, removeFile });
  const router = require('./routes')({ M, V, engine, live, files, getUser, allowed, uploadDir, photos, log });

  async function prepare() {
    await conn.asPromise();
    await Promise.all(Object.values(M).map((m) => m.init()));
    // The first server to write this row adds the starter GIFs and samples. Any other one skips it.
    const first = await M.Setting.create({ key: 'ready', value: 1 }).then(
      () => true,
      (e) => {
        if (e.code === 11000) return false;
        throw e;
      },
    );
    if (first) {
      await M.Gif.insertMany(STARTER_GIFS.map(([id, name, folder]) => ({ name, folder, url: `/assets/gifs/${id}.gif` })));
      if (samples) await M.Quiz.insertMany(require('./samples')());
    }
  }
  let own = null;
  return {
    router,
    models: M,
    // Call once, with the server that app.listen() or http.createServer() gives. `io` shares a Socket.IO server you already have.
    attach(server, extra = {}) {
      const io = live.attach(server, extra.io);
      if (!extra.io) own = io;
      return prepare()
        .then(() => engine.run())
        .catch((e) => {
          log(e);
          throw e;
        });
    },
    async close() {
      engine.stop();
      live.close();
      if (own) await own.close();
      if (mongoUrl) await conn.close();
    },
  };
}
module.exports = { createQuiz, fromMiddleware };
