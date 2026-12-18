const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const multer = require('multer');

const MB = 1024 * 1024;
// The first bytes decide what a file is. The name and the type the browser claims are not trusted.
function sniff(b) {
  const s = b.toString('latin1');
  if (/^GIF8[79]a/.test(s)) return { kind: 'gif', ext: 'gif', mime: 'image/gif' };
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { kind: 'image', ext: 'jpg', mime: 'image/jpeg' };
  if (s.startsWith('\x89PNG\r\n\x1a\n')) return { kind: 'image', ext: 'png', mime: 'image/png' };
  if (s.startsWith('RIFF') && s.slice(8, 12) === 'WEBP') return { kind: 'image', ext: 'webp', mime: 'image/webp' };
  if (s.slice(4, 8) === 'ftyp')
    return /^avi[fs]/.test(s.slice(8, 12))
      ? { kind: 'image', ext: 'avif', mime: 'image/avif' }
      : /^(hei|mif1|msf1)/.test(s.slice(8, 12))
        ? null
        : { kind: 'video', ext: 'mp4', mime: 'video/mp4' };
  if (b.readUInt32BE(0) === 0x1a45dfa3) return { kind: 'video', ext: 'webm', mime: 'video/webm' };
  return null;
}
const LIMIT = { image: 8 * MB, gif: 8 * MB, video: 60 * MB };

module.exports = function uploads({ dir, saveFile, removeFile }) {
  const tmp = path.join(dir, 'tmp');
  fs.mkdirSync(tmp, { recursive: true });
  const receive = multer({ dest: tmp, limits: { fileSize: LIMIT.video, files: 20 } });

  // Returns { made, skipped }: what was kept, and in words what was not.
  async function keep(files, allowed) {
    const made = [],
      skipped = [];
    for (const f of files || []) {
      const name = Buffer.from(f.originalname, 'latin1').toString('utf8').slice(0, 120);
      try {
        const head = Buffer.alloc(16),
          h = await fs.promises.open(f.path);
        await h.read(head, 0, 16, 0);
        await h.close();
        const t = sniff(head);
        if (!t || !allowed.includes(t.kind)) {
          skipped.push(allowed.join() === 'gif' ? `${name} is not a GIF.` : `${name} is not a file type we can use.`);
          continue;
        }
        if (f.size > LIMIT[t.kind]) {
          skipped.push(`${name} is over ${LIMIT[t.kind] / MB} MB.`);
          continue;
        }
        const file = `${crypto.randomBytes(12).toString('hex')}.${t.ext}`;
        let url = `/files/${file}`;
        if (saveFile) url = await saveFile({ path: f.path, fileName: file, type: t.mime, size: f.size });
        else await fs.promises.rename(f.path, path.join(dir, file));
        made.push({ kind: t.kind, url, name, size: f.size });
      } finally {
        await fs.promises.rm(f.path, { force: true });
      }
    }
    return { made, skipped };
  }
  const remove = async (url) => {
    if (removeFile && /^https:/.test(url || '')) return removeFile(url);
    const m = /^\/files\/([a-f0-9]{24}\.\w+)$/.exec(url || '');
    return m ? fs.promises.rm(path.join(dir, m[1]), { force: true }) : undefined;
  };
  return { receive, keep, remove };
};
