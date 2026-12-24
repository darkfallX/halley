#![no_std]
//! TEST NETWORK ONLY. Takes payment for one item. Paying twice for the same order
//! gives back the first receipt and takes nothing, so a retry is always safe.
use orbit_types::{keep_alive, lab_only, TTL_MIN, TTL_TARGET};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token::TokenClient, Address, BytesN, Env,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum ShopError {
    SomeoneElsesOrder = 301,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Sale {
    pub buyer: Address,
    pub price: i128,
    pub ledger: u32,
}

#[contracttype]
enum Key {
    Seller,
    Token,
    Price,
    Sale(BytesN<32>),
}

#[contractevent]
pub struct Sold {
    #[topic]
    pub order: BytesN<32>,
    pub sale: Sale,
}

#[contract]
pub struct LabShop;

#[contractimpl]
impl LabShop {
    pub fn __constructor(env: Env, seller: Address, token: Address, price: i128) {
        lab_only(&env);
        assert!(price > 0, "the price must be above zero");
        let s = env.storage().instance();
        s.set(&Key::Seller, &seller);
        s.set(&Key::Token, &token);
        s.set(&Key::Price, &price);
    }

    pub fn pay(env: Env, buyer: Address, order: BytesN<32>) -> Result<Sale, ShopError> {
        buyer.require_auth();
        if let Some(sale) = Self::sale(env.clone(), order.clone()) {
            return if sale.buyer == buyer { Ok(sale) } else { Err(ShopError::SomeoneElsesOrder) };
        }
        let s = env.storage().instance();
        let (seller, token): (Address, Address) = (s.get(&Key::Seller).unwrap(), s.get(&Key::Token).unwrap());
        let sale = Sale { buyer: buyer.clone(), price: s.get(&Key::Price).unwrap(), ledger: env.ledger().sequence() };
        let key = Key::Sale(order.clone());
        env.storage().persistent().set(&key, &sale);
        env.storage().persistent().extend_ttl(&key, TTL_MIN, TTL_TARGET);
        TokenClient::new(&env, &token).transfer(&buyer, &seller, &sale.price);
        Sold { order, sale: sale.clone() }.publish(&env);
        keep_alive(&env);
        Ok(sale)
    }

    pub fn sale(env: Env, order: BytesN<32>) -> Option<Sale> {
        env.storage().persistent().get(&Key::Sale(order))
    }
}
