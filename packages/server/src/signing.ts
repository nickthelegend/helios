import type { AbstractViemLocalAccount } from "@nktkas/hyperliquid/signing";
import { recoverTypedDataAddress, type Hex } from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";

type TypedData = Parameters<AbstractViemLocalAccount["signTypedData"]>[0];
type ViemArgs = Parameters<PrivateKeyAccount["signTypedData"]>[0];

/**
 * Signature recovery checks around Hyperliquid order signing.
 *
 * 1. Before a signature leaves the server: every EIP-712 signature the
 *    Hyperliquid SDK asks for is recovered locally with viem, and the order is
 *    refused if the recovered address is not the configured signer.
 * 2. After the exchange answers: Hyperliquid recovers the signer itself and,
 *    for an unknown account, names that address in its error. Helios compares
 *    it with the signer, so "account not funded" (same address) can never be
 *    confused with "signature or action hash is wrong" (different address).
 */

export class SignatureCheckError extends Error {}

export interface SigningStats {
  signed: number;
  lastRecovered: `0x${string}` | null;
}

/** A viem-local-account-shaped wallet that verifies its own signatures. */
export interface VerifyingWallet extends AbstractViemLocalAccount {
  address: `0x${string}`;
  stats: SigningStats;
}

/**
 * `sign` defaults to the key itself; tests pass a different signer to prove a
 * wrong signature is caught before anything is sent.
 */
export function verifyingWallet(privateKey: `0x${string}`, sign?: (args: TypedData) => Promise<Hex>): VerifyingWallet {
  const account: PrivateKeyAccount = privateKeyToAccount(privateKey);
  const signer = sign ?? ((args: TypedData) => account.signTypedData(args as unknown as ViemArgs));
  const stats: SigningStats = { signed: 0, lastRecovered: null };
  return {
    address: account.address,
    stats,
    // One parameter on purpose: the Hyperliquid SDK detects viem local accounts by arity.
    async signTypedData(args: TypedData): Promise<Hex> {
      const signature = await signer(args);
      const recovered = await recoverTypedDataAddress({ ...(args as unknown as ViemArgs), signature });
      if (recovered.toLowerCase() !== account.address.toLowerCase()) {
        throw new SignatureCheckError(`Signature check failed: recovered ${recovered}, expected ${account.address}`);
      }
      stats.signed += 1;
      stats.lastRecovered = recovered;
      return signature;
    },
  };
}

/** The signer address Hyperliquid recovered, when its reply names one ("User or API Wallet 0x… does not exist."). */
export function exchangeRecovered(raw: string): `0x${string}` | null {
  const m = raw.match(/(?:user|wallet)[^0-9a-z]*(?:or api wallet\s+)?(0x[0-9a-fA-F]{40})/i);
  return m ? (m[1]!.toLowerCase() as `0x${string}`) : null;
}

export const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
