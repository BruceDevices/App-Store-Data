// Checks the GitHub repositories referenced by repositories/**/metadata.json for
// problems: deleted / moved / archived / disabled repos, commits that no longer
// exist, and long-inactive repos.
//
// Env:
//   GITHUB_TOKEN        API token (read access is enough for dry runs)
//   GITHUB_REPOSITORY   owner/repo of this store (for the tracking issue)
//   DRY_RUN             "true" = report only, never create/update/close issues
//   STALE_DAYS          flag repos with no push for this many days (0 = off, default 0)
//   CREATE_PRS          "true" = open one PR per metadata file for removed/moved repos
//                       (with DRY_RUN=true it only prints what it would open)
//   MAX_PRS             cap on PRs opened per run (default 10)
//   GITHUB_STEP_SUMMARY set by Actions; report is appended when present

import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';

const token = process.env.GITHUB_TOKEN;
const storeRepo = process.env.GITHUB_REPOSITORY;
const dryRun = process.env.DRY_RUN === 'true';
const staleDays = Number.parseInt(process.env.STALE_DAYS ?? '0', 10) || 0;
const createPrs = process.env.CREATE_PRS === 'true';
const maxPrs = Number.parseInt(process.env.MAX_PRS ?? '10', 10) || 10;
const ISSUE_TITLE = 'Upstream repositories report';
const CONCURRENCY = 5;

async function api(url, options = {}) {
  const response = await fetch(`https://api.github.com${url}`, {
    ...options,
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'App-Store-Data-Upstream-Check/1.0',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
  });
  return response;
}

function findMetadataFiles(dir) {
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...findMetadataFiles(full));
    else if (entry.name === 'metadata.json') found.push(full);
  }
  return found;
}

async function pool(items, worker) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        results[i] = await worker(items[i]);
      }
    }),
  );
  return results;
}

// Returns { status: 'ok' | 'missing' | 'error', data?, detail? }
async function getJson(url) {
  try {
    const response = await api(url);
    if (response.ok) return { status: 'ok', data: await response.json() };
    if (response.status === 404 || response.status === 422) return { status: 'missing' };
    return { status: 'error', detail: `HTTP ${response.status}` };
  } catch (error) {
    return { status: 'error', detail: error.message };
  }
}

