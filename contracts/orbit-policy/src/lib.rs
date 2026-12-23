#![no_std]
//! Holds the rules for each route. Revisions are append-only: a published rule
//! can be replaced by a newer revision but never edited.
use orbit_types::{keep_alive, Policy, Reason, BPS, TTL_MIN, TTL_TARGET};
use soroban_sdk::{contract, contractevent, contractimpl, contracttype, Address, Env, Symbol};

#[contracttype]
#[derive(Clone)]
enum Key {
    Admin,
    Guard,
    Revision(Symbol),
    Policy(Symbol, u32),
    Paused(Symbol),
    Window(Symbol),
}

#[contracttype]
struct Window {
    start_ledger: u32,
    spent: i128,
}

#[contractevent]
pub struct PolicyPublished {
    #[topic]
    pub route: Symbol,
    pub revision: u32,
}

#[contractevent]
pub struct PauseChanged {
    #[topic]
    pub route: Symbol,
    pub paused: bool,
}

#[contract]
pub struct OrbitPolicy;

#[contractimpl]
impl OrbitPolicy {
    pub fn __constructor(env: Env, admin: Address) {
        env.storage().instance().set(&Key::Admin, &admin);
    }

    /// Names the only contract allowed to spend budgets. Can be set once.
    pub fn set_guard(env: Env, guard: Address) -> Result<(), Reason> {
        Self::require_admin(&env);
        if env.storage().instance().has(&Key::Guard) {
            return Err(Reason::AlreadySet);
        }
        env.storage().instance().set(&Key::Guard, &guard);
        keep_alive(&env);
        Ok(())
    }

    pub fn publish_policy(env: Env, route: Symbol, policy: Policy) -> Result<u32, Reason> {
        Self::require_admin(&env);
        let valid = policy.token_in != policy.token_out
            && !policy.venues.is_empty()
            && policy.venues.len() <= 8
            && (2..=5).contains(&policy.feeds.len())
            && policy.feeds.iter().enumerate().all(|(i, f)| policy.feeds.first_index_of(f) == Some(i as u32))
            && policy.max_amount_in > 0
            && policy.window_budget >= policy.max_amount_in
            && policy.window_ledgers > 0
            && (policy.max_loss_bps as i128) < BPS
            && (policy.max_feed_gap_bps as i128) < BPS
            && policy.max_feed_age_secs > 0;
        if !valid {
            return Err(Reason::InvalidPolicy);
        }
        let store = env.storage().persistent();
        let revision = store.get::<_, u32>(&Key::Revision(route.clone())).unwrap_or(0) + 1;
        Self::save(&env, &Key::Policy(route.clone(), revision), &policy);
        Self::save(&env, &Key::Revision(route.clone()), &revision);
        PolicyPublished { route, revision }.publish(&env);
        keep_alive(&env);
        Ok(revision)
    }

    /// Stops new trades on a route. It cannot touch anyone's funds.
    pub fn pause_new_exposure(env: Env, route: Symbol) {
        Self::set_paused(env, route, true);
    }

    pub fn resume_after_review(env: Env, route: Symbol) {
        Self::set_paused(env, route, false);
    }

    pub fn active_policy(env: Env, route: Symbol) -> Result<(u32, Policy), Reason> {
        let store = env.storage().persistent();
        let revision: u32 = store.get(&Key::Revision(route.clone())).ok_or(Reason::UnknownRoute)?;
        let policy = store.get(&Key::Policy(route, revision)).ok_or(Reason::UnknownRoute)?;
        Ok((revision, policy))
    }

    pub fn is_paused(env: Env, route: Symbol) -> bool {
        env.storage().persistent().get(&Key::Paused(route)).unwrap_or(false)
    }

    pub fn budget_left(env: Env, route: Symbol) -> Result<i128, Reason> {
        let (_, policy) = Self::active_policy(env.clone(), route.clone())?;
        Ok((policy.window_budget - Self::window(&env, &route, &policy).spent).max(0))
    }

    /// Only the guard may call this. A rolled-back trade rolls this back too.
    pub fn consume_budget(env: Env, route: Symbol, amount: i128) -> Result<(), Reason> {
        let guard: Address = env.storage().instance().get(&Key::Guard).ok_or(Reason::NotAuthorized)?;
        guard.require_auth();
        if amount <= 0 {
            return Err(Reason::BadAmount);
        }
        let (_, policy) = Self::active_policy(env.clone(), route.clone())?;
        let mut window = Self::window(&env, &route, &policy);
        window.spent = window.spent.checked_add(amount).ok_or(Reason::Overflow)?;
        if window.spent > policy.window_budget {
            return Err(Reason::BudgetExhausted);
        }
        Self::save(&env, &Key::Window(route.clone()), &window);
        let store = env.storage().persistent();
        let revision: u32 = store.get(&Key::Revision(route.clone())).ok_or(Reason::UnknownRoute)?;
        store.extend_ttl(&Key::Revision(route.clone()), TTL_MIN, TTL_TARGET);
        store.extend_ttl(&Key::Policy(route, revision), TTL_MIN, TTL_TARGET);
        keep_alive(&env);
        Ok(())
    }

    fn window(env: &Env, route: &Symbol, policy: &Policy) -> Window {
        let now = env.ledger().sequence();
        env.storage()
            .persistent()
            .get::<_, Window>(&Key::Window(route.clone()))
            .filter(|w| now - w.start_ledger < policy.window_ledgers)
            .unwrap_or(Window { start_ledger: now, spent: 0 })
    }

    fn set_paused(env: Env, route: Symbol, paused: bool) {
        Self::require_admin(&env);
        Self::save(&env, &Key::Paused(route.clone()), &paused);
        PauseChanged { route, paused }.publish(&env);
        keep_alive(&env);
    }

    fn save<V: soroban_sdk::IntoVal<Env, soroban_sdk::Val>>(env: &Env, key: &Key, value: &V) {
        env.storage().persistent().set(key, value);
        env.storage().persistent().extend_ttl(key, TTL_MIN, TTL_TARGET);
    }

    fn require_admin(env: &Env) {
        let admin: Address = env.storage().instance().get(&Key::Admin).unwrap();
        admin.require_auth();
    }
}
