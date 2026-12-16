# Ruimtes — Beeldbeheer

Beheerapplicatie voor beelden en metadata (naam, bestandsnaam, afmetingen in units, tags en kleuren), gebouwd op **Cloudflare Workers**, **Hono**, **Cloudflare D1**, **Cloudflare R2** en **React + Vite**.

Live URL: https://ruimtes-beheer.nodebox.workers.dev

## Lokaal ontwikkelen

```bash
npm install
npm run seed:local
npm run dev
```

De app draait daarna op `http://localhost:8787`.

## Scripts

- `npm run dev` — start lokale Cloudflare Worker (`wrangler dev`) + Vite watch build
- `npm run build` — bouwt de React UI naar `static/admin/`
- `npm run typecheck` — controleert TypeScript voor worker en frontend
- `npm run seed:local` — importeert `Tags Ruimtes.xlsx` + `media/` in lokale D1 en R2
- `npm run seed:remote` — importeert `Tags Ruimtes.xlsx` + `media/` in remote D1 en R2
- `npm run deploy` — bouwt de frontend en deployt de Worker naar Cloudflare

## Automatische deploy (GitHub Actions)

Elke push naar `main` bouwt en deployt automatisch via `.github/workflows/deploy.yml`.
Voeg hiervoor in de repository-instellingen (`Settings → Secrets and variables → Actions`) de volgende secret toe:

- `CLOUDFLARE_API_TOKEN` — een Cloudflare API-token met rechten voor **Workers Scripts: Edit** (en optioneel `CLOUDFLARE_ACCOUNT_ID`, anders wordt `account_id` uit `wrangler.toml` gebruikt).
