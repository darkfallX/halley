//! Every limit, tried on its last allowed value and on the next one, and every reason a contract can give for a no.
mod common;
use agent_limit::{ContextRule, ContextRuleType, Limits, Paid};
use common::*;
use orbit_consumer::{Mandate, MandateChanged, TradeDecision};
use orbit_guard::{DecisionRecorded, Executed};
use orbit_policy::{PauseChanged, PolicyPublished};
use orbit_registry::LapPublished;
use orbit_types::{
    math::agree_on_price, Checks, Decision, Health, Intent, Observation, Policy, Price, Reason, Receipt, TTL_MIN,
    TTL_TARGET,
};
use soroban_sdk::{
    auth::{Context, ContractContext},
    contract, contractimpl, symbol_short,
    testutils::{Address as _, Events as _, Ledger as _},
    token::{StellarAssetClient, TokenClient},
    vec, xdr, Address, BytesN, Env, Error, Event, IntoVal,
};
use soroswap_venue::{SoroswapVenue, SoroswapVenueClient};
use std::panic::{catch_unwind, AssertUnwindSafe};

/// The last call on this contract said exactly this, and nothing else.
fn said(env: &Env, contract: &Address, event: impl Event) {
    assert_eq!(env.events().all().filter_by_contract(contract), [event.to_xdr(env, contract)]);
}
fn code(number: u32) -> Error {
    Error::from_contract_error(number)
}
/// Whether a contract can be made with these settings.
fn made(make: impl FnOnce() -> Address) -> bool {
    catch_unwind(AssertUnwindSafe(make)).is_ok()
}
fn pass(env: &Env, ledgers: u32) {
    env.ledger().with_mut(|l| l.sequence_number += ledgers);
}

// ---- The guard ----

/// An exchange that takes the wrong amount, and writes down what it was asked.
#[contract]
struct OddVenue;
#[contractimpl]
impl OddVenue {
    pub fn __constructor(env: Env, pays: Address, takes_more: i128) {
        env.storage().instance().set(&0u32, &(pays, takes_more));
    }
    pub fn quote(_env: Env, _token_in: Address, amount_in: i128) -> i128 {
        amount_in
    }
    pub fn swap(
        env: Env,
        user: Address,
        token_in: Address,
        amount_in: i128,
        min_out: i128,
        recipient: Address,
    ) -> i128 {
        let (pays, takes_more): (Address, i128) = env.storage().instance().get(&0u32).unwrap();
        env.storage().instance().set(&1u32, &(token_in.clone(), min_out, recipient.clone()));
        let me = env.current_contract_address();
        TokenClient::new(&env, &token_in).transfer(&user, &me, &(amount_in + takes_more));
        TokenClient::new(&env, &pays).transfer(&me, &recipient, &amount_in);
        amount_in
    }
    pub fn asked(env: Env) -> (Address, i128, Address) {
        env.storage().instance().get(&1u32).unwrap()
    }
}

fn odd_venue(l: &Lab, takes_more: i128) -> Address {
    let venue = l.env.register(OddVenue, (&l.eur, takes_more));
    StellarAssetClient::new(&l.env, &l.eur).mint(&venue, &(1_000 * U));
    l.rules().publish_policy(&ROUTE, &Policy { venues: vec![&l.env, l.venue(&venue)], ..l.rule() });
    venue
}

#[test]
fn an_exchange_must_take_exactly_what_was_agreed() {
    for wrong in [1, -1] {
        let l = Lab::new();
        let venue = odd_venue(&l, wrong);
        let before = (l.balances(&l.judge), l.rules().budget_left(&ROUTE));
        let answer = l.guard().try_execute_exact_in(&l.intent(&venue, 10));
        assert_eq!(answer, Err(Ok(Reason::WrongDebit)), "{wrong} too much");
        assert_eq!(before, (l.balances(&l.judge), l.rules().budget_left(&ROUTE)));
        assert_eq!(l.guard().next_nonce(&l.judge), 0);
    }
}

#[test]
fn the_exchange_is_told_the_floor_and_who_gets_the_money() {
    let l = Lab::new();
    let venue = odd_venue(&l, 0);
    let friend = Address::generate(&l.env);
    let receipt = l.guard().execute_exact_in(&Intent { recipient: friend.clone(), ..l.intent(&venue, 10) });
    let told = OddVenueClient::new(&l.env, &venue).asked();
    assert_eq!(told, (l.usd.clone(), 97_000_000, friend.clone()));
    assert_eq!(receipt.floor_out, 97_000_000);
    assert_eq!(l.balances(&friend), (0, 10 * U));
    assert_eq!(l.balances(&l.judge), (999_990 * U, 0));
}

#[test]
fn a_receipt_says_what_happened_and_so_does_the_event() {
    let l = Lab::new();
    l.rules().publish_policy(&ROUTE, &l.rule());
    let friend = Address::generate(&l.env);
    StellarAssetClient::new(&l.env, &l.eur).mint(&friend, &5);
    let intent = Intent { recipient: friend, min_out: 98 * U / 10, ..l.intent(&l.pool_b, 10) };
    let checks = l.guard().preview(&intent);
    let credit = 99_699_006;
    assert_eq!(checks, Checks { reference_out: 10 * U, floor_out: 98 * U / 10, quoted_out: credit });

    let receipt = l.guard().execute_exact_in(&intent);
    let (owner, route, nonce) = (l.judge.clone(), ROUTE, 0);
    said(&l.env, &l.guard, Executed { owner, route, nonce, receipt: receipt.clone() });
    let expected = Receipt {
        route: ROUTE,
        revision: 2,
        venue: l.pool_b.clone(),
        debit: 10 * U,
        credit,
        floor_out: 98 * U / 10,
        ledger: 1_000,
    };
    assert_eq!(receipt, expected);
    assert_eq!(l.guard().receipt(&l.judge, &0), Some(expected));
    assert_eq!((l.guard().receipt(&l.judge, &1), l.guard().next_nonce(&l.judge)), (None, 1));
    assert_eq!(l.rules().budget_left(&ROUTE), 249_990 * U);
}

