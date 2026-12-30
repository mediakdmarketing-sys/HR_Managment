// Puts a Gemini API key into server/.env (local development only). You paste the key into a hidden
// prompt in your own terminal: it is never echoed (only a * per character), logged or passed on a
// command line.
//   Run from the project folder:   node server/scripts/set-local-gemini-key.mjs
// It changes only server/.env: GEMINI_API_KEY, and AI_AUTO_ANALYSIS=false (unless already set) so no
// CV is analysed automatically. The production file is never touched.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

/** The env text with the key set, every other line kept. */
export const withGeminiKey = (text, key) => {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text ? text.replace(/\r\n/g, "\n").replace(/\n+$/, "").split("\n") : [];
  const set = (name, value, { keepExisting = false } = {}) => {
    const at = lines.findIndex((line) => new RegExp(`^\\s*${name}\\s*=`).test(line));
    if (at < 0) lines.push(`${name}=${value}`);
    else if (!keepExisting) lines[at] = `${name}=${value}`;
    for (let index = lines.length - 1; at >= 0 && index > at; index -= 1) if (new RegExp(`^\\s*${name}\\s*=`).test(lines[index])) lines.splice(index, 1);
  };
  set("GEMINI_API_KEY", key);
  set("AI_AUTO_ANALYSIS", "false", { keepExisting: true });
  return lines.join(eol) + eol;
};

const WRONG_TYPES = [
  [/^ya29\./, "an OAuth access token"], [/^GOCSPX-/, "an OAuth client secret"], [/^gsk_/, "a Groq key"],
  [/^sk-/, "an OpenAI or OpenRouter key"], [/^eyJ/, "a sign-in token"], [/^gen-lang-client-\d+$/, "a project ID"], [/^\d+$/, "a project number"],
];

/** Why this cannot be a Gemini API key (the value is never quoted), or null. */
export const keyProblem = (key) => {
  if (!key) return "Nothing was entered.";
  const copies = (key.match(/AIza|AQ\./g) || []).length;
  if (copies > 1) return `The value contains a key ${copies} times: it was pasted more than once. Paste it exactly once.`;
  if (/\s|["'=]/.test(key)) return "The key must not contain spaces, quotes or '='.";
  const wrong = WRONG_TYPES.find(([pattern]) => pattern.test(key));
  if (wrong) return `That looks like ${wrong[1]}, not a Gemini API key.`;
  if (key.length < 30) return "That is too short to be an API key.";
  if (key.length > 120) return "That is too long to be a single API key. Paste it exactly once.";
  return null;
};

// Typed characters are never echoed; a * per character shows that a paste arrived.
const hiddenPrompt = (question) => new Promise((resolve, reject) => {
  const input = process.stdin;
  if (!input.isTTY) {
    reject(new Error("Run this in an interactive terminal (the key is typed at a hidden prompt)."));
    return;
  }
  process.stdout.write(question);
  let value = "";
  input.setRawMode(true);
  input.resume();
  input.setEncoding("utf8");
  const finish = () => {
    input.setRawMode(false);
    input.pause();
    input.off("data", onData);
    process.stdout.write("\n");
  };
  function onData(chunk) {
    // Terminals may wrap a paste in markers; they are not part of the key.
    // eslint-disable-next-line no-control-regex
    for (const character of chunk.replace(/\u001b\[20[01]~/g, "")) {
      if (character === "\r" || character === "\n") { finish(); resolve(value.trim()); return; }
      if (character === "\u0003") { finish(); reject(new Error("Cancelled. server/.env was not changed.")); return; }
      if (character === "\u007f" || character === "\b") {
        if (value) { value = value.slice(0, -1); process.stdout.write("\b \b"); }
      } else if (character >= " ") {
        value += character;
        process.stdout.write("*");
      }
    }
  }
  input.on("data", onData);
});

const main = async () => {
  const file = fileURLToPath(new URL("../.env", import.meta.url));
  const key = await hiddenPrompt("Paste the Gemini API key ONCE, then press Enter (only * is shown): ");
  const problem = keyProblem(key);
  if (problem) {
    console.error(`${problem} server/.env was not changed.`);
    process.exitCode = 1;
    return;
  }
  writeFileSync(file, withGeminiKey(existsSync(file) ? readFileSync(file, "utf8") : "", key));
  console.log(`Saved GEMINI_API_KEY (${key.length} characters) to server/.env; automatic CV analysis is off.`);
  console.log("Restart the dev server, then run:  node server/scripts/test-local-gemini-key.mjs");
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // exitCode rather than process.exit(): forcing the exit can trip a Node assertion on Windows.
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
