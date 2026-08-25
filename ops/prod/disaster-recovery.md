# Production Recovery

The NAS production mirror contains everything not reproducible from Git and
GHCR:

- `archive/database`: checksummed PostgreSQL dumps
- `archive/card-images`: curated reference images
- `archive/scan-images`: private scan originals
- `archive/justtcg-collector`: history output and
  quota-saving response cache
- `archive/deployment`: last deployed Compose and image
  metadata
- `protected/private.env`: production
  database and provider credentials

## Restore A Replacement Authority Host

1. Install Docker Engine, the Compose plugin, Git, `rsync`, and `gio`. Mount the
   storage disk at `/path/to/storage` and the NAS `share` share.
2. Clone BinderLedger at `~/src/BinderLedger` and create `/path/to/deployment`.
3. Restore the production environment as `/path/to/deployment/.env`. Review the
   bind address and CORS origins for the replacement host.
4. Restore `card-images`, `scan-images`, and `justtcg-collector` under
   `/path/to/storage/app`.
5. Copy `ops/prod/docker-compose.yml` to `/path/to/deployment/docker-compose.yml`
   and restore the latest `images.env`.
6. Start PostgreSQL, verify the dump checksum from inside its NAS directory,
   then restore it:

```bash
cd /path/to/deployment
docker compose --env-file .env --env-file images.env up -d --wait db
docker compose --env-file .env --env-file images.env exec -T db \
  pg_restore --clean --if-exists --no-owner --no-privileges \
  -U binderledger -d binderledger < /path/to/latest.dump
docker compose --env-file .env --env-file images.env --profile tools run --rm migrate
```

7. Apply UID/GID permissions using the deployment workflow's preparation step,
   start `api`, `vision`, and `web`, and run the health checks from
   `deploy-prod.yml`.
8. Run `bash ops/prod/scripts/install-user-services.sh`, confirm user lingering
   is enabled, and verify all four timers with `systemctl --user list-timers`.
9. Register a repo-scoped BinderLedger GitHub Actions runner with labels
   `linux`, `x64`, `prod`, and `binderledger`.

Delete `justtcg-collector/output/.production-imported-through` only when
restoring collector output into a database dump that predates it; the next
historical run will then re-import completed collection files idempotently.
