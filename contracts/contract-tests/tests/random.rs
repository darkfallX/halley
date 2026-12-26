//! Long random sequences: trades, broken exchanges, moving prices, pauses, new rules and time passing. After every
//! step four things must hold. No coin appears or disappears. What arrives is at least the floor. Spending stays
//! within the budget. A refusal changes nothing.
//! The numbers are the same on every run. `HALLEY_SEED=7 cargo test --test random` tries other ones.
mod common;
use common::*;
use orbit_types::{Decision, Health, Intent, Policy, Reason};
use soroban_sdk::{
    token::{StellarAssetClient, TokenClient},
    Address,
};

const SEQUENCES: u64 = 2;
const STEPS: u32 = 40;

/// A small xorshift generator, so that nothing has to be installed.
struct Dice(u64);
impl Dice {
    fn below(&mut self, n: i128) -> i128 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 >> 1) as i128 % n
    }
    fn one_in(&mut self, n: i128) -> bool {
        self.below(n) == 0
    }
    /// Half are of any size up to the largest, so that they use up the budget. The other half are mostly small.
    fn amount(&mut self, most: i128) -> i128 {
        if self.one_in(2) {
            return self.below(most) + 1;
        }
        let digits = self.below(12) as u32;
        (self.below(10i128.pow(digits + 1)) + 1).min(most)
    }
}

/// Everything a refusal must leave alone.
#[derive(Clone, Debug, PartialEq)]
struct State {
    coins: std::vec::Vec<(i128, i128)>,
    nonces: [u64; 2],
    budget_left: i128,
}

struct World {
    d: Desk,
    holders: [Address; 6],
}

impl World {
    fn new() -> World {
        let d = Desk::new();
        let l = &d.lab;
        l.env.cost_estimate().budget().reset_unlimited();
        StellarAssetClient::new(&l.env, &l.eur).mint(&l.judge, &(1_000_000 * U));
        let holders = [&l.admin, &l.judge, &l.pool_a, &l.pool_b, &l.pool_c, &d.treasury].map(|a| a.clone());
        World { holders, d }
    }
    fn state(&self) -> State {
        let l = &self.d.lab;
        State {
            coins: self.holders.iter().map(|h| l.balances(h)).collect(),
            nonces: [&l.judge, &self.d.treasury].map(|o| l.guard().next_nonce(o)),
            budget_left: l.rules().budget_left(&ROUTE),
        }
    }
}

fn total(s: &State) -> (i128, i128) {
    s.coins.iter().fold((0, 0), |sum, c| (sum.0 + c.0, sum.1 + c.1))
}

/// Our own count of what was spent, kept beside the contract's.
struct Spending {
    since: u32,
    spent: i128,
}

#[test]
fn no_random_sequence_makes_money_appear_or_breaks_a_limit() {
    let chosen: Option<u64> = std::env::var("HALLEY_SEED").ok().and_then(|s| s.parse().ok());
    let first = chosen.unwrap_or(1);
    let mut all = Count::default();
    for seed in first..first + SEQUENCES {
        // Only shown when the test fails.
        println!("HALLEY_SEED={seed}");
        sequence(seed, &mut all);
    }
    println!("{all:?}");
    // Another seed may have bad luck, which is no fault of the contracts.
    if chosen.is_none() {
        assert!(all.accepted > 8 && all.refused > 8, "the sequences hardly tried anything");
        assert!(all.over_budget > 2, "the budget was hardly reached, so nothing was learned about it");
    }
}

/// How the trades ended. `over_budget` are those of the refused ones that the guard refused for the budget.
#[derive(Debug, Default)]
struct Count {
    accepted: u32,
    refused: u32,
    over_budget: u32,
}