async function main() {
  if (!fs.existsSync('repositories')) throw new Error('Run from the repository root (no repositories/ dir)');

  // Gather metadata
  const entries = [];
  const unreadable = [];
  for (const file of findMetadataFiles('repositories')) {
    const rel = file.split(path.sep).join('/');
    try {
      const m = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (m.owner && m.repo) entries.push({ file: rel, owner: m.owner, repo: m.repo, commit: m.commit, name: m.name, category: m.category, version: m.version });
      else unreadable.push(`${rel}: missing owner/repo`);
    } catch (error) {
      unreadable.push(`${rel}: ${error.message}`);
    }
  }

  // One lookup per unique repository
  const repoKeys = [...new Set(entries.map(e => `${e.owner}/${e.repo}`))];
  console.log(`Checking ${repoKeys.length} repositories from ${entries.length} metadata files${dryRun ? ' (dry run)' : ''}`);

  const repoInfo = new Map();
  await pool(repoKeys, async key => {
    let info = await getJson(`/repos/${key}`);
    if (info.status === 'missing') {
      // Re-check once so a transient 404 never leads to a removal PR.
      await new Promise(resolve => setTimeout(resolve, 2000));
      info = await getJson(`/repos/${key}`);
    }
    repoInfo.set(key, info);
  });

  // One lookup per unique commit (only for repos that still resolve)
  const commitKeys = [
    ...new Set(
      entries
        .filter(e => e.commit && repoInfo.get(`${e.owner}/${e.repo}`)?.status === 'ok')
        .map(e => `${e.owner}/${e.repo}@${e.commit}`),
    ),
  ];
  const commitInfo = new Map();
  await pool(commitKeys, async key => {
    const [repo, sha] = key.split('@');
    commitInfo.set(key, await getJson(`/repos/${repo}/commits/${encodeURIComponent(sha)}`));
  });

  // Build findings
  const findings = []; // { severity, kind, repo, detail, files[] }
  const errors = [];
  const cutoff = staleDays > 0 ? Date.now() - staleDays * 86400000 : null;

  const filesFor = key => entries.filter(e => `${e.owner}/${e.repo}` === key);

  for (const key of repoKeys) {
    const info = repoInfo.get(key);
    const files = filesFor(key);
    if (info.status === 'missing') {
      findings.push({ severity: 'high', kind: 'Removed', repo: key, detail: '404: deleted, private, or renamed without redirect', files });
    } else if (info.status === 'error') {
      errors.push(`${key}: ${info.detail}`);
    } else {
      const d = info.data;
      if (d.full_name.toLowerCase() !== key.toLowerCase()) {
        findings.push({ severity: 'medium', kind: 'Moved', repo: key, detail: `now ${d.full_name}; update owner/repo in metadata`, files });
      }
      if (d.archived) findings.push({ severity: 'medium', kind: 'Archived', repo: key, detail: 'repository is archived (read-only)', files });
      if (d.disabled) findings.push({ severity: 'high', kind: 'Disabled', repo: key, detail: 'repository is disabled', files });
      if (cutoff && d.pushed_at && Date.parse(d.pushed_at) < cutoff && !d.archived) {
        findings.push({ severity: 'low', kind: 'Inactive', repo: key, detail: `last push ${d.pushed_at.slice(0, 10)} (over ${staleDays} days ago)`, files });
      }
    }
  }

  for (const key of commitKeys) {
    const info = commitInfo.get(key);
    const [repo, sha] = key.split('@');
    const files = entries.filter(e => `${e.owner}/${e.repo}` === repo && e.commit === sha);
    if (info.status === 'missing') {
      findings.push({ severity: 'high', kind: 'Commit missing', repo, detail: `commit ${sha.slice(0, 10)} not found (history rewritten or removed)`, files });
    } else if (info.status === 'error') {
      errors.push(`${key}: ${info.detail}`);
    }
  }

  const order = { high: 0, medium: 1, low: 2 };
  findings.sort((a, b) => order[a.severity] - order[b.severity] || a.repo.localeCompare(b.repo));

  const report = buildReport(findings, errors, unreadable, repoKeys.length, entries.length);
  console.log('\n' + report);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, report + '\n');

  if (dryRun) {
    console.log('Dry run: no issue created, updated or closed.');
  } else if (errors.length === 0) {
    // Only touch the tracking issue when every lookup succeeded, so a flaky API
    // run can't close an issue that still has problems.
    await syncIssue(findings, report);
  } else {
    console.log('Skipping issue update because some lookups failed.');
  }

  if (createPrs) {
    await openPullRequests(entries, repoInfo);
  }

  if (errors.length) {
    console.error(`${errors.length} lookup(s) failed`);
    process.exitCode = 1;
  }
}

function appCell(e) {
  const info = [e.category, e.version && `v${e.version}`].filter(Boolean).join(', ');
  const name = e.name ? `**${String(e.name).replace(/[|\r\n]/g, ' ')}**${info ? ` (${info})` : ''} ` : '';
  const base = `https://github.com/${storeRepo || 'BruceDevices/App-Store-Data'}/blob/main`;
  return `${name}[\`${e.file.replace(/^repositories\//, '')}\`](${base}/${encodeURI(e.file)})`;
}

function buildReport(findings, errors, unreadable, repoCount, fileCount) {
  const lines = [`# ${ISSUE_TITLE}`, '', `Checked ${repoCount} repositories across ${fileCount} metadata files. Inactivity check: ${staleDays ? `repos with no push in ${staleDays} days are flagged` : 'off'}.`, ''];
  if (!findings.length) {
    lines.push(errors.length ? 'No problems found in the lookups that succeeded.' : '✅ No problems found.');
  } else {
    lines.push(`Found ${findings.length} issue(s):`, '', '| Severity | Problem | Repository | Details | Apps |', '|---|---|---|---|---|');
    for (const f of findings) {
      lines.push(`| ${f.severity} | ${f.kind} | [${f.repo}](https://github.com/${f.repo}) | ${f.detail} | ${f.files.map(appCell).join('<br>')} |`);
    }
  }
  if (unreadable.length) lines.push('', '## Unreadable metadata', ...unreadable.map(u => `- \`${u}\``));
  if (errors.length) lines.push('', '## Lookups that failed (not counted as stale)', ...errors.map(e => `- ${e}`));
  return lines.join('\n');
}

