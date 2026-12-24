//! End-to-end contract tests. Every contract here is the real one, wired together
//! the way it is deployed. Amounts use seven decimals.
use orbit_types::{Decision, Health, Intent, Observation, Policy, Reason, Venue, TESTNET_ID};
use soroban_sdk::{
    symbol_short,
    testutils::{Address as _, Events as _, Ledger as _},
    token::{StellarAssetClient, TokenClient},
    vec, Address, BytesN, Env, Executable, Symbol,
};

const U: i128 = 10_000_000;
const ROUTE: Symbol = symbol_short!("OUT");

struct Lab {
    env: Env,
    admin: Address,
    judge: Address,
    usd: Address,
    eur: Address,
    pool_a: Address,
    pool_b: Address,
    pool_c: Address,
    feeds: [Address; 2],
    policy: Address,
    guard: Address,
}

impl Lab {
    /// Shallow pool A, deep pool B, separate return pool C.
    fn new() -> Lab {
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

    fn rules(&self) -> orbit_policy::OrbitPolicyClient<'_> {
        orbit_policy::OrbitPolicyClient::new(&self.env, &self.policy)
    }
    fn guard(&self) -> orbit_guard::OrbitGuardClient<'_> {
        orbit_guard::OrbitGuardClient::new(&self.env, &self.guard)
    }
    fn pool(&self, p: &Address) -> lab_pool::LabPoolClient<'_> {
        lab_pool::LabPoolClient::new(&self.env, p)
    }
    fn feed(&self, i: usize) -> lab_feed::LabFeedClient<'_> {
        lab_feed::LabFeedClient::new(&self.env, &self.feeds[i])
    }
    fn balances(&self, who: &Address) -> (i128, i128) {
        (TokenClient::new(&self.env, &self.usd).balance(who), TokenClient::new(&self.env, &self.eur).balance(who))
    }
    fn venue(&self, address: &Address) -> Venue {
        let Some(Executable::Wasm(code)) = address.executable() else { panic!("not a contract") };
        Venue { address: address.clone(), code }
    }
    fn rule(&self) -> Policy {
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
    fn intent(&self, venue: &Address, units: i128) -> Intent {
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
    fn assert_refused(&self, intent: &Intent, reason: Reason) {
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

#[test]
fn a_dollar_loses_exactly_what_was_worked_out_by_hand() {
    let l = Lab::new();
    // One unit out through A and home through C.
    let out = l.guard().execute_exact_in(&l.intent(&l.pool_a, 1));
    assert_eq!((out.debit, out.credit), (U, 9_969_900));
    assert_eq!(l.pool(&l.pool_c).swap(&l.judge, &l.eur, &out.credit, &0, &l.judge), 9_939_980);

    // Ten thousand through deep pool B, on fresh reserves.
    let l = Lab::new();
    let out = l.guard().execute_exact_in(&l.intent(&l.pool_b, 10_000));
    assert_eq!(out.credit, 98_715_803_439);
    assert_eq!(l.pool(&l.pool_c).swap(&l.judge, &l.eur, &out.credit, &0, &l.judge), 97_460_453_596);
}

#[test]
fn ten_thousand_fails_on_the_shallow_pool_and_passes_on_the_deep_one() {
    let l = Lab::new();
    // Control: with no guard the same trade goes through and delivers 9,066.
    let control = Lab::new();
    assert_eq!(
        control.pool(&control.pool_a).swap(&control.judge, &control.usd, &(10_000 * U), &0, &control.judge),
        90_661_089_388
    );

    l.assert_refused(&l.intent(&l.pool_a, 10_000), Reason::BelowFloor);
    assert_eq!(l.balances(&l.judge), (1_000_000 * U, 0));

    let receipt = l.guard().execute_exact_in(&l.intent(&l.pool_b, 10_000));
    assert_eq!(receipt.floor_out, 9_700 * U);
    assert_eq!(l.guard().receipt(&l.judge, &0), Some(receipt));
}

#[test]
fn a_venue_that_quotes_fairly_but_pays_less_is_rolled_back() {
    let l = Lab::new();
    l.pool(&l.pool_b).set_short_delivery(&1_000);
    let intent = l.intent(&l.pool_b, 1_000);
    // The quote still looks fine, so only measuring the balance can catch this.
    assert_eq!(l.guard().check_and_record(&intent), Decision::Accepted);
    let before = (l.balances(&l.judge), l.pool(&l.pool_b).reserves(), l.rules().budget_left(&ROUTE));
    assert_eq!(l.guard().try_execute_exact_in(&intent), Err(Ok(Reason::ShortDelivery)));
    assert_eq!(before, (l.balances(&l.judge), l.pool(&l.pool_b).reserves(), l.rules().budget_left(&ROUTE)));
    assert_eq!(l.guard().next_nonce(&l.judge), 0);

    // Control: without the guard, the loss is real.
    l.pool(&l.pool_b).swap(&l.judge, &l.usd, &(1_000 * U), &0, &l.judge);
    assert!(l.balances(&l.judge).1 < 900 * U);

    l.pool(&l.pool_b).set_short_delivery(&0);
    assert!(l.guard().execute_exact_in(&intent).credit > 970 * U);
}

#[test]
fn an_intent_works_once_and_expires() {
    let l = Lab::new();
    let intent = l.intent(&l.pool_b, 10);
    l.guard().execute_exact_in(&intent);
    l.assert_refused(&intent, Reason::BadNonce);
    let late = l.intent(&l.pool_b, 10);
    l.env.ledger().with_mut(|x| x.sequence_number += 21);
    l.assert_refused(&late, Reason::Expired);
}

#[test]
fn every_changed_term_is_refused() {
    let l = Lab::new();
    let ok = l.intent(&l.pool_b, 10);
    let stranger = Address::generate(&l.env);
    l.assert_refused(&Intent { route: symbol_short!("NOPE"), ..ok.clone() }, Reason::UnknownRoute);
    l.assert_refused(&Intent { revision: 2, ..ok.clone() }, Reason::WrongRevision);
    l.assert_refused(&Intent { token_out: l.usd.clone(), ..ok.clone() }, Reason::WrongAsset);
    l.assert_refused(&Intent { amount_in: 0, ..ok.clone() }, Reason::BadAmount);
    l.assert_refused(&Intent { amount_in: -U, ..ok.clone() }, Reason::BadAmount);
    l.assert_refused(&Intent { min_out: -1, ..ok.clone() }, Reason::BadAmount);
    l.assert_refused(&Intent { amount_in: 200_001 * U, ..ok.clone() }, Reason::TooLarge);
    l.assert_refused(&Intent { venue: l.pool_c.clone(), ..ok.clone() }, Reason::VenueNotApproved);
    l.assert_refused(&Intent { venue: stranger, ..ok.clone() }, Reason::VenueNotApproved);
    l.assert_refused(&Intent { min_out: 10 * U, ..ok }, Reason::BelowFloor);
}

#[test]
fn prices_must_be_fresh_and_agree() {
    let l = Lab::new();
    let intent = l.intent(&l.pool_b, 10);
    l.feed(0).set(&U, &61);
    l.assert_refused(&intent, Reason::NoPriceQuorum);
    l.feed(0).set(&(U * 102 / 100), &0);
    l.assert_refused(&intent, Reason::PricesDisagree);
    l.feed(0).set(&U, &0);
    l.guard().execute_exact_in(&intent);
}

#[test]
fn the_budget_covers_a_window_and_then_refills() {
    let l = Lab::new();
    let mut rule = l.rule();
    (rule.max_amount_in, rule.window_budget) = (1_000 * U, 1_500 * U);
    assert_eq!(l.rules().publish_policy(&ROUTE, &rule), 2);
    l.guard().execute_exact_in(&l.intent(&l.pool_b, 1_000));
    assert_eq!(l.rules().budget_left(&ROUTE), 500 * U);
    l.assert_refused(&l.intent(&l.pool_b, 501), Reason::BudgetExhausted);
    l.env.ledger().with_mut(|x| x.sequence_number += 100);
    for i in 0..2 {
        l.feed(i).set(&U, &0);
    }
    l.guard().execute_exact_in(&l.intent(&l.pool_b, 1_000));
}

#[test]
fn a_pause_stops_new_trades_and_can_be_lifted() {
    let l = Lab::new();
    let intent = l.intent(&l.pool_b, 10);
    l.rules().pause_new_exposure(&ROUTE);
    l.assert_refused(&intent, Reason::Paused);
    l.rules().resume_after_review(&ROUTE);
    l.guard().execute_exact_in(&intent);
}

#[test]
fn a_venue_whose_code_changed_is_refused() {
    let l = Lab::new();
    let mut rule = l.rule();
    rule.venues = vec![&l.env, Venue { address: l.pool_b.clone(), code: BytesN::from_array(&l.env, &[7; 32]) }];
    l.rules().publish_policy(&ROUTE, &rule);
    l.assert_refused(&l.intent(&l.pool_b, 10), Reason::VenueCodeChanged);
}

#[test]
fn unsafe_policies_cannot_be_published() {
    let l = Lab::new();
    let good = l.rule();
    let twice = vec![&l.env, l.feeds[0].clone(), l.feeds[0].clone()];
    for bad in [
        Policy { feeds: twice, ..good.clone() },
        Policy { feeds: vec![&l.env, l.feeds[0].clone()], ..good.clone() },
        Policy { venues: vec![&l.env], ..good.clone() },
        Policy { max_loss_bps: 10_000, ..good.clone() },
        Policy { window_ledgers: 0, ..good.clone() },
        Policy { window_budget: 1, ..good.clone() },
        Policy { token_out: l.usd.clone(), ..good.clone() },
    ] {
        assert_eq!(l.rules().try_publish_policy(&ROUTE, &bad), Err(Ok(Reason::InvalidPolicy)));
    }
    assert_eq!(l.rules().try_set_guard(&l.admin), Err(Ok(Reason::AlreadySet)));
}

#[test]
fn nothing_moves_without_the_right_signature() {
    let l = Lab::new();
    let intent = l.intent(&l.pool_b, 10);
    l.env.set_auths(&[]);
    assert!(l.guard().try_execute_exact_in(&intent).is_err());
    assert!(l.guard().try_check_and_record(&intent).is_err());
    assert!(l.rules().try_publish_policy(&ROUTE, &l.rule()).is_err());
    assert!(l.rules().try_pause_new_exposure(&ROUTE).is_err());
    assert!(l.rules().try_consume_budget(&ROUTE, &U).is_err());
    assert!(l.pool(&l.pool_a).try_set_short_delivery(&1).is_err());
    assert!(l.feed(0).try_set(&1, &0).is_err());
}

// ---- The registry and the treasury that depends on it ----

struct Desk {
    lab: Lab,
    owner: Address,
    reporters: [Address; 3],
    registry: Address,
    treasury: Address,
}

impl Desk {
    fn new() -> Desk {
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
    fn registry(&self) -> orbit_registry::OrbitRegistryClient<'_> {
        orbit_registry::OrbitRegistryClient::new(&self.lab.env, &self.registry)
    }
    fn treasury(&self) -> orbit_consumer::OrbitConsumerClient<'_> {
        orbit_consumer::OrbitConsumerClient::new(&self.lab.env, &self.treasury)
    }
    fn lap(&self, health: Health, units: i128) -> Observation {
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
    fn publish(&self, lap: &Observation) {
        assert!(!self.registry().report(&self.reporters[0], lap));
        assert!(self.registry().report(&self.reporters[1], lap));
    }
    fn intent(&self, units: i128) -> Intent {
        let nonce = self.lab.guard().next_nonce(&self.treasury);
        Intent {
            owner: self.treasury.clone(),
            recipient: self.treasury.clone(),
            nonce,
            ..self.lab.intent(&self.lab.pool_b, units)
        }
    }
    fn assert_blocked(&self, units: i128, reason: Reason) {
        let before = self.lab.balances(&self.treasury);
        assert_eq!(self.treasury().trade(&self.intent(units)), Decision::Refused(reason as u32));
        assert_eq!(before, self.lab.balances(&self.treasury));
    }
    fn later(&self, ledgers: u32) {
        self.lab.env.ledger().with_mut(|l| l.sequence_number += ledgers);
    }
}

#[test]
fn the_treasury_only_trades_while_the_dollar_keeps_coming_home() {
    let d = Desk::new();
    d.assert_blocked(100, Reason::NoObservation);
    d.publish(&d.lap(Health::Returned, 1_000));
    assert_eq!(d.treasury().trade(&d.intent(100)), Decision::Accepted);
    assert_eq!(d.lab.balances(&d.treasury).0, 9_900 * U);
    assert!(d.lab.balances(&d.treasury).1 > 99 * U);
    d.assert_blocked(1_001, Reason::SizeNotCovered);

    d.later(1);
    d.publish(&d.lap(Health::Stuck, 1_000));
    d.assert_blocked(100, Reason::RouteUnhealthy);

    d.later(1);
    d.publish(&d.lap(Health::Returned, 1_000));
    assert_eq!(d.treasury().trade(&d.intent(100)), Decision::Accepted);
    d.later(51);
    d.assert_blocked(100, Reason::StaleObservation);
}

#[test]
fn the_owner_can_always_leave() {
    let d = Desk::new();
    d.publish(&d.lap(Health::Stuck, 1_000));
    d.lab.rules().pause_new_exposure(&ROUTE);
    d.treasury().withdraw(&d.lab.usd, &d.owner, &(10_000 * U));
    assert_eq!(d.lab.balances(&d.owner).0, 10_000 * U);
}

#[test]
fn the_treasury_authorizes_its_own_swap_without_mocked_signatures() {
    use soroban_sdk::{
        testutils::{MockAuth, MockAuthInvoke},
        IntoVal,
    };
    let d = Desk::new();
    d.publish(&d.lap(Health::Returned, 1_000));
    let intent = d.intent(100);
    // Only the owner's signature on `trade` is supplied. The contract must cover the rest.
    let accepted = d
        .treasury()
        .mock_auths(&[MockAuth {
            address: &d.owner,
            invoke: &MockAuthInvoke {
                contract: &d.treasury,
                fn_name: "trade",
                args: (&intent,).into_val(&d.lab.env),
                sub_invokes: &[],
            },
        }])
        .trade(&intent);
    assert_eq!(accepted, Decision::Accepted);
    assert_eq!(d.lab.balances(&d.treasury).0, 9_900 * U);
}

#[test]
fn one_reporter_is_never_enough() {
    let d = Desk::new();
    let lap = d.lap(Health::Returned, 1_000);
    assert!(!d.registry().report(&d.reporters[0], &lap));
    assert_eq!(d.registry().try_report(&d.reporters[0], &lap), Err(Ok(Reason::AlreadySet)));
    assert_eq!(d.registry().latest(&ROUTE), None);
    // A different statement does not add to the first one's votes.
    assert!(!d.registry().report(&d.reporters[1], &Observation { health: Health::Stuck, ..lap.clone() }));
    assert_eq!(d.registry().latest(&ROUTE), None);
    assert_eq!(d.registry().try_report(&d.owner, &lap), Err(Ok(Reason::NotAuthorized)));
    assert!(d.registry().report(&d.reporters[2], &lap));
    assert_eq!(d.registry().latest(&ROUTE), Some(lap));
}

#[test]
fn old_future_and_overlong_reports_are_rejected() {
    let d = Desk::new();
    let lap = d.lap(Health::Returned, 1_000);
    let now = lap.measured_ledger;
    for bad in [
        Observation { measured_ledger: now + 1, ..lap.clone() },
        Observation { expires_ledger: now - 1, ..lap.clone() },
        Observation { expires_ledger: now + 201, ..lap.clone() },
        Observation { max_amount: 0, ..lap.clone() },
    ] {
        assert_eq!(d.registry().try_report(&d.reporters[0], &bad), Err(Ok(Reason::InvalidObservation)));
    }
    d.publish(&lap);
    let older = Observation { measured_ledger: now - 1, health: Health::Stuck, ..lap };
    assert_eq!(d.registry().try_report(&d.reporters[2], &older), Err(Ok(Reason::StaleObservation)));
}

// ---- An agent with limited permission ----

#[test]
fn an_agent_trades_within_its_limits_until_it_is_dismissed() {
    use orbit_consumer::Mandate;
    let d = Desk::new();
    let agent = Address::generate(&d.lab.env);
    let asks = |units: i128| d.treasury().try_trade_as_agent(&agent, &d.intent(units));
    d.publish(&d.lap(Health::Returned, 1_000));
    assert_eq!(asks(10), Err(Ok(Reason::NotAuthorized)));

    let now = d.lab.env.ledger().sequence();
    let mandate = Mandate { agent: agent.clone(), max_amount: 100 * U, budget_left: 150 * U, expires_ledger: now + 30 };
    for bad in [
        Mandate { max_amount: 0, ..mandate.clone() },
        Mandate { budget_left: 0, ..mandate.clone() },
        Mandate { expires_ledger: now, ..mandate.clone() },
    ] {
        assert_eq!(d.treasury().try_appoint(&bad), Err(Ok(Reason::InvalidPolicy)));
    }
    d.treasury().appoint(&mandate);
    assert_eq!(asks(101), Err(Ok(Reason::TooLarge)));
    assert_eq!(asks(-1), Err(Ok(Reason::BadAmount)));
    assert_eq!(asks(100), Ok(Ok(Decision::Accepted)));
    assert_eq!(asks(51), Err(Ok(Reason::BudgetExhausted)));
    assert_eq!(d.treasury().mandate().unwrap().budget_left, 50 * U);

    // A refusal by the treasury's own rule costs the agent nothing.
    d.later(1);
    d.publish(&d.lap(Health::Stuck, 1_000));
    assert_eq!(asks(50), Ok(Ok(Decision::Refused(Reason::RouteUnhealthy as u32))));
    assert_eq!(d.treasury().mandate().unwrap().budget_left, 50 * U);
    d.later(1);
    d.publish(&d.lap(Health::Returned, 1_000));

    let planned = d.intent(50);
    d.treasury().dismiss();
    let before = d.lab.balances(&d.treasury);
    assert_eq!(d.treasury().try_trade_as_agent(&agent, &planned), Err(Ok(Reason::NotAuthorized)));
    assert_eq!(before, d.lab.balances(&d.treasury));
    // The owner is not affected.
    assert_eq!(d.treasury().trade(&planned), Decision::Accepted);

    d.treasury().appoint(&mandate);
    assert_eq!(
        d.treasury().try_trade_as_agent(&Address::generate(&d.lab.env), &d.intent(1)),
        Err(Ok(Reason::NotAuthorized))
    );
    d.later(29);
    assert_eq!(asks(1), Err(Ok(Reason::Expired)));
}

#[test]
fn an_agent_cannot_borrow_the_owners_powers() {
    use orbit_consumer::Mandate;
    use soroban_sdk::{
        testutils::{MockAuth, MockAuthInvoke},
        IntoVal,
    };
    let d = Desk::new();
    let e = &d.lab.env;
    let agent = Address::generate(e);
    d.publish(&d.lap(Health::Returned, 1_000));
    d.treasury().appoint(&Mandate {
        agent: agent.clone(),
        max_amount: 100 * U,
        budget_left: 100 * U,
        expires_ledger: 2_000,
    });
    let intent = d.intent(10);
    let elsewhere = Intent { recipient: agent.clone(), ..intent.clone() };
    assert_eq!(d.treasury().try_trade_as_agent(&agent, &elsewhere), Err(Ok(Reason::NotAuthorized)));
    let signed = |name: &'static str, args: soroban_sdk::Vec<soroban_sdk::Val>| {
        e.mock_auths(&[MockAuth {
            address: &agent,
            invoke: &MockAuthInvoke { contract: &d.treasury, fn_name: name, args, sub_invokes: &[] },
        }]);
    };
    signed("withdraw", (&d.lab.usd, &agent, U).into_val(e));
    assert!(d.treasury().try_withdraw(&d.lab.usd, &agent, &U).is_err());
    signed("trade", (&intent,).into_val(e));
    assert!(d.treasury().try_trade(&intent).is_err());
    signed("trade_as_agent", (&agent, &intent).into_val(e));
    assert_eq!(d.treasury().trade_as_agent(&agent, &intent), Decision::Accepted);
}

// ---- The lab's own contracts ----

#[test]
fn nothing_with_a_fault_switch_can_exist_off_the_test_network() {
    use std::panic::{catch_unwind, AssertUnwindSafe};
    let try_all = |network: [u8; 32]| {
        let l = Lab::new();
        let e = &l.env;
        e.ledger().with_mut(|x| x.network_id = network);
        let tries: [&dyn Fn() -> Address; 5] = [
            &|| e.register(lab_pool::LabPool, (&l.admin, &l.usd, &l.eur)),
            &|| e.register(lab_feed::LabFeed, (&l.admin, U)),
            &|| e.register(lab_vault::LabVault, (&l.admin, &l.usd)),
            &|| e.register(lab_bridge::LabBridge, (&l.admin, &l.usd)),
            &|| e.register(lab_shop::LabShop, (&l.admin, &l.usd, U)),
        ];
        tries.map(|t| catch_unwind(AssertUnwindSafe(t)).is_ok())
    };
    assert_eq!(try_all(TESTNET_ID), [true; 5]);
    // The real network's id: SHA-256 of "Public Global Stellar Network ; September 2015".
    let mut real = [0u8; 32];
    for (i, byte) in real.iter_mut().enumerate() {
        *byte = u8::from_str_radix(
            &"7ac33997544e3175d266bd022439b22cdb16508c01163f26e5cb2a3e1045a979"[2 * i..2 * i + 2],
            16,
        )
        .unwrap();
    }
    assert_eq!(try_all(real), [false; 5]);
}

#[test]
fn a_drained_pool_keeps_its_price_but_not_its_depth() {
    let l = Lab::new();
    let pool = l.pool(&l.pool_b);
    l.guard().execute_exact_in(&l.intent(&l.pool_b, 1_000));
    let (a, b) = pool.reserves();
    pool.drain(&9_900);
    let (left_a, left_b) = pool.reserves();
    assert_eq!((left_a, left_b), (a - a * 99 / 100, b - b * 99 / 100));
    assert_eq!(TokenClient::new(&l.env, &l.usd).balance(&l.pool_b), left_a);
    l.assert_refused(&l.intent(&l.pool_b, 1_000), Reason::BelowFloor);
    assert_eq!(pool.try_drain(&10_000), Err(Ok(Reason::BadAmount)));
}

#[test]
fn a_closed_vault_still_owes_you() {
    use lab_vault::{LabVault, LabVaultClient, VaultError};
    let l = Lab::new();
    let vault = LabVaultClient::new(&l.env, &l.env.register(LabVault, (&l.admin, &l.usd)));
    let before = l.balances(&l.judge).0;
    assert_eq!(vault.supply(&l.judge, &(10 * U)), 10 * U);
    vault.set_open(&false);
    assert_eq!(vault.try_redeem(&l.judge, &(10 * U)), Err(Ok(VaultError::WithdrawalsClosed)));
    assert_eq!((vault.claim(&l.judge), l.balances(&l.judge).0), (10 * U, before - 10 * U));
    vault.set_open(&true);
    assert_eq!(vault.try_redeem(&l.judge, &(11 * U)), Err(Ok(VaultError::MoreThanClaimed)));
    assert_eq!(vault.redeem(&l.judge, &(10 * U)), 0);
    assert_eq!(l.balances(&l.judge).0, before);
}

#[test]
fn a_bridge_message_arrives_once() {
    use lab_bridge::{BridgeError, LabBridge, LabBridgeClient};
    let l = Lab::new();
    let id = l.env.register(LabBridge, (&l.admin, &l.usd));
    let bridge = LabBridgeClient::new(&l.env, &id);
    StellarAssetClient::new(&l.env, &l.usd).mint(&id, &(100 * U));
    let far = Address::generate(&l.env);
    let before = l.balances(&l.judge).0;
    let n = bridge.send(&l.judge, &far, &(5 * U));
    assert_eq!(l.balances(&l.judge).0, before - 5 * U);
    assert_eq!(bridge.try_deliver(&n), Err(Ok(BridgeError::NotApprovedYet)));
    bridge.approve(&n);
    bridge.deliver(&n);
    assert_eq!(bridge.try_deliver(&n), Err(Ok(BridgeError::AlreadyDelivered)));
    assert_eq!((l.balances(&far).0, bridge.sent()), (5 * U, 1));
    assert_eq!(bridge.try_deliver(&9), Err(Ok(BridgeError::NoSuchMessage)));
}

#[test]
fn paying_twice_for_one_order_costs_once() {
    use lab_shop::{LabShop, LabShopClient, ShopError};
    let l = Lab::new();
    let seller = Address::generate(&l.env);
    let shop = LabShopClient::new(&l.env, &l.env.register(LabShop, (&seller, &l.usd, U)));
    let order = |n: u8| BytesN::from_array(&l.env, &[n; 32]);
    let first = shop.pay(&l.judge, &order(1));
    assert_eq!(shop.pay(&l.judge, &order(1)), first);
    assert_eq!(l.balances(&seller).0, U);
    assert_eq!(shop.try_pay(&l.admin, &order(1)), Err(Ok(ShopError::SomeoneElsesOrder)));
    shop.pay(&l.judge, &order(2));
    assert_eq!(l.balances(&seller).0, 2 * U);
}
