# Gas CNN Simulator

A working demo of optical multi-gas emission sensing — the idea that a multi-band infrared
camera plus a convolutional neural network can tell you *which* gases a furnace stack is
emitting and *how much*, without putting a probe in the flue.

It's a full stack: a radiative-transfer physics simulator standing in for a real gas chamber,
a PyTorch model trained on what that simulator produces, a FastAPI backend, and a React
console that a control-room operator could actually use.

The important thing to know up front: **the dashboard isn't mock data.** Live readings come
from the model running real inference on simulated frames. The numbers in Model Studio are
read straight out of the training report. The advisories come from an inspectable rules
engine, not from a language model making things up. The gas *scenes* are simulated — the
plant is not real — but everything downstream of them is doing genuine work.

---

## Running it locally

You'll need **Python 3.11+** and **Node 20+**. Three processes, and the first one takes a
while.

Install the Python side:

```bash
pip install fastapi "uvicorn[standard]" pyjwt bcrypt python-multipart pydantic-settings torch numpy scipy
```

### 1. Train the model

This writes everything into `artifacts/`. The full run takes roughly **50 minutes** on six
CPU cores:

```bash
python ml/run_training.py
```

In a hurry? `python ml/run_training.py --fast` finishes in about a minute. The artefacts are
valid and the app runs fine on them — the model is just weak, so don't read anything into the
accuracy numbers.

Either way, follow it with the out-of-distribution refit (~40 seconds):

```bash
python ml/refit_ood.py
```

Don't skip this one. The OOD detector decides whether a live frame looks like anything the
model was calibrated on. Training fits it on a narrower distribution than the model ends up
seeing, so without the refit it flags *every* frame as suspicious and the console fills with
warnings that mean nothing.

If you want to check the physics core is sane before committing to a long training run,
`python ml/verify_physics.py` runs 32 assertions in a couple of seconds.

### 2. Start the API

```bash
python -m uvicorn server.main:app --host 127.0.0.1 --port 8000
```

First boot seeds the database — users, three sites, four edge devices, alarm rules and some
history. On macOS or Linux, set `SPECTRA_DATA_DIR` to somewhere sensible first; the default
is a Windows path, and you'll otherwise end up with an oddly-named folder in your working
directory.

### 3. Start the web console

```bash
npm install --prefix web && npm run dev --prefix web
```

Then open **http://localhost:5173**. Vite proxies `/api` to port 8000, so both need to be up.

One local quirk worth knowing about: `web/` is a Windows junction pointing at
`C:\devstore\spectra-web`, which keeps 150 MB of `node_modules` out of a OneDrive-synced
folder. Git follows it transparently, so the frontend source is all here in the repo — a
fresh clone just gets a normal directory and no junction is involved.

---

## Signing in

Four demo accounts, one per permission tier. They're listed on the sign-in screen too, and
the engineer account comes pre-filled, so you can click straight through.

| Email | Password | Role |
|---|---|---|
| `admin@example.com` | `Demo!Admin2026` | admin |
| `engineer@example.com` | `Demo!Engineer2026` | engineer |
| `operator@example.com` | `Demo!Operator2026` | operator |
| `viewer@example.com` | `Demo!Viewer2026` | viewer |

Roles are ordered — `viewer < operator < engineer < admin` — and enforced on the server, not
just in the UI. The sidebar hides the audit log from anyone below admin, but that's only
presentation; call the endpoint directly as an engineer and the API turns you down on its
own.

Worth trying: sign in as **viewer** and try to edit an alarm threshold, then do the same as
**operator**. Acknowledging alerts, editing thresholds and recording advisories all need
operator or above.

> The auth is real — bcrypt at cost 12, short-lived access tokens, httpOnly refresh cookies,
> rate limiting with lockout. The one deliberate hole is `/api/auth/demo-accounts`, which
> serves these credentials in plaintext so the console can be explored freely. It would be
> the first thing removed before any real deployment.

---

## What's in it

### Public pages

