#![no_std]
//! TEST NETWORK ONLY. A price feed whose value and age the lab can set.
use orbit_types::{keep_alive, lab_only, Price};
use soroban_sdk::{contract, contractimpl, contracttype, Address, Env};

#[contracttype]
enum Key {
    Admin,
    Price,
}

#[contract]
pub struct LabFeed;

#[contractimpl]
impl LabFeed {
    pub fn __constructor(env: Env, admin: Address, price: i128) {
        lab_only(&env);
        env.storage().instance().set(&Key::Admin, &admin);
        env.storage().instance().set(&Key::Price, &Price { price, timestamp: env.ledger().timestamp() });
    }

    /// `age_secs` backdates the price, which is how the lab creates a stale feed.
    pub fn set(env: Env, price: i128, age_secs: u64) {
        let admin: Address = env.storage().instance().get(&Key::Admin).unwrap();
        admin.require_auth();
        let timestamp = env.ledger().timestamp().saturating_sub(age_secs);
        env.storage().instance().set(&Key::Price, &Price { price, timestamp });
        keep_alive(&env);
    }

    pub fn latest(env: Env) -> Price {
        env.storage().instance().get(&Key::Price).unwrap()
    }
}
