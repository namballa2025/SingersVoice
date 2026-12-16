// Deploy the built web app (apps/web/dist) to Cloudflare Pages — the site at www.singersvoice.com — and set the site up
// as far as the token allows, every time, so nothing depends on a click in a dashboard (16 Dec):
//   0. the Pages project (created on the first run, production branch `main`),
//   1. `wrangler pages deploy` — the pages.dev address,
//   2. the custom domains attached to the project (www.singersvoice.com and singersvoice.com; `CF_PAGES_DOMAINS` to change),
//   3. the DNS records for them, when the domain's zone is on this Cloudflare account and the token may edit DNS
//      (a proxied CNAME to <project>.pages.dev for `www` and for the apex — Cloudflare flattens the apex one),
//   4. a summary (the job's step summary too): the addresses, each domain's state, and the one thing left to do by hand
//      when something is — the token's permissions, the domain's nameservers, the Google sign-in origin.
// Needs: CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID; CF_PAGES_PROJECT (default `singersvoice`). The token wants
// "Account → Cloudflare Pages → Edit" for 0–2 and "Zone → Zone → Read" + "Zone → DNS → Edit" for 3; without them the
// run says so and goes on with what it can. Exit 1 only when the deploy itself fails. Outputs ($GITHUB_OUTPUT): `url`
// (the pages.dev address), `canonical` (https://www.singersvoice.com once that domain is active, else empty).
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const dist = path.join(root, 'apps', 'web', 'dist');
const env = { ...process.env };
const project = (env.CF_PAGES_PROJECT ?? '').trim() || 'singersvoice';
const branch = (env.CF_PAGES_BRANCH ?? 'main').trim() || 'main';
const domains = (env.CF_PAGES_DOMAINS ?? 'www.singersvoice.com,singersvoice.com')
  .split(',')
  .map((d) => d.trim().toLowerCase())
  .filter((d) => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(d));
const account = env.CLOUDFLARE_ACCOUNT_ID;
const token = env.CLOUDFLARE_API_TOKEN;
const die = (m) => {
  console.error(m);
  process.exit(1);
};
if (!token || !account) die('CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID are needed (repo secrets)');
if (!/^[a-z0-9][a-z0-9-]{0,57}$/.test(project)) die(`CF_PAGES_PROJECT must be a Pages project name (lower-case letters, digits, dashes), got "${project}"`);
if (!existsSync(path.join(dist, 'index.html'))) die(`no build at ${dist} — run the build first`);

const todo = []; // what is left to do by hand, in order
const lines = []; // the summary
const say = (s) => {
  console.log(s);
  lines.push(s);
};

