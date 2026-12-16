# Verification

Run from the repository root after installing dependencies. The [CI workflow](../.github/workflows/code-checks.yml) contains the full setup, including FFmpeg and browser fixtures.

```sh
python3 -m unittest discover -s tests/python -p 'test_*.py'
npm run test:catalog
npm run test:routes
npm run test:regressions
node tests/deployment/test-layout.js
node tests/deployment/test-data-sync.js
node tests/deployment/test-release.js
```

The Python suite covers collectors, reconciliation and builders. Integration tests exercise the server and shared browser logic. Deployment tests cover migration, packaging, release switching and recovery. Browser checks use isolated rooms, synthetic media and muted playback. Do not run room creation tests against production.
