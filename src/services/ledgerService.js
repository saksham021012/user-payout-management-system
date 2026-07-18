import { Prisma } from "@prisma/client";
import { LedgerRepository } from "../repositories/ledgerRepository.js";
import { WalletRepository } from "../repositories/walletRepository.js";

// The only service allowed to write ledger_entries rows or touch
// wallets.balance. Every other service (reconciliation, the advance job,
// withdrawals) asks this one to move money on its behalf — that's what
// keeps balance-affecting logic in exactly one place (DESIGN.md §5.3).
export class LedgerService {
  // Records a sale's 10% advance payout. Idempotent per sale: if this
  // sale already has an ADVANCE entry, this is a no-op and returns null.
  async postAdvance(db, sale, amount) {
    return this._post(db, {
      userId: sale.user_id,
      saleId: sale.id,
      type: "ADVANCE",
      amount,
    });
  }

  // Records the reconciliation-time adjustment for a sale — positive for
  // an approved sale, negative for a rejected one. Idempotent per sale:
  // a sale can only ever get one FINAL_ADJUSTMENT entry.
  async postFinalAdjustment(db, sale, amount) {
    return this._post(db, {
      userId: sale.user_id,
      saleId: sale.id,
      type: "FINAL_ADJUSTMENT",
      amount,
    });
  }

  // Debits a withdrawal's amount from the user's balance at request time.
  // Unlike the other three, this isn't guarded by a unique index — each
  // withdrawal row is already a distinct request, so there's nothing to
  // deduplicate here. Callers are responsible for only invoking this once
  // per withdrawal (WithdrawalService does so inside the same transaction
  // that creates the withdrawal row).
  async postWithdrawalDebit(db, withdrawal) {
    return this._post(db, {
      userId: withdrawal.user_id,
      withdrawalId: withdrawal.id,
      type: "WITHDRAWAL_DEBIT",
      amount: new Prisma.Decimal(withdrawal.amount).negated(),
    });
  }

  // Credits a failed/cancelled/rejected withdrawal's amount back to the
  // user's balance. Idempotent per withdrawal: a gateway webhook retried
  // twice for the same withdrawal can't double-credit the user.
  async postWithdrawalReversal(db, withdrawal) {
    return this._post(db, {
      userId: withdrawal.user_id,
      withdrawalId: withdrawal.id,
      type: "WITHDRAWAL_REVERSAL",
      amount: withdrawal.amount,
    });
  }

  // Shared insert-then-credit logic behind all four post* methods. Only
  // updates the wallet balance when a NEW ledger row was actually
  // inserted — insertEntry returning null means a duplicate was rejected
  // by a unique index, i.e. "already done," so the balance must not move
  // a second time. Creates the wallet row on first use so callers never
  // have to remember to do that themselves.
  async _post(db, { userId, saleId = null, withdrawalId = null, type, amount }) {
    const ledger = new LedgerRepository(db);
    const wallets = new WalletRepository(db);

    const entry = await ledger.insertEntry({ userId, saleId, withdrawalId, type, amount });
    if (entry) {
      await wallets.ensureExists(userId);
      await wallets.incrementBalance(userId, amount);
    }
    return entry;
  }

  // Current withdrawable balance for a user (reads the materialized
  // wallet cache, not a live sum of the ledger).
  async getBalance(db, userId) {
    const wallets = new WalletRepository(db);
    const wallet = await wallets.get(userId);
    return wallet ? wallet.balance : new Prisma.Decimal(0);
  }

  // A user's ledger history, newest first, paginated.
  async getHistory(db, userId, options) {
    const ledger = new LedgerRepository(db);
    return ledger.findByUser(userId, options);
  }
}

// stateless — one shared instance is fine, since all state lives in the
// db handle passed to each call, not on the service itself
export const ledgerService = new LedgerService();
