// Reference parser for the `nervos:` CKB payment URI scheme (see ../rfcs/).
// Dependency-free ES module. Not a wallet: it validates and decodes a URI;
// building, displaying and signing the transaction stay with the wallet.

const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const BECH32_CONST = 1;
const BECH32M_CONST = 0x2bc830a3;
const SHANNONS_PER_CKB = 100_000_000n;
const U64_MAX = (1n << 64n) - 1n;

export const NETWORKS = Object.freeze({ ckb: "mainnet", ckt: "testnet" });

// RFC 0021 short-format code_hash_index table (hash_type is always "type").
const SHORT_CODE_HASHES = Object.freeze({
  mainnet: [
    "0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8", // secp256k1_blake160
    "0x5c5069eb0857efc65e1bca0c07df34c31663b3622fd3876c876320fc9634e2a8", // secp256k1_multisig
    "0xd369597ff47f29fbc0d47d2e3775370d1250b85140c670e4718af712983a2354", // anyone_can_pay
  ],
  testnet: [
    "0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8",
    "0x5c5069eb0857efc65e1bca0c07df34c31663b3622fd3876c876320fc9634e2a8",
    "0x3419a1c09eb2567f6552ee7a8ecffd64155cffe0f1796e6e61ec088d740c1356",
  ],
});

const HASH_TYPES = Object.freeze({ 0: "data", 1: "type", 2: "data1", 4: "data2" });
const KNOWN_KEYS = new Set(["amount", "data", "label", "message"]);
const AMOUNT_RE = /^[0-9]+(\.[0-9]{1,8})?$/;
const HEX_RE = /^(?:[0-9a-fA-F]{2})*$/;

export class CkbUriError extends Error {
  constructor(code, detail) {
    super(`${code}: ${detail}`);
    this.code = code;
  }
}
const fail = (code, detail) => { throw new CkbUriError(code, detail); };

// ---------- bech32 / bech32m (BIP-173 / BIP-350, length limit removed per RFC 0021) ----------

function polymod(values) {
  const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const v of values) {
    const top = chk >>> 25;
    chk = (((chk & 0x1ffffff) << 5) ^ v) >>> 0;
    for (let i = 0; i < 5; i++) if ((top >>> i) & 1) chk = (chk ^ GEN[i]) >>> 0;
  }
  return chk;
}

const hrpExpand = (hrp) => [
  ...[...hrp].map((c) => c.charCodeAt(0) >> 5), 0, ...[...hrp].map((c) => c.charCodeAt(0) & 31),
];

function convertBits(data, from, to, pad) {
  let acc = 0, bits = 0;
  const out = [], maxv = (1 << to) - 1;
  for (const v of data) {
    acc = (acc << from) | v;
    bits += from;
    while (bits >= to) { bits -= to; out.push((acc >> bits) & maxv); }
  }
  if (pad) { if (bits > 0) out.push((acc << (to - bits)) & maxv); }
  else if (bits >= from || ((acc << (to - bits)) & maxv)) return null;
  return out;
}

export function bech32Decode(str) {
  if (str !== str.toLowerCase() && str !== str.toUpperCase()) fail("INVALID_ADDRESS", "mixed case");
  const s = str.toLowerCase();
  const pos = s.lastIndexOf("1");
  if (pos < 1 || pos + 7 > s.length) fail("INVALID_ADDRESS", "bad separator position");
  const hrp = s.slice(0, pos);
  const data = [];
  for (const c of s.slice(pos + 1)) {
    const v = CHARSET.indexOf(c);
    if (v === -1) fail("INVALID_ADDRESS", `invalid character '${c}'`);
    data.push(v);
  }
  const check = polymod([...hrpExpand(hrp), ...data]);
  const variant = check === BECH32_CONST ? "bech32" : check === BECH32M_CONST ? "bech32m" : null;
  if (!variant) fail("INVALID_ADDRESS", "checksum mismatch");
  const bytes = convertBits(data.slice(0, -6), 5, 8, false);
  if (!bytes) fail("INVALID_ADDRESS", "invalid padding");
  return { hrp, variant, bytes: Uint8Array.from(bytes) };
}

