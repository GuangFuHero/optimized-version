#!/usr/bin/env bash
# One-command staging deploy. Runbook & design rationale: DEPLOY.md.
# Usage:
#   ./scripts/deploy.sh              deploy origin/main
#   ./scripts/deploy.sh <git-ref>    deploy a tag/SHA (also the manual-rollback path)
#   SEED_MOCK=true ./scripts/deploy.sh   additionally (re)apply the mock-scenario seed
#   NEXT_APPS=admin ./scripts/deploy.sh  rebuild only the named Next apps: `frontend` (the site) and/or
#                                        `admin`; empty rebuilds neither. Unset = both, the default. A
#                                        Next app left out keeps running the image it already has.
#
# -E (errtrace) is REQUIRED: without it the ERR trap does not fire for failures inside
# functions (gen_env, compose wrapper) and the rollback would be silently skipped.
set -Eeuo pipefail

export COMPOSE_FILE=docker-compose.staging.yml
# Must match the project name of the ALREADY-RUNNING stack on the VM (dir name "Backend" → "backend"),
# so existing containers/volumes (backend_pgdata, backend_redisdata) are reused, not shadowed.
export COMPOSE_PROJECT_NAME=backend

IMAGE=disaster-backend
LOCK_FILE=/var/lock/disaster-deploy.lock
GCS_BUCKET="gs://wanguard-250923-db-backups"    # created by the one-time bootstrap (30-day lifecycle)
READYZ_URL=http://localhost:8000/readyz
BACKEND_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# Unset and empty differ on purpose: unset builds both, NEXT_APPS="" builds neither.
read -r -a NEXT_APP_LIST <<< "${NEXT_APPS-frontend admin}"
BUILD_CACHE_MAX_AGE=168h      # build cache older than this is pruned before every deploy
MIN_FREE_GB=5                 # after that prune, a deploy with less free disk than this does not start

# Globals shared with the failure trap
STAGE=pre            # pre -> worktree -> service
OLD_SHA=""
LAST_BACKUP="(none)"

compose() { docker compose "$@"; }               # NEVER call docker compose directly (C2)
log() { printf '\n==> %s\n' "$*"; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

wait_ready() {
    local i
    for i in $(seq 1 12); do
        curl -fsS "$READYZ_URL" >/dev/null 2>&1 && return 0
        sleep 5
    done
    return 1
}

on_failure() {
    local rc=$?
    # Best-effort recovery: drop errexit and the trap so a failing recovery command
    # cannot abort the handler before the diagnostics are printed (review S2).
    trap - ERR
    set +e
    printf '\nDEPLOY FAILED (exit=%s, stage=%s)\n' "$rc" "$STAGE" >&2
    case "$STAGE" in
        worktree)   # failed before touching the running service: restore worktree only (C5)
            git checkout --detach "$OLD_SHA"
            printf 'Worktree restored to %s; running service was never touched.\n' "$OLD_SHA" >&2
            printf 'NOTE: DB schema may have advanced. Backup: %s\n' "$LAST_BACKUP" >&2
            ;;
        service)    # new version failed readiness: full rollback on the previous image
            printf 'Rolling back service to previous image...\n' >&2
            git checkout --detach "$OLD_SHA"
            if docker image inspect "$IMAGE:prev" >/dev/null 2>&1; then
                docker tag "$IMAGE:prev" "$IMAGE:latest"
                compose up -d --no-build --force-recreate backend
                if wait_ready; then
                    printf 'Rolled back to %s and healthy again.\n' "$OLD_SHA" >&2
                else
                    printf 'OLD VERSION ALSO UNHEALTHY — manual intervention required.\n' >&2
                    printf 'Inspect: docker compose logs backend ; docker compose ps\n' >&2
                fi
            else
                printf 'No %s:prev image (first deploy?) — manual intervention required.\n' "$IMAGE" >&2
            fi
            printf 'NOTE: DB schema may have advanced (migrations are forward-only).\n' >&2
            printf 'Backup: %s — restore manually if needed.\n' "$LAST_BACKUP" >&2
            ;;
        *)  printf 'Nothing was changed.\n' >&2 ;;
    esac
    exit "$rc"
}

