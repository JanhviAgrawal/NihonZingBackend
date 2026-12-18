// Both a normal request and a live connection end up as one `req`, so your own login check works for both.
const cookies = (header) =>
  Object.fromEntries(
    String(header || '')
      .split(';')
      .map((c) => c.trim().split(/=(.*)/s))
      .filter((c) => c[0])
      .map(([k, v]) => {
        try {
          return [k, decodeURIComponent(v || '')];
        } catch {
          return [k, v];
        }
      }),
  );

function reqFromSocket(socket) {
  const h = socket.handshake,
    token = h.auth && h.auth.token;
  const req = socket.request;
  if (typeof token === 'string' && token) req.headers.authorization = `Bearer ${token}`;
  req.cookies = { ...cookies(req.headers.cookie), ...req.cookies };
  req.query = req.query || h.query || {};
  req.get = req.get || ((n) => req.headers[String(n).toLowerCase()]);
  req.header = req.header || req.get;
  return req;
}

async function readUser(getUser, req) {
  const u = await getUser(req);
  if (!u || u.id == null || u.id === '') return null;
  return {
    id: String(u.id),
    name: String(u.name || 'Learner').slice(0, 40),
    admin: u.admin === true,
    photo: u.photo ? String(u.photo) : null,
    level: u.level ?? null,
  };
}

// Wraps the login middleware you already have:
//   getUser: fromMiddleware(protect, (req) => ({ id: req.user._id, name: req.user.name, admin: req.user.role === 'admin' }))
function fromMiddleware(middleware, pick) {
  return (req) =>
    new Promise((resolve) => {
      const stop = () => {
        resolve(null);
        return res;
      };
      const res = {
        headersSent: false,
        locals: {},
        setHeader() {},
        getHeader() {},
        removeHeader() {},
        set: () => res,
        cookie: () => res,
        clearCookie: () => res,
        status: () => res,
        sendStatus: stop,
        json: stop,
        send: stop,
        end: stop,
        redirect: stop,
      };
      const next = (err) => {
        if (err) return resolve(null);
        try {
          resolve(pick(req) || null);
        } catch {
          resolve(null);
        }
      };
      Promise.resolve()
        .then(() => middleware(req, res, next))
        .catch(() => resolve(null));
    });
}
module.exports = { reqFromSocket, readUser, fromMiddleware };
