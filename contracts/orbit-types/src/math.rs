//! Integer arithmetic. Amounts received round down, amounts required round up.
use crate::{Price, Reason, BPS, PRICE_SCALE};
use soroban_sdk::Vec;

pub fn mul_div_floor(a: i128, b: i128, d: i128) -> Result<i128, Reason> {
    if a < 0 || b < 0 || d <= 0 {
        return Err(Reason::BadAmount);
    }
    Ok(a.checked_mul(b).ok_or(Reason::Overflow)? / d)
}

pub fn mul_div_ceil(a: i128, b: i128, d: i128) -> Result<i128, Reason> {
    if a < 0 || b < 0 || d <= 0 {
        return Err(Reason::BadAmount);
    }
    let n = a.checked_mul(b).ok_or(Reason::Overflow)?;
    Ok(n / d + if n % d == 0 { 0 } else { 1 })
}

/// Output of a constant-product pool with a 0.30% fee kept in the pool.
pub fn constant_product_out(amount_in: i128, reserve_in: i128, reserve_out: i128) -> Result<i128, Reason> {
    if amount_in <= 0 || reserve_in <= 0 || reserve_out <= 0 {
        return Err(Reason::BadAmount);
    }
    let with_fee = amount_in.checked_mul(997).ok_or(Reason::Overflow)?;
    let top = with_fee.checked_mul(reserve_out).ok_or(Reason::Overflow)?;
    let bottom = reserve_in.checked_mul(1000).and_then(|r| r.checked_add(with_fee)).ok_or(Reason::Overflow)?;
    Ok(top / bottom)
}

/// Fair output at the reference price, and the least the policy will accept.
pub fn reference_and_floor(
    amount_in: i128,
    price: i128,
    max_loss_bps: u32,
    min_out: i128,
) -> Result<(i128, i128), Reason> {
    let keep = BPS.checked_sub(max_loss_bps as i128).filter(|k| *k > 0).ok_or(Reason::InvalidPolicy)?;
    let reference = mul_div_ceil(amount_in, price, PRICE_SCALE)?;
    let floor = mul_div_ceil(reference, keep, BPS)?;
    Ok((reference, floor.max(min_out)))
}

/// Combines price feeds. Stale, future-dated and non-positive prices are ignored.
/// Two feeds must agree with each other. Three or more use the median, and a majority
/// of the fresh feeds must sit within `max_gap_bps` of it.
pub fn agree_on_price(prices: &Vec<Price>, now: u64, max_age: u64, max_gap_bps: u32) -> Result<i128, Reason> {
    let mut fresh: Vec<i128> = Vec::new(prices.env());
    for p in prices.iter() {
        if p.price > 0 && p.timestamp <= now && now - p.timestamp <= max_age {
            let at = fresh.iter().position(|v| v > p.price).unwrap_or(fresh.len() as usize);
            fresh.insert(at as u32, p.price);
        }
    }
    let n = fresh.len();
    if n < 2 {
        return Err(Reason::NoPriceQuorum);
    }
    let within = |low: i128, high: i128| -> Result<bool, Reason> {
        let gap = (high - low).checked_mul(BPS).ok_or(Reason::Overflow)?;
        Ok(gap <= low.checked_mul(max_gap_bps as i128).ok_or(Reason::Overflow)?)
    };
    let (a, b) = (fresh.get_unchecked((n - 1) / 2), fresh.get_unchecked(n / 2));
    let middle = a + (b - a) / 2;
    if n == 2 {
        return if within(a, b)? { Ok(middle) } else { Err(Reason::PricesDisagree) };
    }
    let mut agreeing = 0;
    for v in fresh.iter() {
        if within(v.min(middle), v.max(middle))? {
            agreeing += 1;
        }
    }
    if agreeing > n / 2 && agreeing >= 2 {
        Ok(middle)
    } else {
        Err(Reason::PricesDisagree)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use soroban_sdk::{vec, Env};

    const U: i128 = 10_000_000;

    #[test]
    fn matches_every_value_in_the_fixed_test_case() {
        // (Input units, pool A output, pool B output) in base units.
        for (units, a, b) in [
            (1, 9_969_900, 9_969_990),
            (100, 996_006_981, 996_900_609),
            (1_000, 9_871_580_343, 9_960_069_810),
            (10_000, 90_661_089_388, 98_715_803_439),
            (100_000, 499_248_873_309, 906_610_893_880),
            (1_000_000, 908_842_297_174, 4_992_488_733_099),
        ] {
            assert_eq!(constant_product_out(units * U, 100_000 * U, 100_000 * U), Ok(a));
            assert_eq!(constant_product_out(units * U, 1_000_000 * U, 1_000_000 * U), Ok(b));
        }
    }

    #[test]
    fn a_pool_never_gives_away_value() {
        let (mut x, mut y) = (100_000 * U, 100_000 * U);
        for i in 1..500i128 {
            let amount = (i * 7_919 * 104_729) % (5_000 * U) + 1;
            let before = x * y;
            let out = constant_product_out(amount, x, y).unwrap();
            (x, y) = if i % 2 == 0 { (x + amount, y - out) } else { (y - out, x + amount) };
            assert!(x * y >= before);
        }
    }

    #[test]
    fn floors_round_against_the_trade() {
        assert_eq!(reference_and_floor(10_000 * U, U, 300, 0), Ok((10_000 * U, 9_700 * U)));
        assert_eq!(reference_and_floor(1, U, 300, 0), Ok((1, 1)));
        assert_eq!(reference_and_floor(10_000 * U, U, 300, 9_800 * U), Ok((10_000 * U, 9_800 * U)));
        assert_eq!(reference_and_floor(U, U, 10_000, 0), Err(Reason::InvalidPolicy));
        assert_eq!(reference_and_floor(i128::MAX, U, 300, 0), Err(Reason::Overflow));
    }

    #[test]
    fn price_agreement() {
        let e = Env::default();
        let p = |price, timestamp| Price { price, timestamp };
        let go = |v: Vec<Price>| agree_on_price(&v, 1_000, 60, 150);
        assert_eq!(go(vec![&e, p(U, 1_000), p(U + 100_000, 990)]), Ok(U + 50_000));
        assert_eq!(go(vec![&e, p(U, 1_000)]), Err(Reason::NoPriceQuorum));
        assert_eq!(go(vec![&e, p(U, 1_000), p(U, 900)]), Err(Reason::NoPriceQuorum)); // stale
        assert_eq!(go(vec![&e, p(U, 1_000), p(U, 1_001)]), Err(Reason::NoPriceQuorum)); // from the future
        assert_eq!(go(vec![&e, p(U, 1_000), p(0, 1_000)]), Err(Reason::NoPriceQuorum));
        assert_eq!(go(vec![&e, p(U, 1_000), p(U * 2, 1_000)]), Err(Reason::PricesDisagree));
        // February's shape: one feed jumps about 100x while two stay put.
        assert_eq!(go(vec![&e, p(1_067_373_000, 1_000), p(10_574_000, 1_000), p(10_574_000, 1_000)]), Ok(10_574_000));
        assert_eq!(go(vec![&e, p(U, 1_000), p(U * 2, 1_000), p(U * 4, 1_000)]), Err(Reason::PricesDisagree));
    }
}