#[test]
fn a_recorded_answer_names_the_trade_and_the_reason() {
    let l = Lab::new();
    let intent = l.intent(&l.pool_b, 10);
    let recorded = |i: &Intent, code: u32| {
        l.guard().check_and_record(i);
        let (owner, route) = (l.judge.clone(), ROUTE);
        said(&l.env, &l.guard, DecisionRecorded { owner, route, amount_in: i.amount_in, venue: i.venue.clone(), code });
    };
    recorded(&intent, 0);
    recorded(&Intent { venue: l.pool_c.clone(), ..intent }, 10);
}

#[test]
fn an_old_or_half_wrong_order_is_refused() {
    let l = Lab::new();
    let intent = l.intent(&l.pool_b, 10);
    l.assert_refused(&Intent { token_in: l.eur.clone(), ..intent.clone() }, Reason::WrongAsset);
    l.assert_refused(&Intent { nonce: 1, ..intent.clone() }, Reason::BadNonce);
    l.rules().publish_policy(&ROUTE, &l.rule());
    l.assert_refused(&intent, Reason::WrongRevision);
    l.guard().execute_exact_in(&Intent { revision: 2, ..intent });
}

#[test]
fn an_order_is_good_on_its_last_ledger_and_at_the_largest_size() {
    let l = Lab::new();
    l.rules().publish_policy(&ROUTE, &Policy { max_amount_in: 100 * U, window_budget: 150 * U, ..l.rule() });
    let intent = l.intent(&l.pool_b, 100);
    pass(&l.env, 20);
    l.assert_refused(&Intent { amount_in: 100 * U + 1, ..intent.clone() }, Reason::TooLarge);
    l.guard().execute_exact_in(&intent);
    let rest = l.intent(&l.pool_b, 50);
    l.assert_refused(&Intent { amount_in: 50 * U + 1, ..rest.clone() }, Reason::BudgetExhausted);
    l.guard().execute_exact_in(&rest);
    assert_eq!(l.rules().budget_left(&ROUTE), 0);
}

#[test]
fn the_smallest_amount_is_one_and_the_floor_is_exact() {
    let l = Lab::new();
    let venue = odd_venue(&l, 0);
    let one = Intent { amount_in: 1, ..l.intent(&venue, 1) };
    l.assert_refused(&Intent { min_out: 2, ..one.clone() }, Reason::BelowFloor);
    assert_eq!(l.guard().execute_exact_in(&Intent { min_out: 1, ..one }).credit, 1);
}

#[test]
fn a_silent_price_feed_does_not_count() {
    let l = Lab::new();
    let silent = Address::generate(&l.env);
    let feeds = vec![&l.env, l.feeds[0].clone(), silent, l.feeds[1].clone()];
    l.rules().publish_policy(&ROUTE, &Policy { feeds, ..l.rule() });
    l.guard().execute_exact_in(&l.intent(&l.pool_b, 10));
    l.feed(1).set(&U, &61);
    l.assert_refused(&l.intent(&l.pool_b, 10), Reason::NoPriceQuorum);
}

#[test]
fn a_venue_that_cannot_quote_is_refused() {
    let l = Lab::new();
    let empty = l.env.register(lab_pool::LabPool, (&l.admin, &l.usd, &l.eur));
    l.rules().publish_policy(&ROUTE, &Policy { venues: vec![&l.env, l.venue(&empty)], ..l.rule() });
    let answer = l.guard().try_preview(&l.intent(&empty, 1));
    assert_eq!(answer, Err(Ok(Reason::BelowFloor)));
}

// ---- Prices ----

#[test]
fn prices_are_counted_up_to_the_last_second_and_the_last_unit() {
    let e = Env::default();
    let agree = |prices: &[(i128, u64)]| {
        let mut list = vec![&e];
        prices.iter().for_each(|(price, timestamp)| list.push_back(Price { price: *price, timestamp: *timestamp }));
        agree_on_price(&list, 1_000, 60, 150)
    };
    let now = |prices: &[i128]| agree(&prices.iter().map(|p| (*p, 1_000)).collect::<std::vec::Vec<_>>());
    assert_eq!(agree(&[(100, 1_000), (100, 940)]), Ok(100));
    assert_eq!(agree(&[(100, 1_000), (100, 939)]), Err(Reason::NoPriceQuorum));
    assert_eq!(now(&[1, 1]), Ok(1));
    assert_eq!(now(&[10_000, 10_150]), Ok(10_075));
    assert_eq!(now(&[10_151, 10_000]), Err(Reason::PricesDisagree));
    // Four feeds: the middle lies between the two inner ones, and more than half must be near it.
    assert_eq!(now(&[90_000, 10_000, 10_100, 10_050]), Ok(10_075));
    assert_eq!(now(&[90_000, 10_000, 10_100, 5_000]), Err(Reason::PricesDisagree));
    // Five feeds, with the two outer ones far away.
    assert_eq!(now(&[1, 10_000, 90_000, 10_150, 9_900]), Ok(10_000));
    assert_eq!(now(&[1, 10_000, 90_000, 10_151, 9_900]), Err(Reason::PricesDisagree));
    assert_eq!(now(&[i128::MAX, i128::MAX - 1]), Err(Reason::Overflow));
}

// ---- The policy ----

