# Deploying Larkspur

Larkspur ships as a single container image that runs the API, the background workers and the scheduler. The same image goes to every environment, and behaviour is controlled by environment variables only. This guide covers how a change moves from a merged pull request to production, and how to undo it when something goes wrong.

## Environments

There are three environments: development, staging and production. Development is rebuilt from the main branch on every merge and may be broken at any time. Staging mirrors production's configuration and receives a copy of production data that is refreshed every Sunday night with personal fields scrubbed. Production runs in two regions, and traffic is split between them by the load balancer. Nothing is deployed to production that has not run on staging for at least one hour without new errors in the error tracker.

## Building the image

The pipeline builds the image once per commit and tags it with the commit hash, never with a moving tag such as latest. The image is scanned for known vulnerabilities before it is pushed to the registry, and a critical finding stops the pipeline. Images older than ninety days are deleted from the registry by a nightly cleanup job, so an old commit has to be rebuilt before it can be deployed again. Build caches are shared between branches, which keeps a typical build under four minutes.

## Rolling out

A production deploy starts as a canary. The new version first receives five percent of traffic for thirty minutes while the error rate and the p95 latency are compared with the old version. If either one is more than twenty percent worse, the canary is stopped automatically and the old version keeps all traffic. After a clean canary the rollout continues in steps of 25, 50 and 100 percent, ten minutes apart. Deploys are not started on Fridays after 14:00 UTC or during a declared incident.

## Rolling back

Any engineer on the release rota can roll back without asking first. A rollback redeploys the previous image tag through the same pipeline but skips the canary, so it completes in about six minutes. Rolling back does not undo database migrations, which is why migrations must stay compatible with the previous release. After a rollback, open an incident ticket even if customers were not affected, so the failed release gets a short written review.

## Database migrations

Schema changes follow the expand and contract pattern. A release may add tables, columns and indexes, but it may only remove or rename them two releases after the code stopped using them. Indexes on large tables are created concurrently so writes are never blocked. Every migration runs on staging against the refreshed production copy first, and one that takes longer than five minutes there has to be split up or turned into a background backfill.

## Feature flags

Risky changes ship dark behind a feature flag and are turned on separately from the deploy. Flags can target a percentage of accounts, a list of account ids or internal staff only. A flag that has been fully on for thirty days is reported as stale in the weekly engineering digest, and its owner removes the flag and the old code path. Flags are never used for permanent configuration such as plan limits, which belong in the billing service.
