// Which version of the rules is this? A save says which one it was made with (game/src/save/). Never uploaded.
//
//   node tools/stamp.mjs     after any change under game/src/sim, game/src/ai or game/src/save: writes game/src/save/stamp.js
//
// It's a hash of those files, but for lines that are only a comment, and the space round the others. The `save` checks fail while it's out of date.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashString } from '../game/src/sim/rng.js';

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'game', 'src'), file = path.join(src, 'save', 'stamp.js');

export function stampNow() {
  let all = '';
  for (const dir of ['sim', 'ai', 'save']) {
    for (const f of fs.readdirSync(path.join(src, dir)).filter((n) => n.endsWith('.js') && n !== 'stamp.js' && n !== 'shelf.js').sort()) {
      const lines = fs.readFileSync(path.join(src, dir, f), 'utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/^(\/\/|\/\*|\*)/.test(l));
      all += `${dir}/${f}\n${lines.join('\n')}\n`;
    }
  }
  return hashString(all).toString(16).padStart(8, '0');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const stamp = stampNow();
  fs.writeFileSync(file, `// Made by tools/stamp.mjs: the version of the rules, for saves to tell theirs from another.\nexport const STAMP = '${stamp}';\n`);
  console.log(`stamp ${stamp}`);
}
