// Connects the live quiz to this backend: your login check, your Socket.IO server and your Cloudinary account.
const os = require('os');
const path = require('path');
const cloudinary = require('cloudinary').v2; // already configured in middleware/storage.middleware.js
const rateLimit = require('express-rate-limit');

require('../middleware/storage.middleware');
const { authMiddleware } = require('../middleware/auth.middleware');
const { createQuiz, fromMiddleware } = require('./index');

const FOLDER = 'Nihon-Zing/live-quiz';

// Learners and admins have separate logins here. Any logged in admin can run quizzes.
const checkLogin = fromMiddleware(authMiddleware, (req) => {
  const p = req.admin || req.user;
  return { id: `${req.admin ? 'admin' : 'user'}-${p._id}`, name: p.first_name, admin: !!req.admin };
});

module.exports = ({ isAllowedOrigin }) => {
  const quiz = createQuiz({
    origins: isAllowedOrigin,
    uploadDir: path.join(os.tmpdir(), 'nihonzing-quiz'), // only until Cloudinary has the file
    samples: true, // adds four sample drafts the first time
    // Visitors who are not logged in may see the list of quizzes, so skip the login check for them.
    getUser: (req) => ((req.headers.authorization || '').startsWith('Bearer ') ? checkLogin(req) : null),
    // Render clears its own disk on every deploy, so uploads go to Cloudinary like your other images.
    saveFile: async ({ path, type }) => {
      const r = await cloudinary.uploader.upload(path, {
        folder: FOLDER,
        resource_type: type.startsWith('video') ? 'video' : 'image',
      });
      return r.secure_url;
    },
    removeFile: async (url) => {
      const m = /\/(image|video)\/upload\/(?:v\d+\/)?(.+)\.\w+$/.exec(url);
      if (m && m[2].startsWith(FOLDER)) await cloudinary.uploader.destroy(m[2], { resource_type: m[1] });
    },
    // Runs when a quiz starts, with everyone who pressed "Remind me". `userIds` look like "user-<_id>".
    // To email them, use utils/mailer.js here.
    // onStart: async ({ quiz, userIds }) => {},
  });

  // Its own limit, because a class can share one internet address. Pictures are not counted.
  const limiter = rateLimit({
    windowMs: 60 * 1000,
    max: 600,
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => req.path.startsWith('/assets/'),
    message: { error: 'Too many requests. Please wait a minute and try again.' },
  });
  return { limiter, router: quiz.router, attach: quiz.attach };
};
