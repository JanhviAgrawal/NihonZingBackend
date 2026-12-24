const mongoose = require('mongoose');
const { Schema } = mongoose;
const { Mixed } = Schema.Types;
const now = { type: Date, default: Date.now };

// Every collection starts with "quiz", so nothing collides with yours.
const quiz = new Schema(
  {
    title: { type: String, default: '' },
    about: { type: String, default: '' },
    status: { type: String, enum: ['draft', 'scheduled', 'live', 'done'], default: 'draft' },
    startAt: Date, // the planned time, then the real one
    heldAt: Date, // last moment it waited for another live quiz to finish
    missed: { type: Boolean, default: false },
    hidden: { type: Boolean, default: false },
    practice: { type: Boolean, default: true },
    questions: { type: [Mixed], default: [] },
    // Where the round is now. `seq` goes up with every change, so two servers can never move it twice.
    live: {
      index: Number,
      phase: String,
      running: Boolean,
      endsAt: Date,
      leftMs: Number,
      seq: { type: Number, default: 0 },
      late: { type: Boolean, default: true },
      notes: { type: [Mixed], default: [] },
    },
    reached: Number,
    joined: Number,
    stayed: Number,
    endedAt: Date,
  },
  { timestamps: true },
);
quiz.index({ status: 1, startAt: -1 });
// The database itself allows only one live quiz.
quiz.index({ status: 1 }, { name: 'one_live_quiz', unique: true, partialFilterExpression: { status: 'live' } });

const player = new Schema({
  quizId: String,
  userId: String,
  from: Number,
  skip: String,
  muted: { type: Boolean, default: false },
  stayed: { type: Boolean, default: false },
  sent: { type: [Mixed], default: [] },
  at: now,
});
player.index({ quizId: 1, userId: 1 }, { unique: true });
player.index({ userId: 1 });

// One answer for each learner and question. The unique index is what locks it.
const answer = new Schema({
  quizId: String,
  stepId: String,
  userId: String,
  value: Mixed,
  slot: Number,
  right: Boolean,
  at: now,
});
answer.index({ quizId: 1, stepId: 1, userId: 1 }, { unique: true });
answer.index({ userId: 1 });

const reaction = new Schema({ quizId: String, stepId: String, userId: String, key: String, at: now });
reaction.index({ quizId: 1, stepId: 1, key: 1, userId: 1 }, { unique: true });

const post = new Schema({
  quizId: String,
  stepId: String,
  userId: String,
  host: { type: Boolean, default: false },
  text: String,
<<<<<<< HEAD
=======
  sticker: String, // a reply can be a sticker or a GIF instead of words
  gif: Mixed,
>>>>>>> 0b9f4cc (Quiz Upadets)
  removed: { type: Boolean, default: false },
  reports: { type: [String], default: [] },
  settled: { type: Boolean, default: false },
  at: now,
});
post.index({ quizId: 1, stepId: 1, at: 1 });

const profile = new Schema({
  userId: { type: String, unique: true },
  name: String,
  char: String,
  tint: String,
  photo: String,
  about: String,
  showScore: { type: Boolean, default: false },
  muted: { type: [String], default: [] },
});
const reminder = new Schema({ quizId: String, userId: String });
reminder.index({ quizId: 1, userId: 1 }, { unique: true });
const gif = new Schema({
  name: String,
  folder: { type: String, default: '' },
  star: { type: Boolean, default: false },
  url: String,
  size: { type: Number, default: 0 },
  at: now,
});
const setting = new Schema({ key: { type: String, unique: true }, value: Mixed });

module.exports = (conn) => {
  const m = (name, schema, collection) => conn.models[name] || conn.model(name, schema, collection);
  return {
    Quiz: m('NqQuiz', quiz, 'quiz_quizzes'),
    Player: m('NqPlayer', player, 'quiz_players'),
    Answer: m('NqAnswer', answer, 'quiz_answers'),
    Reaction: m('NqReaction', reaction, 'quiz_reactions'),
    Post: m('NqPost', post, 'quiz_posts'),
    Profile: m('NqProfile', profile, 'quiz_profiles'),
    Reminder: m('NqReminder', reminder, 'quiz_reminders'),
    Gif: m('NqGif', gif, 'quiz_gifs'),
    Setting: m('NqSetting', setting, 'quiz_settings'),
  };
};
