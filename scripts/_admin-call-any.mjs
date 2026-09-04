// Call an admin callable on ANY of the three arrow-family games, without a password.
// Same mechanism as _admin-call.mjs (mint a custom token for the signed-in human's own uid via IAM
// signJwt, exchange it for an ID token, call the callable) — generalised because the daily rebuild
// now has to reach Take Me Out and Worm Maze too.
//
// Usage: node scripts/_admin-call-any.mjs <arrow|takemeout|wormmaze> <callable> [jsonData]
import { execFileSync } from 'child_process';

export const GAMES = {
  arrow:     { project: 'arrow-sort-out',    uid: 'zpN8TkLGpDTIRgQMqV8ZfVRwnB42', apiKey: 'AIzaSyBorPk7THGhwyEkMfAO4kiNuL4ESx0CgC0', bucket: 'arrow-sort-out.firebasestorage.app' },
  takemeout: { project: 'take-me-out-62e81', uid: '9oXbx7i3jAVHVwSpJIxQkihQJ3n2', apiKey: 'AIzaSyDMZwW26EyftRYQYod9x9qugn04XPQfJqo', bucket: 'take-me-out-62e81.firebasestorage.app' },
  wormmaze:  { project: 'worm-maze',         uid: 'PkTJrAV5igf0Uh9BDLA3HwBJjVs1', apiKey: 'AIzaSyC4pRPKrLqNoEOTs5fcv5BCvMAiU6q3ZDs', bucket: 'worm-maze.firebasestorage.app' },
};
const REGION = 'us-central1';

export async function idTokenFor(gameKey) {
  const g = GAMES[gameKey];
  if (!g) throw new Error('unknown game ' + gameKey);
  const sa = `firebase-adminsdk-fbsvc@${g.project}.iam.gserviceaccount.com`;
  const gtok = execFileSync('gcloud', ['auth', 'print-access-token']).toString().trim();
  const now = Math.floor(Date.now() / 1000);
  const claims = { iss: sa, sub: sa, aud: 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit', iat: now, exp: now + 3600, uid: g.uid };
  const s = await fetch(`https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${sa}:signJwt`, {
    method: 'POST', headers: { Authorization: `Bearer ${gtok}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ payload: JSON.stringify(claims) }),
  });
  const sj = await s.json();
  if (!s.ok) throw new Error(`signJwt ${gameKey}: ${JSON.stringify(sj).slice(0, 300)}`);
  const e = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${g.apiKey}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: sj.signedJwt, returnSecureToken: true }),
  });
  const ej = await e.json();
  if (!e.ok) throw new Error(`signIn ${gameKey}: ${JSON.stringify(ej).slice(0, 300)}`);
  return ej.idToken;
}

export async function call(gameKey, fn, data = {}) {
  const g = GAMES[gameKey];
  const token = await idTokenFor(gameKey);
  const r = await fetch(`https://${REGION}-${g.project}.cloudfunctions.net/${fn}`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ data }),
  });
  const text = await r.text();
  let parsed = null; try { parsed = JSON.parse(text); } catch {}
  return { ok: r.ok, status: r.status, body: parsed ?? text };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [game, fn, dataArg] = process.argv.slice(2);
  if (!game || !fn) { console.error('usage: <arrow|takemeout|wormmaze> <callable> [jsonData]'); process.exit(2); }
  const res = await call(game, fn, dataArg ? JSON.parse(dataArg) : {});
  console.log(`HTTP ${res.status}`);
  console.log(typeof res.body === 'string' ? res.body.slice(0, 1000) : JSON.stringify(res.body, null, 1));
  process.exit(res.ok ? 0 : 1);
}
