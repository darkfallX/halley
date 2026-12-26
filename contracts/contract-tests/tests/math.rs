//! The arithmetic every contract shares, asked directly. The contracts check most of this themselves first, so from the
//! outside nobody would notice if it stopped here.
use orbit_types::{
    math::{agree_on_price, constant_product_out, mul_div_ceil, mul_div_floor},
    Price, Reason,
};
use soroban_sdk::{vec, Env};

const MAX: i128 = i128::MAX;

#[test]
fn a_share_is_never_taken_of_less_than_nothing() {
    for work in [mul_div_floor, mul_div_ceil] {
        for (a, b, d) in [(-1, 1, 1), (1, -1, 1), (1, 1, 0), (1, 1, -1)] {
            assert_eq!(work(a, b, d), Err(Reason::BadAmount), "{a} * {b} / {d}");
        }
        assert_eq!((work(0, 5, 1), work(5, 0, 1), work(6, 1, 3)), (Ok(0), Ok(0), Ok(2)));
        assert_eq!((work(MAX, 1, 1), work(MAX, 2, 2)), (Ok(MAX), Err(Reason::Overflow)));
    }
    assert_eq!((mul_div_floor(7, 1, 3), mul_div_ceil(7, 1, 3)), (Ok(2), Ok(3)));
}

#[test]
fn a_pool_needs_money_on_every_side_and_numbers_that_fit() {
    for (amount, held_in, held_out) in [(0, 9, 9), (9, 0, 9), (9, 9, 0), (-1, 9, 9), (9, -1, 9), (9, 9, -1)] {
        assert_eq!(constant_product_out(amount, held_in, held_out), Err(Reason::BadAmount));
    }
    assert_eq!((constant_product_out(1, 1, 1), constant_product_out(1, 1, 3)), (Ok(0), Ok(1)));
    // Too much paid in, too much altogether, and too much already there.
    for (amount, held_in, held_out) in [(MAX, 1, 1), (MAX / 1_000, 1, 2), (1, MAX, 1)] {
        assert_eq!(constant_product_out(amount, held_in, held_out), Err(Reason::Overflow));
    }
}

#[test]
fn prices_too_far_apart_to_compare_are_an_error() {
    let e = Env::default();
    let p = |price| Price { price, timestamp: 1 };
    assert_eq!(agree_on_price(&vec![&e, p(1), p(MAX)], 1, 0, 1), Err(Reason::Overflow));
    assert_eq!(agree_on_price(&vec![&e, p(MAX - 1), p(MAX)], 1, 0, 2), Err(Reason::Overflow));
}
