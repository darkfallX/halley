#![no_std]
//! Lets the guard trade with one Aquarius pool of two coins. It holds no money and has no owner.
//! The guard pins this contract's code, and this contract pins the pool's code, so a
//! change on either side stops the trade.
use orbit_types::{keep_alive, Reason};
use soroban_sdk::{
    contract, contractclient, contractimpl, contracttype, token::TokenClient, Address, BytesN, Env, Executable, Vec,
};

#[contractclient(name = "PoolClient")]
pub trait AquariusPool {
    fn get_tokens(env: Env) -> Vec<Address>;
    fn estimate_swap(env: Env, in_idx: u32, out_idx: u32, in_amount: u128) -> u128;
    fn swap(env: Env, user: Address, in_idx: u32, out_idx: u32, in_amount: u128, out_min: u128) -> u128;
}

#[contracttype]
enum Key {
    Pool,
    Code,
    Token0,
    Token1,
}

#[contract]
pub struct AquariusVenue;

#[contractimpl]
impl AquariusVenue {
    pub fn __constructor(env: Env, pool: Address, code: BytesN<32>) {
        assert!(pool.executable() == Some(Executable::Wasm(code.clone())), "not the pool that was reviewed");
        let tokens = PoolClient::new(&env, &pool).get_tokens();
        assert!(tokens.len() == 2, "not a pool of two coins");
        let s = env.storage().instance();
        s.set(&Key::Token0, &tokens.get_unchecked(0));
        s.set(&Key::Token1, &tokens.get_unchecked(1));
        s.set(&Key::Pool, &pool);
        s.set(&Key::Code, &code);
    }

    pub fn pool(env: Env) -> Address {
        env.storage().instance().get(&Key::Pool).unwrap()
    }

    /// The pool's own answer. Aquarius has pools of several kinds, and each knows its own formula.
    pub fn quote(env: Env, token_in: Address, amount_in: i128) -> Result<i128, Reason> {
        let (from, to, _) = Self::direction(&env, &token_in)?;
        let amount = positive(amount_in)?;
        match Self::reviewed(&env)?.try_estimate_swap(&from, &to, &amount) {
            Ok(Ok(out)) => i128::try_from(out).map_err(|_| Reason::Overflow),
            _ => Err(Reason::BadAmount),
        }
    }

    /// The pool takes the coins from the user and pays the user, under the user's own signature. They never stop here.
    pub fn swap(
        env: Env,
        user: Address,
        token_in: Address,
        amount_in: i128,
        min_out: i128,
        recipient: Address,
    ) -> Result<i128, Reason> {
        user.require_auth();
        let (from, to, token_out) = Self::direction(&env, &token_in)?;
        let out = Self::quote(env.clone(), token_in, amount_in)?;
        if out < min_out || out == 0 {
            return Err(Reason::BelowFloor);
        }
        let paid = TokenClient::new(&env, &token_out);
        let before = paid.balance(&user);
        // Below zero is no limit at all. The guard never sends one.
        Self::reviewed(&env)?.swap(&user, &from, &to, &positive(amount_in)?, &(min_out.max(0) as u128));
        keep_alive(&env);
        // Report what arrived, not what was promised.
        let received = paid.balance(&user) - before;
        if received < min_out {
            return Err(Reason::ShortDelivery);
        }
        if recipient != user {
            paid.transfer(&user, &recipient, &received);
        }
        Ok(received)
    }

    fn reviewed(env: &Env) -> Result<PoolClient<'_>, Reason> {
        let s = env.storage().instance();
        let pool: Address = s.get(&Key::Pool).unwrap();
        if pool.executable() != Some(Executable::Wasm(s.get(&Key::Code).unwrap())) {
            return Err(Reason::VenueCodeChanged);
        }
        Ok(PoolClient::new(env, &pool))
    }

    fn direction(env: &Env, token_in: &Address) -> Result<(u32, u32, Address), Reason> {
        let s = env.storage().instance();
        let (t0, t1): (Address, Address) = (s.get(&Key::Token0).unwrap(), s.get(&Key::Token1).unwrap());
        if *token_in == t0 {
            Ok((0, 1, t1))
        } else if *token_in == t1 {
            Ok((1, 0, t0))
        } else {
            Err(Reason::WrongAsset)
        }
    }
}

fn positive(amount: i128) -> Result<u128, Reason> {
    match u128::try_from(amount) {
        Ok(some) if some > 0 => Ok(some),
        _ => Err(Reason::BadAmount),
    }
}
