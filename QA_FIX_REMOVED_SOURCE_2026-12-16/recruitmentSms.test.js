// Candidate Chat SMS through a FAKE GoHighLevel (fetch is replaced; nothing is sent) and an
// in-memory Firestore. "Sent" = accepted by the provider; Delivered / Failed come only from
// the provider's own message status, read back by the sync.
import assert from "node:assert/strict";
import { after, before, beforeEach, mock, test } from "node:test";

process.env.NODE_ENV = "test";
Object.assign(process.env, { GHL_TOKEN: "fake-ghl-token", GHL_LOCATION_ID: "loc-test" });

let database;
const proxy = new Proxy({}, { get: (_, key) => database[key] });
const ghl = { requests: [], messages: [], failSend: false, nextId: 1 };
const fakeFetch = async (url, options = {}) => {
  const method = options.method || "GET";
  const { pathname, searchParams } = new URL(url);
  ghl.requests.push({ method, path: pathname });
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
  if (method === "POST" && pathname === "/contacts/upsert") return json({ contact: { id: "contact-1" } });
  if (method === "POST" && pathname === "/conversations/messages") {
    if (ghl.failSend) return json({ message: "rejected" }, 422);
    const id = `msg-${ghl.nextId++}`;
    ghl.messages.push({ id, direction: "outbound", messageType: "TYPE_SMS", status: "pending", body: JSON.parse(options.body).message, dateAdded: new Date().toISOString() });
    return json({ messageId: id, conversationId: "conv-1" });
  }
  if (pathname === "/contacts/search/duplicate") return json({ contact: searchParams.get("number") === "+94771234567" ? { id: "contact-1" } : null });
  if (pathname === "/conversations/search") return json({ conversations: [{ id: "conv-1" }] });
  if (pathname === "/conversations/conv-1/messages") return json({ messages: { messages: ghl.messages } });
  return json({}, 404);
};

let sms;
before(async () => {
  const { createRecruitmentFirestoreService } = await import("../services/recruitmentService.js");
  mock.module(new URL("../services/recruitmentFirebaseService.js", import.meta.url).href, {
    namedExports: { recruitmentFirestore: createRecruitmentFirestoreService({ database: proxy, bucket: null }) },
  });
  sms = await import("../services/recruitmentSmsService.js");
});
after(() => mock.reset());
beforeEach(async () => {
  const { createFakeFirestore } = await import("./support/fakeFirestore.js");
  database = createFakeFirestore({
    recruitmentCandidates: {
      abi: { name: "Abirami Test", phone: "+94 77 123 4567", email: "abi@example.test", status: "New" },
      local: { name: "Local Number", phone: "0771234567", status: "New" },
      none: { name: "No Phone", status: "New" },
    },
  });
  Object.assign(ghl, { requests: [], messages: [], failSend: false, nextId: 1 });
});
const chat = (candidateId) => Object.values(database.dump("recruitmentMessages")).filter((row) => row.candidateId === candidateId)
  .sort((a, b) => String(a.sentAt || a.receivedAt || a.createdAt).localeCompare(String(b.sentAt || b.receivedAt || b.createdAt)));

test("an SMS from Candidate Chat is stored in the candidate's chat with GoHighLevel's IDs, as Sent (not Delivered)", async () => {
  const record = await sms.sendCandidateSms("abi", "Hello, please confirm your interview.", { user: { name: "Helen HR" }, fetchImpl: fakeFetch });
  assert.equal(record.status, "Sent");
  const [stored] = chat("abi");
  assert.deepEqual([stored.type, stored.direction, stored.sender, stored.status], ["sms", "outbound", "HR", "Sent"]);
  assert.deepEqual([stored.providerMessageId, stored.providerConversationId, stored.providerContactId], ["msg-1", "conv-1", "contact-1"]);
  assert.equal(stored.sentByName, "Helen HR");
  assert.ok(stored.conversationId, "stored in the candidate's conversation");
});

