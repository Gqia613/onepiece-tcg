// CPU戦（オフライン対戦）のリプレイの保存と読み出し。
// 保存: クライアント（src/net/cpuRecorder.ts）が終局時に POST する。
// 読み出し: 自分の対戦だけ。GET=一覧（本体抜き） / GET ?id=N=再生用の本体（盤面の記録 frames がある対戦だけ）。
import { json } from '../../_lib/respond.js';

const MAX_BODY = 950000; // D1 行サイズ安全域（replay 900KB + メタ）

export async function onRequestPost({ request, data, env }) {
  if (!data.user) return json({ error: 'unauthorized' }, 401);
  if (!env.DB) return json({ error: 'no_db' }, 503);
  let body;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY) return json({ error: 'too_large' }, 413);
    body = JSON.parse(text);
  } catch {
    return json({ error: 'bad_json' }, 400);
  }
  const seed = Number(body.seed) >>> 0;
  const winner = String(body.winner || '');
  if (!seed || !['host', 'guest', 'draw'].includes(winner) || typeof body.replay !== 'object' || !body.replay) {
    return json({ error: 'bad_body' }, 400);
  }
  try {
    // ★uid は UUID 文字列（users.id）。数値変換しない（matches の前科と同じ罠）
    await env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS cpu_matches (
        id INTEGER PRIMARY KEY AUTOINCREMENT, uid TEXT NOT NULL, name TEXT,
        leader TEXT, cpu_leader TEXT, winner TEXT NOT NULL, reason TEXT, turns INTEGER,
        seed INTEGER NOT NULL, ver TEXT, replay TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')))`,
    ).run();
    const out = await env.DB.prepare(
      `INSERT INTO cpu_matches (uid, name, leader, cpu_leader, winner, reason, turns, seed, ver, replay)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      data.user.id, data.user.username || '',
      String(body.leader || ''), String(body.cpu_leader || ''),
      winner, String(body.reason || '') || null, Number(body.turns) || null,
      seed, String(body.ver || '') || null, JSON.stringify(body.replay),
    ).run();
    const id = out.meta && typeof out.meta.last_row_id === 'number' ? out.meta.last_row_id : null;
    return json({ id });
  } catch (e) {
    return json({ error: 'db_failed' }, 500);
  }
}

export async function onRequestGet({ request, data, env }) {
  if (!data.user) return json({ error: 'unauthorized' }, 401);
  if (!env.DB) return json({ error: 'no_db' }, 503);
  const q = new URL(request.url).searchParams.get('id');
  if (q === null) {
    try {
      const rs = await env.DB.prepare(
        `SELECT id, leader, cpu_leader, winner, reason, turns, created_at, (instr(replay, '"frames":{') > 0) AS has_replay
         FROM cpu_matches WHERE uid = ?1 ORDER BY id DESC LIMIT 50`,
      ).bind(data.user.id).all();
      return json({ matches: rs.results || [] });
    } catch {
      return json({ matches: [] }); // テーブル未作成（対戦記録なし）
    }
  }
  const id = Number(q);
  if (!Number.isInteger(id) || id <= 0) return json({ error: 'bad_id' }, 400);
  try {
    const row = await env.DB.prepare(
      'SELECT id, winner, reason, replay FROM cpu_matches WHERE id = ?1 AND uid = ?2',
    ).bind(id, data.user.id).first();
    const r = row && row.replay ? JSON.parse(row.replay) : null;
    if (!r || !r.frames) return json({ error: 'not_found' }, 404);
    return json({ id: row.id, winner: row.winner, reason: row.reason, names: r.names, frames: r.frames });
  } catch {
    return json({ error: 'not_found' }, 404);
  }
}
