# Round 4 evidence (real-SMTP acknowledgement, reply and forward tests)

Date: 2026-12-16. Environment: isolated Firebase Emulator sandbox (project `demo-hrms-test`), real server and client code,
three fake local IMAP inboxes, real Hostinger SMTP for the three mailboxes only, one approved recipient at a time.
Nothing here was taken from live Firebase or production. **No passwords are stored in this folder.**

| Path | What it is |
|---|---|
| `sandbox-data/guard-held-and-sent-messages.json` | Every message the app tried to send: sender, recipient, subject, body, status (held/sent/failed/rejected) and the SMTP response (`250 2.0.0 OK ids=...`) |
| `sandbox-data/guard-event-log.json` | Ordered HELD / SENT / SEND_FAILED / REJECTED events |
| `sandbox-data/recruitmentSentEmails.json` | The app's own Sent-box records (shows the stuck "Sending" entries) |
| `sandbox-data/emailOutbox.json` | The app's outbox rows (one per application; shows the first record being reused on retry) |
| `sandbox-data/recruitmentApplications.json` | Acknowledgement status per application |
| `sandbox-data/recruitmentEmailReplies.json` | Inbox records: mailbox that received each message |
| `offline-proofs/stale-credential-proof-output.txt` | Proof of the 535 root cause (guard artifact) and guard self-tests |
| `offline-proofs/dns-records-read-only.txt` | SPF/DKIM/DMARC/MX lookups for the three sender domains |
| `tools/` | The QA guard and proof scripts (no secrets; fake passwords only) |

Notes
- Recipient addresses are the tester's own approved test addresses. The sandbox data is synthetic.
- Gmail/inbox arrival is not recorded here; it comes from the tester's own confirmation (see the report).
- Application code was not changed. These files are untracked additions only.
