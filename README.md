# SpectraNet: multi-gas optical sensing demo

SpectraNet is a simulator-to-console demonstration of camera-based emission sensing. A radiative-transfer simulator renders 8-band infrared frames of a gas cell and of a turbulent stack plume for eight gases (CO, CO2, NO, NO2, SO2, CH4, NH3, H2S). A 493,441-parameter PyTorch network with a physics-decoded unmixing stage predicts which gases are present, their concentrations and an uncertainty for each. A FastAPI service runs the model on a simulated plume and streams the results to a React operator console. The repository is named Gas-CNN, and its README used the working title "Gas CNN Simulator"; SpectraNet is both the project name and the name of the network.

All data are simulated. The absorption coefficients are hand-set effective values, not spectroscopic data, so nothing here says how the model would do on a real camera.

![Live view of the console in the nominal scenario](docs/images/live-view.png)

## What it does

- Simulates a calibration chamber (four background coupons, path lengths from 0.25 m to 2 m, thermal contrasts from -18 K to +65 K) and a buoyant stack plume, both through the same Beer-Lambert and Planck model and an uncooled-camera noise model.
- Builds a condition-wise split dataset (16,000 chamber frames from 8,000 conditions plus 4,200 plume frames in the full run) and trains five stages, from a single-band detector to the plume-adapted model the service uses.
- Writes a training report with per-stage, per-gas, plume-transfer, blind-mixture and thermal-contrast results.
- Serves live inference over REST and a WebSocket at 8 Hz, with a per-gas spatial map, an out-of-distribution score and the true plume-core concentration for comparison.
- Runs eleven deterministic advisory rules on the live readings, with citations retrieved by BM25 from a small knowledge base. An optional step rewords the advisory text through a hosted language model when `ANTHROPIC_API_KEY` is set; without it the service uses fixed templates. Nothing in the code issues control commands.

## Results of the saved run

From `artifacts/model_report.json` of the full run (14 August 2026). Mean F1 is averaged over the eight gases; relative error is the mean absolute error divided by the true value, where the gas is present.

| Test | Frames | Mean F1 | Relative error |
|:--|--:|--:|--:|
| Held-out chamber conditions, single band (stage A) | 5,344 | 0.262 | n/a |
| Held-out chamber conditions, final model (stage E) | 5,344 | 0.932 | 69 % |
| Held-out plume frames, chamber-only model (stage D) | 858 | 0.258 | 95 % |
| Held-out plume frames, final model (stage E) | 858 | 0.762 | 46 % |
| Blind mixtures outside the recipe book | 220 | 0.475 | 82 % |

Identification is good in the chamber; concentration estimates are rough. The report in `docs/` discusses the numbers in detail.

## How it is built

Python 3.11 with NumPy and PyTorch for the physics and the model; FastAPI, SQLite, PyJWT and bcrypt for the service; React 19, TypeScript, Vite and Tailwind CSS for the console.

```
spectra/   physics (spectral.py), scenes and camera (scene.py), sweep and dataset
           (dataset.py), network and loss (model.py), training and metrics (train.py)
ml/        run_training.py (full pipeline), refit_ood.py (detector refit),
           verify_physics.py (32 physics checks)
server/    FastAPI app, auth, live inference, advisory rules, knowledge base, seed data
web/       React console
artifacts/ written by ml/run_training.py, not tracked in git
```

## Setup and running

Requirements: Python 3.11 or newer and Node 20 or newer.

```bash
pip install -r requirements.txt
```

On a machine without a GPU, adding `--extra-index-url https://download.pytorch.org/whl/cpu` installs the much smaller CPU build of PyTorch.

1. Check the physics (a few seconds):

   ```bash
   python ml/verify_physics.py
   ```

2. Train and write `artifacts/` (the weights `spectranet.pt` and `model_report.json`, `physics.json`, `dataset.json`). The full run took about 48 minutes on six CPU threads. `--fast` finishes in about a minute but gives a weak model.

   ```bash
   python ml/run_training.py          # or: python ml/run_training.py --fast
   python ml/refit_ood.py
   ```

   Run the refit after every training run. The training script fits the out-of-distribution detector on chamber frames only, and without the refit it flags every live plume frame.

3. Start the API. The SQLite database is created and seeded on first start. The default data directory in `server/config.py` is a Windows path, so set `SPECTRA_DATA_DIR` on Linux or macOS.

   ```bash
   export SPECTRA_DATA_DIR=$HOME/.spectra-data
   python -m uvicorn server.main:app --host 127.0.0.1 --port 8000
   ```

