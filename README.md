# Cadence

**A self-hosted workspace for teams to plan a day, surface blockers and review what actually happened.**

[Try the demo](#try-the-demo) · [Run locally](#run-locally) · [Privacy](PRIVACY.md) · [Contribute](CONTRIBUTING.md)

## A management question, built into software

I'm Suhaan Singh Kushwaha, a Bachelor of Business Administration student. I built Cadence to explore a question about the future of management. **How early can a team spot a promise that's about to slip, and what can it do while there's still time to help?**

Imagine three people preparing a client proposal. One needs the cost estimate by 2 pm to finish the draft. At noon the person doing the estimate is still waiting on a quote. A manager who asks only how many tasks are complete misses the most important fact of the day. The deadline is at risk and someone else could help.

That's the kind of decision I want Cadence to support. I chose the architecture and used a coding agent to build the first version in about 12 hours. I tested the workflows, questioned the results and revised the design as I went.

## A day with Cadence

| Moment | In the workspace | Management decision |
| --- | --- | --- |
| 9 am | Each person chooses commitments and estimates the time needed. | What fits today? Which work should move? |
| Noon | A teammate records the missing quote as a blocker. | Who can unblock the estimate? |
| 2 pm | The team revisits the handoff and reschedules work if necessary. | Does the draft need a narrower scope? |
| End of day | Compare commitments with outcomes in the review. | Did we underestimate the work or miss a dependency? |

This is an example workflow. The people on the team make these decisions.

### What's in the repository

- A shared board, daily planning, projects, rescheduling and blocker tracking.
- Shared focus sessions, notifications, file transfers and a resource library.
- A prototype with fictional sample data, plus optional desktop and Chromium companions.
- Rule-based capacity estimates, focus categories and scores. Review the [scoring code](packages/shared/src/scoring.ts) before interpreting a number.

### The next experiment

I'd like to test a private AI assistant that notices a handoff at risk and asks, *“Sam needs your estimate in an hour. Would you like to draft an update?”* The person doing the work would choose whether to share anything. I'd measure whether teams catch delays earlier and how often people dismiss unhelpful prompts.

**That assistant is a proposal.** Current planning and scoring use rules. No AI service or model key is required.

## Try the demo

Use Node.js 24.12 or later in the 24.x series and npm 11 from the repository root. A database and tracking companions are unnecessary for the sample board.

```sh
npm ci --ignore-scripts
npm run build --workspace=packages/shared
npm run dev --workspace=apps/web
```

Open [the sample board](http://127.0.0.1:3000/prototype). Stop the dev server before starting Compose. Use fictional information throughout your evaluation.

## Run locally

For a persistent workspace, install Node.js 24 and Docker with Compose v2. Start Docker, then run these commands from a fresh checkout.

```sh
node scripts/setup.mjs
docker compose config --quiet
docker compose up --build
```

1. The setup script creates a private `.env` with random values. It refuses to overwrite an existing file. Keep the file out of version control.
2. Wait for [API health](http://localhost:4000/health), then open [the sign-in screen](http://localhost:3000/login).
3. Enter the email from `BOOTSTRAP_ADMIN_EMAIL` and password from `BOOTSTRAP_ADMIN_PASSWORD`. These initialise the first account only. Changing the file later won't reset an existing account.
4. Stop the services with `docker compose down`. The database and upload volumes persist.

The Compose file binds ports 3000, 4000 and 5432 to loopback. This is a **local evaluation setup** with HTTP and development API settings. Keep it off the public internet. Prebuilt desktop installers are not included.

### Adding teammates

1. In the persistent workspace, open **Settings → Invite a teammate**. Enter a friend's email and select **Create invite code**.
2. Share the code privately. Cadence sends no email. The code works once, expires after seven days and requires the invited email address.
3. On the same instance, your friend selects **Join workspace** on the sign-in page, then enters their email, name, code and a new password.
4. Select **Invite another teammate** for each additional friend. All members can see the shared board and invite others.

The default is **20 members including the owner**. To change it, set `MAX_WORKSPACE_MEMBERS` in the local `.env` (1–100) and run `docker compose up -d --build`. Existing accounts remain in place. Pending codes do not reserve seats. The static demo still uses three fictional teammates.

The [smoke test](scripts/smoke.mjs) shows the API flow for a fresh local instance.

## Architecture

| Component | Responsibility |
| --- | --- |
| [Next.js web app](apps/web) | Board, daily planning, reports and shared sessions |
| [Fastify API](apps/api) | Session handling, REST routes, Socket.IO updates, scheduled jobs and file storage |
| [Shared TypeScript](packages/shared) | Validation, estimates, scoring and planning rules |
| PostgreSQL 16 | Persistent workspace records through Drizzle ORM |
| [Chromium extension](apps/extension) | Optional domain and idle signals during paired sessions |
| [Tauri desktop app](apps/desktop) | Floating focus controls and foreground app signals |

Read [the data guide](PRIVACY.md) before pairing a device. Focus scores reflect classification rules and incomplete signals. They cannot establish the quality of someone's work.

## Verification

```sh
npm ci --ignore-scripts
npm run build
npm run typecheck
npm test
```

The default tests cover the shared library, web utilities and extension intervals. The [API suite](CONTRIBUTING.md#database-tests) requires a separate, disposable PostgreSQL database and clears tables.

## Author and release status

Built by [Suhaan Singh Kushwaha](https://github.com/bysuhaan) · [LinkedIn](https://www.linkedin.com/in/bysuhaan/)

Released under the [MIT License](LICENSE). This is a local preview. The optional companions are experimental. Review [security reporting](SECURITY.md) before sharing any findings.

