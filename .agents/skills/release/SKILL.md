---
name: release
description: Cut a jinjr release through the GitHub Actions pipeline (prepare, draft, publish to GitHub Pages).
argument-hint: "[patch|minor|major|estimate|X.Y.Z]"
disable-model-invocation: true
---

Release `$ARGUMENTS`. If no version or bump type is given, work it out as for
`estimate` and ask before dispatching.

Three workflows own the release. The README's "Releasing" section is the
runbook; read it and the three workflow files before acting.

| Stage | Workflow | Trigger | Result |
| --- | --- | --- | --- |
| Prepare | `release-prepare.yml` | dispatch with `bump` or `version` | `release/vX.Y.Z` branch + PR |
| Draft | `release-draft.yml` | release PR merged into `main` | suite on the merge commit, draft release, no tag |
| Publish | `release-publish.yml` | draft published | `jinjr-X.Y.Z.zip` on the release; Pages deploy unless prerelease |

## Rules

- Do **not** hand-edit the version in `package.json` and do **not** run
  `git tag`. The workflows do both.
- Ask the user, naming the exact target, before each of these. An earlier yes
  covers only what it named:
  - merging the release PR;
  - publishing the draft;
  - deleting any branch, draft release or release asset;
  - any publish dispatch or re-run that deploys or re-uploads, including a
    rollback to an older tag or deploying a prerelease.
- Never delete or move a `v*` tag. If `vX.Y.Z` already exists when it should
  not, stop and report it.
- Repository settings are the user's. Report what is missing and do not change
  them.
- Pass `-R roryeckel/jinjr` to every `gh` command, so a different checkout or
  default repo cannot redirect it.

## Finding the right run

Every stage has its own concurrency group, and `release-draft.yml` starts on
every PR closed into `main` and then skips its jobs for non-release PRs. So the
newest run is not necessarily yours, and a queued run can be replaced by a
newer one.

- After `gh workflow run`, use the run URL it prints if it prints one.
- Otherwise list candidates and match them by event, start time and head SHA
  or branch before watching one:

  ```bash
  gh run list -R roryeckel/jinjr --workflow <file> --event <workflow_dispatch|pull_request|release> \
    --limit 5 --json databaseId,status,conclusion,createdAt,headSha,headBranch,url
  gh run view -R roryeckel/jinjr <run-id> --json jobs --jq '.jobs[] | "\(.name) \(.conclusion)"'
  ```

- A run that "succeeded" with every job skipped did nothing. Check the jobs.

## Preconditions

- `gh auth status` succeeds with an account that can dispatch workflows, merge
  PRs and edit releases on `roryeckel/jinjr`.
- Work from the remote tip, not the local checkout:

  ```bash
  git fetch origin main --tags
  git show origin/main:package.json | node -e 'process.stdin.on("data",d=>console.log(JSON.parse(d).version))'
  git rev-parse origin/main
  ```

- CI passed on that exact SHA: find it in `gh run list -R roryeckel/jinjr
  --workflow ci.yml --branch main --limit 5 --json headSha,conclusion`.
- Neither `vX.Y.Z` nor `release/vX.Y.Z` exists on origin
  (`git ls-remote origin refs/tags/vX.Y.Z refs/heads/release/vX.Y.Z` prints
  nothing). Prepare refuses to reuse either. A leftover branch is handled
  under step 2; an existing tag means stop.
- The one-time repository setup from the README is in place. Check before the
  first release and whenever a stage fails on permissions:

  ```bash
  gh api repos/roryeckel/jinjr --jq '{visibility, permissions}'
  gh api repos/roryeckel/jinjr/pages --jq .build_type               # expect "workflow"
  gh api repos/roryeckel/jinjr/environments/github-pages/deployment-branch-policies \
    --jq '.branch_policies[] | "\(.type) \(.name)"'                # expect "tag v*" among them
  gh api repos/roryeckel/jinjr/actions/permissions/workflow \
    --jq .can_approve_pull_request_reviews                          # expect true, unless RELEASE_PAT is set
  gh api repos/roryeckel/jinjr/immutable-releases --jq .enabled     # expect false
  gh secret list -R roryeckel/jinjr                                 # RELEASE_PAT is optional
  ```

  Read the answers with care. A 404 means either that the piece is not set up
  or that the credential cannot see it; if `permissions.admin` is false, say
  the check was inconclusive rather than that the setting is missing. GitHub
  Pages on a private repository needs a paid plan, so a private repo on the
  free plan cannot deploy. Immutable releases must be off: publish uploads the
  zip after the release is published, and the Pages deploy waits on that
  upload.

