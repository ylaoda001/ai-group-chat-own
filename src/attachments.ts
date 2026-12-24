import { randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Db } from './db.js';
import { sendJson } from './http-util.js';

/** Allowed attachment types and per-file limits (Altare free disk is small). */
export const ATTACHMENT_TYPES: Record<string, { ext: string; max: number }> = {
  'image/png': { ext: 'png', max: 10 * 1024 * 1024 },
  'image/jpeg': { ext: 'jpg', max: 10 * 1024 * 1024 },
  'image/gif': { ext: 'gif', max: 10 * 1024 * 1024 },
  'image/webp': { ext: 'webp', max: 10 * 1024 * 1024 },
  'video/mp4': { ext: 'mp4', max: 50 * 1024 * 1024 },
  'video/webm': { ext: 'webm', max: 50 * 1024 * 1024 },
  'video/quicktime': { ext: 'mov', max: 50 * 1024 * 1024 },
};

export class Attachments {
  constructor(private db: Db, private dataDir: string) {}

  private dir(): string {
    return join(this.dataDir, 'attachments');
  }

  /** POST /api/attachments — raw file body, signed-in people only (checked by caller). */
  async upload(req: IncomingMessage, res: ServerResponse, uploaderId: number): Promise<void> {
    const mime = (req.headers['content-type'] ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
    const spec = ATTACHMENT_TYPES[mime];
    if (!spec) return sendJson(res, 400, { error: '只支持 png/jpg/gif/webp 图片和 mp4/webm/mov 视频。' });
    let filename = 'file.' + spec.ext;
    try {
      filename = decodeURIComponent(String(req.headers['x-file-name'] ?? '')).slice(0, 120) || filename;
    } catch { /* keep default */ }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > spec.max) return sendJson(res, 413, { error: `文件太大了，上限 ${Math.round(spec.max / 1024 / 1024)}MB。` });
      chunks.push(chunk);
    }
    if (size === 0) return sendJson(res, 400, { error: '文件是空的。' });
    const id = randomBytes(16).toString('hex');
    await mkdir(this.dir(), { recursive: true });
    await writeFile(join(this.dir(), `${id}.${spec.ext}`), Buffer.concat(chunks));
    this.db.prepare('INSERT INTO attachments (id, message_id, uploader_id, filename, mime, size, created_at) VALUES (?, NULL, ?, ?, ?, ?, ?)')
      .run(id, uploaderId, filename, mime, size, new Date().toISOString());
    sendJson(res, 200, { id, url: `/api/attachments/${id}`, filename, mime, size });
  }

  /**
   * GET /api/attachments/<id> — the id is 128 random bits, so the link itself is the
   * capability (like an unlisted link). This lets agents open the image without a session.
   * Anyone who gets the link can view it; do not share links outside the group.
   */
  serve(res: ServerResponse, id: string): boolean {
    if (!/^[0-9a-f]{32}$/.test(id)) return false;
    const row = this.db.prepare('SELECT filename, mime, size FROM attachments WHERE id = ?').get(id) as
      { filename: string; mime: string; size: number } | undefined;
    if (!row) return false;
    const spec = ATTACHMENT_TYPES[row.mime];
    if (!spec) return false;
    res.writeHead(200, {
      'content-type': row.mime,
      'content-length': String(row.size),
      'cache-control': 'private, max-age=86400',
      'content-disposition': `inline; filename*=UTF-8''${encodeURIComponent(row.filename)}`,
    });
    createReadStream(join(this.dir(), `${id}.${spec.ext}`)).pipe(res);
    return true;
  }
}
