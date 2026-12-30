// Asks for a secret in a terminal without showing it. Cancelling is reported, never left hanging.
export const askHidden = (question, { input = process.stdin, output = process.stdout } = {}) => new Promise((resolve, reject) => {
  if (!input.isTTY) {
    reject(new Error("Run this in a terminal window, so the password can be typed."));
    return;
  }
  let value = "";
  const finish = (error) => {
    input.removeListener("data", onData);
    input.removeListener("end", onEnd);
    input.setRawMode(false);
    input.pause();
    output.write("\n");
    if (error) reject(error);
    else resolve(value);
  };
  const onEnd = () => finish(new Error("The password prompt was closed."));
  const onData = (chunk) => {
    for (const character of chunk.toString()) {
      if (character === "\r" || character === "\n") return finish();
      if (character === "\u0003" || character === "\u0004") return finish(new Error("Cancelled at the password prompt."));
      if (character === "\b" || character === "\u007f") value = value.slice(0, -1);
      else if (character >= " ") value += character;
    }
    return undefined;
  };
  output.write(question);
  input.setRawMode(true);
  input.setEncoding("utf8");
  input.on("data", onData);
  input.on("end", onEnd);
  input.resume();
});