## 1. Pick the version

```bash
git describe --tags --abbrev=0 origin/main     # last release tag; fails before the first release
git log --oneline <last-tag>..origin/main      # changes since then (all of origin/main for the first)
gh pr list -R roryeckel/jinjr --state merged --base main --limit 30
```

Versions follow semver. While the version is `0.x`:

- **minor**: new feature, or a change to how templates render, trace or lint
  that users would notice.
- **patch**: fixes, docs, dependencies, internal changes only.
- **major**: reserved for `1.0.0` and breaking changes after it.

Compute the result with the same code the workflow uses, so prerelease rules
(such as `patch` taking `1.2.0-rc.1` to `1.2.0`) come out right:

```bash
node -e 'import("./scripts/set-version.mjs").then(m => console.log(m.next(process.argv[1], process.argv[2])))' <current> <patch|minor|major|X.Y.Z>
```

The first release from `0.0.0` is normally `minor`, giving `0.1.0`. A version
with a `-` (such as `1.0.0-rc.1`) becomes a prerelease: it gets a draft and a
zip but is **not** deployed to Pages.

Present `current -> new` with the reason and wait for the user to agree on the
number. For `estimate` this is always required.

## 2. Prepare

Dispatch the exact version the user agreed to (no leading `v`). That way a
change to `main` between your check and the run cannot shift the number.

```bash
gh workflow run release-prepare.yml -R roryeckel/jinjr -f version=X.Y.Z
gh run watch -R roryeckel/jinjr <run-id> --exit-status
```

The workflow checks out `main`, runs `scripts/set-version.mjs` (which refuses
a version that does not sort above the current one), commits
`chore(release): X.Y.Z` on `release/vX.Y.Z`, pushes it and opens the PR.

- Failed before pushing: fix the cause and re-dispatch; nothing was created.
- Failed opening the PR: the workflow tries to delete the branch it pushed,
  but ignores errors. Check `git ls-remote origin refs/heads/release/vX.Y.Z`.
  The usual cause is the Actions setting "Allow GitHub Actions to create and
  approve pull requests"; report it.
- A `release/vX.Y.Z` branch left behind: confirm no open PR uses it
  (`gh pr list -R roryeckel/jinjr --head release/vX.Y.Z --state open`), ask
  the user, then `git push origin --delete release/vX.Y.Z` and re-dispatch.

## 3. Review and merge the release PR

```bash
gh pr list -R roryeckel/jinjr --head release/vX.Y.Z --base main --state open \
  --json number,url,headRefOid,headRepositoryOwner,isCrossRepository
gh pr diff -R roryeckel/jinjr <number>    # expect one changed line: "version" in package.json
gh pr checks -R roryeckel/jinjr <number>
```

The PR must not be cross-repository, its base must be `main`, and its diff
must be the one version line. Note `headRefOid`: that is the commit you
reviewed.

CI on this PR is optional. With the default token, checks may be absent
(`gh pr checks` then exits with "no checks reported"), or GitHub may hold them
for approval. Neither blocks the release, because the draft stage runs the
full suite on the merge commit. A check that ran and failed does block it:
report it instead of merging.

Merging is the first human decision. Report the PR link and diff, and merge
only when the user says to, pinned to the commit they reviewed:

```bash
gh pr merge -R roryeckel/jinjr <number> --merge --match-head-commit <headRefOid>
```

Any merge method works, because the draft stage pins GitHub's
`merge_commit_sha`, but use a merge commit unless the user says otherwise.
Closing the PR without merging releases nothing; its branch then stays until
someone deletes it (ask first).

## 4. Review the draft