async function syncIssue(findings, report) {
  if (!token || !storeRepo) {
    console.log('No token or repository, skipping issue sync');
    return;
  }
  const listResponse = await api(`/repos/${storeRepo}/issues?state=open&per_page=100`);
  if (!listResponse.ok) throw new Error(`Could not list issues: ${listResponse.status}`);
  const existing = (await listResponse.json()).find(
    i => !i.pull_request && i.title === ISSUE_TITLE && i.user?.login === 'github-actions[bot]',
  );

  if (!findings.length) {
    if (existing) {
      await api(`/repos/${storeRepo}/issues/${existing.number}/comments`, { method: 'POST', body: JSON.stringify({ body: '✅ No problems found in the latest check. Closing.' }) });
      await api(`/repos/${storeRepo}/issues/${existing.number}`, { method: 'PATCH', body: JSON.stringify({ state: 'closed', state_reason: 'completed' }) });
      console.log(`Closed issue #${existing.number}`);
    }
    return;
  }

  const body = report.split('\n').slice(2).join('\n'); // drop the title line, GitHub shows it
  if (existing) {
    await api(`/repos/${storeRepo}/issues/${existing.number}`, { method: 'PATCH', body: JSON.stringify({ body }) });
    console.log(`Updated issue #${existing.number}`);
  } else {
    const created = await api(`/repos/${storeRepo}/issues`, { method: 'POST', body: JSON.stringify({ title: ISSUE_TITLE, body }) });
    if (!created.ok) throw new Error(`Could not create issue: ${created.status} ${await created.text()}`);
    console.log(`Created issue #${(await created.json()).number}`);
  }
}

// ---------------------------------------------------------------------------
// Pull requests: one per metadata file, only for removed or moved repositories.
// ---------------------------------------------------------------------------

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function slug(text) {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
}

function planActions(entries, repoInfo) {
  const actions = [];
  for (const e of entries) {
    const key = `${e.owner}/${e.repo}`;
    const info = repoInfo.get(key);
    const dir = path.posix.dirname(e.file);
    const appName = path.posix.basename(dir);
    if (info?.status === 'missing') {
      actions.push({ type: 'remove', entry: e, dir, branch: `upstream-repos/remove-${slug(`${key}-${appName}`)}` });
    } else if (info?.status === 'ok' && info.data.full_name.toLowerCase() !== key.toLowerCase()) {
      const [newOwner, newRepo] = info.data.full_name.split('/');
      actions.push({ type: 'rename', entry: e, dir, newOwner, newRepo, newDir: `repositories/${newOwner}/${newRepo}/${appName}`, branch: `upstream-repos/move-${slug(`${key}-${appName}`)}` });
    }
  }
  return actions;
}

