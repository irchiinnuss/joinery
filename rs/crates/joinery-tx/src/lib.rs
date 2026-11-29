//! File transactions: isolated staging, review, accept or reject, crash
//! recovery and retention (`joinery/transactions.py`), journal-compatible with
//! the Python implementation.

pub mod fsutil;
pub mod listing;
pub mod retention;
pub mod transaction;

pub use transaction::{Bookkeeping, FileTransaction, NoBookkeeping, TxError};

/// Round half to even, as Python's `round(x)` does for a float.
pub fn round_half_even(value: f64) -> i64 {
    let floor = value.floor();
    let diff = value - floor;
    let rounded = if diff > 0.5 {
        floor + 1.0
    } else if diff < 0.5 || (floor as i64) % 2 == 0 {
        floor
    } else {
        floor + 1.0
    };
    rounded as i64
}
