// Where saved games are kept: in this browser, on this computer (IndexedDB). For each there's what the list shows
// (`about`), and its bytes, packed. They're apart, so that the list doesn't have to read all of them.

const NAME = 'ua-saves', LIST = 'list', GAMES = 'games';

/** There's one of these at most: the next one takes its place. */
export const QUICK = 'quick';

let open = null; // the promise of a database

function database() {
  open ??= new Promise((resolve, reject) => {
    const ask = indexedDB.open(NAME, 1);
    ask.onupgradeneeded = () => {
      ask.result.createObjectStore(LIST, { keyPath: 'id' });
      ask.result.createObjectStore(GAMES);
    };
    ask.onsuccess = () => {
      const db = ask.result;
      db.onversionchange = db.onclose = () => { // another tab wants it otherwise, or the browser has let go of it
        db.close();
        open = null;
      };
      resolve(db);
    };
    ask.onerror = () => reject(ask.error);
  });
  open.catch(() => { open = null; }); // next time it may
  return open;
}

/** Do something with both stores, all of it or nothing. `does` gets them and returns a request, whose result this is. */
async function within(mode, does) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const t = db.transaction([LIST, GAMES], mode), ask = does(t.objectStore(LIST), t.objectStore(GAMES));
    t.oncomplete = () => resolve(ask?.result);
    t.onabort = t.onerror = () => reject(t.error ?? new Error('The browser kept nothing'));
  });
}

/** Pack or unpack bytes. A browser that can't pack keeps them as they are. */
async function through(bytes, stream) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}
const packs = () => typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';

/** Keep a game. about: { id, ... }, whatever the list is to show. Returns it with `size`, what it takes up. */
export async function keep(about, bytes) {
  const packed = packs(), body = packed ? await through(bytes, new CompressionStream('gzip')) : bytes;
  const entry = { ...about, packed, size: body.byteLength };
  await within('readwrite', (list, games) => {
    games.put(body, entry.id);
    return list.put(entry);
  });
  return entry;
}

/** What there is, the newest first. */
export async function all() {
  return (await within('readonly', (list) => list.getAll())).sort((a, b) => b.at - a.at);
}

/** The bytes of one, or null if it's gone. */
export async function take({ id, packed }) {
  const body = await within('readonly', (_, games) => games.get(id));
  if (!body) return null;
  return packed ? through(body, new DecompressionStream('gzip')) : body;
}

export const drop = ({ id }) => within('readwrite', (list, games) => {
  games.delete(id);
  return list.delete(id);
});
