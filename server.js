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

/* Two stores, one shape: one row per run, updated as the player goes. With DATABASE_URL set
   (a Postgres such as Neon) runs survive restarts; without it they live in a JSON file. */
function fileStore() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const F = path.join(DATA_DIR, "runs.json");
  let runs = {};
  try { runs = JSON.parse(fs.readFileSync(F, "utf8")) || {}; } catch (e) { runs = {}; }
  let t = null;
  const flush = () => { clearTimeout(t); t = setTimeout(() => { try { fs.writeFileSync(F, JSON.stringify(runs)); } catch (e) {} }, 400); };
  return {
    name: "file",
    async all() { return Object.values(runs); },
    async put(r) {
      const old = runs[r.run];
      runs[r.run] = Object.assign({}, r, { started: old ? old.started : r.updated });
      const ids = Object.keys(runs);                       // keep the file bounded
      if (ids.length > 3000) ids.sort((x, y) => runs[x].updated - runs[y].updated).slice(0, ids.length - 3000).forEach(k => delete runs[k]);
      flush();
    }
  };
}
function pgStore(url) {
  const { Pool } = require("pg");
  const pool = new Pool({ connectionString: url, max: 3, ssl: /localhost|127\.0\.0\.1/.test(url) ? false : { rejectUnauthorized: true } });
  const ready = pool.query(`create table if not exists edge_lab_runs (
    run text primary key, alias text not null, total integer not null, max integer not null,
    hints integer not null default 0, mistakes integer not null default 0, done integer not null default 0,
    items integer not null default 0, elapsed integer not null default 0, finished boolean not null default false,
    started bigint not null, updated bigint not null)`).then(() => pool.query("alter table edge_lab_runs add column if not exists place text not null default ''"));
  const cols = "run,alias,total,max,hints,mistakes,done,items,elapsed,finished,started,updated,place";
  return {
    name: "postgres",
    async all() { await ready; return (await pool.query(`select ${cols} from edge_lab_runs order by updated desc limit 3000`)).rows.map(r => ({ ...r, started: Number(r.started), updated: Number(r.updated) })); },
    async put(r) {
      await ready;
      await pool.query(`insert into edge_lab_runs(${cols}) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11,$12)
        on conflict (run) do update set place=excluded.place,alias=excluded.alias,total=excluded.total,max=excluded.max,hints=excluded.hints,mistakes=excluded.mistakes,
          done=excluded.done,items=excluded.items,elapsed=excluded.elapsed,finished=edge_lab_runs.finished or excluded.finished,updated=excluded.updated`,
        [r.run, r.alias, r.total, r.max, r.hints, r.mistakes, r.done, r.items, r.elapsed, r.finished, r.updated, r.place]);
    }
  };
}
const store = process.env.DATABASE_URL ? pgStore(process.env.DATABASE_URL) : fileStore();

const app = express();
app.use(express.json({ limit: "10kb" }));
app.use(express.static(path.join(__dirname, "public"), { extensions: ["html"] }));

/* One row per name: that person's most recent run.
   Finished runs rank first, by fewest mistakes, then most points, then least time.
   Runs still in progress follow, by points so far; their mistakes stay hidden until they finish. */
app.get("/api/leaderboard", async (_req, res) => {
  let rows;
  try { rows = await store.all(); } catch (e) { console.error("leaderboard read failed:", e.message); return res.status(503).json({ error: "store unavailable" }); }
  const latest = {};
  for (const r of rows) { const k = r.alias.toLowerCase(); if (!latest[k] || r.updated > latest[k].updated) latest[k] = r; }
  const list = Object.values(latest).sort((a, b) =>
    (b.finished - a.finished) ||
    (a.finished ? (a.mistakes - b.mistakes) || (b.total - a.total) || (a.elapsed - b.elapsed)
                : (b.total - a.total) || (b.done - a.done) || (a.started - b.started)));
  res.json(list.slice(0, 100).map(r => ({ alias: r.alias, total: r.total, max: r.max, hints: r.hints, done: r.done, items: r.items,
    elapsed: r.elapsed, finished: !!r.finished, mistakes: r.finished ? r.mistakes : null,
    place: r.finished ? "" : (r.place || ""), quiet: Math.round((Date.now() - r.updated) / 1000) })));
});

