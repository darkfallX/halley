//! The Aquarius adapter, against a small pool that answers the way Aquarius's own pools do.
mod common;
use aquarius_venue::{AquariusVenue, AquariusVenueClient};
use common::*;
use orbit_types::Reason;
use soroban_sdk::{symbol_short, testutils::Address as _, vec, Address, BytesN};

#[test]
fn the_aquarius_venue_asks_the_pool_the_right_way_round() {
    let a = Aqua::new();
    // Both answers were read from the live pool, with these same reserves.
    assert_eq!(a.adapter().quote(&a.t0, &10_000_000), 25_582_977);
    assert_eq!(a.adapter().quote(&a.t1, &100_000_000), 38_854_175);
    assert_eq!(a.adapter().pool(), a.pool);
}

#[test]
fn the_aquarius_venue_takes_and_pays_only_what_was_agreed_both_ways() {
    let a = Aqua::new();
    for (pays, gets) in [(&a.t0, &a.t1), (&a.t1, &a.t0)] {
        let friend = Address::generate(&a.env);
        for to in [&a.user, &friend] {
            let (paid, got) = (a.has(pays, &a.user), a.has(gets, to));
            let quoted = a.adapter().quote(pays, &U);
            assert_eq!(a.adapter().swap(&a.user, pays, &U, &quoted, to), quoted);
            assert_eq!((paid - a.has(pays, &a.user), a.has(gets, to) - got), (U, quoted));
        }
        assert_eq!((a.has(pays, &a.venue), a.has(gets, &a.venue)), (0, 0), "it never holds the coins");
    }
}

#[test]
fn the_aquarius_venue_says_why_it_will_not_trade() {
    let a = Aqua::new();
    let v = a.adapter();
    let friend = Address::generate(&a.env);
    let trade = |amount: i128, floor: i128| v.try_swap(&a.user, &a.t0, &amount, &floor, &friend);
    assert_eq!(v.try_quote(&friend, &1), Err(Ok(Reason::WrongAsset)));
    for amount in [0, -1] {
        assert_eq!(v.try_quote(&a.t0, &amount), Err(Ok(Reason::BadAmount)));
        assert_eq!(trade(amount, 0), Err(Ok(Reason::BadAmount)));
    }
    // One unit buys nothing after the fee.
    assert_eq!((v.quote(&a.t0, &1), trade(1, 0)), (0, Err(Ok(Reason::BelowFloor))));
    let quoted = v.quote(&a.t0, &U);
    assert_eq!(trade(U, quoted + 1), Err(Ok(Reason::BelowFloor)));
    let (paid, got) = (a.has(&a.t0, &a.user), a.has(&a.t1, &friend));
    a.fake().cheat(&1);
    assert_eq!(trade(U, quoted), Err(Ok(Reason::ShortDelivery)));
    assert_eq!((a.has(&a.t0, &a.user), a.has(&a.t1, &friend)), (paid, got), "a short payment is undone");
    // It reports what arrived. The pool promised one more.
    assert_eq!(trade(U, quoted - 1), Ok(Ok(quoted - 1)));
    assert_eq!(a.has(&a.t1, &friend) - got, quoted - 1);
}

#[test]
fn the_aquarius_venue_does_not_believe_an_impossible_pool() {
    let a = Aqua::new();
    let v = a.adapter();
    a.fake().say(&0);
    assert_eq!(v.try_swap(&a.user, &a.t0, &U, &0, &a.user), Err(Ok(Reason::BelowFloor)));
    a.fake().say(&u128::MAX);
    assert_eq!(v.try_quote(&a.t0, &U), Err(Ok(Reason::Overflow)));
    // A pool with nothing in it has no price.
    let empty = a.env.register(FakePool, (vec![&a.env, a.t0.clone(), a.t1.clone()],));
    let venue = a.env.register(AquariusVenue, (&empty, code(&empty)));
    assert_eq!(AquariusVenueClient::new(&a.env, &venue).try_quote(&a.t0, &U), Err(Ok(Reason::BadAmount)));
}

#[test]
fn the_aquarius_venue_stops_when_the_pool_gets_new_code() {
    let a = Aqua::new();
    a.env.as_contract(&a.venue, || {
        a.env.storage().instance().set(&vec![&a.env, symbol_short!("Code")], &BytesN::from_array(&a.env, &[7; 32]))
    });
    assert_eq!(a.adapter().try_quote(&a.t0, &U), Err(Ok(Reason::VenueCodeChanged)));
    assert_eq!(a.adapter().try_swap(&a.user, &a.t0, &U, &0, &a.user), Err(Ok(Reason::VenueCodeChanged)));
}

#[test]
#[should_panic]
fn the_aquarius_venue_cannot_be_made_for_other_code() {
    let a = Aqua::new();
    a.env.register(AquariusVenue, (&a.pool, BytesN::from_array(&a.env, &[7; 32])));
}

#[test]
#[should_panic]
fn the_aquarius_venue_cannot_be_made_for_three_coins() {
    let a = Aqua::new();
    let third = Address::generate(&a.env);
    let three = a.env.register(FakePool, (vec![&a.env, a.t0.clone(), a.t1.clone(), third],));
    a.env.register(AquariusVenue, (&three, code(&three)));
}
