# Security policy

Only the latest commit on the default branch is supported.

Please report vulnerabilities privately through **Security → Report a vulnerability** on GitHub, not in a public issue.
Include steps to reproduce and the impact you expect.

In scope: the Worker API and shard proxy, export handling, dependency issues, and ingestion of untrusted files.
Never commit credentials. Use `wrangler login` or CI secrets for `CLOUDFLARE_API_TOKEN`.
