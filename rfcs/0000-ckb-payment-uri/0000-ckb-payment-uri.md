---
Number: "0000"
Category: Standards Track
Status: Proposal
Author: toastmanAu (@toastmanAu)
Created: 2026-12-16
---

# CKB Payment URI Scheme

## Abstract

This RFC specifies the `nervos:` URI scheme, which lets a payee ask a CKB wallet to pay a given address, optionally with a fixed amount and a fixed piece of **cell data** to be written into the payment output. A URI can be rendered as a QR code, a link or an NFC payload, so point-of-sale terminals, invoices, web pages and embedded devices can request a payment without integrating any wallet SDK.

The scheme is modelled on Bitcoin's [BIP-21] and its successor [BIP-321]: same shape, same `req-` rule for forward compatibility. Its main addition is the `data` parameter. On Bitcoin a payment memo is display-only. On CKB, `data` is written on chain into the recipient's output cell, where the payee can find it later through the indexer.

## Motivation

CKB wallets and payment terminals already exchange payment requests of the form `nervos:<address>?amount=<CKB>`, some with a `data` parameter that the wallet writes into the payment output's cell data. No published specification covers them.

Without a specification, every additional implementation has to reverse-engineer this behaviour from existing ones, and the edge cases go wrong in different ways in each one: amount units, the meaning of `0x…` in `data`, handling of `+` in values, testnet addresses. Payment URIs fail badly when two parties disagree on what was requested. This document fixes the format and the wallet's obligations so that any wallet can implement it from the text alone.

Use cases for `data` include:

- **Invoice reconciliation.** A terminal puts an invoice ID in `data`. The payee then finds the exact cell that paid that invoice, instead of guessing from "the balance went up by roughly the right amount".
- **Device and IoT payments.** A device that sells access, energy or compute puts a session or job identifier in the payment.
- **Receipts without a database.** The request and the payment are linked in the transaction itself.

## Specification

The key words "MUST", "MUST NOT", "REQUIRED", "SHALL", "SHALL NOT", "SHOULD", "SHOULD NOT", "RECOMMENDED", "MAY", and "OPTIONAL" in this document are to be interpreted as described in [RFC 2119].

**Producer** means software that creates a `nervos:` URI (a POS terminal, a web shop, an invoice generator). **Wallet** means software that parses the URI, builds the transaction and asks its user to authorize it.

### Syntax

The grammar uses ABNF ([RFC 5234]). `ALPHA`, `DIGIT` and `HEXDIG` are the core rules. `unreserved` and `pct-encoded` are as defined in [RFC 3986].

```abnf
nervos-uri   = scheme ":" address [ "?" query ]
scheme       = "nervos"                         ; case-insensitive
address      = 1*bech32-char                    ; a CKB address, see Address
bech32-char  = ALPHA / DIGIT
query        = param *( "&" param )
param        = key [ "=" value ]
key          = 1*qchar
value        = *qchar
qchar        = unreserved / pct-encoded
             / "!" / "$" / "'" / "(" / ")" / "*" / "+" / "," / ";"
             / ":" / "@" / "/" / "?"            ; RFC 3986 query chars minus "=" "&"

; Grammar of parameter values after percent-decoding (see Query Parameters)
amount-value = 1*DIGIT [ "." 1*8DIGIT ]
data-value   = hex-data / text-data
hex-data     = ( "0x" / "0X" ) *( 2HEXDIG )
text-data    = *UTF8-char                       ; any UTF-8 text not starting with "0x" / "0X"
```

A `nervos:` URI MUST NOT contain a fragment (`#`). Wallets MUST reject a URI that contains one.

### Scheme

