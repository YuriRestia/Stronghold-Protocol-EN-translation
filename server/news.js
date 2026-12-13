// server/news.js — (fork) the lobby's live update news. scripts/news.mjs writes logs/news.json (shared/news.js says
// what it holds); committed release news lives in shared/release-news.json (YuriRestia#40). This board picks
// whichever of committed vs live is newer (pickNewerNews), polls logs/news.json (fileBoard.js), and sends
// `sys.news { news }` to each player after hello and to every online player when the effective news changes.
// A live file that fails the check keeps the last good live news and is logged.

import fs from 'node:fs';
import { sendSession } from './net.js';
import { FileBoard } from './fileBoard.js';
import { parseNews, newsProblems, pickNewerNews } from '../shared/news.js';

export const NEWS_POLL_MS = 10000;

function readCommittedNews(committedFile, log) {
  if (!committedFile) return null;
  let text;
  try { text = fs.readFileSync(committedFile, 'utf8'); } catch (e) {
    if (e?.code !== 'ENOENT') log?.warn?.(`[news] could not read ${committedFile}: ${e?.message || e}`);
    return null;
  }
  let raw;
  try { raw = JSON.parse(text.replace(/^\uFEFF/, '')); } catch (e) {
    log?.warn?.(`[news] ignored committed ${committedFile}: not JSON (${e?.message || e})`);
    return null;
  }
  const parsed = parseNews(raw);
  if (!parsed) {
    log?.warn?.(`[news] ignored committed ${committedFile}: ${newsProblems(raw).slice(0, 3).join('; ')}`);
    return null;
  }
  return parsed;
}

export class NewsBoard extends FileBoard {
  /**
   * @param {{
   *   file: string | null,
   *   committedFile?: string | null,
   *   registry: import('./net.js').SessionRegistry,
   *   pollMs?: number,
   *   log?: { info: Function, warn: Function },
   * }} opts
   */
  constructor({ file, committedFile = null, registry, pollMs = NEWS_POLL_MS, log }) {
    super({ file, registry, pollMs, tag: 'news', log });
    this.committed = readCommittedNews(committedFile, log);
    this.live = null;
    /** @type {ReturnType<typeof parseNews>} */
    this.news = this.committed;
  }

  frame() {
    return { t: 'sys.news', news: this.news };
  }

  async poll() {
    if (!this.file) return;
    const f = await this.readChanged();
    if (!f) return;
    if (!f.present) {
      this.live = null;
    } else {
      const parsed = f.raw === undefined ? null : parseNews(f.raw);
      if (!parsed) {
        const why = f.raw === undefined ? ['not JSON'] : newsProblems(f.raw);
        this.log.warn(`[news] ignored ${this.file} (kept the last good news): ${why.slice(0, 3).join('; ')}`);
        return;
      }
      this.live = parsed;
    }
    const next = pickNewerNews(this.committed, this.live);
    if (JSON.stringify(next) === JSON.stringify(this.news)) return;
    this.news = next;
    const reached = this.broadcast();
    if (!this.news) {
      this.log.info(`[news] cleared (the release's own news) — sent to ${reached} player(s)`);
    } else {
      const src = this.live && next === this.live ? '' : ' (committed release news)';
      this.log.info(`[news] "${this.news.id}"${src} (${Object.keys(this.news.langs).join(', ')}) — sent to ${reached} player(s)`);
    }
  }

  /** @returns {number} sessions reached */
  broadcast() {
    return this.sendAll(this.frame());
  }

  /** A player who says hello gets the news in force, if any (the page drops its copy on every welcome: main.js). */
  onHello(session) {
    if (this.news) sendSession(session, this.frame());
  }
}
