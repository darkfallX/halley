//! Who has to sign what. Every call that changes something is tried with nobody's signature, with a stranger's,
//! and with the right one. Then we look at what was really signed. That matters because a call can also fail
//! deeper down: an exchange refuses an unsigned trade even if our own guard forgot to ask.
mod common;
use common::*;
use orbit_types::Health;
use soroban_sdk::{
    auth::{Context, ContractContext},
    symbol_short,
    testutils::{Address as _, AuthorizedFunction, AuthorizedInvocation, MockAuth, MockAuthInvoke},
    token::StellarAssetClient,
    Address, BytesN, Env, Error, IntoVal, Symbol, Val, Vec,
};

/// All calls of one contract, so that none can be forgotten.
struct Calls<'a> {
    env: &'a Env,
    contract: &'a Address,
    tried: std::vec::Vec<&'static str>,
}

impl<'a> Calls<'a> {
    fn of(env: &'a Env, contract: &'a Address) -> Calls<'a> {
        Calls { env, contract, tried: std::vec![] }
    }

    fn works(&self, name: &str, args: &Vec<Val>) -> bool {
        let name = Symbol::new(self.env, name);
        matches!(self.env.try_invoke_contract::<Val, Error>(self.contract, &name, args.clone()), Ok(Ok(_)))
    }

    /// `inside` names the deeper calls that the same signature covers.
    fn signed_by(&mut self, who: &Address, name: &'static str, args: impl IntoVal<Env, Vec<Val>>, inside: &str) {
        let (e, args) = (self.env, args.into_val(self.env));
        e.set_auths(&[]);
        assert!(!self.works(name, &args), "{name} with nobody's signature");
        let stranger = Address::generate(e);
        let invoke = MockAuthInvoke { contract: self.contract, fn_name: name, args: args.clone(), sub_invokes: &[] };
        e.mock_auths(&[MockAuth { address: &stranger, invoke: &invoke }]);
        assert!(!self.works(name, &args), "{name} with a stranger's signature");
        e.mock_all_auths();
        assert!(self.works(name, &args), "{name} with the right signature");

        let signed = e.auths();
        assert_eq!(signed.len(), 1, "{name} needs one signature");
        assert_eq!(&signed[0].0, who, "{name} is signed by somebody else");
        let this_call = (self.contract.clone(), Symbol::new(e, name), args);
        assert_eq!(signed[0].1.function, AuthorizedFunction::Contract(this_call), "{name} is not what was signed");
        assert_eq!(names(&signed[0].1.sub_invocations), inside, "inside {name}");
        self.tried.push(name);
    }

    fn open_to_all(&mut self, name: &'static str, args: impl IntoVal<Env, Vec<Val>>) {
        self.env.set_auths(&[]);
        assert!(self.works(name, &args.into_val(self.env)), "{name} should need no signature");
        self.env.mock_all_auths();
        self.tried.push(name);
    }

    /// Fails when the contract has a call that was not tried here.
    fn all_tried(mut self, source: &str) {
        let public = source.lines().filter_map(|l| l.strip_prefix("    pub fn ")?.split('(').next());
        let mut public: std::vec::Vec<_> = public.filter(|n| *n != "__constructor").collect();
        public.sort();
        self.tried.sort();
        assert_eq!(public, self.tried);
    }
}

fn names(calls: &[AuthorizedInvocation]) -> std::string::String {
    let one = |c: &AuthorizedInvocation| {
        let AuthorizedFunction::Contract((_, name, _)) = &c.function else { panic!("not a call") };
        if c.sub_invocations.is_empty() {
            name.to_string()
        } else {
            format!("{}({})", name.to_string(), names(&c.sub_invocations))
        }
    };
    calls.iter().map(one).collect::<std::vec::Vec<_>>().join(" ")
}

#[test]
fn policy() {
    let l = Lab::new();
    let (e, guard) = (&l.env, Address::generate(&l.env));
    let policy = e.register(orbit_policy::OrbitPolicy, (&l.admin,));
    let mut c = Calls::of(e, &policy);
    c.signed_by(&l.admin, "set_guard", (&guard,), "");
    c.signed_by(&l.admin, "publish_policy", (ROUTE, l.rule()), "");
    c.signed_by(&l.admin, "pause_new_exposure", (ROUTE,), "");
    c.signed_by(&l.admin, "resume_after_review", (ROUTE,), "");
    c.signed_by(&guard, "consume_budget", (ROUTE, U), "");
    c.open_to_all("active_policy", (ROUTE,));
    c.open_to_all("is_paused", (ROUTE,));
    c.open_to_all("budget_left", (ROUTE,));
    c.all_tried(include_str!("../../orbit-policy/src/lib.rs"));
}

#[test]
fn guard() {
    let l = Lab::new();
    let intent = l.intent(&l.pool_b, 10);
    let mut c = Calls::of(&l.env, &l.guard);
    c.open_to_all("preview", (intent.clone(),));
    c.signed_by(&l.judge, "check_and_record", (intent.clone(),), "");
    c.signed_by(&l.judge, "execute_exact_in", (intent,), "swap(transfer)");
    c.open_to_all("next_nonce", (&l.judge,));
    c.open_to_all("receipt", (&l.judge, 0u64));
    c.all_tried(include_str!("../../orbit-guard/src/lib.rs"));
}

#[test]
fn registry() {
    let d = Desk::new();
    let mut c = Calls::of(&d.lab.env, &d.registry);
    c.signed_by(&d.reporters[0], "report", (&d.reporters[0], d.lap(Health::Returned, 1)), "");
    c.open_to_all("latest", (ROUTE,));
    c.all_tried(include_str!("../../orbit-registry/src/lib.rs"));
}