#[test]
fn a_policy_is_checked_term_by_term() {
    let l = Lab::new();
    let good = l.rule();
    let venues = |n: usize| {
        let mut list = vec![&l.env];
        (0..n).for_each(|_| list.push_back(l.venue(&l.pool_a)));
        list
    };
    let feeds = |n: usize| {
        let mut list = vec![&l.env];
        (0..n).for_each(|_| list.push_back(Address::generate(&l.env)));
        list
    };
    let publish = |p: &Policy| l.rules().try_publish_policy(&ROUTE, p);
    for bad in [
        Policy { token_out: good.token_in.clone(), ..good.clone() },
        Policy { venues: venues(0), ..good.clone() },
        Policy { venues: venues(9), ..good.clone() },
        Policy { feeds: feeds(1), ..good.clone() },
        Policy { feeds: feeds(6), ..good.clone() },
        Policy { feeds: vec![&l.env, l.feeds[0].clone(), l.feeds[1].clone(), l.feeds[0].clone()], ..good.clone() },
        Policy { max_amount_in: 0, ..good.clone() },
        Policy { window_budget: good.max_amount_in - 1, ..good.clone() },
        Policy { window_ledgers: 0, ..good.clone() },
        Policy { max_loss_bps: 10_000, ..good.clone() },
        Policy { max_feed_gap_bps: 10_000, ..good.clone() },
        Policy { max_feed_age_secs: 0, ..good.clone() },
    ] {
        assert_eq!(publish(&bad), Err(Ok(Reason::InvalidPolicy)));
    }
    let widest = Policy {
        venues: venues(8),
        feeds: feeds(5),
        max_amount_in: 1,
        window_budget: 1,
        window_ledgers: 1,
        max_loss_bps: 9_999,
        max_feed_gap_bps: 9_999,
        max_feed_age_secs: 1,
        ..good.clone()
    };
    assert_eq!(publish(&widest), Ok(Ok(2)));
    said(&l.env, &l.policy, PolicyPublished { route: ROUTE, revision: 2 });
    assert_eq!(l.rules().active_policy(&ROUTE), (2, widest));
    assert_eq!(publish(&Policy { feeds: feeds(2), ..good }), Ok(Ok(3)));
}

#[test]
fn a_pause_is_announced_and_holds_for_one_route() {
    let l = Lab::new();
    l.rules().pause_new_exposure(&ROUTE);
    said(&l.env, &l.policy, PauseChanged { route: ROUTE, paused: true });
    assert!(l.rules().is_paused(&ROUTE) && !l.rules().is_paused(&symbol_short!("HOME")));
    l.rules().resume_after_review(&ROUTE);
    said(&l.env, &l.policy, PauseChanged { route: ROUTE, paused: false });
    assert!(!l.rules().is_paused(&ROUTE));
}

#[test]
fn a_budget_is_spent_to_the_last_unit_and_refills_on_the_exact_ledger() {
    let l = Lab::new();
    let spend = |amount: i128| l.rules().try_consume_budget(&ROUTE, &amount);
    for wrong in [0, -1] {
        assert_eq!(spend(wrong), Err(Ok(Reason::BadAmount)));
    }
    assert_eq!(spend(250_000 * U + 1), Err(Ok(Reason::BudgetExhausted)));
    assert_eq!(spend(250_000 * U - 1), Ok(Ok(())));
    assert_eq!(l.rules().budget_left(&ROUTE), 1);
    pass(&l.env, 60);
    assert_eq!(spend(1), Ok(Ok(())));
    // The window is counted from the first spend, not from the last.
    pass(&l.env, 39);
    assert_eq!((l.rules().budget_left(&ROUTE), spend(1)), (0, Err(Ok(Reason::BudgetExhausted))));
    assert_eq!(spend(i128::MAX), Err(Ok(Reason::Overflow)));
    pass(&l.env, 1);
    assert_eq!((l.rules().budget_left(&ROUTE), spend(1)), (250_000 * U, Ok(Ok(()))));

    // A smaller budget than what was already spent leaves nothing, not less than nothing.
    spend(1_000 * U).unwrap().unwrap();
    l.rules().publish_policy(&ROUTE, &Policy { max_amount_in: 1, window_budget: 1, ..l.rule() });
    assert_eq!(l.rules().budget_left(&ROUTE), 0);
}

#[test]
fn a_policy_without_a_guard_or_a_route_says_so() {
    let l = Lab::new();
    let nowhere = symbol_short!("NOPE");
    assert_eq!(l.rules().try_active_policy(&nowhere), Err(Ok(Reason::UnknownRoute)));
    assert_eq!(l.rules().try_budget_left(&nowhere), Err(Ok(Reason::UnknownRoute)));
    assert_eq!(l.rules().try_consume_budget(&nowhere, &1), Err(Ok(Reason::UnknownRoute)));
    let fresh = orbit_policy::OrbitPolicyClient::new(&l.env, &l.env.register(orbit_policy::OrbitPolicy, (&l.admin,)))
        .try_consume_budget(&ROUTE, &1);
    assert_eq!(fresh, Err(Ok(Reason::NotAuthorized)));
}

// ---- The registry ----

#[test]
fn a_registry_needs_different_reporters_and_a_reachable_number_of_them() {
    let l = Lab::new();
    let (a, b) = (Address::generate(&l.env), Address::generate(&l.env));
    let (both, twice) = (vec![&l.env, a.clone(), b], vec![&l.env, a.clone(), a]);
    let make = |list: &soroban_sdk::Vec<Address>, threshold: u32, life: u32| {
        made(|| l.env.register(orbit_registry::OrbitRegistry, (list, threshold, life)))
    };
    assert!(make(&both, 2, 1) && make(&both, 1, 1));
    assert!(!make(&twice, 1, 1), "the same reporter twice");
    assert!(!make(&both, 0, 1), "nobody has to sign");
    assert!(!make(&both, 3, 1), "more than there are");
    assert!(!make(&both, 1, 0), "a report that never counts");
    let registry = l.env.register(orbit_registry::OrbitRegistry, (&both, 2u32, 1u32));
    let again = || orbit_registry::OrbitRegistry::__constructor(l.env.clone(), twice.clone(), 1, 1);
    assert_eq!(l.env.as_contract(&registry, again), Err(Reason::InvalidPolicy));
}

