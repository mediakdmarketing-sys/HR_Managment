# Firebase emulator tests

These tests run the real HRMS code against the **local Firebase Emulator Suite** (Firestore,
Authentication and Cloud Storage on this computer) using the demo project `demo-hrms-test`.
They never connect to the real Firebase project, and they refuse to start unless every Firebase
service is an emulator (`emulatorEnv.js`). All data is fictional and is wiped between tests.

| Command (run in the folder shown) | What it runs |
| --- | --- |
| `cd server && npm run test:emulator` | Deletion, archive/restore, import, password re-authentication, acknowledgement answers and recordings, profile photo access and daily attendance import tests (`*.emu.test.js`) |
| `cd client && npm run test:e2e:emulator` | Browser tests with the app's real Firebase sign-in code (`client/tests-emulator`) |

Both commands start and stop the emulators themselves. They need Java and `firebase-tools`
(`npm i -g firebase-tools`); the emulator programs are downloaded on first use.

The normal `npm test` does not run these.

What the emulators do **not** prove: the real Firebase service behaves like its emulator in almost
all respects, but not every one (for example the emulator accepts unsigned tokens, which the real
service never does). A run against a dedicated, empty test Firebase project is still the last step
before relying on these results in production.

## A sandbox to try things in

`npm run dev:isolated` in `client/` runs the whole app on http://localhost:5199 against the emulators
with fictional records. It reads no `.env` file and cannot reach anything outside this computer, so it
is separate from the live project that the normal development server uses.
