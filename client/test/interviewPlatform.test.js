import assert from "node:assert/strict";
import { test } from "node:test";
import { INTERVIEW_PLATFORMS, locationLabelFor, meetingLinkMessage, platformOf, safeLink } from "../src/utils/recruitmentNotices.js";

test("the platforms and the link label that goes with each", () => {
  assert.deepEqual(INTERVIEW_PLATFORMS, ["Zoom", "WhatsApp Call", "Custom Call Link"]);
  assert.equal(locationLabelFor("Online", "Zoom"), "Zoom meeting link");
  assert.equal(locationLabelFor("Online", "WhatsApp Call"), "WhatsApp call link");
  assert.equal(locationLabelFor("Online", "Custom Call Link"), "Call link");
  assert.equal(locationLabelFor("Online"), "Meeting link");
  assert.equal(locationLabelFor("In person", "Zoom"), "Address");
  assert.equal(locationLabelFor("Phone"), "Phone number");
});

test("links must fit the platform (the same rules as the server)", () => {
  assert.equal(meetingLinkMessage("Zoom", "https://us02web.zoom.us/j/1"), "");
  assert.equal(meetingLinkMessage("WhatsApp Call", "https://call.whatsapp.com/video/X"), "");
  assert.equal(meetingLinkMessage("WhatsApp Call", "https://wa.me/94770000000"), "");
  assert.equal(meetingLinkMessage("Custom Call Link", "https://meet.example.com/r"), "");
  assert.match(meetingLinkMessage("Zoom", "https://meet.example.com/r"), /Zoom link must be on zoom\.us/);
  assert.match(meetingLinkMessage("Zoom", "https://evilzoom.us.example.com/j/1"), /Zoom link/);
  assert.match(meetingLinkMessage("WhatsApp Call", "https://zoom.us/j/1"), /WhatsApp Call link/);
  for (const bad of ["", "http://zoom.us/j/1", "javascript:alert(1)", "zoom.us/j/1", "https://u:p@zoom.us/j/1", "https://localhost/x", "https://127.0.0.1/x", "https://exa mple.com"]) {
    assert.notEqual(meetingLinkMessage("Custom Call Link", bad), "", bad);
  }
});

test("older interviews: a Zoom link counts as Zoom, anything else has no platform", () => {
  assert.equal(platformOf({ mode: "Online", platform: "WhatsApp Call", location: "https://wa.me/1" }), "WhatsApp Call");
  assert.equal(platformOf({ mode: "Online", location: "https://us02web.zoom.us/j/1" }), "Zoom");
  assert.equal(platformOf({ mode: "Online", location: "https://meet.example.com/x" }), null);
  assert.equal(platformOf({ mode: "Phone", platform: "Zoom", location: "+94" }), null);
});

test("only plain https addresses become clickable links", () => {
  assert.equal(safeLink("https://zoom.us/j/1"), "https://zoom.us/j/1");
  assert.equal(safeLink("javascript:alert(1)"), "");
  assert.equal(safeLink("http://zoom.us/j/1"), "");
  assert.equal(safeLink("Main office"), "");
});
