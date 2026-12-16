# Prepare a release

The first candidate is version `0.1.0`. Use the same version in
`web/package.json` and `pyproject.toml`, and refresh both dependency locks
when changing the version. Use Node.js 24 and Python 3.12 to match CI.

Run the build and test commands in the README from a clean checkout. Check
that the npm tarball includes the compiled pane, type declarations, and CSS.
Check that the Python wheel includes `site_feedback`. Install both artifacts
in a separate app and follow the desktop integration checks in the README.

Before publishing, confirm the distribution license and the package names
or scopes on the chosen npm and Python registries. Add the approved license
and update package metadata accordingly. Once the checks pass, tag the
release commit and publish the artifacts built from the tag.

The source was extracted from Armillary at commit
`9da6cd9d3219138e391f16c13c91b3b86a9051b3`. The original extraction was
`5677fd7bd94c525a8048bb64b58389b4cb7fca31`.