// Replace owner/repo values in raw text so CRLF and formatting are preserved.
function rewriteMetadata(text, newOwner, newRepo) {
  const out = text
    .replace(/("owner"\s*:\s*")[^"]*(")/, `$1${newOwner}$2`)
    .replace(/("repo"\s*:\s*")[^"]*(")/, `$1${newRepo}$2`);
  const parsed = JSON.parse(out);
  if (parsed.owner !== newOwner || parsed.repo !== newRepo) throw new Error('metadata rewrite verification failed');
  return out;
}

async function openPullRequests(entries, repoInfo) {
  const actions = planActions(entries, repoInfo);
  if (!actions.length) {
    console.log('\nNo removal or rename PRs needed.');
    return;
  }
  console.log(`\n${actions.length} PR candidate(s)${dryRun ? ' (dry run, nothing will be pushed)' : ''}:`);

  if (!dryRun && (!token || !storeRepo)) throw new Error('GITHUB_TOKEN and GITHUB_REPOSITORY are required to open PRs');

  // Existing open PRs, to stay idempotent across runs.
  const openBranches = new Set();
  if (!dryRun) {
    for (let page = 1; page <= 5; page++) {
      const response = await api(`/repos/${storeRepo}/pulls?state=open&per_page=100&page=${page}`);
      if (!response.ok) throw new Error(`Could not list PRs: ${response.status}`);
      const prs = await response.json();
      for (const pr of prs) if (pr.head?.repo?.full_name === storeRepo) openBranches.add(pr.head.ref);
      if (prs.length < 100) break;
    }
  }

  const baseBranch = process.env.GITHUB_BASE_REF || 'main';
  const startSha = git(['rev-parse', 'HEAD']);
  let opened = 0;

  for (const action of actions) {
    const { entry: e } = action;
    const label = action.type === 'remove'
      ? `remove ${e.file} (${e.owner}/${e.repo} gone)`
      : `move ${e.file} -> ${action.newDir}`;

    if (openBranches.has(action.branch)) { console.log(`- skip (PR already open): ${label}`); continue; }
    if (opened >= maxPrs) { console.log(`- skip (MAX_PRS=${maxPrs} reached): ${label}`); continue; }
    if (action.type === 'rename' && fs.existsSync(action.newDir)) { console.log(`- skip (destination exists): ${label}`); continue; }
    if (dryRun) { console.log(`- would open PR: ${label}`); opened++; continue; }

    try {
      if (git(['ls-remote', '--heads', 'origin', action.branch])) { console.log(`- skip (branch exists on origin): ${label}`); continue; }

      git(['checkout', '-q', '-B', action.branch, startSha]);
      let title, body;
      const repoLink = `https://github.com/${e.owner}/${e.repo}`;

      if (action.type === 'remove') {
        const ownerResponse = await api(`/users/${encodeURIComponent(e.owner)}`);
        const ownerNote = ownerResponse.status === 404 ? 'The owner account no longer exists either.' : 'The owner account still exists, so the repository was deleted, made private, or renamed without a redirect.';
        git(['rm', '-r', '-q', '--', action.dir]);
        title = `Remove ${e.name || path.posix.basename(action.dir)}: repository no longer available`;
        body = `Automated by the **Check Upstream Repositories** workflow.\n\n[${e.owner}/${e.repo}](${repoLink}) returned 404 on two checks. ${ownerNote}\n\nThis PR removes \`${action.dir}\`.\n\n**Please verify the repository is really gone before merging.** If it was only made private or moved, close this PR and update \`${e.file}\` instead.`;
      } else {
        const fromText = fs.readFileSync(e.file, 'utf8');
        fs.mkdirSync(path.posix.dirname(action.newDir), { recursive: true });
        git(['mv', action.dir, action.newDir]);
        const newMeta = `${action.newDir}/metadata.json`;
        fs.writeFileSync(newMeta, rewriteMetadata(fromText, action.newOwner, action.newRepo));
        git(['add', '--', newMeta]);
        title = `Update ${e.name || path.posix.basename(action.dir)}: repository moved to ${action.newOwner}/${action.newRepo}`;
        body = `Automated by the **Check Upstream Repositories** workflow.\n\n[${e.owner}/${e.repo}](${repoLink}) now resolves to [${action.newOwner}/${action.newRepo}](https://github.com/${action.newOwner}/${action.newRepo}).\n\nThis PR moves \`${action.dir}\` to \`${action.newDir}\` and updates \`owner\` / \`repo\` in \`metadata.json\`. The pinned commit is unchanged.\n\nValidation does not run automatically on bot-created PRs unless a PAT is configured; add the \`run validation\` label to run it.`;
      }

      git(['-c', 'user.name=github-actions[bot]', '-c', 'user.email=41898282+github-actions[bot]@users.noreply.github.com', 'commit', '-q', '-m', title]);
      git(['push', '-q', 'origin', `HEAD:refs/heads/${action.branch}`]);

      const response = await api(`/repos/${storeRepo}/pulls`, {
        method: 'POST',
        body: JSON.stringify({ title, head: action.branch, base: baseBranch, body }),
      });
      if (!response.ok) {
        console.error(`- failed to open PR for ${label}: ${response.status} ${await response.text()}`);
        // Remove the pushed branch so the next run retries instead of skipping it.
        try { git(['push', '-q', 'origin', '--delete', action.branch]); } catch { /* best effort */ }
        process.exitCode = 1;
      } else {
        console.log(`- opened PR #${(await response.json()).number}: ${label}`);
        opened++;
      }
    } catch (error) {
      console.error(`- failed: ${label}: ${error.message}`);
      process.exitCode = 1;
    } finally {
      git(['checkout', '-q', '--force', startSha]);
    }
  }
}

main().catch(error => {
  console.error('Script failed:', error);
  process.exit(1);
});
