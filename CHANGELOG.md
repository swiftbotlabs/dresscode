# Changelog

Dresscode was built for HackTheFashion Global '26, starting on 10 Dec 2026. The full development history is in this repository's
git log, with the original commit dates.

One edit was made to the history before publishing: in the first commits, three developer scripts (`scripts/deploy.sh`,
`scripts/dev_real.sh`, `scripts/plan_cli.mjs`) read API keys from files on our machine. Those scripts were replaced in those commits
by their later versions, which read keys from environment variables, and two one-off image-generation scripts that only worked on our
machine were left out. Commit messages, dates and all app code are unchanged.

Until 13 Dec the repository was published as one squashed commit (`56565e2`, 12 Dec); this history replaces it.