export function bech32Encode(hrp, bytes, variant) {
  const data = convertBits(bytes, 8, 5, true);
  const k = variant === "bech32m" ? BECH32M_CONST : BECH32_CONST;
  const mod = polymod([...hrpExpand(hrp), ...data, 0, 0, 0, 0, 0, 0]) ^ k;
  const checksum = [0, 1, 2, 3, 4, 5].map((i) => (mod >>> (5 * (5 - i))) & 31);
  return hrp + "1" + [...data, ...checksum].map((v) => CHARSET[v]).join("");
}

// ---------- address → lock script ----------

const toHex = (bytes) => "0x" + [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
const fromHex = (hex) => Uint8Array.from(hex.match(/../g) ?? [], (h) => parseInt(h, 16));

export function decodeAddress(address) {
  const { hrp, variant, bytes } = bech32Decode(address);
  const network = NETWORKS[hrp];
  if (!network) fail("INVALID_ADDRESS", `unknown human-readable part '${hrp}'`);
  const format = bytes[0];
  if (format === 0x00) {
    if (variant !== "bech32m") fail("INVALID_ADDRESS", "full format requires bech32m");
    if (bytes.length < 34) fail("INVALID_ADDRESS", "full payload too short");
    const hashType = HASH_TYPES[bytes[33]];
    if (!hashType) fail("INVALID_ADDRESS", `unknown hash_type ${bytes[33]}`);
    return {
      network, format: "full",
      lock: { codeHash: toHex(bytes.slice(1, 33)), hashType, args: toHex(bytes.slice(34)) },
    };
  }
  if (format === 0x01) {
    if (variant !== "bech32") fail("INVALID_ADDRESS", "short format requires bech32");
    if (bytes.length !== 22) fail("INVALID_ADDRESS", "short payload must carry exactly 20 bytes of args");
    const codeHash = SHORT_CODE_HASHES[network][bytes[1]];
    if (!codeHash) fail("INVALID_ADDRESS", `unknown code_hash_index ${bytes[1]}`);
    return { network, format: "short", lock: { codeHash, hashType: "type", args: toHex(bytes.slice(2)) } };
  }
  return fail("INVALID_ADDRESS", `payload format 0x${format.toString(16).padStart(2, "0")} is not accepted`);
}

// ---------- query values ----------

function percentDecode(raw) {
  const bytes = [];
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (c === "%") {
      const h = raw.slice(i + 1, i + 3);
      if (!/^[0-9a-fA-F]{2}$/.test(h)) fail("INVALID_ENCODING", `bad percent escape near '${raw.slice(i, i + 3)}'`);
      bytes.push(parseInt(h, 16));
      i += 2;
    } else {
      bytes.push(...new TextEncoder().encode(c)); // '+' stays '+': RFC 3986, not form encoding
    }
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(bytes));
  } catch {
    return fail("INVALID_ENCODING", "value is not valid UTF-8 after percent-decoding");
  }
}

export function parseAmount(text) {
  if (!AMOUNT_RE.test(text)) fail("INVALID_AMOUNT", `'${text}' is not a decimal CKB amount with at most 8 fraction digits`);
  const [whole, frac = ""] = text.split(".");
  const shannons = BigInt(whole) * SHANNONS_PER_CKB + BigInt(frac.padEnd(8, "0"));
  if (shannons === 0n) fail("INVALID_AMOUNT", "amount must be greater than zero");
  if (shannons > U64_MAX) fail("INVALID_AMOUNT", "amount exceeds the u64 capacity range");
  return shannons;
}

export function parseData(text) {
  if (/^0x/i.test(text)) {
    const hex = text.slice(2);
    if (!HEX_RE.test(hex)) fail("INVALID_DATA", "0x-prefixed data must be an even number of hex digits");
    return fromHex(hex);
  }
  return new TextEncoder().encode(text);
}

// ---------- URI ----------

/**
 * Parse a `nervos:` URI.
 * @param {string} uri
 * @param {{ network?: "mainnet"|"testnet", maxDataBytes?: number }} [opts]
 */
