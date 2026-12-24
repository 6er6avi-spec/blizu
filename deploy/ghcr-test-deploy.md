# Blizu Test: GHCR image deployment

The Test workflow builds the `api` and `web` Docker targets on GitHub Actions and publishes immutable tags:

- `ghcr.io/6er6avi-spec/blizu-api:<full-commit-sha>`
- `ghcr.io/6er6avi-spec/blizu-web:<full-commit-sha>`

The VPS only pulls these tags and runs Compose with `--no-build`. The `blizu_test_data` volume remains the only application data volume. No secrets are passed to the build or stored in the images.

## One-time VPS setup

Create a read-only GitHub token with `read:packages` permission (or make both GHCR packages public if that is acceptable for this public application repository). Keep the token only on the VPS:

```bash
sudo install -d -o root -g root -m 0700 /etc/blizu-test
sudo install -o root -g root -m 0600 /dev/null /etc/blizu-test/ghcr.env
sudoedit /etc/blizu-test/ghcr.env
```

The file must contain:

```bash
GHCR_USERNAME=YOUR_GITHUB_LOGIN
GHCR_TOKEN=YOUR_READ_PACKAGES_TOKEN
```

Before merging, install the deployment and rollback scripts on the VPS. Then add the repository Actions variable `BLIZU_GHCR_DEPLOY_ENABLED=true` in Settings → Secrets and variables → Actions → Variables. Until this variable is set, GitHub will build and publish images but will skip the VPS deployment. After installing the scripts and setting the variable, run the `Deploy Blizu Test` workflow manually with branch `Test` to perform the first image-based deployment.\n\nInstall the deployment and rollback scripts after merging this change into `Test`:

```bash
sudo install -o root -g root -m 0755 /opt/blizu-test/deploy/blizu-test-deploy.sh /usr/local/sbin/blizu-test-deploy
sudo install -o root -g root -m 0755 /opt/blizu-test/deploy/blizu-test-rollback.sh /usr/local/sbin/blizu-test-rollback
```

The SSH deployment command remains `deploy`; the existing SSH forced-command entry point does not need to accept arbitrary arguments.

## Rollback

Run on the VPS whenever a previous image version is recorded:

```bash
sudo /usr/local/sbin/blizu-test-rollback
```

The deploy script also attempts an automatic rollback if the new API fails its health check. On the first image-based deploy it records the currently running local `blizu-api:latest` / `blizu-web:latest` images as the rollback target; later deploys retain the immediately previous SHA-tagged API/Web images. Cleanup matches only the two Blizu GHCR image repositories; it does not remove other projects' images, containers, volumes, or data.

## Safety notes

- Do not run `docker system prune`, `docker image prune`, or global `docker builder prune` as part of this deployment.
- Existing server-side BuildKit cache is not safely attributable to Blizu alone on a shared builder. It is intentionally left untouched; future deployments no longer create new server-side build cache.
- The first image-based deployment can roll back to the old local `blizu-*:latest` images, provided those images are still present locally.

## Weekly server build-cache cleanup

The old shared Docker builder cache can be cleaned without deleting images, containers, networks, or volumes. The cleanup removes only unused builder-cache records older than seven days; because the VPS uses a shared builder, it may also remove stale cache entries left by other projects (their next build may take longer, but their running services and data are untouched).

Install and enable the weekly systemd timer:

```bash
sudo install -o root -g root -m 0755 /opt/blizu-test/deploy/docker-builder-cache-cleanup.sh /usr/local/sbin/docker-builder-cache-cleanup
sudo install -o root -g root -m 0644 /opt/blizu-test/deploy/docker-builder-cache-cleanup.service /etc/systemd/system/docker-builder-cache-cleanup.service
sudo install -o root -g root -m 0644 /opt/blizu-test/deploy/docker-builder-cache-cleanup.timer /etc/systemd/system/docker-builder-cache-cleanup.timer
sudo systemctl daemon-reload
sudo systemctl enable --now docker-builder-cache-cleanup.timer
sudo systemctl start docker-builder-cache-cleanup.service
sudo systemctl status docker-builder-cache-cleanup.timer --no-pager
```

The one-time service start begins reclaiming unused cache older than seven days. Check the result with `docker system df`. Do not use `docker system prune`, `docker image prune`, or `docker volume prune` on this shared VPS.
