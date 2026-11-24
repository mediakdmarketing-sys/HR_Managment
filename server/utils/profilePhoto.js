// Validation of employee profile photos. The browser crops and shrinks every photo to a small
// square before sending it, so what arrives here is only tens of KB. The declared type is not
// trusted: the bytes must start like that image format.
export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
export const MAX_PHOTO_BASE64 = 400_000; // about 290 KB of image
export const MAX_PHOTO_IDS = 100;

const startsWith = (bytes, signature, offset = 0) => signature.every((byte, index) => bytes[offset + index] === byte);

const matchesType = (bytes, mime) => {
  if (mime === "image/jpeg") return startsWith(bytes, [0xff, 0xd8, 0xff]);
  if (mime === "image/png") return startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (mime === "image/webp") return startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8);
  return false;
};

const invalid = (message) => Object.assign(new Error(message), { statusCode: 400 });

/** Returns { mime, data } ready to store, or throws a 400 with a message for HR. */
export const validatePhoto = (input) => {
  const { mime, data } = input || {};
  if (!PHOTO_TYPES.includes(mime)) throw invalid("Upload a JPEG, PNG or WebP image");
  if (typeof data !== "string" || !data || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw invalid("Upload a JPEG, PNG or WebP image");
  if (data.length > MAX_PHOTO_BASE64) throw invalid("The image is too large");
  const bytes = Buffer.from(data.slice(0, 64), "base64");
  if (bytes.length < 12 || !matchesType(bytes, mime)) throw invalid("The file is not a valid image");
  return { mime, data };
};

/** A Firestore document id: never a path into another collection. */
export const isEmployeeId = (id) => typeof id === "string" && id.length > 0 && id.length <= 200 && !id.includes("/") && id !== "." && id !== "..";
