#![no_std]
//! A rule for OpenZeppelin smart accounts: an agent may pay one shop, in one coin, up to a
//! limit each time and a limit in total. Everything else the agent asks for is refused.
//! The account ends the permission itself, by its expiry or by removing the rule.
use orbit_types::{TTL_MIN, TTL_TARGET};
use soroban_sdk::{
    auth::{Context, ContractContext},
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, symbol_short, Address, Bytes,
    BytesN, Env, String, TryFromVal, Vec,
};

/// These three types are OpenZeppelin's (stellar-accounts v0.8.0), written out so that this
/// contract does not depend on another version of the Soroban SDK.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Signer {
    Delegated(Address),
    External(Address, Bytes),
}
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ContextRuleType {
    Default,
    CallContract(Address),
    CreateContract(BytesN<32>),
    CreateContractExternalRef(Address, String),
}
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct ContextRule {
    pub id: u32,
    pub context_type: ContextRuleType,
    pub name: String,
    pub signers: Vec<Signer>,
    pub signer_ids: Vec<u32>,
    pub policies: Vec<Address>,
    pub policy_ids: Vec<u32>,
    pub valid_until: Option<u32>,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum No {
    BadLimits = 401,
    AlreadyInstalled = 402,
    NotInstalled = 403,
    /// Not a payment, or not the coin the rule names.
    NotAPayment = 404,
    WrongShop = 405,
    TooMuchAtOnce = 406,
    BudgetUsedUp = 407,
    NobodySigned = 408,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Limits {
    pub shop: Address,
    pub per_payment: i128,
    pub total: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Allowance {
    pub limits: Limits,
    pub spent: i128,
}

#[contracttype]
enum Key {
    Allowance(Address, u32),
}

#[contractevent]
pub struct Paid {
    #[topic]
    pub account: Address,
    pub rule: u32,
    pub amount: i128,
    pub spent: i128,
}

#[contract]
pub struct AgentLimit;

#[contractimpl]
impl AgentLimit {
    pub fn install(env: Env, install_params: Limits, context_rule: ContextRule, smart_account: Address) {
        smart_account.require_auth();
        let l = &install_params;
        // A rule that can end on its own, for one named coin. Anything looser is not a delegation.
        let named = matches!(context_rule.context_type, ContextRuleType::CallContract(_));
        if l.per_payment <= 0
            || l.total < l.per_payment
            || !named
            || context_rule.valid_until.is_none()
            || l.shop == smart_account
        {
            panic_with_error!(&env, No::BadLimits)
        }
        let key = Key::Allowance(smart_account, context_rule.id);
        if env.storage().persistent().has(&key) {
            panic_with_error!(&env, No::AlreadyInstalled)
        }
        Self::save(&env, &key, &Allowance { limits: install_params, spent: 0 });
    }

    /// The account calls this on every request the agent makes. Coming back without an error is a yes.
    pub fn enforce(
        env: Env,
        context: Context,
        authenticated_signers: Vec<Signer>,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        smart_account.require_auth();
        if authenticated_signers.is_empty() {
            panic_with_error!(&env, No::NobodySigned)
        }
        let key = Key::Allowance(smart_account.clone(), context_rule.id);
        let Some(mut allowed) = env.storage().persistent().get::<_, Allowance>(&key) else {
            panic_with_error!(&env, No::NotInstalled)
        };
        let Some((from, to, amount)) = payment(&env, &context, &context_rule.context_type) else {
            panic_with_error!(&env, No::NotAPayment)
        };
        if from != smart_account || amount <= 0 {
            panic_with_error!(&env, No::NotAPayment)
        }
        if to != allowed.limits.shop {
            panic_with_error!(&env, No::WrongShop)
        }
        if amount > allowed.limits.per_payment {
            panic_with_error!(&env, No::TooMuchAtOnce)
        }
        allowed.spent = match allowed.spent.checked_add(amount) {
            Some(spent) if spent <= allowed.limits.total => spent,
            _ => panic_with_error!(&env, No::BudgetUsedUp),
        };
        Self::save(&env, &key, &allowed);
        Paid { account: smart_account, rule: context_rule.id, amount, spent: allowed.spent }.publish(&env);
    }

    pub fn uninstall(env: Env, context_rule: ContextRule, smart_account: Address) {
        smart_account.require_auth();
        let key = Key::Allowance(smart_account, context_rule.id);
        if !env.storage().persistent().has(&key) {
            panic_with_error!(&env, No::NotInstalled)
        }
        env.storage().persistent().remove(&key);
    }

    pub fn allowance(env: Env, smart_account: Address, rule: u32) -> Option<Allowance> {
        env.storage().persistent().get(&Key::Allowance(smart_account, rule))
    }

    fn save(env: &Env, key: &Key, value: &Allowance) {
        env.storage().persistent().set(key, value);
        env.storage().persistent().extend_ttl(key, TTL_MIN, TTL_TARGET);
    }
}

/// Reads `transfer(from, to, amount)` on the coin the rule names. Anything else is not a payment.
fn payment(env: &Env, context: &Context, rule: &ContextRuleType) -> Option<(Address, Address, i128)> {
    let Context::Contract(ContractContext { contract, fn_name, args }) = context else { return None };
    if *rule != ContextRuleType::CallContract(contract.clone())
        || *fn_name != symbol_short!("transfer")
        || args.len() != 3
    {
        return None;
    }
    let who = |i| Address::try_from_val(env, &args.get_unchecked(i)).ok();
    Some((who(0)?, who(1)?, i128::try_from_val(env, &args.get_unchecked(2)).ok()?))
}
