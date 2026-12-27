# Deployment

## Deploy from GitHub (no terminal needed)

1. In the Cloudflare dashboard open **Workers & Pages** and select **Create application**.
2. Select **GitHub**, sign in if asked, and give Cloudflare access to this repository.
3. Select the repository and use these settings:

   | Setting | Value |
   |---|---|
   | Project name | `open-materials-atlas`, the same as `name` in `wrangler.jsonc` |
   | Build command | `npm run build` |
   | Deploy command | `npx wrangler deploy` |
   | Root directory | leave as the repository root |

4. Select **Save and Deploy**. Every later push to `main` deploys again.

If you use the R2 setup below, change the deploy command to `npx wrangler deploy --env r2`.

## Deploy from your computer

Sign in, or set `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` in your shell. The token needs the
"Edit Cloudflare Workers" template; add R2 edit permission for bulk storage. Never commit it.

```bash
npx wrangler login
```
```bash
npm ci
```
```bash
npm run check
```
```bash
npx wrangler deploy --env=""
```

Wrangler prints the `*.workers.dev` address. Test it:

```bash
npm run smoke -- https://open-materials-atlas.YOUR-SUBDOMAIN.workers.dev
```

## Bulk storage in R2 (optional)

```bash
npx wrangler r2 bucket create open-materials-atlas-shards
```

Create a dataset. This example makes random load-test rows, labelled as such:

```bash
python -m pipelines.ingest --out out synthetic --rows 3000000
```
```bash
python -m pipelines.shards.verify out/synthetic-smoke-test
```

Upload it. For a few files, wrangler is enough. Shards go first and `manifest.json` last, so readers never see a
manifest that points to missing files:

```bash
(cd out && { find synthetic-smoke-test -name '*.parquet'; find synthetic-smoke-test -name 'manifest-*.json'; echo synthetic-smoke-test/facets.json; echo synthetic-smoke-test/manifest.json; }) | while read -r f; do npx wrangler r2 object put "open-materials-atlas-shards/$f" --file "out/$f" --remote < /dev/null || break; done
```

For thousands of files use an S3 client with an R2 access key, here an rclone remote called `r2`:

```bash
rclone copy out/synthetic-smoke-test r2:open-materials-atlas-shards/synthetic-smoke-test --exclude manifest.json --transfers 32 && rclone copyto out/synthetic-smoke-test/manifest.json r2:open-materials-atlas-shards/synthetic-smoke-test/manifest.json
```

List the datasets the app should offer, then deploy with the bucket attached:

```bash
echo '{"datasets":["seed-open-directory","synthetic-smoke-test"]}' > out/index.json && npx wrangler r2 object put open-materials-atlas-shards/index.json --file out/index.json --remote
```
```bash
npx wrangler deploy --env r2
```

The `r2` environment deploys to the same Worker name. Keep using `--env r2` afterwards: a plain deploy removes the binding.

## Custom domain

The domain must be a zone in the same Cloudflare account. Add this at the top level of `wrangler.jsonc`, and inside
`env.r2` as well if you use it, then deploy again. Cloudflare creates the DNS record and certificate.

```jsonc
"routes": [{ "pattern": "materials.example.org", "custom_domain": true }]
```

## Roll back

```bash
npx wrangler rollback
```
