#![no_std]
//! Lets the guard trade with one Soroswap pool. It holds no money and has no owner.
//! The guard pins this contract's code, and this contract pins the pool's code, so a
//! change on either side stops the trade.
use orbit_types::{keep_alive, math, Reason};
use soroban_sdk::{
    contract, contractclient, contractimpl, contracttype, token::TokenClient, Address, BytesN, Env, Executable,
};

#[contractclient(name = "PairClient")]
pub trait SoroswapPair {
    fn token_0(env: Env) -> Address;
    fn token_1(env: Env) -> Address;
    fn get_reserves(env: Env) -> (i128, i128);
    fn swap(env: Env, amount_0_out: i128, amount_1_out: i128, to: Address);
}

#[contracttype]
enum Key {
    Pair,
    Code,
    Token0,
    Token1,
}

#[contract]
pub struct SoroswapVenue;

#[contractimpl]
impl SoroswapVenue {
    pub fn __constructor(env: Env, pair: Address, code: BytesN<32>) {
        let client = PairClient::new(&env, &pair);
        let s = env.storage().instance();
        s.set(&Key::Token0, &client.token_0());
        s.set(&Key::Token1, &client.token_1());
        s.set(&Key::Pair, &pair);
        s.set(&Key::Code, &code);
        assert!(pair.executable() == Some(Executable::Wasm(code)), "not the pool that was reviewed");
    }

    pub fn pair(env: Env) -> Address {
        env.storage().instance().get(&Key::Pair).unwrap()
    }

    pub fn quote(env: Env, token_in: Address, amount_in: i128) -> Result<i128, Reason> {
        let (forward, _) = Self::direction(&env, &token_in)?;
        let (r0, r1) = Self::pool(&env)?.get_reserves();
        if forward {
            amount_out(amount_in, r0, r1)
        } else {
            amount_out(amount_in, r1, r0)
        }
    }

    /// The user's own signature moves the coins straight to the pool. They never stop here.
    pub fn swap(
        env: Env,
        user: Address,
        token_in: Address,
        amount_in: i128,
        min_out: i128,
        recipient: Address,
    ) -> Result<i128, Reason> {
        user.require_auth();
        let (forward, token_out) = Self::direction(&env, &token_in)?;
        let out = Self::quote(env.clone(), token_in.clone(), amount_in)?;
        if out < min_out || out == 0 {
            return Err(Reason::BelowFloor);
        }
        let pool = Self::pool(&env)?;
        let paid = TokenClient::new(&env, &token_out);
        let before = paid.balance(&recipient);
        TokenClient::new(&env, &token_in).transfer(&user, &pool.address, &amount_in);
        if forward {
            pool.swap(&0, &out, &recipient)
        } else {
            pool.swap(&out, &0, &recipient)
        }
        keep_alive(&env);
        // Report what arrived, not what was promised.
        let received = paid.balance(&recipient) - before;
        if received < min_out {
            Err(Reason::ShortDelivery)
        } else {
            Ok(received)
        }
    }

    fn pool(env: &Env) -> Result<PairClient<'_>, Reason> {
        let s = env.storage().instance();
        let pair: Address = s.get(&Key::Pair).unwrap();
        if pair.executable() != Some(Executable::Wasm(s.get(&Key::Code).unwrap())) {
            return Err(Reason::VenueCodeChanged);
        }
        Ok(PairClient::new(env, &pair))
    }

    fn direction(env: &Env, token_in: &Address) -> Result<(bool, Address), Reason> {
        let s = env.storage().instance();
        let (t0, t1): (Address, Address) = (s.get(&Key::Token0).unwrap(), s.get(&Key::Token1).unwrap());
        if *token_in == t0 {
            Ok((true, t1))
        } else if *token_in == t1 {
            Ok((false, t0))
        } else {
            Err(Reason::WrongAsset)
        }
    }
}

/// Soroswap rounds its 0.3% fee up before trading, so its answer can be one unit below the usual formula.
fn amount_out(amount_in: i128, reserve_in: i128, reserve_out: i128) -> Result<i128, Reason> {
    if amount_in <= 0 || reserve_in <= 0 || reserve_out <= 0 {
        return Err(Reason::BadAmount);
    }
    let after_fee = amount_in - math::mul_div_ceil(amount_in, 3, 1000)?;
    math::mul_div_floor(after_fee, reserve_out, reserve_in.checked_add(after_fee).ok_or(Reason::Overflow)?)
}
