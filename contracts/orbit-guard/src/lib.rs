#![no_std]
//! Runs one exact-input trade under the route's policy, or refuses it.
//!
//! There are two ways to say no, and the difference matters:
//! * `check_and_record` stores a refusal on-chain and moves no tokens.
//! * `execute_exact_in` returns an error, which undoes the whole call,
//!   including a trade that had already happened inside it.
use orbit_types::{
    keep_alive, math, Checks, Decision, FeedClient, Intent, PolicyClient, Reason, Receipt, VenueClient, TTL_MIN,
    TTL_TARGET,
};
use soroban_sdk::{
    contract, contractevent, contractimpl, contracttype, token::TokenClient, Address, Env, Executable, Symbol, Vec,
};

#[contracttype]
#[derive(Clone)]
enum Key {
    Policy,
    Nonce(Address),
    Receipt(Address, u64),
}

#[contractevent]
pub struct DecisionRecorded {
    #[topic]
    pub owner: Address,
    #[topic]
    pub route: Symbol,
    pub amount_in: i128,
    pub venue: Address,
    /// Zero means accepted. Otherwise the numeric value of a `Reason`.
    pub code: u32,
}

#[contractevent]
pub struct Executed {
    #[topic]
    pub owner: Address,
    #[topic]
    pub route: Symbol,
    pub nonce: u64,
    pub receipt: Receipt,
}

#[contract]
pub struct OrbitGuard;

#[contractimpl]
impl OrbitGuard {
    pub fn __constructor(env: Env, policy: Address) {
        env.storage().instance().set(&Key::Policy, &policy);
    }

    /// The nonce the owner's next intent must carry.
    pub fn next_nonce(env: Env, owner: Address) -> u64 {
        env.storage().persistent().get(&Key::Nonce(owner)).unwrap_or(0)
    }

    pub fn receipt(env: Env, owner: Address, nonce: u64) -> Option<Receipt> {
        env.storage().persistent().get(&Key::Receipt(owner, nonce))
    }

    /// Read-only. Passing here gives no right to trade later.
    pub fn preview(env: Env, intent: Intent) -> Result<Checks, Reason> {
        Self::check(&env, &intent)
    }

    /// Writes the decision on-chain and moves nothing, whatever the answer.
    pub fn check_and_record(env: Env, intent: Intent) -> Decision {
        intent.owner.require_auth();
        let decision = match Self::check(&env, &intent) {
            Ok(_) => Decision::Accepted,
            Err(reason) => Decision::Refused(reason as u32),
        };
        let code = if let Decision::Refused(code) = decision { code } else { 0 };
        DecisionRecorded {
            owner: intent.owner,
            route: intent.route,
            amount_in: intent.amount_in,
            venue: intent.venue,
            code,
        }
        .publish(&env);
        keep_alive(&env);
        decision
    }

    pub fn execute_exact_in(env: Env, intent: Intent) -> Result<Receipt, Reason> {
        intent.owner.require_auth();
        let checks = Self::check(&env, &intent)?;
        let store = env.storage().persistent();

        let nonce_key = Key::Nonce(intent.owner.clone());
        store.set(&nonce_key, &(intent.nonce + 1));
        store.extend_ttl(&nonce_key, TTL_MIN, TTL_TARGET);
        Self::policy(&env).consume_budget(&intent.route, &intent.amount_in);

        // Trust balances, never the exchange's own report of what it paid.
        let (paid, received) = (TokenClient::new(&env, &intent.token_in), TokenClient::new(&env, &intent.token_out));
        let (in_before, out_before) = (paid.balance(&intent.owner), received.balance(&intent.recipient));
        VenueClient::new(&env, &intent.venue).swap(
            &intent.owner,
            &intent.token_in,
            &intent.amount_in,
            &checks.floor_out,
            &intent.recipient,
        );
        let debit = in_before - paid.balance(&intent.owner);
        let credit = received.balance(&intent.recipient) - out_before;
        if debit != intent.amount_in {
            return Err(Reason::WrongDebit);
        }
        if credit < checks.floor_out {
            return Err(Reason::ShortDelivery);
        }

        let receipt = Receipt {
            route: intent.route.clone(),
            revision: intent.revision,
            venue: intent.venue,
            debit,
            credit,
            floor_out: checks.floor_out,
            ledger: env.ledger().sequence(),
        };
        let receipt_key = Key::Receipt(intent.owner.clone(), intent.nonce);
        store.set(&receipt_key, &receipt);
        store.extend_ttl(&receipt_key, TTL_MIN, TTL_TARGET);
        Executed { owner: intent.owner, route: intent.route, nonce: intent.nonce, receipt: receipt.clone() }
            .publish(&env);
        keep_alive(&env);
        Ok(receipt)
    }

    fn check(env: &Env, i: &Intent) -> Result<Checks, Reason> {
        if env.ledger().sequence() > i.expires_ledger {
            return Err(Reason::Expired);
        }
        if i.nonce != Self::next_nonce(env.clone(), i.owner.clone()) {
            return Err(Reason::BadNonce);
        }
        let rules = Self::policy(env);
        let (revision, p) = match rules.try_active_policy(&i.route) {
            Ok(Ok(found)) => found,
            _ => return Err(Reason::UnknownRoute),
        };
        if i.revision != revision {
            return Err(Reason::WrongRevision);
        }
        if rules.is_paused(&i.route) {
            return Err(Reason::Paused);
        }
        if i.token_in != p.token_in || i.token_out != p.token_out {
            return Err(Reason::WrongAsset);
        }
        if i.amount_in <= 0 || i.min_out < 0 {
            return Err(Reason::BadAmount);
        }
        if i.amount_in > p.max_amount_in {
            return Err(Reason::TooLarge);
        }
        if i.amount_in > rules.budget_left(&i.route) {
            return Err(Reason::BudgetExhausted);
        }
        let venue = p.venues.iter().find(|v| v.address == i.venue).ok_or(Reason::VenueNotApproved)?;
        if i.venue.executable() != Some(Executable::Wasm(venue.code)) {
            return Err(Reason::VenueCodeChanged);
        }
        let mut prices = Vec::new(env);
        for feed in p.feeds.iter() {
            // A feed that fails to answer simply does not count towards the quorum.
            if let Ok(Ok(price)) = FeedClient::new(env, &feed).try_latest() {
                prices.push_back(price);
            }
        }
        let price = math::agree_on_price(&prices, env.ledger().timestamp(), p.max_feed_age_secs, p.max_feed_gap_bps)?;
        let (reference_out, floor_out) = math::reference_and_floor(i.amount_in, price, p.max_loss_bps, i.min_out)?;
        let quoted_out = match VenueClient::new(env, &i.venue).try_quote(&i.token_in, &i.amount_in) {
            Ok(Ok(quote)) => quote,
            _ => return Err(Reason::BelowFloor),
        };
        if quoted_out < floor_out {
            return Err(Reason::BelowFloor);
        }
        Ok(Checks { reference_out, floor_out, quoted_out })
    }

    fn policy(env: &Env) -> PolicyClient<'_> {
        let address: Address = env.storage().instance().get(&Key::Policy).unwrap();
        PolicyClient::new(env, &address)
    }
}