const PLACES = new Set(["chat","mail","web","drive","ai","grok","code","sign","zap","desk","huddle","phone","terminal","setup"]);
const int = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(Number(v) || 0)));
async function saveRun(body, res) {
  const { run, alias } = body || {};
  if (typeof alias !== "string" || !alias.trim() || typeof run !== "string" || !/^[a-z0-9-]{6,40}$/i.test(run)) return res.status(400).json({ error: "bad payload" });
  try {
    await store.put({ run, alias: alias.trim().slice(0, 24), total: int(body.total, -200, 10000), max: int(body.max, 0, 10000), hints: int(body.hints, 0, 3),
      mistakes: int(body.mistakes, 0, 100), done: int(body.done, 0, 100), items: int(body.items, 0, 100), elapsed: int(body.elapsed, 0, 86400),
      finished: body.finished === true, updated: Date.now(),
      place: PLACES.has(body.place) ? body.place : "" });
  } catch (e) { console.error("run write failed:", e.message); return res.status(503).json({ error: "store unavailable" }); }
  res.json({ ok: true });
}
app.post("/api/progress", (req, res) => saveRun(req.body, res));

/* Around the office: a light feed of what people are up to, for the projector.
   Clients send a key, never text; the wording lives here, and none of it says whether anyone chose well. */
const FEED_LINES = {
  start:    ["{n} clocked in. Coffee first.", "{n} sat down at a borrowed Mac.", "{n} has entered the building."],
  clawd:    ["{n} went looking for Clawd.", "{n} has discovered this Mac is missing an app."],
  installed:["{n} got Clawd installed. No going back now.", "{n} now has a lobster in the dock."],
  allow:    ["{n} and the Allow button are on first-name terms.", "{n} has clicked Allow a lot today. A lot."],
  drive:    ["{n} is rummaging through Drive.", "{n} is deep in the SpaceY folder."],
  skill:    ["{n} is shopping in the skills directory.", "{n} is teaching Clawd a new trick."],
  huddle:   ["{n} got pulled into a huddle. Thoughts and prayers.", "{n} is on a call. Looks serious."],
  missed:   ["{n} missed a huddle. Somebody is being ghosted.", "{n} let it ring out. Brave."],
  terminal: ["{n} opened Terminal. Bold.", "{n} is typing commands like it's 1999."],
  santa:    ["{n} is doing Secret Santa admin on company time.", "{n} is shopping on a $25 budget. The wish list says yacht."],
  phone:    ["{n} is on their phone at work.", "{n} picked up their phone. We saw that."],
  hint:     ["{n} asked for a hint. No judgement. Some judgement.", "{n} phoned a friend."],
  help:     ["{n} opened Help. Reads the manual, respect.", "{n} is reading the instructions like an adult."],
  priya:    ["{n} is asking Priya questions.", "{n} has gone to Priya for answers."],
  mini:     ["{n} keeps minimising windows. Hiding something?", "{n} is playing whack-a-window."],
  copy:     ["{n} is copy-pasting like a pro.", "{n}: Ctrl+C, Ctrl+V, repeat."],
  half:     ["{n} is halfway through the day.", "{n} has earned a snack. Halfway."],
  mail:     ["{n} is clearing their inbox.", "{n} is reading email. All of it, apparently."],
  brok:     ["{n} wandered over to Brok. Curious.", "{n} is seeing what the raccoon can do."],
  finish:   ["{n} is done for the day. Laptop closed.", "{n} has left the building."]
};
const feed = [], said = new Set();
app.post("/api/event", (req, res) => {
  const { run, alias, key } = req.body || {};
  if (typeof alias !== "string" || !alias.trim() || typeof run !== "string" || !/^[a-z0-9-]{6,40}$/i.test(run) || !Object.prototype.hasOwnProperty.call(FEED_LINES, key)) return res.status(400).json({ error: "bad payload" });
  const once = run + ":" + key;
  if (!said.has(once)) {
    said.add(once); if (said.size > 20000) said.clear();
    const lines = FEED_LINES[key];
    feed.push({ t: Date.now(), key, alias: alias.trim().slice(0, 24), line: lines[Math.floor(Math.random() * lines.length)] });
    if (feed.length > 80) feed.shift();
  }
  res.json({ ok: true });
});
app.get("/api/feed", (_req, res) => res.json(feed.slice(-20).reverse()));
/* older clients post a single final score */
app.post("/api/score", (req, res) => saveRun(Object.assign({ run: "legacy-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8), finished: true }, req.body), res));

app.listen(PORT, () => {
  console.log(`Edge Workspace lab running → http://localhost:${PORT} (scores: ${store.name})`);
});
