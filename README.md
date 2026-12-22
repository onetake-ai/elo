# Classement

A public ELO leaderboard for board games, in French and English, with an admin area to manage players, games and matches.

## How it works

- `site/` is a static web app (PWA) served by GitHub Pages: plain HTML, CSS and JavaScript, with no server and no build step. It computes the ratings from the match history, can be installed on a phone, and shows the last known scores offline.
- `edge/script.js` is the Bunny Edge Script. It is the only part that talks to the database, and it checks the admin login.
- Bunny Database stores players, games, matches and scores. Tables and the three starter games (UNO, Mah-jong, Carcassonne) are created on the first visit.

`dev/` and `tests/` are development helpers. They use Node.js but are never deployed.

No address, token or password is stored in this repository.

## Setup

Do these steps in order, before the first deployment.

1. **GitHub Pages.** In Settings > Pages, set the source to "GitHub Actions". Check that your custom domain is still filled in; it now lives only in this setting.
2. **GitHub secrets.** In Settings > Secrets and variables > Actions, add these repository secrets:

   | Secret | Value |
   |---|---|
   | `API_URL` | Public address of the Edge Script, starting with `https://` |
   | `SCRIPT_ID` | ID of the Edge Script |
   | `DEPLOY_KEY` | Deploy key, from the script's Deployments > Settings page in Bunny |

3. **Bunny secrets.** In the Edge Script's Env Configuration > Environment Secrets, check or add:

   | Secret | Value |
   |---|---|
   | `BUNNY_DATABASE_URL` | Added by Bunny when the database is linked |
   | `BUNNY_DATABASE_AUTH_TOKEN` | Added by Bunny when the database is linked; it needs write access |
   | `ADMIN_USERNAME` | The shared admin username |
   | `ADMIN_PASSWORD` | The shared admin password; choose a long one |

4. **Deploy.** Merge to `main`, or run the "Test and deploy" workflow by hand from the Actions tab. Never re-run an old "pages build and deployment" run: it would replace the site with this README.

Changing the admin password or the database token signs every admin out.

## ELO rules

- Each game has its own rating, and everyone starts at 1000.
- A match counts as a duel between every pair of players. The total is divided by the number of opponents, so big tables do not swing ratings more than small ones.
- The K-factor is 32: it sets how fast ratings move.
- The points gap adjusts each duel between 0.5 and 1.5 times its normal value, compared with the average gap seen so far in that game. A sole winner always gains points.
- Ratings are never stored. Correcting or deleting an old match recalculates everything after it.

These rules live in `site/elo.js`.

## Local preview

With Node.js 24, and nothing to install:

```bash
node dev/server.js
```

Open port 8080 on your machine and sign in with `admin` / `admin`. The data is kept in memory and disappears when the server stops.

```bash
node --test tests/*.test.js
```
