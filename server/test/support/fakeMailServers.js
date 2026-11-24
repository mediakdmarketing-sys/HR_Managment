// Loopback-only fake IMAP and SMTP servers. They record everything a client sends
// (decrypted, when TLS is used). The basic IMAP/SMTP servers reject login with a reply
// that echoes submitted credentials back, which lets tests prove credentials are scrubbed.
// A fake IMAP server can opt into synthetic login and messages for an isolated poll.
// No external host is contacted.
//
// Options: { tls: { key, cert } } enables TLS; for IMAP it is direct TLS, for SMTP it is
// offered via STARTTLS. Without it the servers are plaintext and never offer STARTTLS.
import net from "node:net";
import tls from "node:tls";

const createRecordingServer = ({ greeting, handleLine, tlsOptions = null, directTls = false }) => {
  // record.logins lists each credential-bearing command with whether it arrived over TLS.
  const record = { connections: 0, received: "", sent: "", logins: [] };
  const sockets = new Set();

  const onConnection = (initialSocket) => {
    record.connections += 1;
    const state = { secure: directTls };
    let socket = initialSocket;
    let buffer = "";
    const track = (s) => {
      sockets.add(s);
      s.on("close", () => sockets.delete(s));
      s.on("error", () => {});
    };
    const onData = (chunk) => {
      const text = chunk.toString("utf8");
      record.received += text;
      buffer += text;
      let index;
      while ((index = buffer.indexOf("\r\n")) >= 0) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        handleLine(line, connection, state);
      }
    };
    const connection = {
      write: (text) => {
        record.sent += text;
        socket.write(text);
      },
      end: () => socket.end(),
      // Upgrades the plaintext socket to TLS (STARTTLS).
      startTls: () => {
        socket.removeListener("data", onData);
        buffer = "";
        const secureSocket = new tls.TLSSocket(socket, { isServer: true, ...tlsOptions });
        track(secureSocket);
        secureSocket.on("data", onData);
        socket = secureSocket;
        state.secure = true;
      },
      canStartTls: Boolean(tlsOptions) && !directTls,
      recordLogin: (line) => record.logins.push({ line, overTls: state.secure }),
    };
    track(socket);
    socket.on("data", onData);
    socket.write(greeting);
  };

  const server = directTls ? tls.createServer(tlsOptions, onConnection) : net.createServer(onConnection);
  return {
    record,
    // `port` lets a test bring a stopped server back on the address it had.
    async start(host, port = 0) {
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        // "::" with ipv6Only=false accepts both ::1 and 127.0.0.1, so "localhost" lands here.
        server.listen({ host, port, ipv6Only: false }, resolve);
      });
      this.port = server.address().port;
      return this;
    },
    async stop() {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(resolve));
    },
  };
};

