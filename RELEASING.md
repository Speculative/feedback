# Check a revision before updating an app

Use Node.js 24 and Python 3.12 to match CI. When you change the package
version, update `web/package.json`, `pyproject.toml`, and both dependency locks.

Run the build and test commands in the README from a clean checkout. Check
that the npm tarball includes the compiled pane, type declarations, and CSS.
Check that the Python wheel includes `site_feedback`. Follow the README to
install the pane and backend in a separate app and run the desktop integration
checks.

Once the checks pass, update the submodule to the tested commit in your app.
Rebuild the npm tarball and run `npm install` with the tarball path again. If
you use the Python backend, run `uv sync --reinstall-package site-feedback`
to rebuild the local dependency. Commit the updated pin and dependency files
together.
