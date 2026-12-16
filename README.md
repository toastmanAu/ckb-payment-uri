# `nervos:` — CKB Payment URI Scheme

Draft Nervos RFC specifying `nervos:<address>?amount=<CKB>&data=<bytes>&label=…&message=…`,
the payment-request URI already emitted by BlackBox POS and parsed by JoyID.

- **Spec:** [`rfcs/0000-ckb-payment-uri/0000-ckb-payment-uri.md`](rfcs/0000-ckb-payment-uri/0000-ckb-payment-uri.md),
  laid out to drop straight into a PR against [nervosnetwork/rfcs](https://github.com/nervosnetwork/rfcs)
  (number reserved via their issue #246 before submitting).
- **Reference parser:** [`reference/ckb-uri.mjs`](reference/ckb-uri.mjs), dependency-free ES module.
- **Test vectors:** [`reference/vectors.json`](reference/vectors.json), language-neutral JSON. Run them against the reference parser with `npm test` (Node ≥ 18, no dependencies).

Every example URI in the spec is parsed by the reference implementation, and the vector
addresses were cross-checked against `@ckb-ccc/core`.

## Deployment context (for the RFC PR description, not the RFC itself)

The RFC is deliberately application-neutral. Known implementations at the time of drafting:

- **BlackBox POS** (ESP32 terminal), the producer: it emits `nervos:<full address>?amount=<x.xx>`, and payment through JoyID has been verified on hardware.
- **JoyID app**, the wallet: it parses scanned `nervos:` URIs, including `data`.
- **JoyID SDK**: `CkbTransactionRequest.data` in `@joyid/ckb` ≥ 1.1.4 / `@joyid/common` ≥ 0.2.2, merged in
  [appfi5/joyid-sdk-js#2](https://github.com/appfi5/joyid-sdk-js/pull/2) (commit
  [4346275](https://github.com/nervina-labs/joyid-sdk-js/commit/43462754fc3189d4e0fcc6ef5b4dc6ed1414a992)) and requested in
  [nervina-labs/joyid-sdk-js#59](https://github.com/nervina-labs/joyid-sdk-js/issues/59).
- **CCC**: `@ckb-ccc/core` (checked at 1.12.5) collects inputs with `outputDataLenRange: [0, 1]` by default, which is the spendability caveat in RFC §4.
