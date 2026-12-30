// Candidate chat (HR messages on the candidate page). The page sends a candidate and a message
// only; the server keeps one conversation per candidate. In-memory Firestore; nothing is sent.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createRecruitmentFirestoreService } from "../services/recruitmentService.js";
import { createFakeFirestore } from "./support/fakeFirestore.js";

const bucket = { file: () => ({ save: async () => {}, getSignedUrl: async () => ["https://storage.example.test/x"] }) };
const setup = (options) => {
  const database = createFakeFirestore({
    recruitmentCandidates: { ann: { name: "Ann Able", email: "ann@example.test", status: "New" }, ben: { name: "Ben Bright", email: "ben@example.test", status: "New" } },
  }, options);
  return { database, service: createRecruitmentFirestoreService({ database, bucket }) };
};

test("an HR message for a candidate is saved in that candidate's single conversation", async () => {
  const { database, service } = setup();
  const first = await service.create("recruitmentMessages", { candidateId: "ann", message: "Called, will send CV", sender: "HR", isRead: false });
  const second = await service.create("recruitmentMessages", { candidateId: "ann", message: "CV received", sender: "HR", isRead: false });
  const conversations = Object.entries(database.dump("recruitmentConversations"));
  assert.equal(conversations.length, 1, "one conversation per candidate");
  assert.equal(conversations[0][1].candidateId, "ann");
  assert.equal(first.conversationId, conversations[0][0]);
  assert.equal(second.conversationId, conversations[0][0]);
  const listed = await service.list("recruitmentMessages", { candidateId: "ann" });
  assert.deepEqual(listed.map((row) => row.message).sort(), ["CV received", "Called, will send CV"]);
});

test("an existing conversation is reused, and a conversation of another candidate is refused", async () => {
  const { database, service } = setup();
  database.put("recruitmentConversations", "old-conv", { candidateId: "ann", createdAt: "2026-11-01T00:00:00.000Z" });
  const message = await service.create("recruitmentMessages", { candidateId: "ann", message: "Hello", sender: "HR" });
  assert.equal(message.conversationId, "old-conv");
  assert.equal(Object.keys(database.dump("recruitmentConversations")).length, 1);
  await assert.rejects(
    service.create("recruitmentMessages", { candidateId: "ben", conversationId: "old-conv", message: "x", sender: "HR" }),
    /Message conversation must belong to its candidate/,
  );
});

test("parallel first messages for a candidate still create one conversation", async () => {
  const { database, service } = setup({ latencyMs: 5 });
  await Promise.all(["a", "b", "c"].map((text) => service.create("recruitmentMessages", { candidateId: "ann", message: text, sender: "HR" })));
  assert.equal(Object.keys(database.dump("recruitmentConversations")).length, 1);
  assert.equal(Object.keys(database.dump("recruitmentMessages")).length, 3);
});

test("a message needs an existing candidate", async () => {
  const { service } = setup();
  await assert.rejects(service.create("recruitmentMessages", { message: "x", sender: "HR" }), /Messages require a conversation and candidate/);
  await assert.rejects(service.create("recruitmentMessages", { candidateId: "nobody", message: "x", sender: "HR" }), (error) => error.code === "NOT_FOUND" || /not found/i.test(error.message));
});