- **Landing** — what the system does, and why the sensors a plant already has don't cover it.
- **The science** — why a camera can measure a gas at all, and where that breaks down. This
  is where the honest part lives: at zero thermal contrast a gas is invisible at any
  concentration, and O₂ can't be sensed optically at all, so it's excluded on physical
  grounds rather than quietly faked.
- **Roadmap** — the seven-phase research and build plan, each phase ending in something
  checkable.

### The console

Behind the login, grouped the way the sidebar groups them:

**Monitor**
- **Overview** — the landing pad. Live concentrations, what's over threshold, current
  operating state, recent alert history.
- **Live view** — streaming inference over a WebSocket at 8 Hz, with a per-gas spatial
  overlay showing *where* in the frame the gas is, not just how much.
- **Historical trends** — time-series analysis across the stored telemetry.
- **Alerts & thresholds** — alarm rules per gas and severity level, plus event history.
  Editing a threshold writes to the audit log.

**Assess**
- **Diagnostics** — model confidence and calibration health. This is where the system admits
  uncertainty: per-species predictive variance, thermal contrast estimated vs actual, the OOD
  guard, and cross-checks against conventional fused sensors.
- **AI advisory** — emission-reduction recommendations from ten named, deterministic rules,
  with citations retrieved by BM25. The interesting rules separate causes that look identical
  from the outside: high CO with *low* excess O₂ is an air-quantity problem, high CO with
  *high* excess O₂ is a mixing problem, and the fix for the first makes the second worse. If
  thermal contrast is near zero or the OOD detector fires, advisories are suppressed entirely
  rather than guessed at.
- **Compliance** — a reporting summary that is careful to tell you it is *not* a certified
  compliance report, and spells out exactly what would have to change for it to become one.

**Research**
- **Calibration lab** — the gas chamber as an interactive rig. Set a mixture, a path length
  and a thermal contrast, and see what the instrument would actually measure. Try asking it
  for O₂; it refuses, and tells you why.
- **Model studio** — the full training and evaluation report: the A→D stage ablation, the
  split-by-condition vs split-by-frame comparison, and the lab-to-field domain gap. That last
  one is the most useful negative result in the project — a chamber-trained model scores 0.93
  F1 in the chamber and collapses to 0.26 on a real plume, and adding representative scenes
  recovers most of it.
- **Dataset** — the calibration sweep that produced the training data.
- **Knowledge base** — the curated source material the advisory layer retrieves from.

**Fleet**
- **Devices** — three sites, four edge devices, firmware and calibration status.
- **Audit log** — append-only trail of threshold edits, exports, acknowledgements and report
  generation. **Admin only.**

### The scenario switcher

It sits at the top of the console and it's the fastest way to see the system actually behave.
Nine operating states drive the simulator, and everything reacts live: nominal operation,
air-starved combustion, fouled burner, high-temperature NOx, SCR ammonia slip, high-sulfur
fuel batch, upstream methane leak, over-aeration, and — save this one for last —
**near-zero thermal contrast**, where the physics erases the gas and the console tells you it
can't see, instead of reporting a false all-clear.

---

## Layout

```
spectra/     Physics + ML library, shared by the training pipeline and the API
ml/          Entry points: run_training.py, refit_ood.py, verify_physics.py
server/      FastAPI service — auth, telemetry, advisory, live WebSocket
web/         React + TypeScript console (junction to C:\devstore\spectra-web)
artifacts/   Generated: weights, training report, physics + dataset summaries
skills/      Design reference material used while building the UI
```

---

## Scope, honestly

This is a monitoring and advisory layer, not a certified continuous emission monitoring
system. Real regulatory limits are mass concentrations corrected to a reference O₂ level and
averaged over defined periods; the thresholds here are operator-configured instantaneous
alarm levels. There is no control path anywhere in the codebase — the system recommends, a
human decides.

And the telemetry comes from a physics simulator, not a live plant. That's the whole point of
a demo, but it's worth saying plainly.
