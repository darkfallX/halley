#![no_std]
//! A public notary for signed receipts. It checks a quantum-safe signature (ML-DSA-65, FIPS 204) itself, and then
//! remembers since when that receipt exists. The signature is the only permission it asks for, so anyone may bring a
//! receipt here, for any signer, and nobody can stamp one that its signer did not sign.
use orbit_types::{keep_alive, TTL_MIN, TTL_TARGET};
use soroban_sdk::{contract, contractevent, contractimpl, contracttype, Bytes, BytesN, Env};

/// Signed together with every receipt, so that a signature made for something else is worth nothing here.
pub const CONTEXT: &[u8] = b"halley receipt v1";

#[contracttype]
#[derive(Clone)]
enum Key {
    /// The signer, and the fingerprint of the receipt.
    Stamp(BytesN<32>, BytesN<32>),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Stamp {
    pub ledger: u32,
    /// Seconds since 1970, by Stellar's own clock.
    pub at: u64,
}

#[contractevent]
pub struct ReceiptStamped {
    #[topic]
    pub signer: BytesN<32>,
    #[topic]
    pub receipt: BytesN<32>,
}

#[contract]
pub struct ReceiptNotary;

#[contractimpl]
impl ReceiptNotary {
    /// A signer is known by the sha256 of its public key. The first stamp stays: asking again changes nothing.
    pub fn stamp(env: Env, public_key: BytesN<1952>, receipt: BytesN<32>, signature: BytesN<3309>) -> Stamp {
        let signer = env.crypto().sha256(&public_key.clone().into()).to_bytes();
        if let Some(first) = Self::stamped(env.clone(), signer.clone(), receipt.clone()) {
            return first;
        }
        let context = Bytes::from_slice(&env, CONTEXT);
        env.crypto().ml_dsa_65_verify(&public_key, &receipt.clone().into(), &signature, &context);
        let stamp = Stamp { ledger: env.ledger().sequence(), at: env.ledger().timestamp() };
        let key = Key::Stamp(signer.clone(), receipt.clone());
        env.storage().persistent().set(&key, &stamp);
        env.storage().persistent().extend_ttl(&key, TTL_MIN, TTL_TARGET);
        keep_alive(&env);
        ReceiptStamped { signer, receipt }.publish(&env);
        stamp
    }

    /// Since when a receipt of this signer is known here, if it is.
    pub fn stamped(env: Env, signer: BytesN<32>, receipt: BytesN<32>) -> Option<Stamp> {
        env.storage().persistent().get(&Key::Stamp(signer, receipt))
    }
}
