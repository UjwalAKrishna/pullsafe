# Security Policy

## Supported versions

Only the latest release of pullsafe receives security fixes. Older versions are not patched; upgrade to the most recent release.

## Reporting a vulnerability

Please do not open a public issue for security problems.

Report vulnerabilities through GitHub private vulnerability reporting on this repository: go to the **Security** tab and choose **Report a vulnerability**. This keeps the report private between you and the maintainers until a fix is available.

Include:

- the pullsafe version (`pullsafe --version`) and Node.js version
- the steps or input needed to reproduce the issue
- the impact you expect

You can expect an acknowledgement within a few business days. Confirmed issues are fixed in a new release, and the advisory is published once users have had a reasonable chance to upgrade.

## Scope

pullsafe reads the compose file, its `.env` file, the record file and, if asked, `docker inspect` output. It writes only the record file, and only with `pullsafe record`. The record holds service names, image names and versions; passwords and other environment values are never printed or stored.

For a tag that does not name a release series it asks the registry in the image name for the manifest and image configuration, without credentials. A compose file therefore decides which host is contacted, as it does with `docker compose pull`. Use `--offline` on files you do not trust.