#[test]
fn a_report_counts_from_its_first_ledger_to_its_last() {
    let d = Desk::new();
    let lap = d.lap(Health::Returned, 1);
    let now = lap.measured_ledger;
    let report = |who: usize, o: &Observation| d.registry().try_report(&d.reporters[who], o);
    let longest = Observation { expires_ledger: now + 200, max_amount: 1, ..lap.clone() };
    assert_eq!(report(0, &longest), Ok(Ok(false)));
    let shortest = Observation { measured_ledger: now - 5, expires_ledger: now, ..lap.clone() };
    assert_eq!((report(0, &shortest), report(1, &shortest)), (Ok(Ok(false)), Ok(Ok(true))));
    said(&d.lab.env, &d.registry, LapPublished { route: ROUTE, observation: shortest.clone() });

    // One lap per ledger: the same moment cannot be told twice.
    let again = Observation { health: Health::Stuck, expires_ledger: now + 1, ..shortest };
    assert_eq!(report(2, &again), Err(Ok(Reason::StaleObservation)));
    assert_eq!(report(1, &longest), Ok(Ok(true)));
}

/// This is how the contract behaves, not how it was meant to. Its call to `extend_ttl` never makes a new vote live
/// longer, so the network's own 720 ledgers decide, although our reports may live for up to 17,280.
#[test]
fn a_vote_is_lost_after_720_ledgers_even_if_the_report_still_lives() {
    for (wait, still_counts) in [(719, true), (720, false), (17_280, false)] {
        let env = Env::default();
        env.mock_all_auths();
        // What the test network said on 26 December 2026.
        env.ledger().with_mut(|l| {
            l.sequence_number = 6_458_312;
            l.min_temp_entry_ttl = 720;
            l.min_persistent_entry_ttl = 120_960;
            l.max_entry_ttl = 3_110_400;
        });
        let (first, second) = (Address::generate(&env), Address::generate(&env));
        let both = vec![&env, first.clone(), second.clone()];
        let registry = env.register(orbit_registry::OrbitRegistry, (both, 2u32, 17_280u32));
        let registry = orbit_registry::OrbitRegistryClient::new(&env, &registry);
        let lap = Observation {
            route: ROUTE,
            max_amount: 1,
            health: Health::Returned,
            measured_ledger: 6_458_312,
            expires_ledger: 6_458_312 + 17_280,
            digest: BytesN::from_array(&env, &[1; 32]),
        };
        assert!(!registry.report(&first, &lap));
        pass(&env, wait);
        assert_eq!(registry.report(&second, &lap), still_counts, "after {wait} ledgers");
        // A lost vote does no other harm: signing once more is enough.
        assert!(still_counts || registry.report(&first, &lap));
    }
}

// ---- The treasury ----

#[test]
fn the_treasury_trusts_a_lap_to_its_last_ledger_and_last_unit() {
    let d = Desk::new();
    let now = d.lab.env.ledger().sequence();
    let lap = d.lap(Health::Returned, 100);
    d.publish(&lap);
    d.assert_blocked(101, Reason::SizeNotCovered);
    assert_eq!(d.treasury().trade(&d.intent(100)), Decision::Accepted);
    d.later(50);
    assert_eq!(d.treasury().trade(&d.intent(1)), Decision::Accepted);
    d.later(1);
    d.assert_blocked(1, Reason::StaleObservation);

    // This one runs out before it gets too old.
    d.publish(&Observation { measured_ledger: now + 51, expires_ledger: now + 61, ..lap });
    d.later(10);
    assert_eq!(d.treasury().trade(&d.intent(1)), Decision::Accepted);
    d.later(1);
    d.assert_blocked(1, Reason::StaleObservation);
}

/// A guard whose answer is not the one we know.
#[contract]
struct OddGuard;
#[contractimpl]
impl OddGuard {
    pub fn preview(_env: Env, _intent: Intent) -> u32 {
        1
    }
}

#[test]
fn the_treasury_does_not_trade_when_it_cannot_read_the_floor() {
    let d = Desk::new();
    let e = &d.lab.env;
    let guard = e.register(OddGuard, ());
    let treasury = e.register(orbit_consumer::OrbitConsumer, (&d.owner, &guard, &d.registry, 50u32));
    d.publish(&d.lap(Health::Returned, 1_000));
    let order = Intent { owner: treasury.clone(), recipient: treasury.clone(), ..d.intent(1) };
    let answer = orbit_consumer::OrbitConsumerClient::new(e, &treasury).try_trade(&order);
    assert_eq!(answer, Err(Ok(Reason::BelowFloor)));
}

