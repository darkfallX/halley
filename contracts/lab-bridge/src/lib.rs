#![no_std]
//! TEST NETWORK ONLY. Stands in for a bridge between two networks. Both ends are
//! in this one contract. Sending really burns the tokens. Arriving pays from a
//! float, because only the issuer could make new ones. In between, somebody has
//! to approve the message, and the lab can simply not do that.
use orbit_types::{keep_alive, lab_only, TTL_MIN, TTL_TARGET};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token::TokenClient, Address, Env,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum BridgeError {
    BadAmount = 201,
    NoSuchMessage = 202,
    NotApprovedYet = 203,
    AlreadyDelivered = 204,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Message {
    pub recipient: Address,
    pub amount: i128,
    pub approved: bool,
    pub delivered: bool,
}

#[contracttype]
enum Key {
    Admin,
    Token,
    Next,
    Message(u64),
}

#[contractevent]
pub struct Burned {
    #[topic]
    pub id: u64,
    pub from: Address,
    pub amount: i128,
}

#[contractevent]
pub struct Delivered {
    #[topic]
    pub id: u64,
    pub to: Address,
    pub amount: i128,
}

#[contract]
pub struct LabBridge;

#[contractimpl]
impl LabBridge {
    pub fn __constructor(env: Env, admin: Address, token: Address) {
        lab_only(&env);
        let s = env.storage().instance();
        s.set(&Key::Admin, &admin);
        s.set(&Key::Token, &token);
        s.set(&Key::Next, &1u64);
    }

    /// Burns the tokens and returns the number of the message that is now on its way.
    pub fn send(env: Env, from: Address, recipient: Address, amount: i128) -> Result<u64, BridgeError> {
        from.require_auth();
        if amount <= 0 {
            return Err(BridgeError::BadAmount);
        }
        Self::token(&env).burn(&from, &amount);
        let id: u64 = env.storage().instance().get(&Key::Next).unwrap();
        env.storage().instance().set(&Key::Next, &(id + 1));
        Self::save(&env, id, &Message { recipient, amount, approved: false, delivered: false });
        Burned { id, from, amount }.publish(&env);
        Ok(id)
    }

    /// Only the approver can do this. Not calling it is the fault.
    pub fn approve(env: Env, id: u64) -> Result<(), BridgeError> {
        let admin: Address = env.storage().instance().get(&Key::Admin).unwrap();
        admin.require_auth();
        let message = Self::message(env.clone(), id).ok_or(BridgeError::NoSuchMessage)?;
        Self::save(&env, id, &Message { approved: true, ..message });
        Ok(())
    }

    /// Anyone may finish a delivery. It can only ever happen once.
    pub fn deliver(env: Env, id: u64) -> Result<(), BridgeError> {
        let message = Self::message(env.clone(), id).ok_or(BridgeError::NoSuchMessage)?;
        if message.delivered {
            return Err(BridgeError::AlreadyDelivered);
        }
        if !message.approved {
            return Err(BridgeError::NotApprovedYet);
        }
        Self::save(&env, id, &Message { delivered: true, ..message.clone() });
        Self::token(&env).transfer(&env.current_contract_address(), &message.recipient, &message.amount);
        Delivered { id, to: message.recipient, amount: message.amount }.publish(&env);
        Ok(())
    }

    pub fn message(env: Env, id: u64) -> Option<Message> {
        env.storage().persistent().get(&Key::Message(id))
    }

    /// How many messages were ever sent.
    pub fn sent(env: Env) -> u64 {
        env.storage().instance().get::<_, u64>(&Key::Next).unwrap() - 1
    }

    fn save(env: &Env, id: u64, message: &Message) {
        let key = Key::Message(id);
        env.storage().persistent().set(&key, message);
        env.storage().persistent().extend_ttl(&key, TTL_MIN, TTL_TARGET);
        keep_alive(env);
    }

    fn token(env: &Env) -> TokenClient<'_> {
        TokenClient::new(env, &env.storage().instance().get(&Key::Token).unwrap())
    }
}
