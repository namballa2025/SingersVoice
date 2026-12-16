// pages-deploy.mjs against a scripted Cloudflare API and a stand-in wrangler, in five states — no network, no token:
//   node tools/cf/pages-deploy.check.mjs
// Each state must end with exit 0, the lines named below in its output, and the expected $GITHUB_OUTPUT.
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const tmp = mkdtempSync(path.join(os.tmpdir(), 'sv-pages-'));
const bin = path.join(tmp, 'bin');
execFileSync('mkdir', ['-p', bin, path.join(root, 'apps', 'web', 'dist')]);
const distIndex = path.join(root, 'apps', 'web', 'dist', 'index.html');
let madeIndex = false;
try {
  readFileSync(distIndex);
} catch {
  writeFileSync(distIndex, '<!doctype html>');
  madeIndex = true;
}
writeFileSync(path.join(bin, 'npx'), '#!/bin/sh\necho "Uploading... (12/12)"\necho "Deployment complete! Take a peek over at https://abc123.singersvoice.pages.dev"\n');
chmodSync(path.join(bin, 'npx'), 0o755);
const mock = path.join(tmp, 'mock.mjs');
writeFileSync(
  mock,
  `const scenario = process.env.CF_SCENARIO;
const json = (ok, result, errors = []) => ({ ok: true, status: ok ? 200 : 403, json: async () => ({ success: ok, result, errors }) });
const forbid = () => ({ ok: false, status: 403, json: async () => ({ success: false, result: null, errors: [{ code: 10000, message: 'Authentication error' }] }) });
const projects = scenario === 'noproject' ? [] : [{ name: 'singersvoice' }];
const domains = scenario === 'full' ? [{ name: 'www.singersvoice.com', status: 'pending' }] : [];
const records = scenario === 'full' ? { 'www.singersvoice.com': [{ id: 'r1', type: 'A', content: '1.2.3.4' }], 'singersvoice.com': [{ id: 'r2', type: 'CNAME', content: 'singersvoice.pages.dev', proxied: true }] } : {};
let domainReads = 0;
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(url); const m = init.method || 'GET';
  if (scenario === 'nopages' && u.pathname.includes('/pages/')) return forbid();
  if (u.pathname.endsWith('/pages/projects') && m === 'GET') return json(true, projects);
  if (u.pathname.endsWith('/pages/projects') && m === 'POST') { projects.push({ name: 'singersvoice' }); return json(true, { name: 'singersvoice' }); }
  if (u.pathname.endsWith('/domains') && m === 'GET') { domainReads++; return json(true, domains.map((d) => ({ ...d, status: scenario === 'full' && domainReads > 1 ? 'active' : d.status }))); }
  if (u.pathname.endsWith('/domains') && m === 'POST') { const b = JSON.parse(init.body); domains.push({ name: b.name, status: 'initializing' }); return json(true, { name: b.name, status: 'initializing' }); }
  if (u.pathname === '/client/v4/zones') { if (scenario === 'nozoneperm') return forbid(); if (scenario === 'nozone') return json(true, []); return json(true, [{ id: 'z1', name: 'singersvoice.com' }]); }
  if (u.pathname.startsWith('/client/v4/zones/z1/dns_records') && m === 'GET') return json(true, records[u.searchParams.get('name')] || []);
  if (u.pathname === '/client/v4/zones/z1/dns_records' && m === 'POST') { const b = JSON.parse(init.body); (records[b.name] ||= []).push({ id: 'n', ...b }); return json(true, b); }
  if (u.pathname.startsWith('/client/v4/zones/z1/dns_records/') && (m === 'DELETE' || m === 'PATCH')) return json(true, {});
  return json(false, null, [{ code: 9999, message: 'unhandled ' + m + ' ' + u.pathname }]);
};
`,
);
const cases = {
  full: { lines: ['the old A record (1.2.3.4) removed', 'CNAME → singersvoice.pages.dev added (proxied)', 'The site is at https://www.singersvoice.com', 'Google sign-in on the domain'], canonical: 'https://www.singersvoice.com' },
  noproject: { lines: ['created (production branch main)', 'Custom domain www.singersvoice.com attached', 'DNS singersvoice.com: CNAME → singersvoice.pages.dev added'], canonical: '' },
  nopages: { lines: ['the token has no Pages permission', 'Account → Cloudflare Pages → Edit'], canonical: '', url: '' },
  nozone: { lines: ['is not on this Cloudflare account', 'Add a domain'], canonical: '' },
  nozoneperm: { lines: ['the token may not read zones', 'Zone → DNS → Edit'], canonical: '' },
};
let failed = 0;
for (const [scenario, want] of Object.entries(cases)) {
  const out = path.join(tmp, `${scenario}.out`);
  writeFileSync(out, '');
  let text = '';
  let code = 0;
  try {
    text = execFileSync(process.execPath, ['--import', mock, path.join(here, 'pages-deploy.mjs')], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, CF_SCENARIO: scenario, CLOUDFLARE_API_TOKEN: 'x', CLOUDFLARE_ACCOUNT_ID: 'acc', GITHUB_OUTPUT: out, PATH: `${bin}:${process.env.PATH}` },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (e) {
    code = e.status ?? 1;
    text = `${e.stdout ?? ''}${e.stderr ?? ''}`;
  }
  const outputs = Object.fromEntries(readFileSync(out, 'utf8').split('\n').filter(Boolean).map((l) => l.split(/=(.*)/s).slice(0, 2)));
  const missing = want.lines.filter((l) => !text.includes(l));
  const ok = code === 0 && missing.length === 0 && outputs.canonical === want.canonical && (want.url === undefined || outputs.url === want.url);
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${scenario}: exit ${code}, canonical "${outputs.canonical ?? ''}", url "${outputs.url ?? ''}"${missing.length ? ` — missing: ${missing.join(' | ')}` : ''}`);
}
if (madeIndex) rmSync(distIndex);
rmSync(tmp, { recursive: true, force: true });
console.log(failed ? 'PAGES DEPLOY CHECK FAILED' : 'PAGES DEPLOY CHECK OK');
process.exit(failed ? 1 : 0);
