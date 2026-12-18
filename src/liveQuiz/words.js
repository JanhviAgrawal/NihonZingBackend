// Ids that may be used as reactions and stickers. The pictures are in assets/.
exports.CHARACTERS = [
  'yay',
  'love',
  'wow',
  'nice',
  'haha',
  'thanks',
  'hmm',
  'confused',
  'shock',
  'dizzy',
  'sweat',
  'ready',
  'proud',
  'smug',
  'sly',
  'tune',
  'cry',
  'brr',
  'facepalm',
  'grr',
  'hmph',
  'meh',
  'shy',
  'oops',
  'silly',
  'kiss',
  'munch',
  'sleepy',
];
exports.LETTERING = ['yatta', 'sugoi', 'oshii', 'naruhodo', 'ganbare', 'tsugi', 'eh', 'mouikkai', 'iine', 'muzukashii'];
exports.TINTS = ['amber-100', 'amber-500', 'violet-100', 'violet-300', 'green-100', 'ink-200'];
exports.STARTER_GIFS = [
  ['welcome', 'ようこそ, Welcome', 'Start'],
  ['begin', 'はじめるよ, Let’s begin', 'Start'],
  ['moment', 'ちょっとまってね, One moment', 'Pause'],
  ['halfway', 'あとはんぶん, Halfway', 'Pause'],
  ['welldone', 'おつかれさま, Well done', 'End'],
];
exports.FOLDERS = ['Start', 'Pause', 'Cheer', 'End'];
// One reaction emoji, not a sentence made of them.
exports.isReaction = (k) =>
  typeof k === 'string' &&
  (exports.CHARACTERS.includes(k) ||
    (k.length <= 20 &&
      !/[a-z\s]/i.test(k) &&
      /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20E3/u.test(k) &&
      [...new Intl.Segmenter().segment(k)].length === 1));
exports.isSticker = (k) => exports.CHARACTERS.includes(k) || exports.LETTERING.includes(k);
