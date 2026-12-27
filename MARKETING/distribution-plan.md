# Distribution plan

Work through the steps in order. Items marked "verify" depend on a third party and were not tested.

## Names

- npm: `pullsafe` was not taken on 2026-12-28 (`npm view pullsafe` returned 404).
- An unrelated project called "Pullsafe for macOS", a OneDrive recovery tool, uses `pullsafe.pages.dev`. This project uses `pullsafe-cli.pages.dev`. Decide whether you accept the shared name before the first publish.

## 1. Before the release

- [ ] Open the source of each rule again (`node dist/cli.js rules`) and update what changed; the pages were read on 2026-12-28
- [ ] Check the repository history for anything that should not be public, then make it public. npm provenance needs a public repository.
- [ ] Enable private vulnerability reporting; SECURITY.md points to it
- [ ] Upload `assets/og-preview.png` as the social preview

## 2. npm

- [ ] GitHub: Settings > Environments, create `npm`
- [ ] First release only: add a short-lived npm token as the environment secret `NPM_TOKEN`
- [ ] Merge `develop` into `main` through a pull request, set the date in CHANGELOG.md, then push the tag `v1.0.0`
- [ ] Watch `release.yml`, then run `npx pullsafe --version` in an empty directory
- [ ] On npmjs.com add the trusted publisher (repository `UjwalAKrishna/pullsafe`, workflow `release.yml`, environment `npm`), then delete the secret and revoke the token

## 3. Website

```sh
npx wrangler pages project create pullsafe-cli --production-branch main
npx wrangler pages deploy website --project-name pullsafe-cli
```

- [ ] If Cloudflare assigns another address, replace the URL in `website/`, `package.json`, `README.md` and `scripts/demo/capture.mjs`
- [ ] Open the site and check the video, the replay and the copy buttons

## 4. Announce

Use `launch-pack.md` after steps 1 to 3, one channel at a time, and stay around to answer. The people who need this run databases from compose files: r/selfhosted, r/docker, r/homelab, and maintainers of self-hosted apps that ship a compose file with a floating database tag.

## 5. Keep it correct

- A new major version of any of the six engines needs a check of the rules within a few days. PostgreSQL and MongoDB release a major version about once a year.
- The `registry` CI job fails if the official images change how they state their version.
