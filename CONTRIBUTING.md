# Contributing to pullsafe

Thanks for considering a contribution. This document covers local setup, the branch and commit conventions, and how to open a pull request.

## Setup

Requirements: Node.js 22 or newer and npm.

```sh
git clone https://github.com/UjwalAKrishna/pullsafe.git
cd pullsafe
npm ci
```

Before opening a pull request, run the same checks CI runs:

```sh
npm run lint
npm run typecheck
npm run build
npm test
```

All four must pass.

## Branches

Branch from `develop` and use one of these prefixes, followed by a short kebab-case description:

- `feat/` for new behaviour
- `fix/` for bug fixes
- `core/` for foundational repository and tooling work
- `docs/` for documentation changes
- `chore/` for maintenance that does not change behaviour
- `refactor/` for internal restructuring without behaviour changes

Example: `fix/read-long-volume-syntax`.

## Commits

Commits follow [Conventional Commits](https://www.conventionalcommits.org/):

```
<type>(<scope>): <short imperative summary>
```

- Keep each commit to one logical change.
- Use a lower-case subject with no trailing full stop.
- Add a body only when the reason for the change is not obvious from the subject.

Examples:

```
feat(rules): add mongodb 9.0 upgrade path
fix(compose): read nested variable defaults
docs(readme): document the --json flag
```

## Pull requests

- Open pull requests against `develop`, not `main`.
- Keep pull requests focused. Split unrelated changes into separate pull requests.
- Describe what changed and how you tested it. The pull request template lists the expected sections.
- Make sure CI passes on Linux, macOS and Windows before requesting review.

## Scope

pullsafe is intentionally small. It checks one thing: whether a pull would jump a database release series or strand its data directory. Features outside the scope described in [SPEC.md](SPEC.md) are unlikely to be accepted. Open an issue to discuss a proposal before writing code.

## Rules

Every entry in `src/rules.ts` restates what one official page says and links to it. Open the page before you add or change a rule, and add a test for the versions on both sides of it. A step that no official page describes stays without a rule; pullsafe then reports the jump and says that it has no confirmed rule.

## Conduct

Participation in this project is governed by the [Code of Conduct](CODE_OF_CONDUCT.md).