/** The Cloudflare API: { ok, status, result, errors }. Never throws. */
async function cf(method, p, body) {
  try {
    const res = await fetch(`https://api.cloudflare.com/client/v4${p}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const j = await res.json().catch(() => ({}));
    return { ok: res.ok && j?.success !== false, status: res.status, result: j?.result, errors: j?.errors ?? [] };
  } catch (e) {
    return { ok: false, status: 0, result: null, errors: [{ message: e?.message ?? String(e) }] };
  }
}
const errText = (r) => r.errors.map((e) => `${e.code ? `${e.code} ` : ''}${e.message}`).join('; ') || `HTTP ${r.status}`;
/** 403 / 10000: the token lacks a permission (never a reason to fail the deploy — a thing to do). */
const forbidden = (r) => r.status === 403 || r.status === 401 || r.errors.some((e) => e.code === 10000 || e.code === 9109 || /authentication|authorization|not authorized|permission/i.test(e.message ?? ''));

// ---- 0. the project
let projectOk = false;
{
  const list = await cf('GET', `/accounts/${account}/pages/projects`);
  if (!list.ok) {
    if (forbidden(list)) {
      todo.push('The CLOUDFLARE_API_TOKEN secret needs the permission **Account → Cloudflare Pages → Edit** (besides Workers Scripts → Edit): https://dash.cloudflare.com/profile/api-tokens → the token → Edit → add it → Save — then run this workflow again (Actions → Deploy web → Run workflow).');
      say(`Cloudflare Pages: cannot list the projects (${errText(list)}) — the token has no Pages permission; nothing deployed to Pages this run.`);
    } else die(`Cannot list the Pages projects: ${errText(list)}`);
  } else {
    const have = (list.result ?? []).some((p) => p?.name === project);
    if (!have) {
      const made = await cf('POST', `/accounts/${account}/pages/projects`, { name: project, production_branch: branch });
      if (!made.ok) die(`Cannot create the Pages project "${project}": ${errText(made)}`);
      say(`Pages project "${project}" created (production branch ${branch}).`);
    } else say(`Pages project "${project}" is there.`);
    projectOk = true;
  }
}

// ---- 1. the deploy
let url = '';
if (projectOk) {
  const out = execFileSync('npx', ['--yes', 'wrangler@4', 'pages', 'deploy', dist, '--project-name', project, '--branch', branch, '--commit-dirty=true'], { cwd: root, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
  process.stdout.write(out);
  url = (out.match(/https:\/\/[a-z0-9.-]+\.pages\.dev\b/i) ?? [''])[0] || `https://${project}.pages.dev`;
  say(`Deployed: ${url} — production: https://${project}.pages.dev`);
}

// ---- 2. the custom domains on the project
const domainState = new Map(); // domain → status ('active', 'pending', 'initializing', …)
if (projectOk && domains.length) {
  const have = await cf('GET', `/accounts/${account}/pages/projects/${project}/domains`);
  const known = new Map(((have.ok && have.result) || []).map((d) => [d.name, d]));
  for (const d of domains) {
    let rec = known.get(d);
    if (!rec) {
      const add = await cf('POST', `/accounts/${account}/pages/projects/${project}/domains`, { name: d });
      if (add.ok) {
        rec = add.result;
        say(`Custom domain ${d} attached to the project.`);
      } else say(`Custom domain ${d}: could not attach (${errText(add)}).`);
    }
    if (rec) domainState.set(d, String(rec.status ?? 'unknown'));
  }
}

// ---- 3. the DNS, when the zone is here and the token may touch it
if (projectOk && domains.length) {
  const apex = domains.map((d) => d.split('.').slice(-2).join('.')).find(Boolean);
  const zones = await cf('GET', `/zones?name=${encodeURIComponent(apex)}`);
  if (!zones.ok) {
    if (forbidden(zones)) say(`DNS: the token may not read zones (${errText(zones)}) — the records are not checked here.`);
    else say(`DNS: cannot look the zone up (${errText(zones)}).`);
    if (!domains.every((d) => domainState.get(d) === 'active')) todo.push(`If **${apex}** is on this Cloudflare account, add **Zone → Zone → Read** and **Zone → DNS → Edit** for it to the same token (then the records are written here) — or add the records yourself: a CNAME **www** → \`${project}.pages.dev\` and a CNAME **@** (the bare domain) → \`${project}.pages.dev\`, proxied.`);
  } else if (!(zones.result ?? []).length) {
    say(`DNS: ${apex} is not on this Cloudflare account.`);
    if (!domains.every((d) => domainState.get(d) === 'active')) todo.push(`**${apex} is not on Cloudflare yet.** Cloudflare dashboard → **Add a domain** → \`${apex}\` → Free plan → it shows two nameservers: set them at the registrar where you bought the domain (replacing the registrar's own). Once the domain is active on Cloudflare (minutes to a day), run this workflow again: the records and the certificate are made here. Until then the app is at ${url}.`);
  } else {
    const zone = zones.result[0];
    const target = `${project}.pages.dev`;
    for (const d of domains) {
      const recs = await cf('GET', `/zones/${zone.id}/dns_records?name=${encodeURIComponent(d)}`);
      if (!recs.ok) {
        if (forbidden(recs)) {
          say(`DNS ${d}: the token may not read the records (${errText(recs)}).`);
          todo.push(`Add **Zone → DNS → Edit** for ${apex} to the token (dash.cloudflare.com/profile/api-tokens) and run the workflow again — or add the record yourself: CNAME **${d === apex ? '@' : d.slice(0, -apex.length - 1)}** → \`${target}\`, proxied.`);
        } else say(`DNS ${d}: cannot read the records (${errText(recs)}).`);
        continue;
      }
      const cname = (recs.result ?? []).find((r) => r.type === 'CNAME');
      const other = (recs.result ?? []).filter((r) => r.type !== 'CNAME' && (r.type === 'A' || r.type === 'AAAA'));
      if (cname && cname.content === target) say(`DNS ${d}: CNAME → ${target} is there${cname.proxied ? ' (proxied)' : ''}.`);
      else {
        for (const o of other) {
          const del = await cf('DELETE', `/zones/${zone.id}/dns_records/${o.id}`);
          say(del.ok ? `DNS ${d}: the old ${o.type} record (${o.content}) removed.` : `DNS ${d}: could not remove the old ${o.type} record (${errText(del)}).`);
        }
        const body = { type: 'CNAME', name: d, content: target, proxied: true, ttl: 1, comment: 'SingersVoice — Cloudflare Pages' };
        const w = cname ? await cf('PATCH', `/zones/${zone.id}/dns_records/${cname.id}`, body) : await cf('POST', `/zones/${zone.id}/dns_records`, body);
        if (w.ok) say(`DNS ${d}: CNAME → ${target} ${cname ? 'updated' : 'added'} (proxied).`);
        else {
          say(`DNS ${d}: could not write the record (${errText(w)}).`);
          if (forbidden(w)) todo.push(`Add **Zone → DNS → Edit** for ${apex} to the token and run the workflow again — or add the record yourself: CNAME **${d === apex ? '@' : d.slice(0, -apex.length - 1)}** → \`${target}\`, proxied.`);
        }
      }
    }
    // The domains' state once more: a fresh record is picked up within a minute or two.
    const again = await cf('GET', `/accounts/${account}/pages/projects/${project}/domains`);
    for (const r of (again.ok && again.result) || []) if (domainState.has(r.name)) domainState.set(r.name, String(r.status ?? 'unknown'));
  }
}

// ---- 4. the summary
for (const [d, st] of domainState) say(`${d}: ${st}${st === 'active' ? ' — https://' + d : st === 'pending' || st === 'initializing' ? ' — Cloudflare is checking the record and issuing the certificate; minutes usually' : ''}`);
const canonical = domainState.get(domains[0]) === 'active' ? `https://${domains[0]}` : '';
if (canonical) {
  say(`The site is at ${canonical}.`);
  todo.push(`Google sign-in on the domain (once): https://console.cloud.google.com → APIs & Services → Credentials → the *SingersVoice Web* OAuth client → **Authorized JavaScript origins → Add URI** \`${canonical}\`${domains[1] ? ` and \`https://${domains[1]}\`` : ''} → Save. (docs/HOSTING.md step 4; Stripe's return address: step 5.)`);
}
if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `url=${url}\ncanonical=${canonical}\n`);
if (env.GITHUB_STEP_SUMMARY) {
  const md = [`## Cloudflare Pages — ${project}`, '', ...lines.map((l) => `- ${l}`), ''];
  if (todo.length) md.push('### Left to do by hand', '', ...todo.map((t, i) => `${i + 1}. ${t}`), '');
  else if (canonical) md.push(`Nothing left to do: **${canonical}** serves the app.`, '');
  appendFileSync(env.GITHUB_STEP_SUMMARY, md.join('\n'));
}
if (todo.length) console.log(`\nLeft to do by hand:\n${todo.map((t, i) => `${i + 1}. ${t.replace(/\*\*/g, '')}`).join('\n')}`);