#[test]
fn the_treasury_trades_only_for_itself_and_says_what_it_did() {
    let d = Desk::new();
    let (e, treasury) = (&d.lab.env, d.treasury());
    d.assert_blocked(3, Reason::NoObservation);
    treasury.trade(&d.intent(3));
    said(e, &d.treasury, TradeDecision { route: ROUTE, amount_in: 3 * U, code: 21 });
    d.publish(&d.lap(Health::Returned, 100));
    treasury.trade(&d.intent(4));
    said(e, &d.treasury, TradeDecision { route: ROUTE, amount_in: 4 * U, code: 0 });
    for other in
        [Intent { owner: d.lab.judge.clone(), ..d.intent(1) }, Intent { recipient: d.lab.judge.clone(), ..d.intent(1) }]
    {
        assert_eq!(treasury.try_trade(&other), Err(Ok(Reason::NotAuthorized)));
    }
    // The guard's own no undoes the whole call.
    let before = d.lab.balances(&d.treasury);
    let dear = Intent { min_out: 2 * U, ..d.intent(1) };
    assert_eq!(treasury.try_trade(&dear), Err(Ok(Reason::BelowFloor)));
    assert_eq!(before, d.lab.balances(&d.treasury));
}

#[test]
fn an_agent_may_use_its_whole_mandate_and_no_more() {
    let d = Desk::new();
    let (e, treasury) = (&d.lab.env, d.treasury());
    d.publish(&d.lap(Health::Returned, 100));
    let now = e.ledger().sequence();
    let mandate =
        Mandate { agent: Address::generate(e), max_amount: 10 * U, budget_left: 15 * U, expires_ledger: now + 1 };
    treasury.appoint(&mandate);
    said(e, &d.treasury, MandateChanged { mandate: Some(mandate.clone()) });
    let asks = |amount_in: i128| treasury.try_trade_as_agent(&mandate.agent, &Intent { amount_in, ..d.intent(1) });
    assert_eq!(asks(0), Err(Ok(Reason::BadAmount)));
    assert_eq!(asks(10 * U + 1), Err(Ok(Reason::TooLarge)));
    assert_eq!(asks(10 * U), Ok(Ok(Decision::Accepted)));
    assert_eq!(asks(5 * U + 1), Err(Ok(Reason::BudgetExhausted)));
    d.later(1);
    assert_eq!(asks(5 * U), Ok(Ok(Decision::Accepted)));
    assert_eq!(treasury.mandate(), Some(Mandate { budget_left: 0, ..mandate.clone() }));
    treasury.dismiss();
    said(e, &d.treasury, MandateChanged { mandate: None });
    treasury.appoint(&Mandate { max_amount: 1, budget_left: 1, expires_ledger: now + 2, ..mandate });
}

// ---- The agent's limit ----

#[test]
fn the_agents_limit_gives_its_own_number_for_every_no() {
    let a = Agent::new();
    let install = |limits: &Limits, change: fn(&mut ContextRule)| {
        let mut rule = a.rule.clone();
        rule.id = 4;
        change(&mut rule);
        a.client().try_install(limits, &rule, &a.account)
    };
    let own_shop = Limits { shop: a.account.clone(), per_payment: 1, total: 1 };
    assert_eq!(install(&a.limits(0, 50), |_| {}), Err(Ok(code(401))));
    assert_eq!(install(&a.limits(2, 1), |_| {}), Err(Ok(code(401))));
    assert_eq!(install(&own_shop, |_| {}), Err(Ok(code(401))));
    assert_eq!(install(&a.limits(1, 1), |r| r.valid_until = None), Err(Ok(code(401))));
    assert_eq!(install(&a.limits(1, 1), |r| r.context_type = ContextRuleType::Default), Err(Ok(code(401))));
    assert_eq!(install(&a.limits(1, 1), |r| r.id = 3), Err(Ok(code(402))));
    assert_eq!(install(&a.limits(1, 1), |_| {}), Ok(Ok(())));

    let coin = a.coin.clone();
    let ask = |contract: &Address, name, args: soroban_sdk::Vec<soroban_sdk::Val>| {
        let context = Context::Contract(ContractContext { contract: contract.clone(), fn_name: name, args });
        a.client().try_enforce(&context, &a.rule.signers, &a.rule, &a.account)
    };
    let pay = |from: &Address, to: &Address, amount: i128| {
        ask(&coin, symbol_short!("transfer"), (from.clone(), to.clone(), amount).into_val(&a.env))
    };
    let other = Address::generate(&a.env);
    let whole = |amount: i128| (a.account.clone(), a.shop.clone(), amount).into_val(&a.env);
    assert_eq!(ask(&other, symbol_short!("transfer"), whole(1)), Err(Ok(code(404))));
    assert_eq!(ask(&coin, symbol_short!("approve"), whole(1)), Err(Ok(code(404))));
    let four = (a.account.clone(), a.shop.clone(), 1i128, 1i128).into_val(&a.env);
    assert_eq!(ask(&coin, symbol_short!("transfer"), four), Err(Ok(code(404))));
    let two = (a.account.clone(), a.shop.clone()).into_val(&a.env);
    assert_eq!(ask(&coin, symbol_short!("transfer"), two), Err(Ok(code(404))));
    let text = (a.account.clone(), a.shop.clone(), symbol_short!("all")).into_val(&a.env);
    assert_eq!(ask(&coin, symbol_short!("transfer"), text), Err(Ok(code(404))));
    assert_eq!(pay(&other, &a.shop, 1), Err(Ok(code(404))));
    assert_eq!(pay(&a.account, &a.shop, 0), Err(Ok(code(404))));
    assert_eq!(pay(&a.account, &other, 1), Err(Ok(code(405))));
    assert_eq!(pay(&a.account, &a.shop, 31), Err(Ok(code(406))));
    assert_eq!(pay(&a.account, &a.shop, 30), Ok(Ok(())));
    said(&a.env, &a.limit, Paid { account: a.account.clone(), rule: 3, amount: 30, spent: 30 });
    assert_eq!(pay(&a.account, &a.shop, 21), Err(Ok(code(407))));
    assert_eq!(pay(&a.account, &a.shop, 20), Ok(Ok(())));
    said(&a.env, &a.limit, Paid { account: a.account.clone(), rule: 3, amount: 20, spent: 50 });
    assert_eq!(pay(&a.account, &a.shop, 1), Err(Ok(code(407))));

    let context = Context::Contract(ContractContext {
        contract: coin.clone(),
        fn_name: symbol_short!("transfer"),
        args: whole(1),
    });
    assert_eq!(a.client().try_enforce(&context, &vec![&a.env], &a.rule, &a.account), Err(Ok(code(408))));
    a.client().uninstall(&a.rule, &a.account);
    assert_eq!(a.client().allowance(&a.account, &3), None);
    assert_eq!(pay(&a.account, &a.shop, 1), Err(Ok(code(403))));
    assert_eq!(a.client().try_uninstall(&a.rule, &a.account), Err(Ok(code(403))));
}

