#!/usr/bin/env node
// Applies validation results (labels + comment) to a pull request.
//
// Runs from the default branch via workflow_run with a write token. The results
// file comes from a run on untrusted PR code, so it is treated purely as data:
// the PR is looked up from the trusted head SHA (never from the artifact), and
// every field is type-checked and length-limited before use.

const fs = require('fs');

const API = 'https://api.github.com';
const MAX_TEXT = 50000;
const MAX_COMMENT = 60000;

const token = process.env.GITHUB_TOKEN;
const repository = process.env.GITHUB_REPOSITORY;
const headSha = process.env.HEAD_SHA;
const resultsFile = process.env.RESULTS_FILE;
const removeRunValidation = process.env.REMOVE_RUN_VALIDATION_LABEL === 'true';

async function api(path, options = {}) {
    const response = await fetch(`${API}${path}`, {
        ...options,
        headers: {
            'Accept': 'application/vnd.github.v3+json',
            'User-Agent': 'App-Store-Data-Validator/1.0',
            'Authorization': `token ${token}`,
            ...(options.body ? { 'Content-Type': 'application/json' } : {}),
            ...options.headers
        }
    });
    return response;
}

function str(value) {
    return typeof value === 'string' ? value.slice(0, MAX_TEXT) : '';
}

function bool(value) {
    return value === true;
}

function loadResults() {
    if (!resultsFile || !fs.existsSync(resultsFile)) {
        return null;
    }
    const raw = JSON.parse(fs.readFileSync(resultsFile, 'utf8'));
    const details = Array.isArray(raw.individualAppDetails) ? raw.individualAppDetails.slice(0, 50) : [];
    return {
        validationSuccess: bool(raw.validationSuccess),
        hasMissingMetadata: bool(raw.hasMissingMetadata),
        hasInvalidMetadata: bool(raw.hasInvalidMetadata),
        hasMissingLogo: bool(raw.hasMissingLogo),
        isExternalContribution: bool(raw.isExternalContribution),
        summary: str(raw.summary),
        individualAppDetails: details.map(d => ({
            metadataInfo: str(d && d.metadataInfo),
            validationOutput: str(d && d.validationOutput)
        }))
    };
}

// Find the PR from the trusted head SHA. workflow_run.pull_requests is empty for fork PRs.
async function findPullRequest() {
    // The commits/{sha}/pulls endpoint returns nothing for fork commits, so list open PRs instead.
    const open = [];
    for (let page = 1; page <= 10; page++) {
        const response = await api(`/repos/${repository}/pulls?state=open&sort=updated&direction=desc&per_page=100&page=${page}`);
        if (!response.ok) {
            throw new Error(`Could not list open PRs: ${response.status}`);
        }
        const prs = await response.json();
        open.push(...prs.filter(pr => pr.head && pr.head.sha === headSha));
        if (prs.length < 100) break;
    }
    // Same head SHA can be in several PRs (rare); prefer base=main.
    const match = open.find(pr => pr.base && pr.base.ref === 'main') || open[0];
    return match ? match.number : null;
}

async function manageLabels(issueNumber, r) {
    const wanted = {
        'missing metadata.json': r.hasMissingMetadata,
        'invalid metadata.json': r.hasInvalidMetadata,
        'missing logo.png': r.hasMissingLogo,
        'review required': r.validationSuccess,
        'external contribution': r.isExternalContribution,
        'validation passed': r.validationSuccess,
        'validation failed': !r.validationSuccess
    };

    const currentResponse = await api(`/repos/${repository}/issues/${issueNumber}/labels?per_page=100`);
    const current = currentResponse.ok ? (await currentResponse.json()).map(l => l.name) : [];

    for (const [name, shouldHave] of Object.entries(wanted)) {
        const has = current.includes(name);
        if (shouldHave && !has) {
            await api(`/repos/${repository}/issues/${issueNumber}/labels`, {
                method: 'POST',
                body: JSON.stringify({ labels: [name] })
            });
            console.log(`Added label: ${name}`);
        } else if (!shouldHave && has) {
            await api(`/repos/${repository}/issues/${issueNumber}/labels/${encodeURIComponent(name)}`, {
                method: 'DELETE'
            });
            console.log(`Removed label: ${name}`);
        }
    }
}

function buildComment(r) {
    let appDetailsSection = '';
    for (const { metadataInfo, validationOutput } of r.individualAppDetails) {
        if (metadataInfo && metadataInfo.trim()) {
            appDetailsSection += metadataInfo;
            appDetailsSection += `<details>\n<summary>🔍 Validation Steps (click to expand)</summary>\n\n`;
            appDetailsSection += validationOutput;
            appDetailsSection += `\n</details>\n\n`;
        }
    }

    let body;
    if (r.validationSuccess) {
        body = `# ✅ Validation Passed

## 📦 Updated Apps/Components:

${appDetailsSection}`;
    } else {
        body = `# ❌ Validation Failed

## 📦 Apps/Components Being Updated:

${appDetailsSection}
## Summary of Issues:

${r.summary}

## Please address the above issues and push new commits to this pull request for re-validation.

Please check the documentation for guidance on resolving validation errors [here](https://github.com/BruceDevices/App-Store-Data/blob/main/README.md#-common-validation-errors).`;
    }
    return body.slice(0, MAX_COMMENT);
}

async function postComment(issueNumber, r) {
    const commentsResponse = await api(`/repos/${repository}/issues/${issueNumber}/comments?per_page=100`);
    if (commentsResponse.ok) {
        const comments = await commentsResponse.json();
        // Only touch comments written by this workflow's bot, never user comments.
        const previous = comments.filter(c =>
            c.user && c.user.login === 'github-actions[bot]' &&
            (c.body.includes('# ✅ Validation Passed') || c.body.includes('# ❌ Validation Failed')) &&
            !c.body.includes('🔄 Superseded by new commit'));

        for (const comment of previous) {
            await api(`/repos/${repository}/issues/comments/${comment.id}`, {
                method: 'PATCH',
                body: JSON.stringify({
                    body: `<details>\n<summary>🔄 Superseded by new commit</summary>\n\n${comment.body}\n\n</details>`
                })
            });
        }
    }

    const response = await api(`/repos/${repository}/issues/${issueNumber}/comments`, {
        method: 'POST',
        body: JSON.stringify({ body: buildComment(r) })
    });
    if (response.ok) {
        console.log('Successfully posted PR comment');
    } else {
        console.error(`Failed to post PR comment: ${response.status} ${await response.text()}`);
        process.exitCode = 1;
    }
}

async function main() {
    if (!token || !repository || !headSha || !/^[0-9a-f]{40}$/.test(headSha)) {
        throw new Error('Missing or invalid GITHUB_TOKEN, GITHUB_REPOSITORY or HEAD_SHA');
    }

    const issueNumber = await findPullRequest();
    if (!issueNumber) {
        console.log(`No open PR found for ${headSha}, nothing to do`);
        return;
    }
    console.log(`Applying results to ${repository}#${issueNumber}`);

    if (removeRunValidation) {
        // Ignore failure: label may already be gone.
        await api(`/repos/${repository}/issues/${issueNumber}/labels/${encodeURIComponent('run validation')}`, {
            method: 'DELETE'
        });
    }

    const results = loadResults();
    if (!results) {
        console.log('No results file (validation found nothing to report), skipping labels and comment');
        return;
    }

    await manageLabels(issueNumber, results);
    await postComment(issueNumber, results);
}

main().catch(error => {
    console.error('Script failed:', error);
    process.exit(1);
});
