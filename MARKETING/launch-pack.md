# Launch pack

Post only after the repository is public, the package is on npm and the site is deployed. Fill in or delete every bracketed placeholder.

## One line

> pullsafe checks your compose file before `docker compose pull` and stops when a database would jump a major version or lose its data path.

## Hacker News

Title:

> Show HN: Pullsafe – check for database major upgrades before docker compose pull

First comment:

> `postgres:latest` moved from 17 to 18 and then to 19, and since 18 the official image keeps its data in a different directory. If your compose file mounts the old one, the container stops with an error. `mysql:8` moved from 8.0 to 8.4 in the same quiet way.
>
> pullsafe reads the compose file, works out what each database tag stands for now (from the tag, or anonymously from the image configuration in the registry), and compares it with what you recorded as running. It exits 1 on a jump and prints the documented path, including the versions you have to stop at. Every rule links to the vendor's page.
>
> It does not migrate anything. The PostgreSQL behaviour is tested against real containers in CI; the other upgrade paths come from the documentation.
>
> [Your own reason for building it.] If a rule is wrong, a link to the page that says so is the best report.

## r/selfhosted and r/docker (read the self-promotion rules first)

Title: A check to run before docker compose pull, for when latest means a new Postgres major

> I wrote a small command line tool for the case where a pull moves a database image to a new major version. You record the running versions once from `docker inspect`, then run `npx pullsafe && docker compose pull`. If a database would jump, it stops and lists the documented steps. For Postgres it also checks that the volume is mounted where the image keeps its data, because that changed in 18.
>
> It covers the official Postgres, MySQL, MariaDB, MongoDB, Redis and Elasticsearch images. It needs Node 22, does not talk to the Docker daemon, and does not support registries that need a login.
>
> [repository link]

## X or Mastodon

1. `postgres:latest` in a compose file means the next pull can bring a server that refuses your data directory. `npx pullsafe` tells you before the pull.
2. It also knows the stops in between: MongoDB 6.0 to 8.0 goes through 7.0, MySQL 8.0 to 26.10 goes through 8.4 and 9.7. Each rule links to the vendor's page.
3. Open source, MIT, no Docker daemon needed for the check. [repository link]

## Awesome lists

Read each list's contribution guide first (verify that they accept the entry).

> [pullsafe](https://github.com/UjwalAKrishna/pullsafe) - Warns before a compose pull jumps a database major version or strands its data directory.

- `veggiemonk/awesome-docker`
- `awesome-selfhosted` lists servers, not tools; do not submit there

## Questions to expect

- **Why not just pin the tag?** Pin it. pullsafe tells you which tags are not pinned, and checks the day you or an update bot changes the pin.
- **Does Renovate or Dependabot not do this?** They propose new tags. They do not know your running version or your mounts. The two work together: run `pullsafe --base` on the pull request.
- **Can it do the upgrade?** No, on purpose.
