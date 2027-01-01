# Before inviting a teammate

Start with the sample board at `/prototype`. Use the core workspace without pairing any devices while you decide whether focus data serves a real purpose.

| Source | What it can reveal | Where to look |
| --- | --- | --- |
| Board and reports | Names, email, tasks, handoffs, blockers, due dates, commitments and outcomes | [Database schema](apps/api/src/db/schema.ts) |
| Browser companion | Hostnames of active and audible tabs, focus, idle state, timing and paired session identifiers. A background audio tab can be unrelated to work. | [Background worker](apps/extension/background.js) |
| Desktop companion | Foreground application, idle state, time intervals and a derived input activity score. Cursor samples are processed locally to calculate that score | [Activity sampler](apps/desktop/src-tauri/src/activity.rs) |
| Processing | Session totals, categories, active app and domain fields, focus scores and leaderboard summaries | [Telemetry handler](apps/api/src/modules/telemetry/routes.ts) |
| Local devices | Browser storage, session cookies, cached intervals and pairing credentials. The desktop client writes configuration to disk. | [Desktop configuration](apps/desktop/src-tauri/src/main.rs) |

Both companions prompt before pairing. A previously paired device can resume reporting when sessions start. Offline queues and delayed session updates can outlast the task. The extension reads tab URLs to extract hostnames. A hostname alone may reveal sensitive activity. Limiting API host permissions does not remove the extension's tabs permission. People who can access the server or its backups may see raw records. Do not assume all activity is private to the person generating it.

## Boundaries for a trial

1. Use synthetic tasks and a separate browser profile. Leave email and push delivery unset. Avoid real client files or confidential messages.
2. Decide with the team what data is useful, who can see it and when you will erase it. Make opting out practical. Pair only after explicit agreement.
3. Stop the session, unpair and disable the companion after the trial. Check local queues and stored credentials separately. Disconnecting a device does not erase server history.
4. Treat uploaded files as untrusted. Malware scanning is optional and off by default. Report expiry is not a general deletion policy. Plan deletion of database records, stored files, device data and backups.
5. Never use a focus category to infer effort, decide pay or discipline a teammate. Reading a technical video and watching entertainment can look identical to the classifier.

For a real deployment, review access controls, encrypted transport, retention, device storage, log redaction and member deletion/export with the people affected. This guide describes the software, not a compliance certification.

