#![no_std]
//! A small treasury that will not open a new trade unless the dollar came home.
//! It shows how someone else's contract can use the registry and the guard.
//! The owner may let one agent trade within limits, and can take that back at any time.
use orbit_types::{keep_alive, Decision, GuardClient, Health, Intent, Reason, RegistryClient};
use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contract, contractevent, contractimpl, contracttype,
    token::TokenClient,
    vec, Address, Env, IntoVal, Symbol,
};

#[contracttype]
enum Key {
    Owner,
    Guard,
    Registry,
    MaxAge,
    Mandate,
}

/// What the owner lets an agent do. The agent can trade, and never withdraw.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Mandate {
    pub agent: Address,
    pub max_amount: i128,
    /// How much the agent may still spend in total. It never refills by itself.
    pub budget_left: i128,
    pub expires_ledger: u32,
}

#[contractevent]
pub struct MandateChanged {
    /// Empty when the agent was dismissed.
    pub mandate: Option<Mandate>,
}

#[contractevent]
pub struct TradeDecision {
    #[topic]
    pub route: Symbol,
    pub amount_in: i128,
    /// Zero means the trade went ahead. Otherwise the numeric value of a `Reason`.
    pub code: u32,
}

#[contract]
pub struct OrbitConsumer;

#[contractimpl]
impl OrbitConsumer {
    pub fn __constructor(env: Env, owner: Address, guard: Address, registry: Address, max_age_ledgers: u32) {
        let s = env.storage().instance();
        s.set(&Key::Owner, &owner);
        s.set(&Key::Guard, &guard);
        s.set(&Key::Registry, &registry);
        s.set(&Key::MaxAge, &max_age_ledgers);
    }

    /// Trades the treasury's own tokens. If the latest lap is missing, old, stuck or
    /// too small, the refusal is recorded and nothing moves. If the guard itself
    /// objects, the whole call fails and is undone.
    pub fn trade(env: Env, intent: Intent) -> Result<Decision, Reason> {
        Self::require_owner(&env);
        Self::go(env, intent)
    }

    /// Replaces any earlier agent.
    pub fn appoint(env: Env, mandate: Mandate) -> Result<(), Reason> {
        Self::require_owner(&env);
        if mandate.max_amount <= 0 || mandate.budget_left <= 0 || mandate.expires_ledger <= env.ledger().sequence() {
            return Err(Reason::InvalidPolicy);
        }
        env.storage().instance().set(&Key::Mandate, &mandate);
        MandateChanged { mandate: Some(mandate) }.publish(&env);
        keep_alive(&env);
        Ok(())
    }

    /// Takes effect at once, even on a trade the agent has already planned.
    pub fn dismiss(env: Env) {
        Self::require_owner(&env);
        env.storage().instance().remove(&Key::Mandate);
        MandateChanged { mandate: None }.publish(&env);
        keep_alive(&env);
    }

    pub fn mandate(env: Env) -> Option<Mandate> {
        env.storage().instance().get(&Key::Mandate)
    }

    /// The same as `trade`, but signed by the agent and held to its limits.
    pub fn trade_as_agent(env: Env, agent: Address, intent: Intent) -> Result<Decision, Reason> {
        agent.require_auth();
        let mandate = Self::mandate(env.clone()).filter(|m| m.agent == agent).ok_or(Reason::NotAuthorized)?;
        if env.ledger().sequence() > mandate.expires_ledger {
            return Err(Reason::Expired);
        }
        if intent.amount_in <= 0 {
            return Err(Reason::BadAmount);
        }
        if intent.amount_in > mandate.max_amount {
            return Err(Reason::TooLarge);
        }
        if intent.amount_in > mandate.budget_left {
            return Err(Reason::BudgetExhausted);
        }
        let amount = intent.amount_in;
        let decision = Self::go(env.clone(), intent)?;
        if decision == Decision::Accepted {
            env.storage()
                .instance()
                .set(&Key::Mandate, &Mandate { budget_left: mandate.budget_left - amount, ..mandate });
        }
        Ok(decision)
    }

    /// The owner can always take funds out. No lap, policy or pause can block this.
    pub fn withdraw(env: Env, token: Address, to: Address, amount: i128) {
        Self::require_owner(&env);
        TokenClient::new(&env, &token).transfer(&env.current_contract_address(), &to, &amount);
        keep_alive(&env);
    }

    fn go(env: Env, intent: Intent) -> Result<Decision, Reason> {
        let me = env.current_contract_address();
        if intent.owner != me || intent.recipient != me {
            return Err(Reason::NotAuthorized);
        }
        keep_alive(&env);
        if let Err(reason) = Self::lap_allows(&env, &intent) {
            TradeDecision { route: intent.route, amount_in: intent.amount_in, code: reason as u32 }.publish(&env);
            return Ok(Decision::Refused(reason as u32));
        }
        // The guard is called directly, but the exchange and token are deeper calls,
        // so the treasury authorizes exactly this swap and exactly this transfer.
        let guard = GuardClient::new(&env, &env.storage().instance().get(&Key::Guard).unwrap());
        env.authorize_as_current_contract(vec![
            &env,
            Self::swap_authorization(&env, &intent, Self::floor(&env, &intent)?),
        ]);
        guard.execute_exact_in(&intent);
        TradeDecision { route: intent.route, amount_in: intent.amount_in, code: 0 }.publish(&env);
        Ok(Decision::Accepted)
    }

    fn lap_allows(env: &Env, intent: &Intent) -> Result<(), Reason> {
        let s = env.storage().instance();
        let registry: Address = s.get(&Key::Registry).unwrap();
        let max_age: u32 = s.get(&Key::MaxAge).unwrap();
        let lap = RegistryClient::new(env, &registry).latest(&intent.route).ok_or(Reason::NoObservation)?;
        let now = env.ledger().sequence();
        if now > lap.expires_ledger || now - lap.measured_ledger > max_age {
            return Err(Reason::StaleObservation);
        }
        if lap.health != Health::Returned {
            return Err(Reason::RouteUnhealthy);
        }
        if intent.amount_in > lap.max_amount {
            return Err(Reason::SizeNotCovered);
        }
        Ok(())
    }

    fn floor(env: &Env, intent: &Intent) -> Result<i128, Reason> {
        let guard: Address = env.storage().instance().get(&Key::Guard).unwrap();
        orbit_types::GuardPreviewClient::new(env, &guard)
            .try_preview(intent)
            .map_or(Err(Reason::BelowFloor), |r| r.map(|c| c.floor_out).map_err(|_| Reason::BelowFloor))
    }

    fn swap_authorization(env: &Env, i: &Intent, floor: i128) -> InvokerContractAuthEntry {
        let transfer = InvokerContractAuthEntry::Contract(SubContractInvocation {
            context: ContractContext {
                contract: i.token_in.clone(),
                fn_name: Symbol::new(env, "transfer"),
                args: (i.owner.clone(), i.venue.clone(), i.amount_in).into_val(env),
            },
            sub_invocations: vec![env],
        });
        InvokerContractAuthEntry::Contract(SubContractInvocation {
            context: ContractContext {
                contract: i.venue.clone(),
                fn_name: Symbol::new(env, "swap"),
                args: (i.owner.clone(), i.token_in.clone(), i.amount_in, floor, i.recipient.clone()).into_val(env),
            },
            sub_invocations: vec![env, transfer],
        })
    }

    fn require_owner(env: &Env) {
        let owner: Address = env.storage().instance().get(&Key::Owner).unwrap();
        owner.require_auth();
    }
}
