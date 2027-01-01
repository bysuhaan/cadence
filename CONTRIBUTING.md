# Working on Cadence

Use a small example from a three-person team to explain the management problem. Include the expected outcome, a test and any impact on what teammates can see. For a UI change, use fictional content in screenshots.

Follow the [local setup](README.md#try-the-demo). From the repository root, run `npm run build`, `npm run typecheck` and `npm test`. Keep changes to scoring rules explicit and update their examples. Do not commit credentials, screenshots of real work, pairing codes, uploads or generated installers.

## Database tests

**These tests truncate tables.** Start a disposable PostgreSQL 16 instance on loopback, create an empty database named `cadence_test` with a dedicated owner and set `TEST_DATABASE_URL` in this shell only. Do not point it at a development or shared instance. No URL parameters are accepted. Leave `DATABASE_URL` unset during tests.

Example format using placeholders only

```text
postgresql://TEST_USER:TEST_PASSWORD@127.0.0.1:5432/cadence_test
```

Run `npm run test:api`. The command compiles shared and server code and runs the suites serially. Discard the test instance after use. A database name check cannot establish whether the data is disposable.

## Optional components

The Chromium companion can be loaded unpacked from `apps/extension` in an isolated test profile. Check [privacy](PRIVACY.md) before pairing. The desktop source is a separate Tauri project in `apps/desktop/src-tauri` with its own Cargo lockfile. The npm build does not produce installers.