4. Start the console and open http://localhost:5173. Vite forwards `/api` to port 8000.

   ```bash
   npm install --prefix web && npm run dev --prefix web
   ```

I ran all four steps on Linux with Python 3.11, PyTorch 2.15 (CPU) and Node 22: the physics checks passed (32 of 32), the `--fast` run and the refit completed, `npm run build` passed, and the API served the saved weights to the built console. On 11 December 2026 I repeated the physics checks (32 of 32 passed) and ran the API on a fresh database with the saved weights and the console in development mode, signed in as the engineer account.

## Signing in

The seed creates four demonstration accounts, one per role. The sign-in page lists them and fills in the engineer account.

| Email | Password | Role |
|:--|:--|:--|
| `admin@example.com` | `Demo!Admin2026` | admin |
| `engineer@example.com` | `Demo!Engineer2026` | engineer |
| `operator@example.com` | `Demo!Operator2026` | operator |
| `viewer@example.com` | `Demo!Viewer2026` | viewer |

Roles are ordered viewer < operator < engineer < admin and are checked by the server on every route; the audit log is admin-only. Passwords are hashed with bcrypt, access tokens last 30 minutes, refresh tokens sit in an httpOnly cookie, and six failed sign-ins for one email from one address block further attempts for five minutes. The route `/api/auth/demo-accounts` returns these passwords in plain text for the demo and must be removed before any real deployment.

## The console

Public pages: a landing page, a page on the physics of the method and limits such as zero thermal contrast and the absence of O2 in the infrared, and the phased roadmap.

Behind the sign-in: overview, live view, historical trends, alerts and thresholds, diagnostics, advisory, compliance summary, calibration lab, model studio (the training report), dataset, knowledge base, devices and audit log. A scenario switcher drives the live simulation through nine operating states: nominal, air-starved combustion, fouled burner, high-temperature NOx, SCR ammonia slip, high-sulfur fuel, upstream methane leak, over-aeration and near-zero thermal contrast.

The live view, calibration lab, diagnostics and advisory use the trained model on simulated frames. The historical trends, alerts and compliance pages use 90 days of readings that the seed script generates from formulas, with three scripted incidents; the network did not produce them. The deployments, readings, sites and people in the seed data are all invented.

![Calibration lab: the model against the known truth, and the eight optical-depth channels it receives](docs/images/calibration-lab.png)

<img src="docs/images/console-overview.png" alt="Operations overview: four of eight species detected, 20 open alerts, three of four devices online, live concentrations per gas and the recent alert history" width="49%"> <img src="docs/images/historical-trends.png" alt="Historical trends: seven days of toxic and regulated species, carbon dioxide and excess oxygen for one device" width="49%">

*Left: the operations overview. Right: seven days of historical readings for one device; these series come from the seed formulas, not from the network.*

<img src="docs/images/sites-and-devices.png" alt="Sites and edge devices: two fictional sites, North Cracker Plant and Central Steel Works, with their camera, compute and firmware details" width="49%"> <img src="docs/images/model-studio.png" alt="Model studio: the training and evaluation report of the saved run, with 493 thousand parameters, 20,200 calibration frames, held-out F1 of 93.2 percent and blind-test F1 of 47.5 percent" width="49%">

*Left: the fictional sites and their devices. Right: the model studio, which shows the training report of the saved run.*

I took these four on 11 December 2026 from the console running on a fresh database seeded with the fictional data, with the weights of the August 2026 run.

## Limitations

- Simulated data only, with hand-set absorption coefficients. Accuracy on a real sensor is untested.
- Concentration estimates are rough: 69 % mean relative error on held-out chamber conditions, and H2S is weak in every test.
- Each training stage was run once with one seed.
- The compliance page is a summary, not a certified report, and the alarm thresholds are operator settings, not regulatory limits.

## Report

[`docs/SpectraNet - Project Report.pdf`](docs/SpectraNet%20-%20Project%20Report.pdf) (also as `.docx`) describes the physics, the dataset, the model, every result and how I checked them.

## License

This project is released under the MIT License. See [LICENSE](LICENSE).

## Author

Reza Barzegar, B.Sc. student in Mechanical Engineering, Sharif University of Technology. reza.barzegar205@sharif.edu, [github.com/iamrezabarzegar](https://github.com/iamrezabarzegar)
