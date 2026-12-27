//! The notary, held to a signature that another library made (`packages/evidence/test/lasting.test.ts` makes sure of that).
mod common;
use common::kept;
use receipt_notary::{ReceiptNotary, ReceiptNotaryClient, ReceiptStamped, Stamp};
use soroban_sdk::{
    testutils::{Events, Ledger},
    Bytes, BytesN, Env, Event,
};

fn from_hex(e: &Env, text: &str) -> Bytes {
    let bytes: std::vec::Vec<u8> =
        (0..text.len()).step_by(2).map(|i| u8::from_str_radix(&text[i..i + 2], 16).unwrap()).collect();
    Bytes::from_slice(e, &bytes)
}

struct Desk {
    env: Env,
    notary: ReceiptNotaryClient<'static>,
    public_key: BytesN<1952>,
    signer: BytesN<32>,
    receipt: BytesN<32>,
    signature: BytesN<3309>,
}

fn desk() -> Desk {
    let env = Env::default();
    env.ledger().with_mut(|l| {
        l.sequence_number = 500;
        l.timestamp = 1_798_000_000;
    });
    let mut lines = include_str!("lasting-signature.txt").lines();
    let public_key: BytesN<1952> = from_hex(&env, lines.next().unwrap()).try_into().unwrap();
    let signature: BytesN<3309> = from_hex(&env, lines.next().unwrap()).try_into().unwrap();
    let signer = env.crypto().sha256(&public_key.clone().into()).to_bytes();
    let receipt = env.crypto().sha256(&Bytes::from_slice(&env, b"a receipt")).to_bytes();
    let notary = ReceiptNotaryClient::new(&env, &env.register(ReceiptNotary, ()));
    Desk { env, notary, public_key, signer, receipt, signature }
}

#[test]
fn a_signed_receipt_is_stamped_without_any_other_permission() {
    let d = desk();
    assert_eq!(d.notary.stamped(&d.signer, &d.receipt), None);
    let stamp = d.notary.stamp(&d.public_key, &d.receipt, &d.signature);
    assert_eq!(stamp, Stamp { ledger: 500, at: 1_798_000_000 });
    assert_eq!(d.notary.stamped(&d.signer, &d.receipt), Some(stamp));
    assert!(d.env.auths().is_empty());
}

#[test]
fn the_first_stamp_stays() {
    let d = desk();
    let first = d.notary.stamp(&d.public_key, &d.receipt, &d.signature);
    d.env.ledger().with_mut(|l| l.sequence_number = 900);
    assert_eq!(d.notary.stamp(&d.public_key, &d.receipt, &d.signature), first);
}

#[test]
fn nothing_is_stamped_that_was_not_signed_exactly_so() {
    let d = desk();
    let other = d.env.crypto().sha256(&Bytes::from_slice(&d.env, b"another receipt")).to_bytes();
    assert!(d.notary.try_stamp(&d.public_key, &other, &d.signature).is_err());
    let mut signature = d.signature.to_array();
    signature[100] ^= 1;
    assert!(d.notary.try_stamp(&d.public_key, &d.receipt, &BytesN::from_array(&d.env, &signature)).is_err());
    let mut public_key = d.public_key.to_array();
    public_key[100] ^= 1;
    assert!(d.notary.try_stamp(&BytesN::from_array(&d.env, &public_key), &d.receipt, &d.signature).is_err());
    assert_eq!(d.notary.stamped(&d.signer, &d.receipt), None);
    assert_eq!(d.notary.stamped(&d.signer, &other), None);
}

#[test]
fn one_signers_stamp_says_nothing_about_another() {
    let d = desk();
    d.notary.stamp(&d.public_key, &d.receipt, &d.signature);
    let stranger = BytesN::from_array(&d.env, &[7; 32]);
    assert_eq!(d.notary.stamped(&stranger, &d.receipt), None);
}

#[test]
fn a_stamp_is_announced_once_and_kept_for_thirty_days() {
    let d = desk();
    let said = || d.env.events().all().filter_by_contract(&d.notary.address);
    assert_eq!(kept(&d.env, &d.notary.address), 0);
    d.notary.stamp(&d.public_key, &d.receipt, &d.signature);
    let news = ReceiptStamped { signer: d.signer.clone(), receipt: d.receipt.clone() };
    assert_eq!(said(), [news.to_xdr(&d.env, &d.notary.address)]);
    // The stamp, and the notary itself.
    assert_eq!(kept(&d.env, &d.notary.address), 2);
    d.notary.stamp(&d.public_key, &d.receipt, &d.signature);
    assert!(said().events().is_empty());
}
