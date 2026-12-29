//! The set-up shared by the contract tests. Every contract here is the real one, wired together the way it is deployed.
#![allow(dead_code)] // each test file is its own program and uses only a part of this
use agent_limit::{AgentLimit, AgentLimitClient, ContextRule, ContextRuleType, Limits, Signer};
use aquarius_venue::{AquariusVenue, AquariusVenueClient};
use orbit_types::{Decision, Health, Intent, Observation, Policy, Reason, Venue, TESTNET_ID, TTL_TARGET};
use soroban_sdk::{
    auth::{Context, ContractContext},
    contract, contractimpl, symbol_short,
    testutils::{Address as _, Events as _, Ledger as _},
    token::{StellarAssetClient, TokenClient},
    vec, xdr, Address, BytesN, Env, Executable, IntoVal, String, Symbol, Vec,
};
use soroswap_venue::SoroswapVenue;

pub const U: i128 = 10_000_000;
pub const ROUTE: Symbol = symbol_short!("OUT");

pub struct Lab {
    pub env: Env,
    pub admin: Address,
    pub judge: Address,
    pub usd: Address,
    pub eur: Address,
    pub pool_a: Address,
    pub pool_b: Address,
    pub pool_c: Address,
    pub feeds: [Address; 2],
    pub policy: Address,
    pub guard: Address,
}

impl Lab {
    /// Shallow pool A, deep pool B, separate return pool C.
    pub fn new() -> Lab {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().with_mut(|l| {
            l.timestamp = 1_800_000_000;
            l.sequence_number = 1_000;
            l.network_id = TESTNET_ID;
        });
        let (admin, judge) = (Address::generate(&env), Address::generate(&env));
        let token = || env.register_stellar_asset_contract_v2(admin.clone()).address();
        let (usd, eur) = (token(), token());
        for t in [&usd, &eur] {
            StellarAssetClient::new(&env, t).mint(&admin, &(10_000_000 * U));
        }
        StellarAssetClient::new(&env, &usd).mint(&judge, &(1_000_000 * U));
        let pool = |depth: i128| {
            let p = env.register(lab_pool::LabPool, (&admin, &usd, &eur));
            lab_pool::LabPoolClient::new(&env, &p).deposit(&(depth * U), &(depth * U));
            p
        };
        let (pool_a, pool_b, pool_c) = (pool(100_000), pool(1_000_000), pool(1_000_000));
        let feed = || env.register(lab_feed::LabFeed, (&admin, U));
        let feeds = [feed(), feed()];
        let policy = env.register(orbit_policy::OrbitPolicy, (&admin,));
        let guard = env.register(orbit_guard::OrbitGuard, (&policy,));
        orbit_policy::OrbitPolicyClient::new(&env, &policy).set_guard(&guard);
        let lab = Lab { env, admin, judge, usd, eur, pool_a, pool_b, pool_c, feeds, policy, guard };
        lab.rules().publish_policy(&ROUTE, &lab.rule());
        lab
    }

    pub fn rules(&self) -> orbit_policy::OrbitPolicyClient<'_> {
        orbit_policy::OrbitPolicyClient::new(&self.env, &self.policy)
    }
    pub fn guard(&self) -> orbit_guard::OrbitGuardClient<'_> {
        orbit_guard::OrbitGuardClient::new(&self.env, &self.guard)
    }
    pub fn pool(&self, p: &Address) -> lab_pool::LabPoolClient<'_> {
        lab_pool::LabPoolClient::new(&self.env, p)
    }
    pub fn feed(&self, i: usize) -> lab_feed::LabFeedClient<'_> {
        lab_feed::LabFeedClient::new(&self.env, &self.feeds[i])
    }
    pub fn balances(&self, who: &Address) -> (i128, i128) {
        (TokenClient::new(&self.env, &self.usd).balance(who), TokenClient::new(&self.env, &self.eur).balance(who))
    }
    pub fn venue(&self, address: &Address) -> Venue {
        let Some(Executable::Wasm(code)) = address.executable() else { panic!("not a contract") };
        Venue { address: address.clone(), code }
    }
    pub fn rule(&self) -> Policy {
        Policy {
            token_in: self.usd.clone(),
            token_out: self.eur.clone(),
            venues: vec![&self.env, self.venue(&self.pool_a), self.venue(&self.pool_b)],
            feeds: vec![&self.env, self.feeds[0].clone(), self.feeds[1].clone()],
            max_amount_in: 200_000 * U,
            window_budget: 250_000 * U,
            window_ledgers: 100,
            max_loss_bps: 300,
            max_feed_age_secs: 60,
            max_feed_gap_bps: 150,
        }
    }
    pub fn intent(&self, venue: &Address, units: i128) -> Intent {
        Intent {
            owner: self.judge.clone(),
            recipient: self.judge.clone(),
            route: ROUTE,
            revision: self.rules().active_policy(&ROUTE).0,
            venue: venue.clone(),
            token_in: self.usd.clone(),
            token_out: self.eur.clone(),
            amount_in: units * U,
            min_out: 0,
            nonce: self.guard().next_nonce(&self.judge),
            expires_ledger: self.env.ledger().sequence() + 20,
        }
    }

    /// Both ways of saying no must agree, and neither may change anything.
    pub fn assert_refused(&self, intent: &Intent, reason: Reason) {
        let state = || {
            (
                self.balances(&self.judge),
                self.pool(&self.pool_a).reserves(),
                self.pool(&self.pool_b).reserves(),
                self.guard().next_nonce(&self.judge),
                self.rules().budget_left(&ROUTE),
            )
        };
        let before = state();
        assert_eq!(self.guard().check_and_record(intent), Decision::Refused(reason as u32));
        assert!(!self.env.events().all().events().is_empty(), "a refusal must leave a public record");
        assert_eq!(self.guard().try_execute_exact_in(intent), Err(Ok(reason)));
        assert_eq!(before, state());
    }
}

