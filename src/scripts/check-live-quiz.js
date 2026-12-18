// Plays one short quiz against your MongoDB (MONGO_URI in .env), in a separate throwaway database
// called nihonzing_quiz_check that it deletes afterwards. Your real data is not touched.
//   npm i --no-save socket.io-client
//   node src/scripts/check-live-quiz.js
require('dotenv').config();
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const mongoose = require('mongoose');
const { io } = require('socket.io-client');
const { createQuiz } = require('../liveQuiz');

const NAME = 'nihonzing_quiz_check';
const address = process.argv[2] || process.env.MONGO_URI;
let failed = 0;
const check = (name, good) => {
  if (!good) failed++;
  console.log(good ? '  ok  ' : 'FAILED', name);
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const connection = await mongoose.createConnection(address, { dbName: NAME, serverSelectionTimeoutMS: 8000 }).asPromise();
  await connection.dropDatabase();
  const uploadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quiz-check-'));
  const users = {
    host: { id: 'host', name: 'Host', admin: true },
    mei: { id: 'mei', name: 'Mei' },
    jun: { id: 'jun', name: 'Jun' },
  };
  const quiz = createQuiz({
    connection,
    uploadDir,
    getUser: (req) => users[(req.headers.authorization || '').replace('Bearer ', '')] || null,
  });
  const app = express();
  app.use('/api/quiz', quiz.router);
  const server = await new Promise((r) => {
    const s = app.listen(0, '127.0.0.1', () => r(s));
  });
  const sockets = [];
  try {
    await quiz.attach(server);
    const root = `http://127.0.0.1:${server.address().port}`;
    const call = async (who, method, url, body) => {
      const res = await fetch(`${root}/api/quiz${url}`, {
        method,
        headers: { authorization: `Bearer ${who}`, 'content-type': 'application/json' },
        body: body && JSON.stringify(body),
      });
      return { status: res.status, body: await res.json() };
    };
    const play = (who) => {
      const s = io(`${root}/quiz`, { path: '/quiz-live', auth: { token: who }, forceNew: true, transports: ['websocket'] });
      sockets.push(s);
      return (name, data) => s.timeout(5000).emitWithAck(name, data);
    };
    const questions = [
      { type: 'choice', prompt: 'つ', options: ['シ', 'ツ'], mark: 1, answer: 20, talk: 0, build: 0 },
      { type: 'typed', prompt: 'ネ', options: ['ね'], answer: 20, talk: 0, build: 0 },
    ];
    const one = (await call('host', 'POST', '/admin/quizzes', { title: 'Check', questions })).body,
      two = (await call('host', 'POST', '/admin/quizzes', { title: 'Second', questions })).body;
    check('saves a quiz', one.questions && one.questions.length === 2);
    check('keeps learners out of the dashboard', (await call('mei', 'GET', '/admin/quizzes')).status === 403);
    await call('host', 'POST', `/admin/quizzes/${one.id}/schedule`, { startAt: Date.now() + 1200 });
    await wait(3500);
    check('starts by itself on time', (await call('mei', 'GET', '/lobby')).body.live?.title === 'Check');
    check('allows one live quiz only', (await call('host', 'POST', `/admin/quizzes/${two.id}/start`)).status === 409);
    const indexes = await quiz.models.Quiz.collection.indexes();
    check(
      'has the one-live-quiz lock in the database',
      indexes.some((i) => i.name === 'one_live_quiz' && i.unique),
    );
    const mei = play('mei'),
      jun = play('jun'),
      quizId = one.id,
      stepId = one.questions[0].id;
    const seat = await mei('join', { quizId });
    await jun('join', { quizId });
    check('joins, with the right answer held back', seat.ok && seat.steps[0].reveal === null);
    const taps = await Promise.all([0, 1, 1, 0].map((value) => mei('pick', { quizId, stepId, value })));
    check(
      'keeps one answer when four arrive at once',
      new Set(taps.map((t) => t.value)).size === 1 && (await quiz.models.Answer.countDocuments({ userId: 'mei' })) === 1,
    );
    const last = await jun('pick', { quizId, stepId, value: 1 });
    check('counts the votes', last.right === true && last.reveal.votes.reduce((a, b) => a + b, 0) === 2);
    await Promise.all([
      jun('react', { quizId, stepId, key: 'yay', on: true }),
      jun('react', { quizId, stepId, key: 'yay', on: true }),
    ]);
    check('counts a reaction once', (await quiz.models.Reaction.countDocuments({})) === 1);
    const { seq } = (await call('host', 'GET', `/admin/quizzes/${quizId}/live`)).body.live;
    const skips = await Promise.all(
      [1, 2, 3].map(() => call('host', 'POST', `/admin/quizzes/${quizId}/control`, { do: 'skip', seq })),
    );
    check('moves on once when three skips arrive at once', skips.filter((s) => s.status === 200).length === 1);
    await call('host', 'POST', `/admin/quizzes/${quizId}/control`, { do: 'note', note: { text: 'Hello' } });
    await call('host', 'POST', `/admin/quizzes/${quizId}/control`, { do: 'end' });
    const end = (await call('host', 'GET', `/admin/quizzes/${quizId}/results`)).body;
    check('ends with results', end.quiz.status === 'done' && end.quiz.joined === 2 && end.quiz.stayed === 2);
    check('shows it under past quizzes with a score', (await call('jun', 'GET', '/lobby')).body.past[0]?.score.got === 1);
  } finally {
    sockets.forEach((s) => s.disconnect());
    await quiz.close();
    server.close();
    await connection.dropDatabase();
    await connection.close();
    fs.rmSync(uploadDir, { recursive: true, force: true });
  }
  console.log(
    failed ? `\n${failed} check(s) failed. Send this list to Claude.` : '\nAll good. The quiz works with your MongoDB.',
  );
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error('\nThe check stopped:', e.message);
  process.exit(1);
});
