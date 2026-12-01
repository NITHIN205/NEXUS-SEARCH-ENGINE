# Upgrading your running NEXUS to this version

Your uploaded project was the first NEXUS release, with no local edits. This archive is that same
project with the cinematic redesign and search-consistency fixes applied. Your database and the
uploaded files in the Docker volumes (or `backend/data/uploads`) are not touched.

## Apply

1. Stop the running app (`Ctrl+C` in the `npm run dev` / `mvn spring-boot:run` terminals, or `docker compose down` — **without** `-v`).
2. Back up your current `nexus` folder.
3. Replace these paths in your folder with the ones from this archive:
   `frontend/src/`, `frontend/package.json`, `backend/src/`, `verification/`, `scripts/` (new),
   `README.md`, `docker-compose.yml`, `.env.example`, `.gitignore`, `UPGRADE.md` (new).
   Delete `samples/` (the same files now live in `verification/fixtures/`).
4. Start again:

```bash
# Docker
docker compose up --build

# or locally
cd backend  && mvn spring-boot:run
cd frontend && npm install && npm run dev      # npm install removes the old recharts package
```

5. Hard-refresh http://localhost:5173 (Ctrl+Shift+R / Cmd+Shift+R).

The backend restart is required: the new History page uses `GET /api/search/history`.

## Optional: remove test documents you uploaded earlier

```bash
node scripts/remove-test-fixtures.mjs            # lists documents identical to the test fixtures
node scripts/remove-test-fixtures.mjs --apply    # deletes only those, through the API
```

## Check

```bash
cd backend  && mvn verify                        # unit + integration tests (Docker needed for Testcontainers)
cd frontend && npm run typecheck && npm run build
```