`release-draft.yml` fires on the merge. It checks that the branch name and
`package.json` agree, runs `ci.yml` on the merge commit, creates the **draft**
`vX.Y.Z` with generated notes (marked prerelease for versions with a `-`), and
then tries to delete the release branch (errors ignored; the repo may already
have deleted it on merge). A draft creates no tag and deploys nothing.

Find the `pull_request` run for the merge commit (see "Finding the right
run"), watch it, then:

```bash
gh release view -R roryeckel/jinjr vX.Y.Z --json isDraft,isPrerelease,targetCommitish,name,body
gh pr view -R roryeckel/jinjr <number> --json mergeCommit --jq .mergeCommit.oid
git ls-remote origin refs/tags/vX.Y.Z refs/heads/release/vX.Y.Z   # expect nothing
```

`targetCommitish` must equal the merge commit the suite ran on, and the tag
must not exist yet. GitHub ignores the target when a tag already exists, so an
existing tag would ship whatever it points at. If either check fails, stop.

Show the user the notes. Edit the title or notes only if they ask
(`gh release edit -R roryeckel/jinjr vX.Y.Z --title ... --notes-file ...`).

- Tests failed: no draft exists. Fix the problem on `main` through a normal
  PR. Then dispatch the draft again against the fixed commit, provided
  `package.json` there still says `X.Y.Z`.
- Run failed after the PR merged, or the draft was deleted: first check
  `gh release view -R roryeckel/jinjr vX.Y.Z`. The workflow refuses to create
  a release that already exists. If a draft is there and points at the right
  SHA, review it as above instead. Otherwise dispatch:

  ```bash
  gh workflow run release-draft.yml -R roryeckel/jinjr -f version=X.Y.Z -f target_ref=<merge-sha>
  ```

  Always pass the SHA. The default `main` would release whatever `main` is by
  then.
- A dispatched draft does not delete the release branch. Handle a leftover as
  in step 2.

## 5. Publish: ask first

Publishing is the ship decision. It creates the public tag `vX.Y.Z` at the
draft's target and, for a stable release, replaces the live site. Do not run
this until the user says publish.

```bash
gh release edit -R roryeckel/jinjr vX.Y.Z --draft=false
gh run watch -R roryeckel/jinjr <run-id> --exit-status     # the "release" event run for vX.Y.Z
```

`release-publish.yml` checks out the tag, verifies it matches `package.json`,
runs `pnpm build`, attaches `jinjr-X.Y.Z.zip` and, unless the release is a
prerelease, deploys `dist` to GitHub Pages. Before reporting success, check:

- `build` succeeded and the zip is on the release:
  `gh release view -R roryeckel/jinjr vX.Y.Z --json assets --jq '.assets[].name'`.
- Stable release: `deploy` succeeded, and the site at the URL that the
  `deploy` job reports loads and shows the new build.
- Prerelease: `deploy` was **skipped**. That is correct; there is no URL.

## Recovery

- Publish failed: see which job failed, fix the cause, and prefer re-running
  that run's failed jobs. A failed `deploy` re-runs against the artifact
  `build` already made, as long as it has not expired:

  ```bash
  gh run rerun -R roryeckel/jinjr <run-id> --failed
  ```

  Re-running `build` replaces the zip (`gh release upload --clobber` deletes
  the old asset first), so ask before it if the zip was already attached.
- When a re-run is not possible, dispatch a fresh publish **from the tag**.
  The `github-pages` environment judges the run's ref, not the `tag` input.

  ```bash
  gh workflow run release-publish.yml -R roryeckel/jinjr --ref vX.Y.Z -f tag=vX.Y.Z
  ```

  A dispatch deploys even a prerelease tag and re-uploads the zip, so ask
  first, naming the tag and what it will replace.
- Deploy rejected by the `github-pages` environment: its rules lack the `v*`
  tag rule, or the run's ref was not a tag (see above).
- A bad release that is already published: do not move or delete the tag. Cut
  a patch release with the fix. To put an earlier good build back on the site
  in the meantime, dispatch publish with that earlier tag as both `--ref` and
  `tag`, after the user approves the rollback.