// ---- The Soroswap venue ----

#[test]
fn the_soroswap_venue_says_why_it_will_not_trade() {
    let s = swap();
    let v = SoroswapVenueClient::new(&s.env, &s.venue);
    let friend = Address::generate(&s.env);
    let trade = |amount: i128, floor: i128| v.try_swap(&s.user, &s.t0, &amount, &floor, &friend);
    assert_eq!(v.pair(), s.pair);
    assert_eq!(v.try_quote(&friend, &1), Err(Ok(Reason::WrongAsset)));
    assert_eq!(v.try_quote(&s.t0, &0), Err(Ok(Reason::BadAmount)));
    // The fee is rounded up, so one unit buys nothing.
    assert_eq!((v.quote(&s.t0, &1), trade(1, 0)), (0, Err(Ok(Reason::BelowFloor))));
    assert_eq!(trade(10_000_000, 22_085_783), Err(Ok(Reason::BelowFloor)));
    FakePairClient::new(&s.env, &s.pair).cheat(&1);
    assert_eq!(trade(10_000_000, 22_085_782), Err(Ok(Reason::ShortDelivery)));
    // It reports what arrived. The pool promised one more.
    assert_eq!(trade(10_000_000, 22_085_781), Ok(Ok(22_085_781)));
    assert_eq!(TokenClient::new(&s.env, &s.t1).balance(&friend), 22_085_781);
    // As if the pool had been given new code since it was reviewed.
    s.env.as_contract(&s.venue, || {
        s.env.storage().instance().set(&vec![&s.env, symbol_short!("Code")], &BytesN::from_array(&s.env, &[7; 32]))
    });
    assert_eq!(v.try_quote(&s.t0, &1), Err(Ok(Reason::VenueCodeChanged)));
    assert_eq!(trade(10, 0), Err(Ok(Reason::VenueCodeChanged)));
}

#[test]
fn the_soroswap_venue_needs_a_pool_with_money_on_both_sides() {
    let s = swap();
    let token = |t: &Address| StellarAssetClient::new(&s.env, t).address.clone();
    let empty = s.env.register(FakePair, (token(&s.t0), token(&s.t1)));
    let venue = s.env.register(SoroswapVenue, (&empty, common::code(&empty)));
    let v = SoroswapVenueClient::new(&s.env, &venue);
    for one_side in [&s.t0, &s.t1] {
        assert_eq!(v.try_quote(&s.t0, &10), Err(Ok(Reason::BadAmount)));
        StellarAssetClient::new(&s.env, one_side).mint(&empty, &1);
        FakePairClient::new(&s.env, &empty).sync();
    }
    assert_eq!(v.quote(&s.t0, &10), 0);
    // Whatever the pool says that it holds. Its answers are not ours.
    let says = |held: (i128, i128)| s.env.as_contract(&empty, || s.env.storage().instance().set(&2u32, &held));
    says((0, 5));
    assert_eq!(v.try_quote(&s.t0, &10), Err(Ok(Reason::BadAmount)));
    says((i128::MAX, 5));
    assert_eq!(v.try_quote(&s.t0, &10), Err(Ok(Reason::Overflow)));
}

#[test]
fn the_soroswap_venue_takes_and_pays_only_what_was_agreed_both_ways() {
    let s = swap();
    let v = SoroswapVenueClient::new(&s.env, &s.venue);
    let has = |t: &Address, who: &Address| TokenClient::new(&s.env, t).balance(who);
    for (pays, gets) in [(&s.t0, &s.t1), (&s.t1, &s.t0)] {
        let friend = Address::generate(&s.env);
        let before = has(pays, &s.user);
        let out = v.swap(&s.user, pays, &U, &1, &friend);
        assert_eq!((has(pays, &s.user), has(pays, &friend), has(gets, &friend)), (before - U, 0, out));
    }
}

// ---- The lab's own contracts ----