// Test controls, read on every command so a test can change them between syncs:
//   server.uidValidity  the UIDVALIDITY announced for the folder (default 1)
//   server.uids         the UID of each message, in order (default 1, 2, 3 ...), to model gaps
//   server.selectError  when set, opening the folder is refused with this text
export const createFakeImapServer = ({ tls: tlsOptions = null, messages = [], acceptLogin = false, failFetch = new Set() } = {}) => {
  const controls = { uidValidity: 1, uids: null, selectError: "" };
  const uidList = () => (controls.uids && controls.uids.length === messages.length ? controls.uids : messages.map((_, index) => index + 1));
  const server = createRecordingServer({
    greeting: "* OK fake IMAP ready\r\n",
    tlsOptions,
    directTls: Boolean(tlsOptions),
    handleLine: (line, connection) => {
      const [tag, rawCommand = ""] = line.split(" ");
      const command = rawCommand.toUpperCase();
      if (command === "CAPABILITY") {
        connection.write(`* CAPABILITY IMAP4rev1\r\n${tag} OK CAPABILITY completed\r\n`);
      } else if (command === "STARTTLS") {
        connection.write(`${tag} BAD STARTTLS not supported\r\n`);
      } else if (command === "LOGIN" || command === "AUTHENTICATE") {
        connection.recordLogin(line);
        if (acceptLogin) connection.write(`${tag} OK LOGIN completed\r\n`);
        else connection.write(`${tag} NO [AUTHENTICATIONFAILED] Invalid credentials, received: ${line}\r\n`);
      } else if (command === "NAMESPACE") {
        connection.write(`* NAMESPACE (("" "/")) NIL NIL\r\n${tag} OK NAMESPACE completed\r\n`);
      } else if (command === "LIST") {
        connection.write(`* LIST (\\HasNoChildren) "/" "INBOX"\r\n${tag} OK LIST completed\r\n`);
      } else if (command === "SELECT" || command === "EXAMINE") {
        if (controls.selectError) return connection.write(`${tag} NO [NONEXISTENT] ${controls.selectError}\r\n`);
        const count = messages.length;
        connection.write([
          "* FLAGS (\\Answered \\Flagled \\Deleted \\Seen \\Draft)",
          "* OK [PERMANENTFLAGS (\\Answered \\Flagged \\Deleted \\Seen \\Draft)]",
          `* ${count} EXISTS`,
          "* 0 RECENT",
          `* OK [UIDVALIDITY ${controls.uidValidity}]`,
          `* OK [UIDNEXT ${Math.max(0, ...uidList()) + 1}]`,
          `${tag} OK [READ-WRITE] ${command} completed`,
          "",
        ].join("\r\n"));
      } else if (command === "SEARCH" || (command === "UID" && / UID SEARCH /i.test(line))) {
        const uids = uidList().join(" ");
        connection.write(`* SEARCH${uids ? ` ${uids}` : ""}\r\n${tag} OK SEARCH completed\r\n`);
      } else if (command === "FETCH" || (command === "UID" && / UID FETCH /i.test(line))) {
        const uid = Number(line.match(/(?:UID\s+)?FETCH\s+(\d+)/i)?.[1]) || 1;
        if (failFetch.has(uid)) return connection.write(`${tag} NO synthetic fetch failure\r\n`);
        const raw = messages[uidList().indexOf(uid)];
        if (!raw) return connection.write(`${tag} NO message not found\r\n`);
        const bytes = Buffer.from(raw);
        connection.write(`* ${uid} FETCH (UID ${uid} BODY[] {${bytes.length}}\r\n`);
        connection.write(bytes.toString("utf8"));
        connection.write(`)\r\n${tag} OK FETCH completed\r\n`);
      } else if (command === "ENABLE" || command === "ID" || command === "NOOP" || command === "STATUS") {
        connection.write(`${tag} OK ${command} completed\r\n`);
      } else if (command === "LOGOUT") {
        connection.write(`* BYE logging out\r\n${tag} OK LOGOUT completed\r\n`);
        connection.end();
      } else if (tag) {
        connection.write(`${tag} OK done\r\n`);
      }
    },
  });
  // The controls are live properties of the server (a test sets, for example, server.uidValidity = 2).
  return Object.defineProperties(Object.assign(server, { messages, failFetch }), {
    uidValidity: { get: () => controls.uidValidity, set: (value) => { controls.uidValidity = value; } },
    uids: { get: () => controls.uids, set: (value) => { controls.uids = value; } },
    selectError: { get: () => controls.selectError, set: (value) => { controls.selectError = value; } },
  });
};