fn sequence(seed: u64, count: &mut Count) {
    let w = World::new();
    let (d, l) = (&w.d, &w.d.lab);
    let mut dice = Dice(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15));
    let mut rule = Policy { max_amount_in: 1_000 * U, window_budget: 1_500 * U, window_ledgers: 40, ..l.rule() };
    l.rules().publish_policy(&ROUTE, &rule);
    d.publish(&d.lap(Health::Returned, 800));
    let mut spending = Spending { since: 0, spent: 0 };
    let mut before = w.state();
    let everything = total(&before);

    for step in 0..STEPS {
        let now = l.env.ledger().sequence();
        let what = dice.below(12);
        println!("step {step}, ledger {now}, kind {what}");
        let mut traded = false;
        match what {
            0..=4 => {
                let approved = [&l.pool_a, &l.pool_b][dice.below(2) as usize];
                let venue = if dice.one_in(12) { &l.pool_c } else { approved };
                let mut intent = Intent { amount_in: dice.amount(1_005 * U), ..l.intent(venue, 1) };
                if dice.one_in(4) {
                    intent.min_out = intent.amount_in * (9_900 + dice.below(200)) / 10_000;
                }
                if dice.one_in(16) {
                    intent.nonce += 1;
                }
                let answer = l.guard().try_execute_exact_in(&intent);
                count.over_budget += (answer == Err(Ok(Reason::BudgetExhausted))) as u32;
                if let Ok(receipt) = answer {
                    let receipt = receipt.unwrap();
                    assert!(receipt.credit >= receipt.floor_out && receipt.credit >= intent.min_out);
                    assert_eq!(receipt.debit, intent.amount_in);
                    let (had, has) = (before.coins[1], l.balances(&l.judge));
                    assert_eq!(has, (had.0 - intent.amount_in, had.1 + receipt.credit), "the receipt is wrong");
                    traded = true;
                    spend(&mut spending, &rule, now, intent.amount_in);
                } else {
                    assert_eq!(before, w.state(), "a refusal changed something");
                }
            }
            5..=6 => {
                let intent = Intent { amount_in: dice.amount(1_000 * U), ..d.intent(1) };
                match d.treasury().try_trade(&intent) {
                    Ok(Ok(Decision::Accepted)) => {
                        traded = true;
                        spend(&mut spending, &rule, now, intent.amount_in);
                    }
                    _ => assert_eq!(before, w.state(), "a refusal changed something"),
                }
            }
            7 => {
                // Somebody else trades at the same exchange, without our guard.
                let pool = [&l.pool_a, &l.pool_b][dice.below(2) as usize];
                let coin = [&l.usd, &l.eur][dice.below(2) as usize];
                let _ = l.pool(pool).try_swap(&l.admin, coin, &dice.amount(500 * U), &0, &l.admin);
            }
            8 => {
                let pool = [&l.pool_a, &l.pool_b][dice.below(2) as usize];
                let short = if dice.one_in(3) { dice.below(600) as u32 } else { 0 };
                l.pool(pool).set_short_delivery(&short);
                l.rules().resume_after_review(&ROUTE);
            }
            9 => {
                let price = U + dice.below(200_000) - 100_000;
                l.feed(0).set(&price, &0);
                let gap = if dice.one_in(4) { 200_000 } else { 100_000 };
                l.feed(1).set(&(price + dice.below(gap)), &(dice.below(63) as u64));
            }
            10 if dice.one_in(3) || l.rules().is_paused(&ROUTE) => {
                if l.rules().is_paused(&ROUTE) {
                    l.rules().resume_after_review(&ROUTE)
                } else {
                    l.rules().pause_new_exposure(&ROUTE);
                    assert!(l.guard().try_execute_exact_in(&l.intent(&l.pool_b, 1)).is_err(), "traded while paused");
                }
            }
            10 => {
                rule.window_budget = 1_000 * U + dice.amount(1_000 * U);
                l.rules().publish_policy(&ROUTE, &rule);
            }
            _ => {
                d.later(1 + dice.below(8) as u32);
                l.rules().resume_after_review(&ROUTE);
                let health = if dice.one_in(4) { Health::Stuck } else { Health::Returned };
                d.publish(&d.lap(health, 800));
            }
        }
        if what <= 6 {
            count.accepted += traded as u32;
            count.refused += !traded as u32;
        }
        let after = w.state();
        assert_eq!(total(&after), everything, "a coin appeared or disappeared");
        for pool in [&l.pool_a, &l.pool_b, &l.pool_c] {
            assert_eq!(l.pool(pool).reserves(), l.balances(pool), "a pool's own books are wrong");
        }
        let fresh = l.env.ledger().sequence() - spending.since >= rule.window_ledgers;
        let spent = if fresh { 0 } else { spending.spent };
        assert_eq!(after.budget_left, (rule.window_budget - spent).max(0), "the budget is counted wrong");
        assert_eq!(after.nonces.iter().sum::<u64>(), before.nonces.iter().sum::<u64>() + traded as u64);
        before = after;
    }
    assert_eq!(TokenClient::new(&l.env, &l.usd).balance(&l.guard), 0);
}

fn spend(s: &mut Spending, rule: &Policy, now: u32, amount: i128) {
    if s.spent == 0 || now - s.since >= rule.window_ledgers {
        *s = Spending { since: now, spent: 0 };
    }
    s.spent += amount;
    assert!(s.spent <= rule.window_budget, "more was spent than the budget allows");
}