The scheme name is `nervos`. Wallets MUST match it case-insensitively (`NERVOS:` is valid). Producers SHOULD emit it in lowercase, except in uppercase QR codes (see [QR Codes](#qr-codes)).

The URI has no authority component. `nervos://<address>` is NOT valid, and wallets MUST reject it rather than strip the slashes, so that the malformed form does not spread.

### Address

The address is a CKB address as defined in [RFC 0021]. It identifies the **lock script** of the payment output.

- Wallets MUST accept the **full format** (payload type `0x00`, Bech32m).
- Wallets SHOULD accept the deprecated **short format** (payload type `0x01`, Bech32) and MUST check that its payload is exactly 22 bytes (format, index, 20 bytes of args). Some hardware wallets still display short addresses.
- Wallets MUST reject the deprecated full formats `0x02` and `0x04`. They use Bech32 over a variable-length payload, where a known Bech32 weakness lets an inserted or deleted character still produce a valid checksum (see [RFC 0021]). A typo could then become a valid payment to a different lock script.
- Wallets MUST verify the checksum and MUST check that the checksum variant matches the payload format (Bech32m for `0x00`, Bech32 for `0x01`).
- The address MAY be all uppercase. Mixed case is invalid (BIP-173).
- `hash_type` values `0` (data), `1` (type), `2` (data1) and `4` (data2) are valid. Any other value MUST be rejected.
- Producers MUST emit the full format.

The address is REQUIRED. Unlike BIP-321, this version defines no payment instruction other than the address, so an empty address is invalid.

### Network

The human-readable part of the address selects the network: `ckb` for mainnet, `ckt` for testnet. The URI has no separate network parameter.

A wallet MUST NOT pay a URI on a network other than the one its address encodes. If the wallet is connected to a different network, it MUST either refuse, or switch networks only after telling the user explicitly. A testnet request MUST NEVER be paid with mainnet CKB.

### Query Parameters

- Parameters are separated by `&`. A key is separated from its value by the first `=`.
- Wallets MUST match keys case-insensitively. Producers SHOULD emit keys in lowercase.
- Keys and values are percent-decoded once, as described in [RFC 3986], and the resulting octets MUST be valid UTF-8. Otherwise the URI is invalid.
- **`+` is a literal plus sign, not a space.** This is RFC 3986 percent-encoding, not `application/x-www-form-urlencoded`. Wallets MUST NOT decode values with form-decoding routines such as JavaScript's `URLSearchParams`, PHP's `urldecode` or Python's `parse_qs`. Producers MUST encode a space as `%20` and SHOULD encode a literal `+` as `%2B`.
- An empty segment (for example from a trailing `&`) is ignored. Producers SHOULD NOT emit one.
- Each parameter defined in this document MAY appear at most once. Wallets MUST reject a URI that repeats one of them, including repetitions that differ only in case (`data=a&DATA=b`).
- A defined parameter given without `=` (for example `?amount`) is invalid.

| Key | Value | Effect |
|---|---|---|
| `amount` | Decimal CKB, up to 8 fraction digits | Capacity of the payment output |
| `data` | `0x`-prefixed hex, or UTF-8 text | Cell data of the payment output |
| `label` | UTF-8 text | Payee name, for display only |
| `message` | UTF-8 text | Description of the payment, for display only |
| `req-*` | Any | Required extension (see [Required Parameters](#required-parameters-req-)) |
| anything else | Any | Optional extension, ignored if unknown |

#### `amount`

The amount of CKB requested, in **CKB** (1 CKB = 10^8 shannons), written as a decimal number.

- It MUST match `amount-value`: digits, optionally followed by `.` and 1 to 8 fraction digits. Exponents (`1e2`), signs, thousands separators (`1,000`) and fractions finer than one shannon (more than 8 digits) are invalid. Wallets MUST reject them and MUST NOT round them.
- The value MUST be greater than zero and MUST NOT exceed 2^64 − 1 shannons.
- Leading and trailing zeros are allowed: `100`, `100.0` and `100.50` are all valid.

If `amount` is present, the payment output's capacity MUST equal it exactly. The wallet MUST NOT let the user change it without clearly showing that they are departing from the request. If `amount` is absent, the wallet asks the user for an amount.

#### `data`

Bytes to place in the **output data** (`outputs_data[i]`) of the payment output. After percent-decoding:

- If the value starts with `0x` or `0X`, the rest MUST be an even number of hexadecimal digits (either case), and the data is those bytes. If it is not, the URI is invalid. Wallets MUST NOT fall back to treating it as text: `data=0xabc` is an error, not the five-byte string `"0xabc"`.
- Otherwise the data is the value's UTF-8 encoding.
- An empty value, or a bare `0x`, means zero bytes, which is the same as having no `data` parameter.

So text that itself begins with `0x` has to be sent hex-encoded. This rule gives every value exactly one meaning. Raw bytes that are not valid UTF-8 can only be sent as hex: `data=%FF` is invalid because percent-decoding yields invalid UTF-8.

Wallets that support `data` MUST accept at least 256 bytes of decoded data and MAY reject larger values. A wallet that does not support `data` MUST reject a URI that carries it. It MUST NOT pay the request without the data, because the payee may rely on the data to recognize the payment. (`data` is a defined parameter, not an unknown one.)

Producers SHOULD keep `data` short: every byte locks 1 CKB of the payer's capacity (see [Minimum Capacity](#minimum-capacity)) and enlarges the QR code. Producers that use `data` to identify a payment SHOULD make it unique per request, for example an invoice number or a random nonce.

#### `label` and `message`

UTF-8 text for display. `label` names the payee. `message` describes the payment. Neither is written on chain. Wallets SHOULD show both. They are supplied by whoever made the URI and are not authenticated (see [Security Considerations](#security-considerations)).

#### Unknown Parameters

A wallet MUST ignore a parameter it does not understand, unless the key starts with `req-` (case-insensitively).

#### Required Parameters (`req-`)

A key starting with `req-` marks a parameter the producer requires to be honoured. A wallet that does not implement it MUST treat the whole URI as invalid and MUST NOT offer to pay it. This lets future versions add parameters that change what is paid (for example a UDT type script) without older wallets silently paying something else.

No `req-` parameters are defined in this version. `req-amount`, `req-data`, `req-label` and `req-message` are not aliases for the defined parameters. They are unknown required parameters, so the URI is rejected.

### Payment Output

A wallet paying a valid `nervos:` URI MUST create **exactly one** output that:

1. has a lock script equal to the decoded address's lock script (code_hash, hash_type, args),
2. has **no type script**,
3. has output data equal to the decoded `data`, or empty if there is none, and
4. has capacity equal to `amount`, if present.

The output can be at any position in `outputs`. Payees MUST NOT assume it is at index 0. Change and any other outputs MUST be separate cells. A wallet MUST NOT merge the payment output with change or with another output that has the same lock, even when the payer and payee are the same address, because the payee identifies the payment by this cell.

This version defines payment only by creating a new output. A wallet MUST NOT pay a request that carries `data` by adding capacity to one of the payee's existing cells (for example an anyone-can-pay cell). Without `data`, top-up methods are out of scope for this document.

### Minimum Capacity

Every CKB cell MUST hold at least its occupied capacity, in CKB, of:

```
occupied = 8 (capacity) + 32 (code_hash) + 1 (hash_type) + len(lock.args) + len(data)
```

**Each byte of data adds 1 CKB, not 1 shannon.** For example:

| Payee lock | args | Without data | With a 13-byte invoice ID (`INV-2026-0042`) |
|---|---|---|---|
| secp256k1_blake160 | 20 B | 61 CKB | 74 CKB |
| A lock with 22-byte args | 22 B | 63 CKB | 76 CKB |

If `amount` is less than the occupied capacity of the output it describes, the request cannot be paid as written. The wallet MUST tell the user and MUST NOT send the transaction. It MUST NOT raise the amount automatically, because that would pay the payee more than was requested. If `amount` is absent, the wallet SHOULD treat the occupied capacity as the minimum the user can enter.

Producers MUST make sure `amount`, when present, covers the occupied capacity for the payee lock and data they put in the URI.

### User Confirmation

Before signing, the wallet MUST show the user:

- the payee address, in full or with a clearly marked truncation in the middle,
- the network, if it is not mainnet,
- the amount,
- the `data`, if any: as text when it is printable UTF-8, otherwise as hex, labelled as data that will be stored publicly on chain. Text containing any [unsafe display character](#unsafe-display-characters) SHOULD be shown as hex.

The wallet SHOULD also show `label` and `message`, and SHOULD say when the payee lock is not one it recognizes (see [Security Considerations](#security-considerations)). A wallet MUST NOT display `label` or `message` with unsafe display characters intact: it either shows each such character as a visible escape (for example `\u{202E}`) or does not show the value.

A wallet MUST NOT sign or send a transaction from a `nervos:` URI without the user's explicit authorization.

#### Unsafe Display Characters

An unsafe display character is any code point that renders as nothing or as blank space, or that changes the order of the text around it. Specifically, it is a code point that:

- is in the Unicode general category Cc (controls), Cf (format characters, including bidirectional marks, embeddings, overrides and isolates, zero-width characters, the byte order mark and the soft hyphen), Zl or Zp (line and paragraph separators), Co (private use) or Cn (unassigned);
- has the Unicode property Default_Ignorable_Code_Point (for example the Hangul fillers, the combining grapheme joiner and the variation selectors);
- is a space separator (category Zs) other than U+0020 SPACE; or
- is U+2800 BRAILLE PATTERN BLANK.

These can hide text, or make one string read as another. Defining them by property instead of by a list means characters added in later Unicode versions are covered too. Some emoji sequences use the zero-width joiner or a variation selector and so are treated as unsafe; this errs on the side of safety.

When checking text `data`, a leading U+FEFF MUST be kept and checked, not removed as a byte order mark. Many UTF-8 decoders remove it by default, so that bytes the user did not see would be written on chain.

### Producer Requirements

A producer:

- MUST emit `nervos:` followed by a full-format address for the intended network,
- MUST emit `amount`, if present, in decimal CKB with at most 8 fraction digits and no exponent or separators,
- MUST percent-encode, in every value, all octets other than `unreserved`, and in particular `%`, `&`, `=`, `#`, `+` and space,
- MUST hex-encode `data` that is not valid UTF-8, and text `data` that begins with `0x` or `0X`,
- MUST make sure `amount`, if present, is at least the occupied capacity (see [Minimum Capacity](#minimum-capacity)),
- SHOULD put each defined parameter at most once and in lowercase.

### QR Codes

QR codes encode uppercase letters, digits and a few symbols far more compactly in **alphanumeric mode** than in byte mode. A producer MAY emit the whole URI in uppercase to use that mode, but only if every value is case-insensitive: the scheme, keys, address, `amount` and hex `data` are; text `data`, `label` and `message` usually are not. The `0X` hex prefix exists so that uppercase hex `data` stays valid.

Example (uppercase, alphanumeric mode):

```
NERVOS:CKB1QZDA0CR08M85HC8JLNFP3ZER7XULEJYWT49KT2RR0VTHYWAA50XWSQDNNW7QKDNNCLFKG59UZN8UMTFD2KWXCEQXWQUC4?AMOUNT=65&DATA=0XDEADBEEF
```

A full-format address is about 97 characters, so producers SHOULD keep text values short. Wallets MUST accept uppercase URIs.

### Security Considerations

- **Never act on a URI without authorization.** Opening a `nervos:` link or scanning a code MUST only fill in a payment form.
- **Only the address is trustworthy.** `label` and `message` are chosen by whoever made the URI, and a phishing URI can label any address "Official Store". Wallets MUST NOT present `label` as a verified identity and SHOULD show it with less prominence than the address.
- **Arbitrary lock scripts.** A full-format address can encode any lock script, including one nobody can unlock, which in effect burns the payment. Wallets SHOULD name the lock when they recognize it (for example the genesis secp256k1 and multisig locks, anyone-can-pay, Omnilock) and SHOULD warn when they do not.
- **Replaced QR codes.** A QR code printed or displayed at a merchant can be covered by an attacker's code. This scheme cannot prevent that. Wallets SHOULD show the payee address clearly enough for it to be compared with the merchant's own display.
- **Data is public and permanent.** `data` is published on chain and stays in transaction history after the cell is spent. Producers MUST NOT put personal information, secrets or authentication material in it, and wallets MUST say that it will be public (see [User Confirmation](#user-confirmation)).
- **Display attacks.** Text in `data`, `label` or `message` can contain invisible or direction-changing characters that make it read as something else, for example a `label` that renders as "Official Store". Wallets handle these as described in [Unsafe Display Characters](#unsafe-display-characters).
- **Amount tampering.** Wallets MUST NOT round, re-scale or "fix" an invalid amount. Rejecting is the only safe response.
- **Resource limits.** Wallets SHOULD limit the total URI length they process (for example 4 KiB) and MAY reject `data` above their limit (see [`data`](#data)).
- **Linkability.** Like any on-chain payment request, a reused `nervos:` URI links every payment to the same lock. Payees that want unlinkable payments SHOULD use a fresh address per request. Unique `data` deliberately links a payment to an off-chain record, and anyone who knows that record's format can make the same link.

## Examples

All mainnet examples use the [RFC 0021] example lock (secp256k1_blake160, args `0xb39bbc0b3673c7d36450bc14cfcdad2d559c6c64`).

Address only. The wallet asks for the amount.

```
nervos:ckb1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xwsqdnnw7qkdnnclfkg59uzn8umtfd2kwxceqxwquc4
```

Fixed amount:

```
nervos:ckb1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xwsqdnnw7qkdnnclfkg59uzn8umtfd2kwxceqxwquc4?amount=100.50
```

Testnet invoice. The output gets capacity 74 CKB and data `0x494e562d323032362d30303432`:

```
nervos:ckt1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xwsqdnnw7qkdnnclfkg59uzn8umtfd2kwxceqgutnjd?amount=74&data=INV-2026-0042
```

Percent-encoding and a literal `+`. The data is the text `Table 7+tip`:

```
nervos:ckb1qzda0cr08m85hc8jlnfp3zer7xulejywt49kt2rr0vthywaa50xwsqdnnw7qkdnnclfkg59uzn8umtfd2kwxceqxwquc4?data=Table%207+tip&label=Caf%C3%A9%20Nervos&message=Lunch%20%26%20coffee
```

Invalid examples:

| URI (abbreviated) | Why |
|---|---|
| `ckb:ckb1qz…` | Wrong scheme |
| `nervos://ckb1qz…` | Authority form |
| `nervos:?amount=1` | No address |
| `nervos:ckb1qz…?amount=1e2` | Exponent |
| `nervos:ckb1qz…?amount=1.000000001` | Finer than one shannon |
| `nervos:ckb1qz…?amount=1&amount=1` | Duplicate parameter |
| `nervos:ckb1qz…?data=0xabc` | Odd-length hex |
| `nervos:ckb1qz…?req-udt=0x01` | Unsupported required parameter |
| `nervos:ckt1qz…` in a mainnet-only wallet | Network mismatch |

Machine-readable test vectors are listed under [Reference Implementation](#reference-implementation).

### Reference Implementation

A dependency-free JavaScript reference parser and machine-readable test vectors are published at https://github.com/toastmanAu/ckb-payment-uri:

- `reference/ckb-uri.mjs`: URI parsing, address decoding ([RFC 0021], Bech32/Bech32m), minimum-capacity calculation and display classification of `data`
- `reference/vectors.json`: valid and invalid vectors with expected decoded values and error codes, usable from any language

The addresses in the vectors were cross-checked against an independent implementation of [RFC 0021].

## Notes

This section is informative.

**Finding the payment.** A payee that put unique `data` in the request can find the payment with the CKB indexer RPC. It calls `get_cells` with `search_key.script` set to its own lock script and `search_key.filter.output_data` set to the expected bytes using `output_data_filter_mode: "exact"`. It then checks that the cell's capacity is at least the amount it requested. This is more reliable than watching the balance rise, which cannot tell apart two payments that arrive at the same time.

**The data stays in history, not in the live cell set.** The data lives in the payee's cell. Once the payee spends the cell, the data is gone from the live cell set and remains only in the transaction that created it. Payees that need a lasting reference SHOULD record the transaction hash and output index.

**Spending cells that carry data.** A cell with output data but no type script is ordinary CKB capacity under the payee's lock, and the payee can spend it. However, many wallets and SDKs collect only cells with **empty** data when gathering inputs and computing balances. A common default is an indexer query restricted to an output data length range of `[0, 1)`. Payments that carry `data` may therefore be missing from a payee's spendable balance until the payee's software collects such cells explicitly. Payees using `data` SHOULD use software that does this, or periodically consolidate those cells into empty-data cells.

## Discussion

### Design Rationale

**Why `nervos` and not `ckb`?** `nervos:` is already in use by existing wallets and payment terminals. Registering a second name for the same thing would split the ecosystem. The address's human-readable part (`ckb`/`ckt`) already identifies the chain.

**Why decimal CKB and not shannons?** Payment amounts are written by people and shown to people in CKB. BIP-21 made the same choice (decimal BTC, not satoshis). The 8-digit limit makes every valid amount a whole number of shannons, so no wallet ever has to round.

**Why can `data=0x…` not fall back to text?** Existing implementations accept two forms, `0x`-prefixed hex and plain UTF-8, without saying what happens to text that starts with `0x`, or to `0xabc`. If wallets fell back to text, a one-character typo in a hex invoice ID would put different bytes on chain than the payee expects, and the payee would never match the payment. Rejecting is always safe. Silently changing the data is not.

**Why does `data` go into the payee's cell?** That is where the payee looks, under the payee's own lock, through the indexer. A separate data-only output would cost the payer an extra 61 CKB or more, would belong to someone, and is harder to match to the payment. The cost of this choice is the spendability caveat in [Notes](#notes).

**Why reject `nervos://`?** Accepting it "helpfully" would let a non-conforming form become a de facto standard that every later wallet must also accept.

**Why `req-`?** It is BIP-321's mechanism. It lets future parameters change what gets paid without older wallets paying the wrong thing.

### Backward Compatibility

This document specifies a form already in informal use: `nervos:<address>?amount=<CKB>`, with some wallets also writing a `data` parameter into the payment output's cell data. URIs of that form remain valid, including amounts written with two fraction digits. Wallets that already accept them stay compatible. To fully conform, they also have to apply the stricter checks in this document (duplicate parameters, `req-`, the meaning of `+`, the network check, and strict `data` decoding).

### URI Scheme Registration

`nervos` is not currently registered in the IANA "Uniform Resource Identifier (URI) Schemes" registry. `bitcoin` and `ethereum` are registered there as Provisional. Provisional registration is First Come First Served ([RFC 7595]). The template is:

- **Scheme name:** nervos
- **Status:** Provisional
- **Applications/protocols that use this scheme name:** Wallets and payment terminals for the Nervos CKB blockchain
- **Contact:** RFC author (see header)
- **Change controller:** Nervos Network RFCs, https://github.com/nervosnetwork/rfcs
- **References:** this document

### Future Extensions

- **Fiber Network invoices.** Following BIP-321's convention of naming a parameter after an address format's human-readable part, a later version could define `fibb=`/`fibt=` parameters that carry a Fiber invoice, possibly together with an on-chain fallback address. Any such parameter that changes what is paid MUST use the `req-` prefix until it is widely deployed.
- **UDT payments.** A `req-`-prefixed parameter naming a type script (for example an xUDT or sUDT) and a token amount.
- **Proof of payment.** BIP-321's `pop` callback, with its restriction to non-browser schemes.
- **Chain references.** Links to transactions and blocks, in the style of [BIP-122], are out of scope for a payment scheme.

## References

- [BIP-21]: URI Scheme. https://github.com/bitcoin/bips/blob/master/bip-0021.mediawiki
- [BIP-321]: URI Scheme. https://bips.dev/321/
- [BIP-122]: URI scheme for Blockchain references / exploration. https://bips.dev/122/
- [RFC 0021]: CKB Address Format. https://github.com/nervosnetwork/rfcs/blob/master/rfcs/0021-ckb-address-format/0021-ckb-address-format.md
- [RFC 2119]: Key words for use in RFCs. https://www.rfc-editor.org/rfc/rfc2119
- [RFC 3986]: URI Generic Syntax. https://www.rfc-editor.org/rfc/rfc3986
- [RFC 5234]: ABNF. https://www.rfc-editor.org/rfc/rfc5234
- [RFC 7595]: Guidelines and Registration Procedures for URI Schemes. https://www.rfc-editor.org/rfc/rfc7595

[BIP-21]: https://github.com/bitcoin/bips/blob/master/bip-0021.mediawiki
[BIP-321]: https://bips.dev/321/
[BIP-122]: https://bips.dev/122/
[RFC 0021]: https://github.com/nervosnetwork/rfcs/blob/master/rfcs/0021-ckb-address-format/0021-ckb-address-format.md
[RFC 2119]: https://www.rfc-editor.org/rfc/rfc2119
[RFC 3986]: https://www.rfc-editor.org/rfc/rfc3986
[RFC 5234]: https://www.rfc-editor.org/rfc/rfc5234
[RFC 7595]: https://www.rfc-editor.org/rfc/rfc7595