#[test]
fn the_lab_pool_keeps_its_own_limits() {
    let l = Lab::new();
    let pool = l.pool(&l.pool_a);
    for wrong in [(-1, 1), (1, -1)] {
        assert_eq!(pool.try_deposit(&wrong.0, &wrong.1), Err(Ok(Reason::BadAmount)));
    }
    assert_eq!(pool.try_deposit(&i128::MAX, &0), Err(Ok(Reason::Overflow)));
    pool.deposit(&0, &0);
    pool.deposit(&3, &5);
    assert_eq!(pool.reserves(), (100_000 * U + 3, 100_000 * U + 5));
    assert_eq!(pool.try_set_short_delivery(&10_001), Err(Ok(Reason::BadAmount)));
    assert_eq!(pool.try_quote(&l.pool_a, &1), Err(Ok(Reason::WrongAsset)));
    // One unit buys nothing after the fee.
    assert_eq!(pool.try_swap(&l.judge, &l.usd, &1, &0, &l.judge), Err(Ok(Reason::BelowFloor)));

    // The full fault: the money goes in and nothing comes out.
    pool.set_short_delivery(&10_000);
    let friend = Address::generate(&l.env);
    let quoted = pool.quote(&l.usd, &U);
    assert_eq!(pool.swap(&l.judge, &l.usd, &U, &quoted, &friend), quoted);
    let swapped = lab_pool::Swapped { user: l.judge.clone(), token_in: l.usd.clone(), amount_in: U, delivered: 0 };
    said(&l.env, &l.pool_a, swapped);
    assert_eq!(pool.reserves(), (100_001 * U + 3, 100_000 * U + 5));
    assert_eq!(l.balances(&friend), (0, 0));

    // And back the other way, honest again.
    pool.set_short_delivery(&0);
    StellarAssetClient::new(&l.env, &l.eur).mint(&l.judge, &U);
    let out = pool.swap(&l.judge, &l.eur, &U, &0, &friend);
    assert_eq!(l.balances(&friend), (out, 0));
    assert_eq!(pool.reserves(), (100_001 * U + 3 - out, 100_001 * U + 5));

    // A coin that the pool has less of is worth more.
    pool.deposit(&0, &(100_000 * U));
    let (dollars, euros) = pool.reserves();
    let fair = |held_in, held_out| orbit_types::math::constant_product_out(U, held_in, held_out).unwrap();
    assert_eq!((pool.quote(&l.usd, &U), pool.quote(&l.eur, &U)), (fair(dollars, euros), fair(euros, dollars)));
}

#[test]
fn a_price_can_be_made_old_on_purpose() {
    let l = Lab::new();
    assert_eq!(l.feed(0).latest(), Price { price: U, timestamp: 1_800_000_000 });
    l.feed(0).set(&7, &60);
    assert_eq!(l.feed(0).latest(), Price { price: 7, timestamp: 1_799_999_940 });
}

#[test]
fn the_vault_follows_every_claim() {
    let l = Lab::new();
    let id = l.env.register(lab_vault::LabVault, (&l.admin, &l.usd));
    let vault = lab_vault::LabVaultClient::new(&l.env, &id);
    let told = |claim: i128| said(&l.env, &id, lab_vault::ClaimChanged { owner: l.judge.clone(), claim });
    for wrong in [0, -1] {
        assert_eq!(vault.try_supply(&l.judge, &wrong).unwrap_err().unwrap() as u32, 101);
        assert_eq!(vault.try_redeem(&l.judge, &wrong).unwrap_err().unwrap() as u32, 101);
    }
    vault.supply(&l.judge, &3);
    told(3);
    vault.supply(&l.judge, &4);
    told(7);
    assert_eq!(vault.redeem(&l.judge, &2), 5);
    told(5);
    assert_eq!(vault.try_redeem(&l.judge, &6).unwrap_err().unwrap() as u32, 103);
    vault.set_open(&false);
    assert_eq!(vault.try_redeem(&l.judge, &5).unwrap_err().unwrap() as u32, 102);
    vault.set_open(&true);
    assert_eq!((vault.redeem(&l.judge, &5), l.balances(&id).0), (0, 0));
}

#[test]
fn the_bridge_numbers_its_messages_and_burns_before_it_pays() {
    use lab_bridge::{Burned, Delivered, LabBridge, LabBridgeClient, Message};
    let l = Lab::new();
    let id = l.env.register(LabBridge, (&l.admin, &l.usd));
    let bridge = LabBridgeClient::new(&l.env, &id);
    StellarAssetClient::new(&l.env, &l.usd).mint(&id, &10);
    let far = Address::generate(&l.env);
    assert_eq!(bridge.sent(), 0);
    for wrong in [0, -1] {
        assert_eq!(bridge.try_send(&l.judge, &far, &wrong).unwrap_err().unwrap() as u32, 201);
    }
    assert_eq!(bridge.send(&l.judge, &far, &3), 1);
    said(&l.env, &id, Burned { id: 1, from: l.judge.clone(), amount: 3 });
    assert_eq!((bridge.send(&l.judge, &far, &4), bridge.sent()), (2, 2));
    assert_eq!((l.balances(&id).0, l.balances(&far).0), (10, 0));
    let message = Message { recipient: far.clone(), amount: 4, approved: false, delivered: false };
    assert_eq!(bridge.message(&2), Some(message.clone()));
    assert_eq!(bridge.try_approve(&3).unwrap_err().unwrap() as u32, 202);
    assert_eq!(bridge.try_deliver(&3).unwrap_err().unwrap() as u32, 202);
    assert_eq!(bridge.try_deliver(&2).unwrap_err().unwrap() as u32, 203);
    bridge.approve(&2);
    bridge.deliver(&2);
    said(&l.env, &id, Delivered { id: 2, to: far.clone(), amount: 4 });
    assert_eq!(bridge.message(&2), Some(Message { approved: true, delivered: true, ..message }));
    assert_eq!(bridge.try_deliver(&2).unwrap_err().unwrap() as u32, 204);
    assert_eq!((l.balances(&id).0, l.balances(&far).0), (6, 4));
}

#[test]
fn a_shop_gives_nothing_away_and_writes_the_sale_down() {
    use lab_shop::{LabShop, LabShopClient, Sale, Sold};
    let l = Lab::new();
    let make = |price: i128| made(|| l.env.register(LabShop, (&l.admin, &l.usd, price)));
    assert!(make(1) && !make(0) && !make(-1));
    let id = l.env.register(LabShop, (&l.admin, &l.usd, 5i128));
    let shop = LabShopClient::new(&l.env, &id);
    let order = BytesN::from_array(&l.env, &[1; 32]);
    assert_eq!(shop.sale(&order), None);
    let sale = Sale { buyer: l.judge.clone(), price: 5, ledger: 1_000 };
    assert_eq!(shop.pay(&l.judge, &order), sale);
    said(&l.env, &id, Sold { order: order.clone(), sale: sale.clone() });
    assert_eq!(shop.sale(&order), Some(sale));
    assert_eq!(shop.try_pay(&l.admin, &order).unwrap_err().unwrap() as u32, 301);
}