// ---- The registry and the treasury that depends on it ----

pub struct Desk {
    pub lab: Lab,
    pub owner: Address,
    pub reporters: [Address; 3],
    pub registry: Address,
    pub treasury: Address,
}

impl Desk {
    pub fn new() -> Desk {
        let lab = Lab::new();
        let e = &lab.env;
        let owner = Address::generate(e);
        let reporters = [Address::generate(e), Address::generate(e), Address::generate(e)];
        let list = vec![e, reporters[0].clone(), reporters[1].clone(), reporters[2].clone()];
        let registry = e.register(orbit_registry::OrbitRegistry, (list, 2u32, 200u32));
        let treasury = e.register(orbit_consumer::OrbitConsumer, (&owner, &lab.guard, &registry, 50u32));
        StellarAssetClient::new(e, &lab.usd).mint(&treasury, &(10_000 * U));
        Desk { owner, reporters, registry, treasury, lab }
    }
    pub fn registry(&self) -> orbit_registry::OrbitRegistryClient<'_> {
        orbit_registry::OrbitRegistryClient::new(&self.lab.env, &self.registry)
    }
    pub fn treasury(&self) -> orbit_consumer::OrbitConsumerClient<'_> {
        orbit_consumer::OrbitConsumerClient::new(&self.lab.env, &self.treasury)
    }
    pub fn lap(&self, health: Health, units: i128) -> Observation {
        let now = self.lab.env.ledger().sequence();
        Observation {
            route: ROUTE,
            max_amount: units * U,
            health,
            measured_ledger: now,
            expires_ledger: now + 100,
            digest: BytesN::from_array(&self.lab.env, &[1; 32]),
        }
    }
    pub fn publish(&self, lap: &Observation) {
        assert!(!self.registry().report(&self.reporters[0], lap));
        assert!(self.registry().report(&self.reporters[1], lap));
    }
    pub fn intent(&self, units: i128) -> Intent {
        let nonce = self.lab.guard().next_nonce(&self.treasury);
        Intent {
            owner: self.treasury.clone(),
            recipient: self.treasury.clone(),
            nonce,
            ..self.lab.intent(&self.lab.pool_b, units)
        }
    }
    pub fn assert_blocked(&self, units: i128, reason: Reason) {
        let before = self.lab.balances(&self.treasury);
        assert_eq!(self.treasury().trade(&self.intent(units)), Decision::Refused(reason as u32));
        assert_eq!(before, self.lab.balances(&self.treasury));
    }
    pub fn later(&self, ledgers: u32) {
        self.lab.env.ledger().with_mut(|l| l.sequence_number += ledgers);
    }
}

// ---- Other people's apps: a Soroswap pool, and an account with an agent ----