#[test]
fn treasury() {
    let d = Desk::new();
    let e = &d.lab.env;
    let agent = Address::generate(e);
    d.publish(&d.lap(Health::Returned, 1_000));
    let mandate = orbit_consumer::Mandate {
        agent: agent.clone(),
        max_amount: 100 * U,
        budget_left: 100 * U,
        expires_ledger: 2_000,
    };
    let mut c = Calls::of(e, &d.treasury);
    c.signed_by(&d.owner, "trade", (d.intent(10),), "");
    c.signed_by(&d.owner, "appoint", (mandate,), "");
    c.signed_by(&agent, "trade_as_agent", (&agent, d.intent(10)), "");
    c.open_to_all("mandate", ());
    c.signed_by(&d.owner, "dismiss", (), "");
    c.signed_by(&d.owner, "withdraw", (&d.lab.usd, &d.owner, U), "");
    c.all_tried(include_str!("../../orbit-consumer/src/lib.rs"));
}

#[test]
fn agent_limit() {
    let a = Agent::new();
    let mut rule = a.rule.clone();
    rule.id = 4;
    let args = (a.account.clone(), a.shop.clone(), 1i128).into_val(&a.env);
    let payment =
        Context::Contract(ContractContext { contract: a.coin.clone(), fn_name: symbol_short!("transfer"), args });
    let mut c = Calls::of(&a.env, &a.limit);
    c.signed_by(&a.account, "install", (a.limits(30, 50), rule.clone(), &a.account), "");
    c.signed_by(&a.account, "enforce", (payment, rule.signers.clone(), rule.clone(), &a.account), "");
    c.open_to_all("allowance", (&a.account, 4u32));
    c.signed_by(&a.account, "uninstall", (rule, &a.account), "");
    c.all_tried(include_str!("../../agent-limit/src/lib.rs"));
}

#[test]
fn soroswap_venue() {
    let s = swap();
    let mut c = Calls::of(&s.env, &s.venue);
    c.open_to_all("pair", ());
    c.open_to_all("quote", (&s.t0, U));
    c.signed_by(&s.user, "swap", (&s.user, &s.t0, U, 0i128, &s.user), "transfer");
    c.all_tried(include_str!("../../soroswap-venue/src/lib.rs"));
}

#[test]
fn aquarius_venue() {
    let a = Aqua::new();
    let mut c = Calls::of(&a.env, &a.venue);
    c.open_to_all("pool", ());
    c.open_to_all("quote", (&a.t0, U));
    // To somebody else, the user signs that payment as well.
    let friend = Address::generate(&a.env);
    c.signed_by(&a.user, "swap", (&a.user, &a.t0, U, 0i128, &friend), "swap(transfer) transfer");
    c.all_tried(include_str!("../../aquarius-venue/src/lib.rs"));
}

#[test]
fn lab_pool() {
    let l = Lab::new();
    let mut c = Calls::of(&l.env, &l.pool_a);
    c.signed_by(&l.admin, "deposit", (U, U), "transfer transfer");
    c.signed_by(&l.admin, "set_short_delivery", (1u32,), "");
    c.signed_by(&l.admin, "drain", (1u32,), "");
    c.signed_by(&l.judge, "swap", (&l.judge, &l.usd, U, 0i128, &l.judge), "transfer");
    c.open_to_all("reserves", ());
    c.open_to_all("quote", (&l.usd, U));
    c.all_tried(include_str!("../../lab-pool/src/lib.rs"));
}

#[test]
fn lab_feed() {
    let l = Lab::new();
    let mut c = Calls::of(&l.env, &l.feeds[0]);
    c.signed_by(&l.admin, "set", (U, 0u64), "");
    c.open_to_all("latest", ());
    c.all_tried(include_str!("../../lab-feed/src/lib.rs"));
}

#[test]
fn lab_vault() {
    let l = Lab::new();
    let vault = l.env.register(lab_vault::LabVault, (&l.admin, &l.usd));
    let mut c = Calls::of(&l.env, &vault);
    c.signed_by(&l.judge, "supply", (&l.judge, 2 * U), "transfer");
    c.signed_by(&l.judge, "redeem", (&l.judge, U), "");
    c.signed_by(&l.admin, "set_open", (false,), "");
    c.open_to_all("claim", (&l.judge,));
    c.all_tried(include_str!("../../lab-vault/src/lib.rs"));
}

#[test]
fn lab_bridge() {
    let l = Lab::new();
    let bridge = l.env.register(lab_bridge::LabBridge, (&l.admin, &l.usd));
    StellarAssetClient::new(&l.env, &l.usd).mint(&bridge, &U);
    let mut c = Calls::of(&l.env, &bridge);
    c.signed_by(&l.judge, "send", (&l.judge, &l.admin, U), "burn");
    c.signed_by(&l.admin, "approve", (1u64,), "");
    c.open_to_all("deliver", (1u64,));
    c.open_to_all("message", (1u64,));
    c.open_to_all("sent", ());
    c.all_tried(include_str!("../../lab-bridge/src/lib.rs"));
}

#[test]
fn lab_shop() {
    let l = Lab::new();
    let shop = l.env.register(lab_shop::LabShop, (&l.admin, &l.usd, U));
    let order = BytesN::from_array(&l.env, &[1; 32]);
    let mut c = Calls::of(&l.env, &shop);
    c.signed_by(&l.judge, "pay", (&l.judge, order.clone()), "transfer");
    c.open_to_all("sale", (order,));
    c.all_tried(include_str!("../../lab-shop/src/lib.rs"));
}