test("numbers are checked before anything is sent; a provider refusal is recorded as Failed with the reason", async () => {
  await assert.rejects(sms.sendCandidateSms("local", "Hi", { fetchImpl: fakeFetch }), /international format/);
  await assert.rejects(sms.sendCandidateSms("none", "Hi", { fetchImpl: fakeFetch }), /no phone number/);
  await assert.rejects(sms.sendCandidateSms("abi", "", { fetchImpl: fakeFetch }), /Enter a message/);
  assert.equal(ghl.requests.length, 0, "the provider was contacted for an invalid request");
  ghl.failSend = true;
  await assert.rejects(sms.sendCandidateSms("abi", "Hi", { fetchImpl: fakeFetch }), (error) => error.code === "SMS_FAILED");
  const [failed] = chat("abi");
  assert.equal(failed.status, "Failed");
  assert.match(failed.providerError, /rejected the message/);
});

test("the sync takes the provider's real status (e.g. Error 21408) and adds replies once, using GET only", async () => {
  await sms.sendCandidateSms("abi", "First message", { fetchImpl: fakeFetch });
  await sms.sendCandidateSms("abi", "Second message", { fetchImpl: fakeFetch });
  ghl.messages[0] = { ...ghl.messages[0], status: "failed", meta: { error: "Error 21408 - Your account is not allowed to send SMS to this country or region." } };
  ghl.messages[1] = { ...ghl.messages[1], status: "delivered" };
  ghl.messages.push({ id: "in-1", direction: "inbound", messageType: "TYPE_SMS", body: "Yes, I will attend.", dateAdded: new Date(Date.now() + 1000).toISOString() });
  ghl.messages.push({ id: "call-1", direction: "inbound", messageType: "TYPE_CALL", body: "", dateAdded: new Date().toISOString() });
  database.put("recruitmentMessages", "note-1", { candidateId: "abi", conversationId: "candidate_abi", message: "Internal: strong profile", sender: "HR", type: "note", createdAt: new Date().toISOString() });
  ghl.requests.length = 0;

  const first = await sms.syncCandidateSms("abi", { fetchImpl: fakeFetch });
  assert.deepEqual([first.synced, first.updated, first.added], [true, 2, 1]);
  assert.ok(ghl.requests.every((request) => request.method === "GET"), "the sync sent something");
  const messages = chat("abi");
  const byText = Object.fromEntries(messages.map((row) => [row.message, row]));
  assert.equal(byText["First message"].status, "Failed");
  assert.match(byText["First message"].providerError, /Error 21408/);
  assert.equal(byText["Second message"].status, "Delivered");
  assert.ok(byText["Second message"].deliveredAt);
  assert.deepEqual([byText["Yes, I will attend."].direction, byText["Yes, I will attend."].sender, byText["Yes, I will attend."].status], ["inbound", "Candidate", "Received"]);
  assert.equal(byText["Internal: strong profile"].type, "note", "the HR note was changed");
  assert.equal(messages.some((row) => row.providerMessageId === "call-1"), false, "a call was shown as an SMS");

  const second = await sms.syncCandidateSms("abi", { fetchImpl: fakeFetch });
  assert.deepEqual([second.updated, second.added], [0, 0]);
  await Promise.all([1, 2, 3].map(() => sms.syncCandidateSms("abi", { fetchImpl: fakeFetch })));
  assert.equal(chat("abi").filter((row) => row.providerMessageId === "in-1").length, 1, "a reply was stored twice");
});

test("replies are found from the candidate's number even before HR has sent anything", async () => {
  ghl.messages.push({ id: "in-9", direction: "inbound", messageType: "TYPE_SMS", body: "Hello HR", dateAdded: new Date().toISOString() });
  const result = await sms.syncCandidateSms("abi", { fetchImpl: fakeFetch });
  assert.equal(result.added, 1);
  assert.equal((await sms.syncCandidateSms("local", { fetchImpl: fakeFetch })).synced, false);
});

test("the background sync covers candidates with recent SMS only", async () => {
  await sms.sendCandidateSms("abi", "Hi", { fetchImpl: fakeFetch });
  const result = await sms.syncRecentSms({ fetchImpl: fakeFetch });
  assert.equal(result.candidates, 1);
});