gen_env() {     # .env is a deploy-time artifact: compose interpolation + container env share it (S7)
    log "generating .env from Secret Manager"
    local secret_key pg_pw smtp_key kotsms_user kotsms_pw oauth_google_secret oauth_line_secret
    local tunnel_token tgos_addr_app_id tgos_addr_api_key tgos_geo_app_id tgos_geo_api_key
    secret_key=$(gcloud secrets versions access latest --secret=staging-backend-jwt-signing-key)
    pg_pw=$(gcloud secrets versions access latest --secret=staging-backend-postgres-password)
    smtp_key=$(gcloud secrets versions access latest --secret=staging-backend-smtp2go-api-key)
    kotsms_user=$(gcloud secrets versions access latest --secret=staging-backend-kotsms-username)
    kotsms_pw=$(gcloud secrets versions access latest --secret=staging-backend-kotsms-password)
    # The backend runs the Google and LINE sign-in (ADR-331).
    oauth_google_secret=$(gcloud secrets versions access latest --secret=staging-backend-google-client-secret)
    oauth_line_secret=$(gcloud secrets versions access latest --secret=staging-backend-line-channel-secret)
    # The two TGOS address services' keys (Spec/027). TGOS takes them from the VM's registered IP alone.
    tgos_addr_app_id=$(gcloud secrets versions access latest --secret=staging-backend-tgos-addr-app-id)
    tgos_addr_api_key=$(gcloud secrets versions access latest --secret=staging-backend-tgos-addr-api-key)
    tgos_geo_app_id=$(gcloud secrets versions access latest --secret=staging-backend-tgos-geo-app-id)
    tgos_geo_api_key=$(gcloud secrets versions access latest --secret=staging-backend-tgos-geo-api-key)
    # The Cloudflare Tunnel's token, for the cloudflared container. The Next apps hold no secret.
    tunnel_token=$(gcloud secrets versions access latest --secret=staging-cloudflared-tunnel-token)
    # Backend values are embedded unquoted in the .env AND the asyncpg DSN URL: restrict to a charset
    # safe for compose's .env parser, the URL, and shell.
    # NOT die: an explicit exit bypasses the ERR trap; `false` trips it so the worktree is restored.
    [[ "$pg_pw" =~ ^[A-Za-z0-9_-]+$ ]] \
        || { printf 'ERROR: postgres password has .env/DSN-unsafe characters\n' >&2; false; }
    [[ "$secret_key" =~ ^[A-Za-z0-9_-]+$ ]] \
        || { printf 'ERROR: backend jwt key has .env-unsafe characters\n' >&2; false; }
    [[ "$smtp_key" =~ ^[A-Za-z0-9_-]+$ ]] \
        || { printf 'ERROR: smtp2go key has .env-unsafe characters\n' >&2; false; }
    [[ "$kotsms_user" =~ ^[A-Za-z0-9_-]+$ && "$kotsms_pw" =~ ^[A-Za-z0-9_-]+$ ]] \
        || { printf 'ERROR: a kotsms credential has .env-unsafe characters\n' >&2; false; }
    # The OAuth secrets, the TGOS keys and the tunnel token go into plain KEY=value (not a URL), so only
    # newlines would corrupt the dotenv file — they may legitimately contain + / = and are fine unquoted.
    for v in "$oauth_google_secret" "$oauth_line_secret"; do
        [[ -n "$v" && "$v" != *$'\n'* ]] \
            || { printf 'ERROR: a backend OAuth secret is empty or multi-line\n' >&2; false; }
    done
    for v in "$tgos_addr_app_id" "$tgos_addr_api_key" "$tgos_geo_app_id" "$tgos_geo_api_key"; do
        [[ -n "$v" && "$v" != *$'\n'* ]] \
            || { printf 'ERROR: a TGOS key is empty or multi-line\n' >&2; false; }
    done
    [[ -n "$tunnel_token" && "$tunnel_token" != *$'\n'* ]] \
        || { printf 'ERROR: the tunnel token is empty or multi-line\n' >&2; false; }
    # Two files for least privilege: backend secrets (DB password, JWT key) NEVER reach the
    # public-facing frontend/cloudflared containers. Non-secret config is shared (harmless).
    rm -f .env .env.frontend   # recreate under umask 177 so both are 0600
    umask 177
    {
        printf '# GENERATED by deploy.sh %s — do not edit; regenerated every deploy\n' \
            "$(date -u +%FT%TZ)"
        printf 'POSTGRES_PASSWORD=%s\n' "$pg_pw"
        printf 'SQLALCHEMY_DATABASE_URL=postgresql+asyncpg://postgres:%s@db:5432/postgres\n' "$pg_pw"
        printf 'REDIS_URL=redis://redis:6379\n'
        printf 'SECRET_KEY=%s\n' "$secret_key"
        printf 'SMTP2GO_API_KEY=%s\n' "$smtp_key"
        # SMS_PROVIDER is written here, not in deploy-config.staging.env. bash parsed this function
        # before the checkout, so a deploy that changes gen_env still runs the old body while the
        # config file already comes from the new checkout: from there the provider would switch on
        # one deploy before the credentials are written, and every SMS would fail in between.
        printf 'SMS_PROVIDER=kotsms\n'
        printf 'KOTSMS_USERNAME=%s\n' "$kotsms_user"
        printf 'KOTSMS_PASSWORD=%s\n' "$kotsms_pw"
        printf 'GOOGLE_CLIENT_SECRET=%s\n' "$oauth_google_secret"
        printf 'LINE_CHANNEL_SECRET=%s\n' "$oauth_line_secret"
        printf 'TGOS_ADDR_APP_ID=%s\n' "$tgos_addr_app_id"
        printf 'TGOS_ADDR_API_KEY=%s\n' "$tgos_addr_api_key"
        printf 'TGOS_GEO_APP_ID=%s\n' "$tgos_geo_app_id"
        printf 'TGOS_GEO_API_KEY=%s\n' "$tgos_geo_api_key"
        cat scripts/deploy-config.staging.env
    } > .env
    {
        printf '# GENERATED by deploy.sh %s — do not edit; regenerated every deploy\n' \
            "$(date -u +%FT%TZ)"
        printf 'TUNNEL_TOKEN=%s\n' "$tunnel_token"
        cat scripts/deploy-config.staging.env
    } > .env.frontend
    umask 022
}