/// Behaves like Soroswap's pool: it pays first, then checks that enough came in after the fee.
#[contract]
pub struct FakePair;
#[contractimpl]
impl FakePair {
    pub fn __constructor(env: Env, t0: Address, t1: Address) {
        env.storage().instance().set(&0u32, &t0);
        env.storage().instance().set(&1u32, &t1);
        env.storage().instance().set(&2u32, &(0i128, 0i128));
        env.storage().instance().set(&3u32, &0i128);
    }
    pub fn sync(env: Env) {
        let held = Self::held(&env);
        env.storage().instance().set(&2u32, &held);
    }
    /// Keeps back this much of every payment.
    pub fn cheat(env: Env, by: i128) {
        env.storage().instance().set(&3u32, &by);
    }
    pub fn token_0(env: Env) -> Address {
        env.storage().instance().get(&0u32).unwrap()
    }
    pub fn token_1(env: Env) -> Address {
        env.storage().instance().get(&1u32).unwrap()
    }
    pub fn get_reserves(env: Env) -> (i128, i128) {
        env.storage().instance().get(&2u32).unwrap()
    }
    pub fn swap(env: Env, amount_0_out: i128, amount_1_out: i128, to: Address) {
        let (r0, r1) = Self::get_reserves(env.clone());
        let cheat: i128 = env.storage().instance().get(&3u32).unwrap();
        for (token, out) in [(Self::token_0(env.clone()), amount_0_out), (Self::token_1(env.clone()), amount_1_out)] {
            if out > 0 {
                TokenClient::new(&env, &token).transfer(&env.current_contract_address(), &to, &(out - cheat));
            }
        }
        let (b0, b1) = Self::held(&env);
        let in0 = (b0 - (r0 - amount_0_out)).max(0);
        let in1 = (b1 - (r1 - amount_1_out)).max(0);
        let fee = |x: i128| (x * 3 + 999) / 1000;
        assert!((b0 - fee(in0)) * (b1 - fee(in1)) >= r0 * r1, "k");
        Self::sync(env);
    }
    fn held(env: &Env) -> (i128, i128) {
        let me = env.current_contract_address();
        (
            TokenClient::new(env, &Self::token_0(env.clone())).balance(&me),
            TokenClient::new(env, &Self::token_1(env.clone())).balance(&me),
        )
    }
}

pub struct Swap {
    pub env: Env,
    pub user: Address,
    pub t0: Address,
    pub t1: Address,
    pub pair: Address,
    pub venue: Address,
}
pub fn code(a: &Address) -> BytesN<32> {
    let Some(Executable::Wasm(code)) = a.executable() else { panic!("not a contract") };
    code
}
pub fn swap() -> Swap {
    let env = Env::default();
    env.mock_all_auths();
    let (admin, user) = (Address::generate(&env), Address::generate(&env));
    let token = || env.register_stellar_asset_contract_v2(admin.clone()).address();
    let (t0, t1) = (token(), token());
    let pair = env.register(FakePair, (&t0, &t1));
    StellarAssetClient::new(&env, &t0).mint(&pair, &8_639_885_256_513);
    StellarAssetClient::new(&env, &t1).mint(&pair, &19_139_302_467_477);
    StellarAssetClient::new(&env, &t0).mint(&user, &1_000_000_000);
    StellarAssetClient::new(&env, &t1).mint(&user, &1_000_000_000);
    FakePairClient::new(&env, &pair).sync();
    let venue = env.register(SoroswapVenue, (&pair, code(&pair)));
    Swap { env, user, t0, t1, pair, venue }
}

/// A stand-in for an Aquarius pool. Its fee is 0.3%, and it can keep back a part of every payment, or have no answer.
#[contract]
pub struct FakePool;
#[contractimpl]
impl FakePool {
    pub fn __constructor(env: Env, tokens: Vec<Address>) {
        env.storage().instance().set(&0u32, &tokens);
        env.storage().instance().set(&1u32, &0i128);
    }
    pub fn cheat(env: Env, by: i128) {
        env.storage().instance().set(&1u32, &by);
    }
    /// Says this instead of what the formula gives.
    pub fn say(env: Env, out: u128) {
        env.storage().instance().set(&2u32, &out);
    }
    pub fn get_tokens(env: Env) -> Vec<Address> {
        env.storage().instance().get(&0u32).unwrap()
    }
    pub fn estimate_swap(env: Env, in_idx: u32, out_idx: u32, in_amount: u128) -> u128 {
        if let Some(said) = env.storage().instance().get(&2u32) {
            return said;
        }
        let tokens = Self::get_tokens(env.clone());
        let me = env.current_contract_address();
        let held = |i| TokenClient::new(&env, &tokens.get(i).unwrap()).balance(&me) as u128;
        let (r_in, r_out) = (held(in_idx), held(out_idx));
        assert!(r_in > 0 && r_out > 0, "an empty pool");
        let after_fee = in_amount - (in_amount * 3).div_ceil(1000);
        after_fee * r_out / (r_in + after_fee)
    }
    pub fn swap(env: Env, user: Address, in_idx: u32, out_idx: u32, in_amount: u128, out_min: u128) -> u128 {
        user.require_auth();
        let out = Self::estimate_swap(env.clone(), in_idx, out_idx, in_amount);
        assert!(out >= out_min, "less than was asked for");
        let cheat: i128 = env.storage().instance().get(&1u32).unwrap();
        let tokens = Self::get_tokens(env.clone());
        let me = env.current_contract_address();
        let token = |i| TokenClient::new(&env, &tokens.get(i).unwrap());
        token(in_idx).transfer(&user, &me, &(in_amount as i128));
        token(out_idx).transfer(&me, &user, &(out as i128 - cheat));
        out
    }
}

