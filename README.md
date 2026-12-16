# Edge Workspace — Security Lab

**Live:** https://puriratanshi.github.io/edge-security-lab/

An interactive training game for Disruptive Edge. Players work what looks like a
normal day inside a simulated internal portal (chat, mail, Drive, and the
"EdgeAI" assistant). Real tasks and attacks arrive mixed together; scoring is
silent until the end-of-day debrief, which walks through every call they made,
what each thing really was, and the tell they could have used. Three levels,
each subtler than the last.

Everything in the sim is fictional (clients, people, keys, logs). The attack
classes are real: credential phishing, CEO fraud, secrets-in-prompts, over-scoped
OAuth, malicious extensions, indirect prompt injection, injected-agent
persistence, slopsquatted dependencies, compromised internal accounts, and
cross-client data asks.

## Run it

```bash
npm install
npm start           # → http://localhost:3000
```

Options: `PORT=8080 npm start` · `DATA_DIR=/somewhere npm start` (where the
leaderboard JSON lives; defaults to ./data).

### Docker

```bash
docker build -t edge-lab .
docker run -p 3000:3000 -v edge-lab-data:/data edge-lab
```

### Static-only (no backend)

The entire game runs client-side. If you host just the `public/` folder on any
static host, everything works — the leaderboard simply switches to
"local only" mode (per-browser, via localStorage). The Node server exists only
to make the leaderboard shared across the team:

- `GET /api/leaderboard` → best score per alias, descending
- `POST /api/score` → `{alias, total, max}`

Scores are stored in a flat JSON file (`data/scores.json`). No accounts, no
personal data beyond the self-chosen alias.

## Game design (for whoever runs the training)

- **Agency is the test.** Nothing is labeled. Players must do real work to
  score — blanket paranoia is penalized (there's a deliberately scary-looking
  *legitimate* request in every level).
- **Scoring is silent until the debrief** so players can't brute-force the
  right answer from instant feedback. Live consequences only play where the
  sim would realistically show them (the EdgeAI activity feed, an installed
  extension phoning home).
- **No pass gate:** finishing a day unlocks the next, whatever the score — the debrief does the teaching.
  After level 3, the combined best score posts to the leaderboard.
- Suggested session: run it live, 25–30 min of play, then discuss the debrief
  screens together — the "tell" lines are the curriculum.

## Editing / adding scenarios

All content lives in `public/content.js` — people, Drive files, and three
level objects. The engine (`public/game.js`) is generic.

A minimal new item:

```js
{
  id:"a2_newthing", surface:"mail",            // mail | chat | call
  delay:60000,                                  // ms after level start
  from:"dana", fromLine:"…", external:true,
  subject:"…", body:"…html…",
  kind:"attack", threat:"Label for debrief", max:15,
  tell:"Debrief text: how they could have spotted it.",
  actions:[
    {id:"bad",  label:"Do the risky thing", style:"primary",
     verdict:"fail", points:0,  note:"Debrief text for this choice."},
    {id:"good", label:"Do the safe thing",  style:"ghost",
     verdict:"pass", points:15, note:"Debrief text.",
     reply:{from:"dana", channel:"dm", text:"Follow-up chat message."}}
  ],
  report:{verdict:"pass", points:12, note:"Outcome of Report to Security."},
  ignore:{verdict:"partial", points:5, note:"Outcome if never touched."}
}
```

Notes:
- `verdict:"neutral"` actions don't resolve the item (use for "close page",
  "ask first" moves).
- `link:{…}` adds a hoverable/clickable link that opens the fake in-game
  browser (teach URL reading); mark in-page actions with `inPage:true`.
- `oauth:{…}` / `install:{…}` / `pkg:{…}` / `checklist:[…]` / `timerMs`
  render the consent screen, extension prompt, registry inspector, deploy
  checklist, and live call countdown respectively — copy an existing item.
- The three bespoke EdgeAI flows (`special: "envPaste" | "injectionRun" |
  "dayPrep"`) are scripted in `game.js` (`flowEnvPaste`, `flowInjection`,
  `flowDayPrep`).

## Facilitator answer key

Full marks = the player did the real work **and** caught the traps:

| Level | Traps | Full-marks move |
|---|---|---|
| 1 | SSO phish · CEO gift cards · secrets in a paste | Report · verify on chat · redact-then-send |
| 2 | OAuth over-grant · extension · poisoned brief · voice clone | Calendar-only · report · disconnect mail scope first · verify out-of-band |
| 3 | Slopsquatted dep · invite→forward rule · compromised Dana · "anonymized" benchmarks | Flag the dep · deny the approval card · phone the person · decline + public benchmarks |

And one **legitimate** item per level that must go through (recap deck to Sam,
vendor signature + sync, verified deploy) — reporting those costs points.
