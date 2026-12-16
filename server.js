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

fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(DB)) fs.writeFileSync(DB, "[]");

function readScores() {
  try { return JSON.parse(fs.readFileSync(DB, "utf8")); } catch (e) { return []; }
}
function writeScores(rows) {
  fs.writeFileSync(DB, JSON.stringify(rows, null, 2));
}

const app = express();
app.use(express.json({ limit: "10kb" }));
app.use(express.static(path.join(__dirname, "public"), { extensions: ["html"] }));

/* best score per alias, descending */
app.get("/api/leaderboard", (_req, res) => {
  const rows = readScores();
  const best = {};
  for (const r of rows) {
    if (!best[r.alias] || r.total > best[r.alias].total) best[r.alias] = r;
  }
  res.json(Object.values(best).sort((a, b) => b.total - a.total).slice(0, 50));
});

app.post("/api/score", (req, res) => {
  const { alias, total, max, hints, role } = req.body || {};
  if (typeof alias !== "string" || !alias.trim() ||
      !Number.isFinite(total) || !Number.isFinite(max) ||
      total < -100 || total > 10000 || max <= 0 || max > 10000) {
    return res.status(400).json({ error: "bad payload" });
  }
  const rows = readScores();
  rows.push({
    alias: alias.trim().slice(0, 24),
    total: Math.round(total),
    max: Math.round(max),
    hints: Math.max(0, Math.min(3, Math.round(Number(hints) || 0))),
    role: role === "dev" ? "dev" : "field",
    ts: Date.now()
  });
  // keep the file bounded
  writeScores(rows.slice(-2000));
  res.json({ ok: true });
});

app.listen(PORT, () => {
  console.log(`Edge Workspace lab running → http://localhost:${PORT}`);
});
