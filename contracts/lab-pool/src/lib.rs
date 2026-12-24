#![no_std]
//! TEST NETWORK ONLY. A constant-product exchange with a 0.30% fee and two
//! deliberate faults: it can quote a fair amount and then deliver less, and
//! most of its liquidity can leave at once.
use orbit_types::{keep_alive, lab_only, math, Reason, BPS};
use soroban_sdk::{contract, contractevent, contractimpl, contracttype, token::TokenClient, Address, Env};

#[contracttype]
enum Key {
    Admin,
    TokenA,
    TokenB,
    ReserveA,
    ReserveB,
    ShortBps,
}

#[contractevent]
pub struct Swapped {
    #[topic]
    pub user: Address,
    pub token_in: Address,
    pub amount_in: i128,
    pub delivered: i128,
}

#[contract]
pub struct LabPool;

#[contractimpl]
impl LabPool {
    pub fn __constructor(env: Env, admin: Address, token_a: Address, token_b: Address) {
        lab_only(&env);
        let s = env.storage().instance();
        s.set(&Key::Admin, &admin);
        s.set(&Key::TokenA, &token_a);
        s.set(&Key::TokenB, &token_b);
        s.set(&Key::ReserveA, &0i128);
        s.set(&Key::ReserveB, &0i128);
        s.set(&Key::ShortBps, &0u32);
    }

    /// Adds liquidity from the lab's own account.
    pub fn deposit(env: Env, amount_a: i128, amount_b: i128) -> Result<(), Reason> {
        let admin = Self::admin(&env);
        if amount_a < 0 || amount_b < 0 {
            return Err(Reason::BadAmount);
        }
        for (token, reserve, amount) in [(Key::TokenA, Key::ReserveA, amount_a), (Key::TokenB, Key::ReserveB, amount_b)]
        {
            let s = env.storage().instance();
            let held: i128 = s.get(&reserve).unwrap();
            s.set(&reserve, &held.checked_add(amount).ok_or(Reason::Overflow)?);
            let token: Address = s.get(&token).unwrap();
            TokenClient::new(&env, &token).transfer(&admin, &env.current_contract_address(), &amount);
        }
        keep_alive(&env);
        Ok(())
    }

    /// Fault switch: deliver this many basis points less than quoted. Zero turns it off.
    pub fn set_short_delivery(env: Env, bps: u32) -> Result<(), Reason> {
        Self::admin(&env);
        if bps as i128 > BPS {
            return Err(Reason::BadAmount);
        }
        env.storage().instance().set(&Key::ShortBps, &bps);
        keep_alive(&env);
        Ok(())
    }

    /// Fault switch: this share of both tokens leaves the pool. The price stays the same, but the pool gets shallow.
    pub fn drain(env: Env, bps: u32) -> Result<(), Reason> {
        let admin = Self::admin(&env);
        if bps as i128 >= BPS {
            return Err(Reason::BadAmount);
        }
        let s = env.storage().instance();
        for (token, reserve) in [(Key::TokenA, Key::ReserveA), (Key::TokenB, Key::ReserveB)] {
            let held: i128 = s.get(&reserve).unwrap();
            let gone = math::mul_div_floor(held, bps as i128, BPS)?;
            s.set(&reserve, &(held - gone));
            let token: Address = s.get(&token).unwrap();
            TokenClient::new(&env, &token).transfer(&env.current_contract_address(), &admin, &gone);
        }
        keep_alive(&env);
        Ok(())
    }

    pub fn reserves(env: Env) -> (i128, i128) {
        let s = env.storage().instance();
        (s.get(&Key::ReserveA).unwrap(), s.get(&Key::ReserveB).unwrap())
    }

    pub fn quote(env: Env, token_in: Address, amount_in: i128) -> Result<i128, Reason> {
        let (a_to_b, _) = Self::direction(&env, &token_in)?;
        let (a, b) = Self::reserves(env);
        if a_to_b {
            math::constant_product_out(amount_in, a, b)
        } else {
            math::constant_product_out(amount_in, b, a)
        }
    }

    /// Returns the quoted output. With the fault on, less than that is really sent,
    /// which is exactly why the guard measures balances instead of trusting this value.
    pub fn swap(
        env: Env,
        user: Address,
        token_in: Address,
        amount_in: i128,
        min_out: i128,
        recipient: Address,
    ) -> Result<i128, Reason> {
        user.require_auth();
        let (a_to_b, token_out) = Self::direction(&env, &token_in)?;
        let out = Self::quote(env.clone(), token_in.clone(), amount_in)?;
        if out < min_out || out == 0 {
            return Err(Reason::BelowFloor);
        }
        let s = env.storage().instance();
        let short: u32 = s.get(&Key::ShortBps).unwrap();
        let delivered = math::mul_div_floor(out, BPS - short as i128, BPS)?;
        let (a, b) = Self::reserves(env.clone());
        let (a, b) = if a_to_b { (a + amount_in, b - delivered) } else { (a - delivered, b + amount_in) };
        s.set(&Key::ReserveA, &a);
        s.set(&Key::ReserveB, &b);
        TokenClient::new(&env, &token_in).transfer(&user, &env.current_contract_address(), &amount_in);
        TokenClient::new(&env, &token_out).transfer(&env.current_contract_address(), &recipient, &delivered);
        Swapped { user, token_in, amount_in, delivered }.publish(&env);
        keep_alive(&env);
        Ok(out)
    }

    fn admin(env: &Env) -> Address {
        let admin: Address = env.storage().instance().get(&Key::Admin).unwrap();
        admin.require_auth();
        admin
    }

    /// Whether the trade goes A to B, and the token it pays out.
    fn direction(env: &Env, token_in: &Address) -> Result<(bool, Address), Reason> {
        let s = env.storage().instance();
        let (a, b): (Address, Address) = (s.get(&Key::TokenA).unwrap(), s.get(&Key::TokenB).unwrap());
        if *token_in == a {
            Ok((true, b))
        } else if *token_in == b {
            Ok((false, a))
        } else {
            Err(Reason::WrongAsset)
        }
    }
}