export const createFakeSmtpServer = ({ tls: tlsOptions = null } = {}) =>
  createRecordingServer({
    greeting: "220 fake.local ESMTP ready\r\n",
    tlsOptions,
    directTls: false,
    handleLine: (line, connection, state) => {
      const decode = (text) => Buffer.from(text, "base64").toString("utf8").replace(/\u0000/g, " ");
      if (state.awaiting === "user") {
        state.user = line;
        state.awaiting = "pass";
        connection.write("334 UGFzc3dvcmQ6\r\n");
        return;
      }
      if (state.awaiting === "pass") {
        state.awaiting = null;
        connection.recordLogin(line);
        connection.write(`535 5.7.8 Rejected login ${state.user} ${line} (${decode(state.user)} / ${decode(line)})\r\n`);
        return;
      }
      const upper = line.toUpperCase();
      if (upper.startsWith("EHLO")) {
        const offerTls = connection.canStartTls && !state.secure;
        connection.write(`250-fake.local\r\n${offerTls ? "250-STARTTLS\r\n" : ""}250 AUTH PLAIN LOGIN\r\n`);
      } else if (upper === "STARTTLS" && connection.canStartTls && !state.secure) {
        connection.write("220 Ready to start TLS\r\n");
        connection.startTls();
      } else if (upper.startsWith("AUTH PLAIN ")) {
        connection.recordLogin(line);
        const payload = line.slice("AUTH PLAIN ".length);
        connection.write(`535 5.7.8 Rejected login ${payload} (${decode(payload)})\r\n`);
      } else if (upper === "AUTH LOGIN") {
        state.awaiting = "user";
        connection.write("334 VXNlcm5hbWU6\r\n");
      } else if (upper.startsWith("QUIT")) {
        connection.write("221 bye\r\n");
        connection.end();
      } else {
        connection.write("250 OK\r\n");
      }
    },
  });

// A fake SMTP server that accepts mail, for delivery tests. It keeps each message's envelope and
// raw content in `messages`. `refuse(address)` may return a reply (e.g. "550 5.1.1 no such user")
// to turn one recipient away. TLS: STARTTLS, or direct TLS with { directTls: true }.
export const createDeliveringSmtpServer = ({ tls: tlsOptions, directTls = false } = {}) => {
  const messages = [];
  const rules = { refuse: () => null };
  const server = createRecordingServer({
    greeting: "220 fake.local ESMTP ready\r\n",
    tlsOptions,
    directTls,
    handleLine: (line, connection, state) => {
      if (state.data) {
        if (line === ".") {
          messages.push({ from: state.from, to: state.to, raw: state.data.join("\r\n"), overTls: state.secure });
          state.data = null;
          connection.write("250 2.0.0 queued\r\n");
        } else {
          state.data.push(line.startsWith("..") ? line.slice(1) : line);
        }
        return;
      }
      const upper = line.toUpperCase();
      const address = () => line.match(/<([^>]*)>/)?.[1] ?? "";
      if (upper.startsWith("EHLO")) {
        const offerTls = connection.canStartTls && !state.secure;
        connection.write(`250-fake.local\r\n${offerTls ? "250-STARTTLS\r\n" : ""}250 AUTH PLAIN\r\n`);
      } else if (upper === "STARTTLS" && connection.canStartTls && !state.secure) {
        connection.write("220 Ready to start TLS\r\n");
        connection.startTls();
      } else if (upper.startsWith("AUTH PLAIN")) {
        connection.recordLogin(line);
        connection.write("235 2.7.0 accepted\r\n");
      } else if (upper.startsWith("MAIL FROM:")) {
        state.from = address();
        state.to = [];
        connection.write("250 OK\r\n");
      } else if (upper.startsWith("RCPT TO:")) {
        const refusal = rules.refuse(address());
        if (refusal) return connection.write(`${refusal}\r\n`);
        state.to.push(address());
        connection.write("250 OK\r\n");
      } else if (upper === "DATA") {
        if (!state.to?.length) return connection.write("554 no valid recipients\r\n");
        state.data = [];
        connection.write("354 end with .\r\n");
      } else if (upper.startsWith("QUIT")) {
        connection.write("221 bye\r\n");
        connection.end();
      } else {
        connection.write("250 OK\r\n");
      }
    },
  });
  return Object.assign(server, { messages, rules });
};
