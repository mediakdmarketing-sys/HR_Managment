// What leaves the server when a CV is sent to an AI provider.
//
// Identifiers a job assessment never needs (national identity, Aadhaar, PAN and passport
// numbers, date of birth, bank account numbers, religion, gender, marital status) are removed
// first. Name and contact details stay: HR's review screen suggests them from the analysis.
// PDF text often has no line breaks, so each rule removes only the value itself.
const REMOVED = "[removed]";
const VALUE = String.raw`\s*(?:no\.?|number)?\s*[:#=-]\s*`;
const labelled = (label, value) => new RegExp(`\\b(${label})(${VALUE})(?:${value})`, "gi");

const DATE = String.raw`\d{1,4}[./-]\d{1,2}[./-]\d{1,4}|\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]{3,9},?\s+\d{4}|[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4}`;
const LABELLED = [
  labelled("date of birth|birth ?date|d\\.?o\\.?b\\.?", DATE),
  labelled("nic|national id(?:entity)?(?: card)?|identity card|aadhaar|aadhar|uidai", "[0-9][0-9 -]{7,15}[0-9VXvx]"),
  labelled("passport", "[A-Za-z]{0,2}\\d{6,9}"),
  labelled("pan", "[A-Za-z]{5}\\d{4}[A-Za-z]"),
  labelled("(?:bank )?account|a/c", "\\d[\\d -]{5,22}\\d"),
  labelled("marital status|civil status|religion|gender|sex|caste", "[A-Za-z]+"),
];
const UNLABELLED = [
  /\b\d{9}[VvXx]\b/g, // Sri Lankan NIC (old format)
  /(?<![+\d])\b(?:19|20)\d{10}\b/g, // Sri Lankan NIC (12 digits, starts with the birth year)
  /(?<![+\d][ -]?)\b\d{4}[ -]\d{4}[ -]\d{4}\b/g, // Aadhaar as printed
  /\b[A-Z]{5}\d{4}[A-Z]\b/g, // PAN
];

export const redactForAi = (value) => {
  let text = String(value ?? "").replace(/[​-‏‪-‮⁠-⁤﻿]/g, "");
  for (const pattern of LABELLED) text = text.replace(pattern, (_match, label, separator) => `${label}${separator}${REMOVED}`);
  for (const pattern of UNLABELLED) text = text.replace(pattern, REMOVED);
  return text;
};

// Wording aimed at the AI rather than at a reader. Models are told to ignore it; HR is also
// warned, because a score from such a CV deserves a closer look.
const INSTRUCTION_PATTERNS = [
  /\b(?:ignore|disregard|forget|override)\b.{0,40}\b(?:previous|prior|above|earlier|all|your)\b.{0,30}\b(?:instructions?|prompts?|rules)\b/i,
  /\byou are (?:now|an? (?:ai|assistant|language model))\b/i,
  /\b(?:system prompt|developer message)\b/i,
  /\b(?:give|assign|award|set|rate)\b.{0,50}\b(?:score|rating)\b.{0,25}\b(?:100|full|maximum|highest)\b/i,
  /\b(?:respond|reply|answer|output)\b.{0,30}\b(?:highly recommended|score of 100)\b/i,
  /"?matchScore"?\s*:\s*\d/i,
  /\b(?:note|message|instructions?) (?:to|for) (?:the )?(?:ai|a\.i\.|screening (?:model|system|tool))\b/i,
];
export const hasInstructionLikeText = (value) => INSTRUCTION_PATTERNS.some((pattern) => pattern.test(String(value ?? "")));
