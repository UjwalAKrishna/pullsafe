# Changelog

All notable changes to this project are documented here. The format follows Keep a Changelog and the project uses Semantic Versioning.

## [1.0.0] - Unreleased

### Added

- Check of compose files for database images that would jump a release series, go back, or lose the PostgreSQL data path
- Upgrade rules for PostgreSQL, MySQL, MariaDB, MongoDB, Redis and Elasticsearch, each with its official source
- Anonymous lookup of floating tags in the image's registry
- `pullsafe record`, also from `docker inspect` output, and `--from` and `--base` for the running version
- JSON output and exit codes for scripts