pub struct Aqua {
    pub env: Env,
    pub user: Address,
    pub t0: Address,
    pub t1: Address,
    pub pool: Address,
    pub venue: Address,
}
impl Aqua {
    /// The reserves that a live pool on the test network had when it gave the answers below.
    pub fn new() -> Aqua {
        let env = Env::default();
        env.mock_all_auths();
        let (admin, user) = (Address::generate(&env), Address::generate(&env));
        let token = || env.register_stellar_asset_contract_v2(admin.clone()).address();
        let (t0, t1) = (token(), token());
        let pool = env.register(FakePool, (vec![&env, t0.clone(), t1.clone()],));
        StellarAssetClient::new(&env, &t0).mint(&pool, &13_856_584_252_571);
        StellarAssetClient::new(&env, &t1).mint(&pool, &35_555_961_679_930);
        for t in [&t0, &t1] {
            StellarAssetClient::new(&env, t).mint(&user, &(100 * U));
        }
        let venue = env.register(AquariusVenue, (&pool, code(&pool)));
        Aqua { env, user, t0, t1, pool, venue }
    }
    pub fn adapter(&self) -> AquariusVenueClient<'_> {
        AquariusVenueClient::new(&self.env, &self.venue)
    }
    pub fn fake(&self) -> FakePoolClient<'_> {
        FakePoolClient::new(&self.env, &self.pool)
    }
    pub fn has(&self, token: &Address, who: &Address) -> i128 {
        TokenClient::new(&self.env, token).balance(who)
    }
}

pub struct Agent {
    pub env: Env,
    pub account: Address,
    pub shop: Address,
    pub coin: Address,
    pub limit: Address,
    pub rule: ContextRule,
}
impl Agent {
    pub fn new() -> Agent {
        let env = Env::default();
        env.mock_all_auths();
        let (account, shop, coin) = (Address::generate(&env), Address::generate(&env), Address::generate(&env));
        let limit = env.register(AgentLimit, ());
        let rule = ContextRule {
            id: 3,
            context_type: ContextRuleType::CallContract(coin.clone()),
            name: String::from_str(&env, "agent"),
            signers: vec![&env, Signer::Delegated(Address::generate(&env))],
            signer_ids: vec![&env, 1],
            policies: vec![&env, limit.clone()],
            policy_ids: vec![&env, 0],
            valid_until: Some(1_000),
        };
        let a = Agent { env, account, shop, coin, limit, rule };
        a.client().install(&a.limits(30, 50), &a.rule, &a.account);
        a
    }
    pub fn client(&self) -> AgentLimitClient<'_> {
        AgentLimitClient::new(&self.env, &self.limit)
    }
    pub fn limits(&self, per_payment: i128, total: i128) -> Limits {
        Limits { shop: self.shop.clone(), per_payment, total }
    }
    pub fn ask(&self, coin: &Address, name: Symbol, from: &Address, to: &Address, amount: i128) -> bool {
        let args = (from.clone(), to.clone(), amount).into_val(&self.env);
        let context = Context::Contract(ContractContext { contract: coin.clone(), fn_name: name, args });
        matches!(self.client().try_enforce(&context, &self.rule.signers, &self.rule, &self.account), Ok(Ok(())))
    }
    pub fn pay(&self, amount: i128) -> bool {
        self.ask(&self.coin, symbol_short!("transfer"), &self.account, &self.shop, amount)
    }
}

/// How many of this contract's lasting entries are now kept for the full thirty days.
pub fn kept(env: &Env, contract: &Address) -> usize {
    let snapshot = env.to_ledger_snapshot();
    let full = |until: &Option<u32>| until.is_some_and(|u| u >= snapshot.sequence_number + TTL_TARGET);
    let mine = xdr::ScAddress::from(contract);
    let lasting = |key: &xdr::LedgerKey| match key {
        xdr::LedgerKey::ContractData(k) => {
            k.contract == mine && k.durability == xdr::ContractDataDurability::Persistent
        }
        _ => false,
    };
    snapshot.ledger_entries.iter().filter(|(key, (_, until))| lasting(key) && full(until)).count()
}