export function parseCkbUri(uri, opts = {}) {
  const { network: expected, maxDataBytes = 256 } = opts;
  const colon = uri.indexOf(":");
  if (colon < 0 || uri.slice(0, colon).toLowerCase() !== "nervos") fail("NOT_NERVOS_URI", "scheme is not 'nervos'");
  if (uri.includes("#")) fail("INVALID_URI", "fragments are not allowed");
  const rest = uri.slice(colon + 1);
  const q = rest.indexOf("?");
  const address = q < 0 ? rest : rest.slice(0, q);
  const query = q < 0 ? "" : rest.slice(q + 1);

  if (address.startsWith("//")) fail("INVALID_URI", "'nervos://' is not a valid form; use 'nervos:<address>'");
  if (address === "") fail("MISSING_ADDRESS", "an address is required");
  const decoded = decodeAddress(address);
  if (expected && decoded.network !== expected) fail("NETWORK_MISMATCH", `address is ${decoded.network}, wallet is ${expected}`);

  const seen = new Map();
  const extensions = [];
  for (const segment of query.split("&")) {
    if (segment === "") continue;
    const eq = segment.indexOf("=");
    const key = percentDecode(eq < 0 ? segment : segment.slice(0, eq)).toLowerCase();
    const value = eq < 0 ? null : percentDecode(segment.slice(eq + 1));
    if (KNOWN_KEYS.has(key)) {
      if (seen.has(key)) fail("DUPLICATE_PARAMETER", `'${key}' appears more than once`);
      if (value === null) fail("INVALID_URI", `'${key}' requires a value`);
      seen.set(key, value);
    } else if (key.startsWith("req-")) {
      fail("UNSUPPORTED_REQUIRED_PARAMETER", `'${key}' is required but not understood`);
    } else {
      extensions.push({ key, value });
    }
  }

  const result = { ...decoded, address, extensions };
  if (seen.has("amount")) result.amountShannons = parseAmount(seen.get("amount"));
  if (seen.has("data")) {
    const data = parseData(seen.get("data"));
    if (data.length > maxDataBytes) fail("DATA_TOO_LARGE", `${data.length} bytes exceeds this wallet's ${maxDataBytes}-byte limit`);
    if (data.length > 0) result.data = data;
  }
  if (seen.has("label")) result.label = seen.get("label");
  if (seen.has("message")) result.message = seen.get("message");
  return result;
}

/** Minimum capacity, in shannons, of the payment output this request creates (no type script). */
export function minimumCapacityShannons(parsed) {
  const argsLen = (parsed.lock.args.length - 2) / 2;
  const dataLen = parsed.data?.length ?? 0;
  return BigInt(8 + 32 + 1 + argsLen + dataLen) * SHANNONS_PER_CKB;
}

/**
 * Characters that must not reach a confirmation screen raw, because they render as nothing or as
 * blank space, or reorder the text around them:
 * - Unicode categories Cc (controls), Cf (format: bidi marks and overrides, zero-width characters,
 *   the BOM, the soft hyphen), Zl and Zp (line/paragraph separators), Co (private use), Cn (unassigned);
 * - Default_Ignorable_Code_Point (Hangul fillers, the combining grapheme joiner, variation selectors);
 * - every space separator (Zs) except U+0020, and the Braille blank U+2800.
 * Defining these by property rather than by list covers characters added in later Unicode versions.
 * Some emoji sequences (zero-width joiner, variation selector 16) are flagged too; that errs on the safe side.
 */
const UNSAFE_DISPLAY =
  /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cn}\p{Default_Ignorable_Code_Point}\u2800]|(?!\u0020)\p{Zs}/u;
const UNSAFE_DISPLAY_ALL = new RegExp(UNSAFE_DISPLAY.source, "gu");

/** True when `text` contains a character that can hide or reorder what the user sees. */
export function hasUnsafeDisplayChars(text) {
  return UNSAFE_DISPLAY.test(text);
}

/** How a wallet should show `data`: text when it is printable UTF-8, otherwise hex. */
export function describeData(bytes) {
  try {
    // ignoreBOM keeps a leading U+FEFF in `text` so it is caught below (the default silently strips it).
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    if (!hasUnsafeDisplayChars(text)) return { kind: "text", text, hex: toHex(bytes) };
  } catch { /* fall through */ }
  return { kind: "binary", hex: toHex(bytes) };
}

/**
 * How a wallet should show `label` or `message`. `escaped` replaces each unsafe character with
 * a visible `\u{XXXX}` so the user sees that it is there; when `safe` is true it equals `text`.
 */
export function describeText(text) {
  const escaped = text.replace(UNSAFE_DISPLAY_ALL, (ch) =>
    `\\u{${ch.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}}`);
  return { safe: escaped === text, text, escaped };
}

export { toHex };
