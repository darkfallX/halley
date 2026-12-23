#![no_std]
//! The dollar's last known lap on each route, for other contracts to read.
//! A lap only counts once `threshold` different reporters sign the same statement.
use orbit_types::{keep_alive, Observation, Reason, TTL_MIN, TTL_TARGET};
use soroban_sdk::{contract, contractevent, contractimpl, contracttype, xdr::ToXdr, Address, BytesN, Env, Symbol, Vec};

#[contracttype]
#[derive(Clone)]
enum Key {
    Reporters,
    Threshold,
    MaxLife,
    Latest(Symbol),
    /// Keyed by the statement's hash: the statement itself is too long for a ledger key.
    Votes(BytesN<32>),
}

#[contractevent]
pub struct LapPublished {
    #[topic]
    pub route: Symbol,
    pub observation: Observation,
}

#[contract]
pub struct OrbitRegistry;

#[contractimpl]
impl OrbitRegistry {
    /// `max_life` caps how many ledgers a report may stay valid after it was measured.
    pub fn __constructor(env: Env, reporters: Vec<Address>, threshold: u32, max_life: u32) -> Result<(), Reason> {
        let distinct = reporters.iter().enumerate().all(|(i, r)| reporters.first_index_of(r) == Some(i as u32));
        if !distinct || threshold == 0 || threshold > reporters.len() || max_life == 0 {
            return Err(Reason::InvalidPolicy);
        }
        let s = env.storage().instance();
        s.set(&Key::Reporters, &reporters);
        s.set(&Key::Threshold, &threshold);
        s.set(&Key::MaxLife, &max_life);
        Ok(())
    }

    /// Returns true when this signature was the one that published the lap.
    pub fn report(env: Env, reporter: Address, observation: Observation) -> Result<bool, Reason> {
        reporter.require_auth();
        let s = env.storage().instance();
        let reporters: Vec<Address> = s.get(&Key::Reporters).unwrap();
        if !reporters.contains(&reporter) {
            return Err(Reason::NotAuthorized);
        }
        let now = env.ledger().sequence();
        let max_life: u32 = s.get(&Key::MaxLife).unwrap();
        let o = &observation;
        if o.measured_ledger > now
            || o.expires_ledger < now
            || o.expires_ledger > o.measured_ledger.saturating_add(max_life)
            || o.max_amount <= 0
        {
            return Err(Reason::InvalidObservation);
        }
        if let Some(current) = Self::latest(env.clone(), o.route.clone()) {
            if o.measured_ledger <= current.measured_ledger {
                return Err(Reason::StaleObservation);
            }
        }
        // Votes may vanish when the report expires, so temporary storage is safe here.
        let key = Key::Votes(env.crypto().sha256(&observation.clone().to_xdr(&env)).to_bytes());
        let mut votes: Vec<Address> = env.storage().temporary().get(&key).unwrap_or(Vec::new(&env));
        if votes.contains(&reporter) {
            return Err(Reason::AlreadySet);
        }
        votes.push_back(reporter);
        keep_alive(&env);
        if votes.len() < s.get::<_, u32>(&Key::Threshold).unwrap() {
            env.storage().temporary().set(&key, &votes);
            env.storage().temporary().extend_ttl(&key, 0, o.expires_ledger - now);
            return Ok(false);
        }
        let latest = Key::Latest(o.route.clone());
        env.storage().persistent().set(&latest, &observation);
        env.storage().persistent().extend_ttl(&latest, TTL_MIN, TTL_TARGET);
        LapPublished { route: observation.route.clone(), observation }.publish(&env);
        Ok(true)
    }

    pub fn latest(env: Env, route: Symbol) -> Option<Observation> {
        env.storage().persistent().get(&Key::Latest(route))
    }
}
