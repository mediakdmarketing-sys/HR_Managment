// The web addresses in a link answer, read the same way the server reads them when the candidate
// submits (server/utils/assessmentRules.js parseLinks): several may be given, separated by spaces,
// commas or lines; only http and https are links; an address typed without one gets https://.
export const parseLinks = (text) => {
  const links = [];
  const bad = [];
  for (const token of String(text || "").split(/[\s,;]+/).filter(Boolean)) {
    const candidate = /^[a-z][a-z0-9+.-]*:/i.test(token) ? token : `https://${token}`;
    try {
      const url = new URL(candidate);
      if (!["http:", "https:"].includes(url.protocol) || !url.hostname.includes(".")) throw new Error("not a web address");
      links.push(url.href);
    } catch { bad.push(token); }
  }
  return { links, bad };
};