// ---- Nothing in use may be put away by the network ----

/// How many of this contract's lasting entries are now kept for the full thirty days.
fn kept(env: &Env, contract: &Address) -> usize {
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

#[test]
fn what_is_in_use_is_kept_for_thirty_days() {
    let l = Lab::new();
    let e = &l.env;
    let policy = || e.register(orbit_policy::OrbitPolicy, (&l.admin,));
    let client = |p: &Address| orbit_policy::OrbitPolicyClient::new(e, p);
    let (named, ruled, paused) = (policy(), policy(), policy());
    client(&named).set_guard(&l.guard);
    client(&ruled).publish_policy(&ROUTE, &l.rule());
    client(&paused).pause_new_exposure(&ROUTE);
    assert_eq!((kept(e, &named), kept(e, &ruled), kept(e, &paused)), (1, 3, 2));

    assert_eq!(kept(e, &l.guard), 0);
    l.guard().check_and_record(&l.intent(&l.pool_b, 1));
    assert_eq!(kept(e, &l.guard), 1);
    l.guard().execute_exact_in(&l.intent(&l.pool_b, 1));
    assert_eq!(kept(e, &l.guard), 3);

    // A trade is enough on its own.
    let other = Lab::new();
    other.guard().execute_exact_in(&other.intent(&other.pool_b, 1));
    assert_eq!(kept(&other.env, &other.guard), 3);

    // Spending keeps the rule itself alive, half a month after it was published.
    pass(e, TTL_TARGET - TTL_MIN + 1);
    assert_eq!(kept(e, &l.policy), 0);
    l.rules().consume_budget(&ROUTE, &1);
    assert_eq!(kept(e, &l.policy), 4);
}

#[test]
fn the_registry_and_the_treasury_are_kept_too() {
    let d = Desk::new();
    let e = &d.lab.env;
    let lap = d.lap(Health::Returned, 1_000);
    d.registry().report(&d.reporters[0], &lap);
    assert_eq!(kept(e, &d.registry), 1);
    d.registry().report(&d.reporters[1], &lap);
    assert_eq!(kept(e, &d.registry), 2);

    let acts: [&dyn Fn(&orbit_consumer::OrbitConsumerClient); 4] = [
        &|t| drop(t.try_trade(&Intent { owner: t.address.clone(), recipient: t.address.clone(), ..d.intent(2_000) })),
        &|t| t.appoint(&Mandate { agent: t.address.clone(), max_amount: 1, budget_left: 1, expires_ledger: 2_000 }),
        &|t| t.dismiss(),
        &|t| t.withdraw(&d.lab.usd, &d.owner, &0),
    ];
    for act in acts {
        let treasury = e.register(orbit_consumer::OrbitConsumer, (&d.owner, &d.lab.guard, &d.registry, 50u32));
        act(&orbit_consumer::OrbitConsumerClient::new(e, &treasury));
        assert_eq!(kept(e, &treasury), 1);
    }
    let a = Agent::new();
    assert_eq!(kept(&a.env, &a.limit), 1);
    pass(&a.env, TTL_TARGET - TTL_MIN + 1);
    assert_eq!(kept(&a.env, &a.limit), 0);
}

#[test]
fn the_venue_and_the_lab_are_kept_too() {
    let s = swap();
    SoroswapVenueClient::new(&s.env, &s.venue).swap(&s.user, &s.t0, &U, &0, &s.user);
    assert_eq!(kept(&s.env, &s.venue), 1);

    let l = Lab::new();
    let e = &l.env;
    let acts: [&dyn Fn(&lab_pool::LabPoolClient); 3] =
        [&|p| p.deposit(&1, &1), &|p| p.set_short_delivery(&1), &|p| p.drain(&1)];
    for act in acts {
        let pool = e.register(lab_pool::LabPool, (&l.admin, &l.usd, &l.eur));
        act(&l.pool(&pool));
        assert_eq!(kept(e, &pool), 1);
    }
    pass(e, TTL_TARGET - TTL_MIN + 1);
    assert_eq!(kept(e, &l.pool_a), 0);
    l.pool(&l.pool_a).swap(&l.judge, &l.usd, &U, &0, &l.judge);
    assert_eq!(kept(e, &l.pool_a), 1);
    assert_eq!(kept(e, &l.feeds[0]), 0);
    l.feed(0).set(&U, &0);
    assert_eq!(kept(e, &l.feeds[0]), 1);

    let (vault, closed) = (|| e.register(lab_vault::LabVault, (&l.admin, &l.usd)), false);
    let (saved, shut) = (vault(), vault());
    lab_vault::LabVaultClient::new(e, &saved).supply(&l.judge, &1);
    lab_vault::LabVaultClient::new(e, &shut).set_open(&closed);
    let bridge = e.register(lab_bridge::LabBridge, (&l.admin, &l.usd));
    lab_bridge::LabBridgeClient::new(e, &bridge).send(&l.judge, &l.judge, &1);
    let shop = e.register(lab_shop::LabShop, (&l.admin, &l.usd, 1i128));
    lab_shop::LabShopClient::new(e, &shop).pay(&l.judge, &BytesN::from_array(e, &[1; 32]));
    assert_eq!((kept(e, &saved), kept(e, &shut), kept(e, &bridge), kept(e, &shop)), (2, 1, 2, 2));
}
