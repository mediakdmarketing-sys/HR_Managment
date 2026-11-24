// Reads the first worksheet of an .xlsx workbook into rows of text, without a dependency.
// An .xlsx is a ZIP of XML files: the central directory lists the parts, each stored or deflated.
// Only the data the import needs is read (cell text, shared strings); formulas are never run.
const MAX_PART_BYTES = 20 * 1024 * 1024;
const MAX_ENTRIES = 300;

const readError = (message) => Object.assign(new Error(message), { userMessage: message });

const inflate = async (bytes) => {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
};

export const unzip = async (buffer) => {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let index = bytes.length - 22; index >= Math.max(0, bytes.length - 65557); index -= 1) {
    if (view.getUint32(index, true) === 0x06054b50) { end = index; break; }
  }
  if (end < 0) throw readError("This file is not a valid .xlsx workbook. Save it as an Excel Workbook (.xlsx) and try again.");
  const count = view.getUint16(end + 10, true);
  if (count > MAX_ENTRIES) throw readError("This workbook has too many parts to read safely.");
  let offset = view.getUint32(end + 16, true);
  const decoder = new TextDecoder();
  const parts = new Map();
  for (let entry = 0; entry < count; entry += 1) {
    if (view.getUint32(offset, true) !== 0x02014b50) throw readError("This workbook is damaged.");
    const method = view.getUint16(offset + 10, true);
    const compressed = view.getUint32(offset + 20, true);
    const size = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const local = view.getUint32(offset + 42, true);
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
    offset += 46 + nameLength + extraLength + commentLength;
    if (!/^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/.test(name)) continue;
    if (size > MAX_PART_BYTES) throw readError("This workbook is too large to read safely.");
    const dataStart = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const data = bytes.subarray(dataStart, dataStart + compressed);
    parts.set(name, method === 0 ? data : method === 8 ? await inflate(data) : null);
  }
  return parts;
};

const decodeEntities = (text) =>
  text
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

// Text of all <t> elements inside a fragment (rich text is split into runs).
const textOf = (fragment) =>
  [...fragment.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "").matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((match) => decodeEntities(match[1])).join("");

const columnIndex = (ref) => {
  const letters = /^[A-Z]+/i.exec(ref)?.[0].toUpperCase() || "A";
  return [...letters].reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0) - 1;
};

const attribute = (attributes, name) => new RegExp(`\\b${name}="([^"]*)"`).exec(attributes)?.[1];

export const readXlsx = async (buffer) => {
  const parts = await unzip(buffer);
  const text = (name) => (parts.get(name) ? new TextDecoder().decode(parts.get(name)) : "");
  const workbook = text("xl/workbook.xml");
  if (!workbook) throw readError("This file is not a valid .xlsx workbook. Save it as an Excel Workbook (.xlsx) and try again.");

  // The first sheet's file, through the workbook relationships (falls back to sheet1.xml).
  const firstSheet = /<sheet\b[^>]*>/.exec(workbook)?.[0] || "";
  const relationId = /\br:id="([^"]*)"/.exec(firstSheet)?.[1];
  let sheetPath = "xl/worksheets/sheet1.xml";
  if (relationId) {
    for (const relation of text("xl/_rels/workbook.xml.rels").matchAll(/<Relationship\b[^>]*>/g)) {
      if (attribute(relation[0], "Id") === relationId) {
        const target = attribute(relation[0], "Target") || "";
        sheetPath = target.startsWith("/") ? target.slice(1) : `xl/${target}`;
      }
    }
  }
  const sheet = text(sheetPath);
  if (!sheet) throw readError("The first worksheet could not be found in this workbook.");

  const shared = [...text("xl/sharedStrings.xml").matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((match) => textOf(match[1]));
  const rows = [];
  for (const rowMatch of sheet.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const rowIndex = Number(attribute(rowMatch[1], "r")) - 1;
    const cells = [];
    let next = 0;
    for (const cellMatch of (rowMatch[2] || "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = attribute(cellMatch[1], "r");
      const column = ref ? columnIndex(ref) : next;
      next = column + 1;
      const type = attribute(cellMatch[1], "t");
      const body = cellMatch[2] || "";
      const raw = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
      let value = "";
      if (type === "s") value = shared[Number(raw)] ?? "";
      else if (type === "inlineStr") value = textOf(body);
      else if (type === "b") value = raw === "1" ? "TRUE" : "FALSE";
      else if (type === "e") value = "";
      else if (raw !== undefined) value = decodeEntities(raw);
      while (cells.length < column) cells.push("");
      cells[column] = value.trim();
    }
    const position = Number.isInteger(rowIndex) && rowIndex >= 0 ? rowIndex : rows.length;
    while (rows.length < position) rows.push([]);
    rows[position] = cells;
  }
  while (rows.length && rows.at(-1).every((cell) => !cell)) rows.pop();
  return rows;
};

// Excel stores dates as day numbers (1900 system); the import needs YYYY-MM-DD.
export const excelSerialToIso = (value) => {
  const serial = Number(value);
  if (!/^\d+(\.\d+)?$/.test(String(value).trim()) || serial < 1 || serial > 2958465) return value;
  return new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86400000).toISOString().slice(0, 10);
};

// Excel stores a time as a fraction of a day (and a date-time as day number + fraction); the
// attendance import needs a clock time. Anything else is left as written.
export const excelTimeToClock = (value) => {
  const text = String(value).trim();
  const serial = Number(text);
  if (!/^\d*\.?\d+(E-?\d+)?$/i.test(text) || !((serial > 0 && serial < 1) || (serial > 20000 && !Number.isInteger(serial)))) return value;
  const minutes = Math.round((serial % 1) * 1440) % 1440;
  const hour = Math.floor(minutes / 60);
  return `${hour % 12 || 12}:${String(minutes % 60).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
};

// Removes binary floating-point noise Excel writes (5.5800000000000001 -> 5.58).
export const excelNumberText = (value) => (/^\d+\.\d{9,}$/.test(String(value)) ? String(Number(Number(value).toFixed(8))) : value);
