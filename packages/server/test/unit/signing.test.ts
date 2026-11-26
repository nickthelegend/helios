import { test } from "node:test";
import assert from "node:assert/strict";
import { createL1ActionHash, signL1Action } from "@nktkas/hyperliquid/signing";
import { recoverTypedDataAddress } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { explainExchangeError, fundLine } from "../../src/hl.ts";
import { exchangeRecovered, SignatureCheckError, verifyingWallet } from "../../src/signing.ts";

/** Real secp256k1 keys made for this run; nothing here touches a network. */
const key = generatePrivateKey();
const other = generatePrivateKey();
const action = {
  type: "order",
  orders: [{ a: 4, b: true, p: "3600", s: "0.0035", r: false, t: { limit: { tif: "Ioc" } } }],
  grouping: "na",
};

/** Recovers the signer of a Hyperliquid L1 action the way the exchange does (phantom agent, source "b" on testnet). */
async function recoverL1(act: Record<string, unknown>, nonce: number, sig: { r: `0x${string}`; s: `0x${string}`; v: number }) {
  return recoverTypedDataAddress({
    domain: { name: "Exchange", version: "1", chainId: 1337, verifyingContract: "0x0000000000000000000000000000000000000000" },
    types: { Agent: [{ name: "source", type: "string" }, { name: "connectionId", type: "bytes32" }] },
    primaryType: "Agent",
    message: { source: "b", connectionId: createL1ActionHash({ action: act, nonce }) },
    signature: { r: sig.r, s: sig.s, v: BigInt(sig.v) },
  });
}

test("every order signature is recovered locally before it is used", async () => {
  const wallet = verifyingWallet(key);
  const nonce = Date.now();
  const sig = await signL1Action({ wallet, action, nonce, isTestnet: true });
  assert.equal(wallet.stats.signed, 1);
  assert.equal(wallet.stats.lastRecovered, privateKeyToAccount(key).address);
  // Independent check: rebuild the action hash and recover as Hyperliquid would.
  assert.equal(await recoverL1(action, nonce, sig), privateKeyToAccount(key).address);
});

test("a signature from the wrong key is refused before it can be sent", async () => {
  const wrong = privateKeyToAccount(other);
  const wallet = verifyingWallet(key, (args) => wrong.signTypedData(args as never));
  await assert.rejects(signL1Action({ wallet, action, nonce: Date.now(), isTestnet: true }), (err: Error) => {
    const e = err instanceof SignatureCheckError ? err : (err.cause as Error);
    assert.ok(e instanceof SignatureCheckError, String(err));
    assert.match(e.message, /Signature check failed: recovered 0x[0-9a-fA-F]{40}, expected 0x/);
    return true;
  });
  assert.equal(wallet.stats.signed, 0);
});

test("a changed size, price or nonce recovers to a different address", async () => {
  const wallet = verifyingWallet(key);
  const nonce = Date.now();
  const sig = await signL1Action({ wallet, action, nonce, isTestnet: true });
  const me = privateKeyToAccount(key).address;
  const bigger = { ...action, orders: [{ ...action.orders[0]!, s: "3.5" }] };
  assert.notEqual(await recoverL1(bigger, nonce, sig), me);
  assert.notEqual(await recoverL1(action, nonce + 1, sig), me);
});

test("exchange replies: unfunded vs bad signature vs unapproved API wallet", () => {
  const me = privateKeyToAccount(key).address;
  const raw = `User or API Wallet ${me.toLowerCase()} does not exist.`;
  assert.equal(exchangeRecovered(raw), me.toLowerCase());
  assert.equal(explainExchangeError(raw, { signer: me, account: null }), fundLine(me));
  assert.match(fundLine(me), new RegExp(`^Setup required: fund testnet account ${me} `));
  const stranger = privateKeyToAccount(other).address.toLowerCase();
  assert.match(explainExchangeError(`User or API Wallet ${stranger} does not exist.`, { signer: me, account: null }), /^Signature check failed: Hyperliquid recovered 0x/);
  const master = "0x00000000000000000000000000000000000000aa" as const;
  assert.match(explainExchangeError(raw, { signer: me, account: master }), new RegExp(`^Setup required: approve API wallet ${me}`));
});
