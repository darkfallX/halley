//! The two contracts that touch other people's apps: the Soroswap adapter and the agent's limit.
use agent_limit::{AgentLimit, AgentLimitClient, ContextRule, ContextRuleType, Limits, Signer};
use soroban_sdk::{
    auth::{Context, ContractContext},
    contract, contractimpl, symbol_short,
    testutils::Address as _,
    token::{StellarAssetClient, TokenClient},
    vec, Address, BytesN, Env, Executable, IntoVal, String, Symbol,
};
use soroswap_venue::{SoroswapVenue, SoroswapVenueClient};

/// Behaves like Soroswap's pool: it pays first, then checks that enough came in after the fee.
#[contract]
struct FakePair;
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

struct Swap {
    env: Env,
    user: Address,
    t0: Address,
    t1: Address,
    pair: Address,
    venue: Address,
}
fn code(a: &Address) -> BytesN<32> {
    let Some(Executable::Wasm(code)) = a.executable() else { panic!("not a contract") };
    code
}
fn swap() -> Swap {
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

struct Agent {
    env: Env,
    account: Address,
    shop: Address,
    coin: Address,
    limit: Address,
    rule: ContextRule,
}
impl Agent {
    fn new() -> Agent {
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
    fn client(&self) -> AgentLimitClient<'_> {
        AgentLimitClient::new(&self.env, &self.limit)
    }
    fn limits(&self, per_payment: i128, total: i128) -> Limits {
        Limits { shop: self.shop.clone(), per_payment, total }
    }
    fn ask(&self, coin: &Address, name: Symbol, from: &Address, to: &Address, amount: i128) -> bool {
        let args = (from.clone(), to.clone(), amount).into_val(&self.env);
        let context = Context::Contract(ContractContext { contract: coin.clone(), fn_name: name, args });
        matches!(self.client().try_enforce(&context, &self.rule.signers, &self.rule, &self.account), Ok(Ok(())))
    }
    fn pay(&self, amount: i128) -> bool {
        self.ask(&self.coin, symbol_short!("transfer"), &self.account, &self.shop, amount)
    }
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
