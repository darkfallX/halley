//! The two contracts that touch other people's apps: the Soroswap adapter and the agent's limit.
mod common;
use agent_limit::{ContextRule, ContextRuleType};
use common::*;
use soroban_sdk::{symbol_short, testutils::Address as _, token::TokenClient, Address, BytesN};
use soroswap_venue::{SoroswapVenue, SoroswapVenueClient};

#[test]
fn quotes_exactly_what_soroswaps_own_router_answered() {
    let s = swap();
    let v = SoroswapVenueClient::new(&s.env, &s.venue);
    // Both answers were read from the live test network router, with these same reserves.
    assert_eq!(v.quote(&s.t0, &10_000_000), 22_085_782);
    assert_eq!(v.quote(&s.t1, &100_000_000), 45_006_450);
    assert!(v.try_quote(&Address::generate(&s.env), &1).is_err());
    assert!(v.try_quote(&s.t0, &0).is_err());
}

#[test]
fn trades_both_ways_and_never_holds_the_coins() {
    let s = swap();
    let v = SoroswapVenueClient::new(&s.env, &s.venue);
    let held = |t: &Address, who: &Address| TokenClient::new(&s.env, t).balance(who);
    let out = v.swap(&s.user, &s.t0, &10_000_000, &22_085_782, &s.user);
    assert_eq!((out, held(&s.t0, &s.user), held(&s.t1, &s.user)), (22_085_782, 990_000_000, 1_022_085_782));
    let quote = v.quote(&s.t1, &out);
    assert_eq!(v.swap(&s.user, &s.t1, &out, &0, &s.user), quote);
    assert_eq!((held(&s.t0, &s.venue), held(&s.t1, &s.venue)), (0, 0));
}

#[test]
fn refuses_a_bad_price_a_short_payment_and_the_wrong_pool() {
    let s = swap();
    let v = SoroswapVenueClient::new(&s.env, &s.venue);
    assert!(v.try_swap(&s.user, &s.t0, &10_000_000, &22_085_783, &s.user).is_err());
    FakePairClient::new(&s.env, &s.pair).cheat(&1);
    assert!(v.try_swap(&s.user, &s.t0, &10_000_000, &22_085_782, &s.user).is_err());
    assert_eq!(TokenClient::new(&s.env, &s.t0).balance(&s.user), 1_000_000_000);
}

#[test]
#[should_panic]
fn cannot_be_made_for_a_pool_running_other_code() {
    let s = swap();
    s.env.register(SoroswapVenue, (&s.pair, BytesN::from_array(&s.env, &[7; 32])));
}

#[test]
fn an_agent_can_pay_within_its_limits_and_no_further() {
    let a = Agent::new();
    assert!(!a.pay(31), "more than one payment allows");
    assert!(a.pay(30));
    assert!(!a.pay(21), "more than the budget has left");
    assert!(a.pay(20));
    assert!(!a.pay(1), "the budget is gone");
    assert_eq!(a.client().allowance(&a.account, &3).unwrap().spent, 50);
}

#[test]
fn an_agent_can_do_nothing_but_pay_that_shop() {
    let a = Agent::new();
    let (pay, other) = (symbol_short!("transfer"), Address::generate(&a.env));
    assert!(!a.ask(&a.coin, pay.clone(), &a.account, &other, 1), "another shop");
    assert!(!a.ask(&other, pay.clone(), &a.account, &a.shop, 1), "another coin");
    assert!(!a.ask(&a.coin, symbol_short!("approve"), &a.account, &a.shop, 1), "an approval");
    assert!(!a.ask(&a.coin, pay.clone(), &other, &a.shop, 1), "someone else's money");
    assert!(!a.pay(0) && !a.pay(-5), "not an amount");
    assert!(a.pay(1), "and it still works");
}

#[test]
fn a_rule_without_an_end_or_a_named_coin_is_not_accepted() {
    let a = Agent::new();
    let fresh = |change: fn(&mut ContextRule)| {
        let mut rule = a.rule.clone();
        rule.id = 4;
        change(&mut rule);
        a.client().try_install(&a.limits(30, 50), &rule, &a.account).is_ok()
    };
    assert!(!fresh(|r| r.valid_until = None));
    assert!(!fresh(|r| r.context_type = ContextRuleType::Default));
    assert!(fresh(|_| {}));
    let mut rule = a.rule.clone();
    rule.id = 5;
    assert!(a.client().try_install(&a.limits(51, 50), &rule, &a.account).is_err());
    assert!(
        a.client().try_install(&a.limits(30, 50), &a.rule, &a.account).is_err(),
        "it cannot be reset by installing twice"
    );
}

#[test]
fn removing_the_rule_ends_the_permission() {
    let a = Agent::new();
    assert!(a.pay(1));
    a.client().uninstall(&a.rule, &a.account);
    assert!(!a.pay(1));
    assert!(a.client().try_uninstall(&a.rule, &a.account).is_err());
}

#[test]
fn only_the_account_itself_may_use_its_allowance() {
    let a = Agent::new();
    a.env.set_auths(&[]);
    assert!(!a.pay(1));
    assert!(a.client().try_uninstall(&a.rule, &a.account).is_err());
}
