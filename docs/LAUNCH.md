# DualScreen Space v1 launch

**v1 includes moderated public rooms.** The exact candidate must pass hosted moderation, real Turnstile and operator mail verification before the owner opens production public rooms. DMCA registration and published agent details, separate relay credentials, verified moderation email and owner sign-off are launch gates. [Release status](STATUS.md#infrastructure-and-gates) · [Owner actions](OWNER_ACTIONS.md#needed-for-launch)

## 1. Owner setup and candidate

1. Use the private and public preview Workers on `workers.dev` and the production `dualscreen-space` Worker at `https://dualscreen.space`. The owner confirmed Cloudflare Workers Scripts, Workers KV Storage and Account Settings permissions, the `CONVEX_DEPLOY_KEY` secrets in GitHub's `preview` and `production` environments, and `GITHUB_ISSUES_TOKEN` and `FEEDBACK_SECRET` in production Convex. Record the selected Convex project and deployment names. [Owner actions](OWNER_ACTIONS.md#needed-for-launch)
2. The legal pages list the approved operator and privacy/safety contact. Confirm who can approve deployment and rollback. Check that the hosted configuration matches the notice using the logging verification in step 2. [Privacy notice](../client/public/legal/privacy.html) · [Terms](../client/public/legal/terms.html)
3. Select the exact `preview` branch head. Record its SHA and green standard CI URL. Require passing typecheck, unit, build, Workers runtime, production Chromium/WebKit, distribution and Brotli/gzip gates. Check affected visuals and timing on the reference machine. Shared-runner paired timing is advisory. [Release gates](V1_GOAL.md#release-gates)
4. The owner creates a plain `dualscreen-space` placeholder Worker with no Durable Objects, attaches `dualscreen.space` as its Custom Domain, and waits for TLS. Add `CONVEX_SITE_URL`, `FEEDBACK_SECRET`, `OPERATOR_ALERT_EMAIL`, then the public-room credentials as Worker secrets. The version deployed by `wrangler deploy --env production` replaces the placeholder on the same Worker. Wrangler preserves secrets and leaves the dashboard-managed domain in place because the production config supplies no `route` or `routes`. The first deploy applies SQLite migrations `v1` through `v3` to the empty placeholder. Keep the `www` redirect, HSTS and manual Web Analytics setup. [Dashboard steps](OWNER_ACTIONS.md#production-domain-and-monitoring) · [Worker deploy permissions](https://developers.cloudflare.com/workers/authorization/workers/#routes-and-custom-domains) · [Wrangler deploy](https://developers.cloudflare.com/workers/wrangler/commands/workers/#deploy) · [Durable Object migrations](https://developers.cloudflare.com/durable-objects/reference/durable-object-class-migrations-legacy/)
5. The operator supplied active DMCA designation `DMCA-1088522`, effective December 4, 2026. Deploy the updated copyright page with the agent details before opening rooms. Prepare separate production and public-preview Turnstile widgets and relay credentials. Set `OPERATOR_ALERT_EMAIL` to the verified destination on the public-preview and production Workers. Keep both production public runtime gates closed during provisioning. [Public-room prerequisites](OWNER_ACTIONS.md#needed-for-public-rooms)

Use the tracked lockfile and `npm ci` in a clean checkout. Start the preview only after the owner supplies access and authorizes that target.

## 2. Deploy and verify the private preview

GitHub Actions uses `CONVEX_DEPLOY_KEY` from the `preview` environment for the named `dualscreen-space-preview` Convex deployment. Before pushing functions, Convex claims or reuses the named deployment and completes a snapshot with file storage. The snapshot stays in Convex. The same gate applies to the separate public preview and to production. Keep the ordinary private preview's public-room gates closed. [Deploy workflow](../.github/workflows/deploy-workers.yml) · [Snapshot command](https://docs.convex.dev/cli/reference/export)

For an existing `dualscreen-space-preview`, record its current Worker version, cache ID and matching private configuration before replacing it. After the owner authorizes the exact candidate, a trusted maintainer pushes it to the same repository’s `preview` branch. **Deploy Workers** builds the private package and deploys that preview Worker. Keep the approved preview version stable for the phone checks. If the candidate changes, verify the new revision before requesting approval.

If the label is missing, create it with `gh label create cloudflare-preview --description "Deploy the approved private preview"`. Remove it before reapplying it for an approved replacement candidate.

```sh
gh label list --search cloudflare-preview
gh pr edit 1 --add-label cloudflare-preview
gh run list --workflow deploy-workers.yml --commit "$APPROVED_SHA"
```

Set `PREVIEW_ORIGIN` to the deployed preview’s HTTPS origin. Use the origin without an invitation path or query.

```sh
node scripts/check-release.mjs --expect-private-only "$PREVIEW_ORIGIN"
```

Verify health, HTTPS/HTTP/2, WSS, headers, CSP, compressed assets, matching service-worker/cache ID and private drawing acknowledgement. The smoke also checks rejection of an untrusted origin, closed public discovery/upgrades and a local-only ordinary preview feedback panel. Record the origin, deployed SHA, Worker version, cache ID and results. If using an optional custom domain, repeat the smoke on that origin. [Release checker](../scripts/check-release.mjs) · [Hosting preflight](DEPLOYMENT.md#cloudflare-v1-preflight)

Verify that the hosted Worker has invocation logs off and URL query redaction on as configured in `wrangler.toml`. With synthetic invitations and reports, inspect the structured abuse-report rows and Cloudflare-added metadata for raw invite query strings, credentials, drawing contents, game data and IP addresses. Confirm Workers Logs retain collected reports for at most seven days. Check active replay expiry separately from Cloudflare’s SQLite recovery window. The preview must keep automatic client error reports and analytics off. Record the verified settings and retention before publication. [Workers Logs settings and limits](https://developers.cloudflare.com/workers/observability/logs/workers-logs/) · [Observability pricing](https://developers.cloudflare.com/observability/pricing/) · [SQLite recovery](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/#pitr-point-in-time-recovery-api)

### Preview feedback issue

After the protected production workflow in step 4 deploys the approved Convex functions, run the time-limited synthetic probe against the same approved private preview. Keep production public rooms closed through the probe. The fine-grained GitHub token stays in production Convex. [Owner credentials](OWNER_ACTIONS.md#github-issue-submission) · [Feedback relay](FEEDBACK.md)

Verify the repository has a `feedback-preview` label. Load `FEEDBACK_PREVIEW_TRIGGER_SECRET` from the operator’s secret store into the command environment.

```sh
gh label list --search feedback-preview
node scripts/check-feedback-preview.mjs "$PREVIEW_ORIGIN" --confirm-public-synthetic-issue
```

Create the test label if it is missing. The script publishes a fixed synthetic report and returns its verified label and issue URL. Record the issue number as `ISSUE_NUMBER`, then close that issue and confirm its state.

```sh
gh issue close "$ISSUE_NUMBER" --repo danielbuva/dualscreen-space
gh issue view "$ISSUE_NUMBER" --repo danielbuva/dualscreen-space --json number,url,state,labels
```

On an ambiguous result, locate the synthetic issue before repeating the test. Close a confirmed test issue even if its label is missing. Verify closure, then revoke the temporary secret and expiry in Convex before removing the temporary Worker secrets. Cloudflare creates a new Worker version when secrets change. Rerun the release smoke and record its new version and cache ID. If there is only one verified compatible version, remove and reapply the preview label while PR #1 is open, redeploy the same approved SHA and verify the second version. Keep these two version IDs for the rehearsal. [Feedback procedure](FEEDBACK.md) · [Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/)

## 3. Cross-network, phone and hosted moderation tests

- On **two independent networks**, use separate browser profiles. For example, keep one device on Wi-Fi and one on cellular with Wi-Fi off. Create a private invitation, open the link or scan its QR on the other device, and verify both guests reach the intended room. Draw and send in both directions. Interrupt and restore one connection, then send again. Check presence, order and absence of duplicates. Record both network types and the result. Keep the invite URL, session code, nicknames and drawing contents out of shared evidence.
- The owner tests this **same preview revision** on a real iPhone in Safari and a real Android phone in Chrome. Include the Safari Home Screen hint, device backup reminder and chat PNG share or download. Record device, OS/browser, date, network, revision and results. Include any VoiceOver/TalkBack checks actually performed. [Phone checklist](DEVICE_CHECKLIST.md#before-approving-the-v1-preview) · [Accessibility evidence and limits](ACCESSIBILITY.md)
- With the exact same approved PR head, apply `cloudflare-public-preview` to deploy the isolated Worker and Convex pair from the protected `preview` environment. If needed, create the label with `gh label create cloudflare-public-preview --description "Deploy the approved isolated public-room preview"`. Verify closed admission first, then exercise real Turnstile, report hiding, the owner queue, serious escalation and digest delivery, moderation and reversal, appeals and closure. Keep production gates closed. Record evidence and usage, then close the isolated preview. [Hosted moderation procedure](PUBLIC_ROOMS.md#prepare-an-isolated-preview)
- The owner records **approve** or **hold** against the revision after reviewing the cross-network, phone and hosted moderation results. Complete the remaining WCAG 2.2 AA review before requesting production approval. [Open accessibility verification](ACCESSIBILITY.md#open-verification)

## 4. Merge, deploy from main and verify

After sign-off, merge the `preview` → `main` pull request with a merge commit and the approved head pinned to `APPROVED_SHA`. Fetch `main`, verify its release tree matches the approved preview, and require green standard CI on the release revision. If the release tree changed, verify it on preview and obtain approval for that revision.

```sh
gh pr merge 1 --merge --match-head-commit "$APPROVED_SHA"
git fetch origin main
git switch --detach origin/main
git diff --exit-code "$APPROVED_SHA" HEAD
git rev-parse HEAD
```

Record the `main` SHA as `PRODUCTION_SHA`. Merging the release PR into `main` starts **Deploy Workers** for that revision; approve its `production` environment job. To redeploy without a merge, dispatch it manually with the command below. The job checks the SHA and apex TLS, uses the protected production `CONVEX_DEPLOY_KEY` to checkpoint file storage and database data in Convex, and pushes the pinned functions before deploying the Worker. Both public runtime gates remain closed for the initial production smoke. Set `PRODUCTION_ORIGIN=https://dualscreen.space` and repeat the logging verification in step 2.

```sh
gh workflow run deploy-workers.yml --ref main -f production_sha="$PRODUCTION_SHA"
gh run list --workflow deploy-workers.yml --commit "$PRODUCTION_SHA"
node scripts/check-release.mjs --expect-public-closed --expect-hosted-feedback "$PRODUCTION_ORIGIN"
node scripts/check-production-domain.mjs "$PRODUCTION_ORIGIN"
dig +short MX cf-bounce.dualscreen.space
dig +short TXT cf-bounce.dualscreen.space
dig +short TXT cf-bounce._domainkey.dualscreen.space
dig +short TXT _dmarc.dualscreen.space
```

Verify the deployed SHA, Worker version and cache ID. At the production origin repeat an independent private invitation and drawing exchange, verify feedback availability and local report export, then verify first load and offline reopen with a cached lawful fixture. Record evidence and the rollback target. Keep publication on hold if verification fails.

Confirm the production Cron runs and `OPERATOR_ALERT_EMAIL` points to the verified destination in Cloudflare. Health mail uses `health@dualscreen.space` and moderation mail uses `moderation@dualscreen.space`. Log any authorized test-mail receipt separately from the Cron result. Verify analytics counts the fixed page without invitation information. Use the production dashboard to confirm Worker and Durable Object usage. [Monitoring](DEPLOYMENT.md#production-monitoring-and-limits)

Send one fixed synthetic error, expect HTTP 204 and verify the new record's approved fields and 30-day expiry in the diagnostics KV namespace.

```sh
curl --max-time 10 -fsS -o /dev/null -w '%{http_code}\n' \
  -H "Origin: $PRODUCTION_ORIGIN" -H "Content-Type: application/json" \
  --data '{"category":"runtime","browser":"Other","model":"lite","preset":"low","stack":[{"group":"app","line":1,"column":1}]}' \
  "$PRODUCTION_ORIGIN/api/diagnostic-report"
```

## 5. Rollback and Convex restore

After production verification, rehearse rollback on the preview Worker. Select its **previous verified Worker version** with matching private-only configuration and a compatible Durable Object migration. Clients may reconnect after the deployment changes. Dispatch the rollback from `main` so GitHub Actions supplies the existing Cloudflare credentials. [Cloudflare version rollback](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/)

```sh
gh workflow run deploy-workers.yml --ref main \
  -f rollback_environment=preview \
  -f rollback_version="$WORKER_GOOD_VERSION" \
  -f rollback_origin="$PREVIEW_ORIGIN"
```

Identify the dispatched run, then wait for the successful restore before checking the preview.

```sh
gh run list --workflow deploy-workers.yml --branch main --event workflow_dispatch
gh run watch "$ROLLBACK_RUN_ID" --exit-status
node scripts/check-release.mjs --expect-private-only "$PREVIEW_ORIGIN"
```

Verify the previous version and cache ID, fresh navigation and an existing browser profile’s offline reload. If the rehearsal versions have different cache IDs, also verify the update notice and active cache transition. Dispatch again with the release candidate's Worker version ID to restore preview. Worker version rollback leaves bound data in place. [Rollback and recovery](DEPLOYMENT.md#rollback-and-recovery)

Convex data recovery is a separate procedure. For the rehearsal, take a protected backup including file storage and restore it to an **identified disposable deployment** on the owner’s team. Fence the destination before import, use only authorized data and record the checkpoint, target, verified code revision and results. Restore code and environment settings separately, reapply erasures where applicable and confirm public access stays closed. A production restore requires an incident owner, explicit approval and a fresh checkpoint before replacing live data. [Exact recovery procedure](CONVEX_RECOVERY.md#hosted-procedure)

For a disposable restore rehearsal, use a fresh logged-in operator shell with access to the two named deployments. Clear `CONVEX_DEPLOY_KEY` if the shell inherited it, since the CLI selects these targets by `--deployment`. Verify the source and disposable target names in the dashboard, choose a restricted local path for `BACKUP_ZIP` and use synthetic preview records. The restore replaces all data in the disposable target. Keep the CLI confirmation enabled and check the displayed destination before accepting.

```sh
npx --no-install convex export --deployment "$BACKUP_SOURCE" --include-file-storage --path "$BACKUP_ZIP"
npx --no-install convex env set --deployment "$DISPOSABLE_TARGET" DUALSCREEN_RESTORE_MODE true
npx --no-install convex env set --deployment "$DISPOSABLE_TARGET" DUALSCREEN_PUBLIC_ROOMS false
npx --no-install convex import --deployment "$DISPOSABLE_TARGET" --replace-all "$BACKUP_ZIP"
npx --no-install convex run --deployment "$DISPOSABLE_TARGET" moderation:setEnabled '{"enabled":false}'
```

Check the expected synthetic rows and closed gates, retain the restore evidence, and handle the snapshot under the owner’s retention policy. Use the recovery runbook for erasure replay and production incident safeguards.

## 6. Open moderated public rooms and tag v1

Confirm the hosted moderation test passed on the approved release tree, the DMCA agent details are published, and the production Turnstile, relay and verified email settings are in place. After production verification, the feedback probe, both recovery rehearsals and the owner's go decision, open the production Convex gate, then open the Worker gate. Verify discovery and real Turnstile joining, retest private invitations, and use the emergency close procedure if any result fails. [Public admission procedure](PUBLIC_ROOMS.md#close-or-open-public-rooms)

Confirm `PRODUCTION_SHA` is the deployed `main` revision, attach the smoke, moderation and recovery receipts, then create and publish its annotated tag. Use an unused tag name and stop if it already exists.

```sh
git tag -a v1.0.0 "$PRODUCTION_SHA" -m "DualScreen Space v1.0.0"
git push origin refs/tags/v1.0.0
```

Record the tag, revision, production URL, deployment and public opening times, CI run, preview sign-off and rollback target in the v1 handoff. [Public-room operations](PUBLIC_ROOMS.md)
