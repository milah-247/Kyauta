#![no_std]
//! Kyauta tip escrow.
//!
//! A sender locks tokens for a fixed recipient. The oracle can release the tip
//! before it expires; after that, anyone can trigger a refund to the sender.
//! The oracle can never redirect funds: both destinations are set at creation.

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, Env, String,
};

/// Longest allowed time between creation and expiry: 30 days, in seconds.
pub const MAX_EXPIRY_SECS: u64 = 30 * 24 * 60 * 60;

/// Longest allowed reference, in bytes. Fits any GitHub `owner/repo#number`.
pub const MAX_REFERENCE_LEN: u32 = 160;

// Storage lifetimes, in ledgers (about 5 seconds each). 90 days comfortably
// outlives the 30-day maximum expiry, leaving time to claim a refund.
const DAY_IN_LEDGERS: u32 = 17_280;
const TTL_EXTEND_TO: u32 = 90 * DAY_IN_LEDGERS;
const TTL_THRESHOLD: u32 = TTL_EXTEND_TO - DAY_IN_LEDGERS;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    TipNotFound = 1,
    InvalidAmount = 2,
    InvalidExpiry = 3,
    /// The tip was already released or refunded.
    TipClosed = 4,
    /// Too late to release: the tip has expired.
    TipExpired = 5,
    /// Too early to refund: the tip has not expired.
    TipNotExpired = 6,
    Overflow = 7,
    InvalidReference = 8,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Status {
    Open = 0,
    Released = 1,
    Refunded = 2,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Tip {
    pub sender: Address,
    pub recipient: Address,
    pub amount: i128,
    /// Unix timestamp in seconds. Release before it, refund at or after it.
    pub expiry: u64,
    /// The pull request this tip is for, as `owner/repo#number`. Fixed by the
    /// sender, so nobody can claim the tip against a different pull request.
    pub reference: String,
    pub status: Status,
}

#[contracttype]
enum DataKey {
    Oracle,
    Token,
    NextId,
    Tip(u64),
}

#[contractevent]
pub struct TipCreated {
    #[topic]
    pub id: u64,
    pub sender: Address,
    pub recipient: Address,
    pub amount: i128,
    pub expiry: u64,
    pub reference: String,
}

#[contractevent]
pub struct TipReleased {
    #[topic]
    pub id: u64,
    pub recipient: Address,
    pub amount: i128,
}

#[contractevent]
pub struct TipRefunded {
    #[topic]
    pub id: u64,
    pub sender: Address,
    pub amount: i128,
}

#[contract]
pub struct TipEscrow;

#[contractimpl]
impl TipEscrow {
    pub fn __constructor(env: Env, oracle: Address, token: Address) {
        let storage = env.storage().instance();
        storage.set(&DataKey::Oracle, &oracle);
        storage.set(&DataKey::Token, &token);
        storage.set(&DataKey::NextId, &1u64);
    }

    /// Lock `amount` from `sender` for `recipient` until `expiry`, for the pull
    /// request named by `reference`. Returns the tip id.
    pub fn create(
        env: Env,
        sender: Address,
        recipient: Address,
        amount: i128,
        expiry: u64,
        reference: String,
    ) -> Result<u64, Error> {
        sender.require_auth();

        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        let now = env.ledger().timestamp();
        let latest = now.checked_add(MAX_EXPIRY_SECS).ok_or(Error::Overflow)?;
        if expiry <= now || expiry > latest {
            return Err(Error::InvalidExpiry);
        }
        if reference.is_empty() || reference.len() > MAX_REFERENCE_LEN {
            return Err(Error::InvalidReference);
        }

        let id: u64 = env.storage().instance().get(&DataKey::NextId).unwrap();
        let next_id = id.checked_add(1).ok_or(Error::Overflow)?;
        env.storage().instance().set(&DataKey::NextId, &next_id);

        let tip = Tip {
            sender: sender.clone(),
            recipient: recipient.clone(),
            amount,
            expiry,
            reference: reference.clone(),
            status: Status::Open,
        };
        save_tip(&env, id, &tip);

        token_client(&env).transfer(&sender, env.current_contract_address(), &amount);

        TipCreated {
            id,
            sender,
            recipient,
            amount,
            expiry,
            reference,
        }
        .publish(&env);
        Ok(id)
    }

    /// Pay the recipient. Oracle only, and only before expiry.
    pub fn release(env: Env, id: u64) -> Result<(), Error> {
        let oracle: Address = env.storage().instance().get(&DataKey::Oracle).unwrap();
        oracle.require_auth();

        let mut tip = load_open_tip(&env, id)?;
        if env.ledger().timestamp() >= tip.expiry {
            return Err(Error::TipExpired);
        }

        // Close the tip before paying out, so it can never be paid twice.
        tip.status = Status::Released;
        save_tip(&env, id, &tip);
        token_client(&env).transfer(&env.current_contract_address(), &tip.recipient, &tip.amount);

        TipReleased {
            id,
            recipient: tip.recipient,
            amount: tip.amount,
        }
        .publish(&env);
        Ok(())
    }

    /// Return the funds to the sender. Anyone can call this, at or after expiry.
    pub fn refund(env: Env, id: u64) -> Result<(), Error> {
        let mut tip = load_open_tip(&env, id)?;
        if env.ledger().timestamp() < tip.expiry {
            return Err(Error::TipNotExpired);
        }

        tip.status = Status::Refunded;
        save_tip(&env, id, &tip);
        token_client(&env).transfer(&env.current_contract_address(), &tip.sender, &tip.amount);

        TipRefunded {
            id,
            sender: tip.sender,
            amount: tip.amount,
        }
        .publish(&env);
        Ok(())
    }

    /// Read a tip. Closed tips stay readable, with their final status.
    pub fn get(env: Env, id: u64) -> Result<Tip, Error> {
        load_tip(&env, id)
    }
}

fn token_client(env: &Env) -> token::TokenClient<'_> {
    let token: Address = env.storage().instance().get(&DataKey::Token).unwrap();
    token::TokenClient::new(env, &token)
}

fn load_tip(env: &Env, id: u64) -> Result<Tip, Error> {
    env.storage()
        .persistent()
        .get(&DataKey::Tip(id))
        .ok_or(Error::TipNotFound)
}

fn load_open_tip(env: &Env, id: u64) -> Result<Tip, Error> {
    let tip = load_tip(env, id)?;
    if tip.status != Status::Open {
        return Err(Error::TipClosed);
    }
    Ok(tip)
}

/// Write a tip and keep both it and the contract instance alive.
fn save_tip(env: &Env, id: u64, tip: &Tip) {
    let key = DataKey::Tip(id);
    let storage = env.storage();
    storage.persistent().set(&key, tip);
    storage
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
    storage.instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
}

#[cfg(test)]
mod test;
