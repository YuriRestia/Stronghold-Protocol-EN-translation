// server/admin/zip.js — a store-only streaming ZIP writer for the admin dashboard's download route (GitHub #249).
// Every record file is already gzipped, so there is nothing to gain from deflating it again (unlike
// server/plugins/zip.js's zipFiles, built for a plugin's mixed files): every entry here is always stored as is.
// Reads are async (fsp.readFile, never a blocking sync read) and each local header + name + data is written to the
// response as soon as that one file is read — a download of many records holds at most one file's bytes in memory
// at a time, and never blocks the event loop the way building the whole archive with zipFiles would have.

import fsp from 'node:fs/promises';
import { crc32 } from '../plugins/zip.js';

const DOS_DATE = (0 << 9) | (1 << 5) | 1; // 1980-01-01, the same fixed stamp server/plugins/zip.js uses
const DOS_TIME = 0;
/** Classic (non-ZIP64) EOCD holds entry counts in 16 bits. */
export const ZIP_MAX_ENTRIES = 0xffff;

// A slow client (or one that pauses reading) makes res.write() return false; without waiting for 'drain' the loop
// below would keep reading and buffering further record files in memory ahead of what the socket has sent, which
// defeats the whole point of streaming one file at a time. Racing 'drain' against 'close'/'error' guarantees a
// disconnected client never leaves this promise hanging forever.
function writeAwait(res, buf) {
  if (res.destroyed || res.writableEnded) return Promise.resolve(false);
  if (res.write(buf)) return Promise.resolve(true);
  return new Promise((resolve) => {
    const done = (ok) => {
      res.off('drain', onDrain);
      res.off('close', onAbort);
      res.off('error', onAbort);
      resolve(ok);
    };
    const onDrain = () => done(true);
    const onAbort = () => done(false);
    res.once('drain', onDrain);
    res.once('close', onAbort);
    res.once('error', onAbort);
  });
}

/**
 * Streams `entries` to `res` as a ZIP archive (store method only, no Content-Length: chunked transfer). A file that
 * is gone by the time it is read (a delete raced this download) is skipped, not fatal — matches server/records.js's
 * own best-effort deletes. Resolves `true` once every byte, including the central directory, has been written, or
 * `false` if the response closed/errored mid-stream.
 * @param {import('node:http').ServerResponse} res
 * @param {{ name: string, file: string }[]} entries name: a '/'-separated path inside the zip; file: the local path to read
 * @returns {Promise<boolean>}
 */
export async function streamZip(res, entries) {
  if (entries.length > ZIP_MAX_ENTRIES) throw new RangeError(`zip exceeds ${ZIP_MAX_ENTRIES} entries`);
  const list = [...entries].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const central = [];
  let offset = 0;
  for (const e of list) {
    if (res.destroyed || res.writableEnded) return false;
    let data;
    try { data = await fsp.readFile(e.file); } catch (err) { if (err?.code === 'ENOENT') continue; throw err; }
    if (res.destroyed || res.writableEnded) return false;
    const name = Buffer.from(e.name, 'utf8');
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);              // version needed: 2.0
    local.writeUInt16LE(0x0800, 6);          // UTF-8 names
    local.writeUInt16LE(0, 8);               // method: store
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    if (!(await writeAwait(res, Buffer.concat([local, name, data])))) return false;
    central.push({ name, crc, size: data.length, offset });
    offset += local.length + name.length + data.length;
  }
  const centralStart = offset;
  for (const c of central) {
    if (res.destroyed || res.writableEnded) return false;
    const h = Buffer.alloc(46);
    h.writeUInt32LE(0x02014b50, 0);
    h.writeUInt16LE(0x0314, 4);              // made by: Unix, 2.0
    h.writeUInt16LE(20, 6);
    h.writeUInt16LE(0x0800, 8);
    h.writeUInt16LE(0, 10);                  // method: store
    h.writeUInt16LE(DOS_TIME, 12);
    h.writeUInt16LE(DOS_DATE, 14);
    h.writeUInt32LE(c.crc, 16);
    h.writeUInt32LE(c.size, 20);
    h.writeUInt32LE(c.size, 24);
    h.writeUInt16LE(c.name.length, 28);
    h.writeUInt16LE(0, 30);                  // extra
    h.writeUInt16LE(0, 32);                  // comment
    h.writeUInt16LE(0, 34);                  // disk
    h.writeUInt16LE(0, 36);                  // internal attributes
    h.writeUInt32LE((0o100644 << 16) >>> 0, 38); // external: a plain file, rw-r--r--
    h.writeUInt32LE(c.offset, 42);
    if (!(await writeAwait(res, Buffer.concat([h, c.name])))) return false;
    offset += h.length + c.name.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(central.length, 8);
  end.writeUInt16LE(central.length, 10);
  end.writeUInt32LE(offset - centralStart, 12);
  end.writeUInt32LE(centralStart, 16);
  if (!(await writeAwait(res, end))) return false;
  res.end();
  return true;
}
