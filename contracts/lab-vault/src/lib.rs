#![no_std]
//! TEST NETWORK ONLY. Stands in for a savings pool. It pays no interest, and the
//! lab can close withdrawals, which is what happens when a lender is fully borrowed.
use orbit_types::{keep_alive, lab_only, TTL_MIN, TTL_TARGET};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token::TokenClient, Address, Env,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum VaultError {
    BadAmount = 101,
    WithdrawalsClosed = 102,
    MoreThanClaimed = 103,
}

#[contracttype]
enum Key {
    Admin,
    Token,
    Open,
    Claim(Address),
}

/// Written on every change, so that a claim can be followed from outside.
#[contractevent]
pub struct ClaimChanged {
    #[topic]
    pub owner: Address,
    pub claim: i128,
}

#[contract]
pub struct LabVault;

#[contractimpl]
impl LabVault {
    pub fn __constructor(env: Env, admin: Address, token: Address) {
        lab_only(&env);
        let s = env.storage().instance();
        s.set(&Key::Admin, &admin);
        s.set(&Key::Token, &token);
        s.set(&Key::Open, &true);
    }

    pub fn supply(env: Env, owner: Address, amount: i128) -> Result<i128, VaultError> {
        owner.require_auth();
        if amount <= 0 {
            return Err(VaultError::BadAmount);
        }
        Self::token(&env).transfer(&owner, &env.current_contract_address(), &amount);
        Ok(Self::set_claim(&env, owner.clone(), Self::claim(env.clone(), owner) + amount))
    }

    /// What the vault owes this owner. Closing withdrawals does not change it.
    pub fn claim(env: Env, owner: Address) -> i128 {
        env.storage().persistent().get(&Key::Claim(owner)).unwrap_or(0)
    }

    /// Returns what is still owed afterwards.
    pub fn redeem(env: Env, owner: Address, amount: i128) -> Result<i128, VaultError> {
        owner.require_auth();
        if amount <= 0 {
            return Err(VaultError::BadAmount);
        }
        if !env.storage().instance().get::<_, bool>(&Key::Open).unwrap() {
            return Err(VaultError::WithdrawalsClosed);
        }
        let claim = Self::claim(env.clone(), owner.clone());
        if amount > claim {
            return Err(VaultError::MoreThanClaimed);
        }
        let left = Self::set_claim(&env, owner.clone(), claim - amount);
        Self::token(&env).transfer(&env.current_contract_address(), &owner, &amount);
        Ok(left)
    }

    /// Fault switch.
    pub fn set_open(env: Env, open: bool) {
        let admin: Address = env.storage().instance().get(&Key::Admin).unwrap();
        admin.require_auth();
        env.storage().instance().set(&Key::Open, &open);
        keep_alive(&env);
    }

    fn set_claim(env: &Env, owner: Address, claim: i128) -> i128 {
        let key = Key::Claim(owner.clone());
        env.storage().persistent().set(&key, &claim);
        env.storage().persistent().extend_ttl(&key, TTL_MIN, TTL_TARGET);
        ClaimChanged { owner, claim }.publish(env);
        keep_alive(env);
        claim
    }

    fn token(env: &Env) -> TokenClient<'_> {
        TokenClient::new(env, &env.storage().instance().get(&Key::Token).unwrap())
    }
}
