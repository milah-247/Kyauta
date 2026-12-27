extern crate std;

use super::*;
use soroban_sdk::{
    testutils::{storage::Persistent as _, Address as _, Ledger as _, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    IntoVal,
};

const START: u64 = 1_800_000_000;
const EXPIRY: u64 = START + 7 * 24 * 60 * 60;
const FUNDS: i128 = 1_000;
const AMOUNT: i128 = 300;
const REFERENCE: &str = "octo-org/hello-world#12";

struct Setup {
    env: Env,
    contract: TipEscrowClient<'static>,
    token: TokenClient<'static>,
    oracle: Address,
    sender: Address,
    recipient: Address,
}

impl Setup {
    /// A deployed escrow and a sender holding `FUNDS`. All auths are mocked;
    /// tests about authorisation replace that with exact mocks.
    fn new() -> Self {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(START);

        let admin = Address::generate(&env);
        let oracle = Address::generate(&env);
        let sender = Address::generate(&env);
        let recipient = Address::generate(&env);

        let token_id = env.register_stellar_asset_contract_v2(admin).address();
        StellarAssetClient::new(&env, &token_id).mint(&sender, &FUNDS);
        let contract_id = env.register(TipEscrow, (&oracle, &token_id));

        Setup {
            contract: TipEscrowClient::new(&env, &contract_id),
            token: TokenClient::new(&env, &token_id),
            env,
            oracle,
            sender,
            recipient,
        }
    }

    fn reference(&self) -> String {
        String::from_str(&self.env, REFERENCE)
    }

    fn create(&self) -> u64 {
        self.contract.create(
            &self.sender,
            &self.recipient,
            &AMOUNT,
            &EXPIRY,
            &self.reference(),
        )
    }

    /// Assert the balances of the sender, recipient and escrow, in that order.
    fn assert_balances(&self, sender: i128, recipient: i128, escrow: i128) {
        assert_eq!(self.token.balance(&self.sender), sender, "sender");
        assert_eq!(self.token.balance(&self.recipient), recipient, "recipient");
        assert_eq!(self.token.balance(&self.contract.address), escrow, "escrow");
    }

    /// Call `release` with an authorisation signed only by `signer`.
    fn try_release_as(&self, signer: &Address, id: u64) -> bool {
        self.contract
            .mock_auths(&[MockAuth {
                address: signer,
                invoke: &MockAuthInvoke {
                    contract: &self.contract.address,
                    fn_name: "release",
                    args: (id,).into_val(&self.env),
                    sub_invokes: &[],
                },
            }])
            .try_release(&id)
            .is_ok()
    }
}

#[test]
fn create_locks_funds_and_stores_tip() {
    let s = Setup::new();
    let id = s.create();

    s.assert_balances(FUNDS - AMOUNT, 0, AMOUNT);
    assert_eq!(
        s.contract.get(&id),
        Tip {
            sender: s.sender.clone(),
            recipient: s.recipient.clone(),
            amount: AMOUNT,
            expiry: EXPIRY,
            reference: s.reference(),
            status: Status::Open,
        }
    );
    assert_eq!(s.create(), id + 1, "ids are unique");
}

#[test]
fn release_pays_recipient() {
    let s = Setup::new();
    let id = s.create();
    s.env.ledger().set_timestamp(EXPIRY - 1); // last moment before expiry
    s.contract.release(&id);

    s.assert_balances(FUNDS - AMOUNT, AMOUNT, 0);
    assert_eq!(s.contract.get(&id).status, Status::Released);
}

#[test]
fn refund_pays_sender_without_any_auth() {
    let s = Setup::new();
    let id = s.create();
    s.env.ledger().set_timestamp(EXPIRY); // first moment of expiry
    s.env.set_auths(&[]); // nobody signs: anyone can trigger a refund
    s.contract.refund(&id);

    s.assert_balances(FUNDS, 0, 0);
    assert_eq!(s.contract.get(&id).status, Status::Refunded);
}

#[test]
fn double_release_fails() {
    let s = Setup::new();
    let id = s.create();
    s.create(); // a second open tip, whose funds must stay untouched
    s.contract.release(&id);

    assert_eq!(s.contract.try_release(&id), Err(Ok(Error::TipClosed)));
    s.assert_balances(FUNDS - 2 * AMOUNT, AMOUNT, AMOUNT);
}

#[test]
fn closed_tip_cannot_be_paid_the_other_way() {
    let s = Setup::new();
    let released = s.create();
    let refunded = s.create();
    s.create(); // keeps funds in the contract, so only the status check can stop us

    s.contract.release(&released);
    s.env.ledger().set_timestamp(EXPIRY);
    s.contract.refund(&refunded);

    assert_eq!(s.contract.try_refund(&released), Err(Ok(Error::TipClosed)));
    assert_eq!(s.contract.try_refund(&refunded), Err(Ok(Error::TipClosed)));
    assert_eq!(s.contract.try_release(&refunded), Err(Ok(Error::TipClosed)));
    s.assert_balances(FUNDS - 2 * AMOUNT, AMOUNT, AMOUNT);
}

#[test]
fn early_refund_fails() {
    let s = Setup::new();
    let id = s.create();
    s.env.ledger().set_timestamp(EXPIRY - 1);

    assert_eq!(s.contract.try_refund(&id), Err(Ok(Error::TipNotExpired)));
    s.assert_balances(FUNDS - AMOUNT, 0, AMOUNT);
}

#[test]
fn expired_release_fails() {
    let s = Setup::new();
    let id = s.create();
    s.env.ledger().set_timestamp(EXPIRY);

    assert_eq!(s.contract.try_release(&id), Err(Ok(Error::TipExpired)));
    s.assert_balances(FUNDS - AMOUNT, 0, AMOUNT);
}

#[test]
fn bad_amounts_fail() {
    let s = Setup::new();
    for amount in [0, -1, i128::MIN] {
        assert_eq!(
            s.contract
                .try_create(&s.sender, &s.recipient, &amount, &EXPIRY, &s.reference()),
            Err(Ok(Error::InvalidAmount))
        );
    }
    // More than the sender holds: the token contract rejects the transfer.
    assert!(s
        .contract
        .try_create(
            &s.sender,
            &s.recipient,
            &(FUNDS + 1),
            &EXPIRY,
            &s.reference()
        )
        .is_err());
    s.assert_balances(FUNDS, 0, 0);
    assert_eq!(s.contract.try_get(&1), Err(Ok(Error::TipNotFound)));
}

#[test]
fn bad_expiries_fail() {
    let s = Setup::new();
    let max = START + MAX_EXPIRY_SECS;
    for expiry in [0, START, max + 1, u64::MAX] {
        assert_eq!(
            s.contract
                .try_create(&s.sender, &s.recipient, &AMOUNT, &expiry, &s.reference()),
            Err(Ok(Error::InvalidExpiry))
        );
    }
    s.contract
        .create(&s.sender, &s.recipient, &AMOUNT, &max, &s.reference()); // exactly 30 days is fine
}

#[test]
fn bad_references_fail() {
    let s = Setup::new();
    let max = MAX_REFERENCE_LEN as usize;
    let create = |reference: &str| {
        let reference = String::from_str(&s.env, reference);
        s.contract
            .try_create(&s.sender, &s.recipient, &AMOUNT, &EXPIRY, &reference)
    };
    assert_eq!(create(""), Err(Ok(Error::InvalidReference)));
    assert_eq!(
        create(&"x".repeat(max + 1)),
        Err(Ok(Error::InvalidReference))
    );
    s.assert_balances(FUNDS, 0, 0);
    assert!(create(&"x".repeat(max)).is_ok());
}

#[test]
fn unauthorised_release_fails() {
    let s = Setup::new();
    let id = s.create();

    for signer in [&s.sender, &s.recipient, &Address::generate(&s.env)] {
        assert!(!s.try_release_as(signer, id));
        s.assert_balances(FUNDS - AMOUNT, 0, AMOUNT);
    }
    // The same call signed by the oracle works, so auth is what stopped the others.
    assert!(s.try_release_as(&s.oracle, id));
    s.assert_balances(FUNDS - AMOUNT, AMOUNT, 0);
}

#[test]
fn create_without_sender_auth_fails() {
    let s = Setup::new();
    s.env.set_auths(&[]);

    assert!(s
        .contract
        .try_create(&s.sender, &s.recipient, &AMOUNT, &EXPIRY, &s.reference())
        .is_err());
    s.assert_balances(FUNDS, 0, 0);
}

#[test]
fn unknown_tip_fails() {
    let s = Setup::new();
    assert_eq!(s.contract.try_get(&99), Err(Ok(Error::TipNotFound)));
    assert_eq!(s.contract.try_release(&99), Err(Ok(Error::TipNotFound)));
    assert_eq!(s.contract.try_refund(&99), Err(Ok(Error::TipNotFound)));
}

#[test]
fn tip_storage_outlives_the_maximum_expiry() {
    let s = Setup::new();
    let id = s.create();
    let ttl = s.env.as_contract(&s.contract.address, || {
        s.env.storage().persistent().get_ttl(&DataKey::Tip(id))
    });
    assert_eq!(ttl, TTL_EXTEND_TO);
}
