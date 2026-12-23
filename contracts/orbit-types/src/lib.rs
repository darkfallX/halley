#![no_std]
//! Types, interfaces and arithmetic shared by every Orbiting Dollar contract.
use soroban_sdk::{contractclient, contracterror, contracttype, Address, BytesN, Env, Symbol, Vec};

pub mod math;

/// Prices are integers scaled by this factor: units of `token_out` per unit of `token_in`.
pub const PRICE_SCALE: i128 = 10_000_000;
pub const BPS: i128 = 10_000;

const DAY_IN_LEDGERS: u32 = 17_280;
/// Critical entries are topped up to `TTL_TARGET` whenever they fall below `TTL_MIN`.
pub const TTL_MIN: u32 = 15 * DAY_IN_LEDGERS;
pub const TTL_TARGET: u32 = 30 * DAY_IN_LEDGERS;

/// Every reason an action can be refused. The same code is returned as an error by
/// `execute_exact_in` and stored in a recorded refusal, so both can be compared.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Reason {
    Expired = 1,
    BadNonce = 2,
    UnknownRoute = 3,
    WrongRevision = 4,
    Paused = 5,
    WrongAsset = 6,
    BadAmount = 7,
    TooLarge = 8,
    BudgetExhausted = 9,
    VenueNotApproved = 10,
    VenueCodeChanged = 11,
    NoPriceQuorum = 12,
    PricesDisagree = 13,
    BelowFloor = 14,
    WrongDebit = 15,
    ShortDelivery = 16,
    Overflow = 17,
    InvalidPolicy = 18,
    NotAuthorized = 19,
    AlreadySet = 20,
    NoObservation = 21,
    StaleObservation = 22,
    RouteUnhealthy = 23,
    SizeNotCovered = 24,
    InvalidObservation = 25,
}

/// An approved exchange, pinned to the exact code it ran when it was reviewed.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Venue {
    pub address: Address,
    pub code: BytesN<32>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Policy {
    pub token_in: Address,
    pub token_out: Address,
    pub venues: Vec<Venue>,
    pub feeds: Vec<Address>,
    pub max_amount_in: i128,
    /// Total input allowed on this route during one window.
    pub window_budget: i128,
    pub window_ledgers: u32,
    pub max_loss_bps: u32,
    pub max_feed_age_secs: u64,
    pub max_feed_gap_bps: u32,
}

/// What the owner signs. Every economic term is fixed here.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Intent {
    pub owner: Address,
    pub recipient: Address,
    pub route: Symbol,
    pub revision: u32,
    pub venue: Address,
    pub token_in: Address,
    pub token_out: Address,
    pub amount_in: i128,
    pub min_out: i128,
    pub nonce: u64,
    pub expires_ledger: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Decision {
    Accepted,
    /// Holds the numeric value of a [`Reason`].
    Refused(u32),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Checks {
    pub reference_out: i128,
    pub floor_out: i128,
    pub quoted_out: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Receipt {
    pub route: Symbol,
    pub revision: u32,
    pub venue: Address,
    pub debit: i128,
    pub credit: i128,
    pub floor_out: i128,
    pub ledger: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Price {
    pub price: i128,
    pub timestamp: u64,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Health {
    Returned = 1,
    Stuck = 2,
}

/// A statement that a lap of `route` at up to `max_amount` did or did not come home.
/// `digest` commits to the full evidence bundle. It does not prove the claim is true.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Observation {
    pub route: Symbol,
    pub max_amount: i128,
    pub health: Health,
    pub measured_ledger: u32,
    pub expires_ledger: u32,
    pub digest: BytesN<32>,
}

#[contractclient(name = "VenueClient")]
pub trait VenueInterface {
    fn quote(env: Env, token_in: Address, amount_in: i128) -> i128;
    fn swap(env: Env, user: Address, token_in: Address, amount_in: i128, min_out: i128, recipient: Address) -> i128;
}

#[contractclient(name = "FeedClient")]
pub trait FeedInterface {
    fn latest(env: Env) -> Price;
}

#[contractclient(name = "PolicyClient")]
pub trait PolicyInterface {
    fn active_policy(env: Env, route: Symbol) -> Result<(u32, Policy), Reason>;
    fn is_paused(env: Env, route: Symbol) -> bool;
    fn budget_left(env: Env, route: Symbol) -> Result<i128, Reason>;
    fn consume_budget(env: Env, route: Symbol, amount: i128) -> Result<(), Reason>;
}

#[contractclient(name = "GuardClient")]
pub trait GuardInterface {
    fn execute_exact_in(env: Env, intent: Intent) -> Result<Receipt, Reason>;
}

#[contractclient(name = "GuardPreviewClient")]
pub trait GuardPreviewInterface {
    fn preview(env: Env, intent: Intent) -> Result<Checks, Reason>;
}

#[contractclient(name = "RegistryClient")]
pub trait RegistryInterface {
    fn latest(env: Env, route: Symbol) -> Option<Observation>;
}

/// SHA-256 of "Test SDF Network ; September 2015".
pub const TESTNET_ID: [u8; 32] = [
    0xce, 0xe0, 0x30, 0x2d, 0x59, 0x84, 0x4d, 0x32, 0xbd, 0xca, 0x91, 0x5c, 0x82, 0x03, 0xdd, 0x44, 0xb3, 0x3f, 0xbb, 0x7e, 0xdc,
    0x19, 0x05, 0x1e, 0xa3, 0x7a, 0xbe, 0xdf, 0x28, 0xec, 0xd4, 0x72,
];

/// Every contract with a fault switch calls this when it is created, so none can exist on the real network.
pub fn lab_only(env: &Env) {
    assert!(env.ledger().network_id().to_array() == TESTNET_ID, "test network only");
}

/// Keeps a contract's own instance (and code) alive. Called on every write path.
pub fn keep_alive(env: &Env) {
    env.storage().instance().extend_ttl(TTL_MIN, TTL_TARGET);
}