main() {
    cd "$BACKEND_DIR"
    local target_ref="${1:-origin/main}" start_ts
    start_ts=$(date +%s)

    exec 9>"$LOCK_FILE"
    flock -n 9 || die "another deploy is already in progress"

    log "[1/9] preflight"
    docker info >/dev/null 2>&1 || die "docker daemon not running"
    command -v gcloud >/dev/null || die "gcloud not installed"
    command -v gsutil >/dev/null || die "gsutil not installed"
    command -v curl >/dev/null || die "curl not installed"
    [[ "$GCS_BUCKET" != *CHANGE_ME* ]] || die "GCS_BUCKET not configured (see bootstrap)"
    gcloud auth list --filter=status:ACTIVE --format='value(account)' | grep -q . \
        || die "no active gcloud identity (VM service account?)"
    [ -z "$(git status --porcelain)" ] || die "git working tree not clean"
    local app
    for app in "${NEXT_APP_LIST[@]}"; do
        [[ "$app" == frontend || "$app" == admin ]] || die "NEXT_APPS takes frontend and admin, not '$app'"
    done
    # Build cache, not images: :latest and :prev (the rollback target) are images and stay. Every deploy
    # leaves a fresh copy of the install and build layers, and the `docker image prune` at the end never
    # reaches them.
    log "pruning build cache older than $BUILD_CACHE_MAX_AGE: $(
        docker builder prune -f --filter "until=$BUILD_CACHE_MAX_AGE" | tail -n 1)"
    local docker_root free_gb
    docker_root=$(docker info --format '{{.DockerRootDir}}')
    free_gb=$(( $(df -BM --output=avail "$docker_root" | tail -n 1 | tr -dc '0-9') / 1024 ))
    log "disk: ${free_gb}G free under $docker_root"
    (( free_gb >= MIN_FREE_GB )) || die "under ${MIN_FREE_GB}G free: clear space first (DEPLOY.md)"

    log "[2/9] recording rollback baseline (from the RUNNING container, not tags)"
    OLD_SHA=$(git rev-parse HEAD)
    local running_ctr running_img
    # Prefer the RUNNING container; fall back to stopped ones (crashed backend still has the right image).
    running_ctr=$(compose ps -q backend | head -n1 || true)
    [ -n "$running_ctr" ] || running_ctr=$(compose ps -aq backend | head -n1 || true)
    if [ -n "$running_ctr" ]; then
        running_img=$(docker inspect --format '{{.Image}}' "$running_ctr")
        docker tag "$running_img" "$IMAGE:prev"
        log "baseline: sha=$OLD_SHA image=$running_img"
    else
        log "WARNING: no existing backend container (first deploy?) — image rollback unavailable"
    fi

    log "[3/9] checking out ${target_ref}"
    git fetch --all --tags --prune
    trap on_failure ERR
    STAGE=worktree                      # from here, any failure restores the worktree
    git checkout --detach "$target_ref"
    log "deploying $(git rev-parse --short HEAD): $(git log -1 --format=%s)"

    log "[4/9] generating .env (after checkout, so new refs can add variables)"   # S2
    gen_env

    log "[5/9] building db + backend, then the Next apps one at a time: ${NEXT_APP_LIST[*]:-(none)}"
    # db is built too (PostGIS + h3-pg, ADR-283): `compose up` below only builds an image that
    # is missing, so without this a Dockerfile change would never reach an existing VM. A
    # changed image makes step 6 recreate the db container on the same pgdata volume.
    compose build db backend
    # The services this ref's compose file defines. A ref from before the back office has no `admin`,
    # and deploying one is how a rollback goes: it must not stop on the missing service.
    local services
    services=$(compose config --services)
    # One Next build at a time: the VM has 4 GB, already partly in swap while idle, and two at once can
    # wake the OOM killer. The second app reuses the first one's install layer (Frontend/Dockerfile).
    for app in "${NEXT_APP_LIST[@]}"; do
        if grep -qx "$app" <<< "$services"; then
            compose build "$app"
        else
            log "skipping $app: $(git rev-parse --short HEAD) does not define it"
        fi
    done

    local -a infra=(db redis)
    if grep -qx tile-redis <<< "$services"; then
        infra+=(tile-redis)
    else
        log "skipping tile-redis: $(git rev-parse --short HEAD) does not define it"
    fi
    log "[6/9] starting ${infra[*]} (waiting for healthy)"
    compose up -d --wait "${infra[@]}"

    log "[7/9] backing up DB to GCS before migrate"
    local ts
    ts=$(date +%Y%m%d-%H%M%S)
    LAST_BACKUP="$GCS_BUCKET/pre-deploy-$ts.sql.gz"
    compose exec -T db pg_dump -U postgres postgres | gzip | gsutil -q cp - "$LAST_BACKUP"
    log "backup done: $LAST_BACKUP"

    log "[8/9] migrate + seeds (in one-off backend containers — old container lacks new files)"  # C3
    compose run --rm backend alembic upgrade head
    # PYTHONPATH: the script imports `app.*`; WORKDIR is /app but `python scripts/x.py` puts only
    # scripts/ on sys.path (alembic is unaffected — its env.py resolves paths itself).
    compose run --rm -e PYTHONPATH=/app backend python scripts/seed_rbac.py
    if [ "${SEED_MOCK:-false}" = "true" ]; then
        log "applying mock-scenario seed (SEED_MOCK=true)"
        compose exec -T db psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
            < scripts/seed_mock_scenarios.sql
    fi

    log "[9/9] starting new backend + Next apps + tunnel + retention, waiting for backend readiness"
    STAGE=service                       # from here, failure = full image rollback
    # `retention` runs the notification cleanup loop (PRD Q4) off the same backend image.
    # Named explicitly like the rest: this file never does a bare `compose up`. A Next app left out of
    # NEXT_APPS keeps its image: `up` builds only an image that is missing.
    local -a up=(backend frontend cloudflared retention)
    if grep -qx admin <<< "$services"; then
        up+=(admin)
    fi
    compose up -d "${up[@]}"
    wait_ready || false                 # backend readiness gates rollback (Next apps/tunnel do not)

    trap - ERR
    # Next apps + tunnel are NOT part of the rollback gate (backend-only). Warn-only smoke check.
    local url
    for url in https://staging.wan-guard.com https://admin-staging.wan-guard.com; do
        if curl -fsS --max-time 10 "$url" >/dev/null 2>&1; then
            log "reachable via tunnel: $url"
        else
            log "WARN: $url not reachable yet (the app or the tunnel may still be starting)"
        fi
    done
    docker image prune -f >/dev/null || true    # dangling only; :latest/:prev survive; never fail a good deploy
    log "DEPLOY OK — $(git rev-parse --short HEAD) in $(( $(date +%s) - start_ts ))s"
    log "rollback hint: ./scripts/deploy.sh $OLD_SHA"
}

main "$@"
