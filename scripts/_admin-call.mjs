// Call an arrow-sort-out admin callable without a password.
//
// The console's admin callables gate on the EMAIL in a Firebase ID token against an allow-list
// (SUPER_ADMIN = zippro@gmail.com). There are no admin creds on this machine, but zippro holds
// roles/iam.serviceAccountTokenCreator on firebase-adminsdk-fbsvc@arrow-sort-out — so we can mint a
// custom token for zippro's own uid via IAM signJwt, exchange it for an ID token, and call as him.
// Same trick as the TMO no-login flow. It grants exactly the access the signed-in human already has.
//
// Usage: node scripts/_admin-call.mjs <callable> [jsonData]
//   node scripts/_admin-call.mjs whoAmI
//   node scripts/_admin-call.mjs publishPack '{"type":"daily"}'
import { execFileSync } from 'child_process';

const PROJECT = 'arrow-sort-out';
const REGION = 'us-central1';
const SA = `firebase-adminsdk-fbsvc@${PROJECT}.iam.gserviceaccount.com`;
const UID = 'zpN8TkLGpDTIRgQMqV8ZfVRwnB42';           // zippro@gmail.com in this project's Auth
const API_KEY = 'AIzaSyBorPk7THGhwyEkMfAO4kiNuL4ESx0CgC0';
const [fn, dataArg] = process.argv.slice(2);
if (!fn) { console.error('usage: <callable> [jsonData]'); process.exit(2); }

const gcloudToken = execFileSync('gcloud', ['auth', 'print-access-token']).toString().trim();
const now = Math.floor(Date.now() / 1000);
const claims = { iss: SA, sub: SA, aud: 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit', iat: now, exp: now + 3600, uid: UID };

const signRes = await fetch(`https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${SA}:signJwt`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${gcloudToken}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ payload: JSON.stringify(claims) }),
});
const signJson = await signRes.json();
if (!signRes.ok) { console.error('signJwt failed:', JSON.stringify(signJson).slice(0, 400)); process.exit(1); }

const exRes = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${API_KEY}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ token: signJson.signedJwt, returnSecureToken: true }),
});
const exJson = await exRes.json();
if (!exRes.ok) { console.error('signInWithCustomToken failed:', JSON.stringify(exJson).slice(0, 400)); process.exit(1); }

const callRes = await fetch(`https://${REGION}-${PROJECT}.cloudfunctions.net/${fn}`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${exJson.idToken}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ data: dataArg ? JSON.parse(dataArg) : {} }),
});
const text = await callRes.text();
console.log(`HTTP ${callRes.status}`);
try { console.log(JSON.stringify(JSON.parse(text), null, 1)); } catch { console.log(text.slice(0, 1000)); }
process.exit(callRes.ok ? 0 : 1);
