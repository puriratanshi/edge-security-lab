/* Edge Workspace — tiny leaderboard backend.
   Zero native dependencies: Express + a JSON file.
   The frontend works without this server too (falls back to localStorage);
   this just makes the leaderboard shared across the team. */
const express = require("express");
const fs = require("fs");
const path = require("path");

const PORT = process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const DB = path.join(DATA_DIR, "scores.json");

/* Two stores, one shape. With DATABASE_URL set (a Postgres such as Neon) scores
   survive restarts; without it they live in a JSON file next to the server. */
function fileStore() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DB)) fs.writeFileSync(DB, "[]");
  const read = () => { try { return JSON.parse(fs.readFileSync(DB, "utf8")); } catch (e) { return []; } };
  return {
    name: "file",
    async all() { return read(); },
    // keep the file bounded
    async add(row) { fs.writeFileSync(DB, JSON.stringify(read().concat(row).slice(-2000), null, 2)); }
  };
}
function pgStore(url) {
  const { Pool } = require("pg");
  const pool = new Pool({ connectionString: url, max: 3, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: true } });
  const ready = pool.query(`create table if not exists edge_lab_scores (
    id bigserial primary key, alias text not null, total integer not null, max integer not null,
    hints integer not null default 0, role text not null default 'field', ts bigint not null)`);
  return {
    name: "postgres",
    async all() { await ready; return (await pool.query("select alias,total,max,hints,role,ts from edge_lab_scores order by id desc limit 2000")).rows.map(r => ({ ...r, ts: Number(r.ts) })); },
    async add(r) { await ready; await pool.query("insert into edge_lab_scores(alias,total,max,hints,role,ts) values($1,$2,$3,$4,$5,$6)", [r.alias, r.total, r.max, r.hints, r.role, r.ts]); }
  };
}
const store = process.env.DATABASE_URL ? pgStore(process.env.DATABASE_URL) : fileStore();

const app = express();
app.use(express.json({ limit: "10kb" }));
app.use(express.static(path.join(__dirname, "public"), { extensions: ["html"] }));

/* best score per alias, descending */
app.get("/api/leaderboard", async (_req, res) => {
  let rows;
  try { rows = await store.all(); } catch (e) { console.error("leaderboard read failed:", e.message); return res.status(503).json({ error: "store unavailable" }); }
  const best = {};
  for (const r of rows) {
    if (!best[r.alias] || r.total > best[r.alias].total) best[r.alias] = r;
  }
  res.json(Object.values(best).sort((a, b) => b.total - a.total).slice(0, 50));
});

app.post("/api/score", async (req, res) => {
  const { alias, total, max, hints, role } = req.body || {};
  if (typeof alias !== "string" || !alias.trim() ||
      !Number.isFinite(total) || !Number.isFinite(max) ||
      total < -100 || total > 10000 || max <= 0 || max > 10000) {
    return res.status(400).json({ error: "bad payload" });
  }
  try {
    await store.add({
      alias: alias.trim().slice(0, 24),
      total: Math.round(total),
      max: Math.round(max),
      hints: Math.max(0, Math.min(3, Math.round(Number(hints) || 0))),
      role: role === "dev" ? "dev" : "field",
      ts: Date.now()
    });
  } catch (e) { console.error("score write failed:", e.message); return res.status(503).json({ error: "store unavailable" }); }
  res.json({ ok: true });
});

app.listen(PORT, () => {
  console.log(`Edge Workspace lab running → http://localhost:${PORT} (scores: ${store.name})`);
});
