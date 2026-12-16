# AGENTS.md — Ruimtes Beeldbeheer

## Overzicht

Beheerapplicatie voor beelden en metadata (naam, bestandsnaam, afmetingen in **units**, tags en kleuren) voor het Ruimtes-project.

- **Productie URL**: https://ruimtes-beheer.nodebox.workers.dev
- **Repository**: `codespacehelp/ruimtes` (publiek, default branch `main`)
- **Cloudflare account**: Sint Lucas (`40728e030c0e1a608b66d84b0de7ac62`)
- **Resources**:
  - Worker: `ruimtes-beheer`
  - D1 Database: `ruimtes-db` (`bafba461-6a2b-41e3-bdf6-bded199edfe9`)
  - R2 Bucket: `ruimtes-media` (originele resolutie)

## Stack & Structuur

- `src/` — Hono Worker backend (`src/index.tsx`, `src/routes/api.ts`, `src/routes/media.ts`, `src/types.ts`)
- `admin/` — React + Vite SPA met TanStack Query, Zustand, Lucide icons en Vanilla CSS (OKLCH, `border-radius: 0`, light/dark mode)
- `schema.sql` — Cloudflare D1 schema (`items`, `item_tags`, `item_colors`)
- `scripts/import-excel.mjs` — Importeert `Tags Ruimtes.xlsx` + `media/` naar D1 en R2 (`--local` of `--remote`)
- `.github/workflows/deploy.yml` — Automatische deploy naar Cloudflare Workers bij elke push naar `main`

## Conventies

- Afmetingen (`width`, `height`) zijn numerieke **units** (geen meters).
- Geen login/authenticatie voorlopig; de interface staat bewust open.
- Geen Cloudflare Images-integratie voorlopig; originele beelden staan in R2 en worden geserveerd via `/media/:key`.

## UI-wijzigingen & Screenshots

Bij zichtbare UI-wijzigingen neemt de agent zelf **voor- en na-screenshots** en toont die aan de gebruiker, zodat de gebruiker het verschil meteen kan vergelijken zonder zelf lokaal een server te moeten starten:

1. Neem eerst een **voor-screenshot** van de huidige staat (via de lokale dev-server of de live site) voordat je de UI-wijziging doorvoert.
2. Voer de wijziging door, bouw de admin UI (`npm run build`) en start tijdelijk de lokale server (`npm run dev` / `wrangler dev` op `http://localhost:8787`).
3. Neem een **na-screenshot** (van dezelfde weergave/toestanden, inclusief eventuele nieuwe interacties) en stop de tijdelijke server nadien weer.
4. Presenteer de voor- en na-screenshots overzichtelijk aan de gebruiker.

## Lokale setup (nieuwe checkout / worktree)

Voer bij een nieuwe checkout of verse omgeving eerst deze stappen uit voordat je de dev-server start:

```bash
npm install          # Installeer alle Node dependencies
npm run seed:local   # Pas schema.sql toe en seed lokale D1-database en R2-bucket (Tags Ruimtes.xlsx + media/)
```

## Commando's

```bash
npm run dev          # Lokale Worker + Vite watch build (http://localhost:8787)
npm run typecheck    # TypeScript check voor Worker én admin UI
npm run build        # Productiebuild van admin UI naar static/admin/
npm run format       # Prettier
npm run seed:local   # Importeer Excel + media in lokale D1 en R2
npm run seed:remote  # Importeer Excel + media in remote D1 en R2
```

## "Ship" Workflow

Wanneer de gebruiker het woord **"ship"** gebruikt (bv. *"ship dit"*, *"ship"*), betekent dit: wijzigingen naar `main` pushen zodat GitHub Actions automatisch naar Cloudflare deployt, én verifiëren dat de nieuwe versie effectief live staat.

Volg altijd deze stappen:

1. **Controleer lokaal**:
   ```bash
   npm run typecheck && npm run build
   ```
   (Als `schema.sql` gewijzigd is, voer ook de D1-migratie uit op remote vóór of bij het deployen.)
2. **Commit & push naar `main`**:
   - Commit de wijzigingen met een duidelijke boodschap.
   - Push naar `origin main`:
     ```bash
     git push origin main
     ```
   - Noteer de commit hash: `git rev-parse HEAD`.
3. **Volg de GitHub Actions deploy**:
   - Wacht tot de workflow-run van `.github/workflows/deploy.yml` voor deze commit klaar is en slaagt:
     ```bash
     gh run list -R codespacehelp/ruimtes --workflow=deploy.yml --limit 1
     gh run watch <RUN_ID> -R codespacehelp/ruimtes --exit-status
     ```
4. **Verifieer de live deploy**:
   - Controleer het versie-endpoint:
     ```bash
     curl -sS https://ruimtes-beheer.nodebox.workers.dev/api/version
     ```
   - Bevestig dat het teruggegeven `"commit"`-veld exact overeenkomt met `git rev-parse HEAD` en dat `"ok": true` is.
   - Controleer bij grote UI/API-wijzigingen ook kort of de live site (`https://ruimtes-beheer.nodebox.workers.dev/`) HTTP 200 geeft en de wijziging werkt.
5. **Meld het resultaat**:
   - Bevestig de gedeployde commit hash, de workflow-status en de live URL.
