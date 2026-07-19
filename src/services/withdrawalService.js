import { Prisma } from "@prisma/client";
import { prisma } from "../db/prisma.js";
import { UserRepository } from "../repositories/userRepository.js";
import { WalletRepository } from "../repositories/walletRepository.js";
import { WithdrawalRepository } from "../repositories/withdrawalRepository.js";
import { ledgerService } from "./ledgerService.js";
import { fakeGatewayClient } from "../gateway/fakeGatewayClient.js";
import { ValidationError, NotFoundError, ConflictError, TooSoonError } from "../util/errors.js";

const WITHDRAWAL_COOLDOWN_MS = 24 * 60 * 60 * 1000;

// Creates and resolves user withdrawals: validates balance and the 24h
// rule, debits the ledger optimistically at request time (so the same
// balance can't be spent twice while a payout is in flight), then hands
// off to the gateway. Handles the gateway's later outcome too.
export class WithdrawalService {
  constructor(gateway = fakeGatewayClient) {
    this.gateway = gateway;
  }

  // amount is debited immediately, before the gateway confirms anything —
  // that's what stops a user from requesting two withdrawals against the
  // same balance while the first is still in flight. gateway.initiate is
  // called after the transaction commits, so a slow/failed gateway call
  // can never roll back a debit that's already been promised to the user.
  async requestWithdrawal(userId, amount) {
    const amountNumber = Number(amount);
    if (!Number.isFinite(amountNumber) || amountNumber <= 0) {
      throw new ValidationError("amount must be a positive number");
    }
    const amountDecimal = new Prisma.Decimal(amountNumber);

    const user = await new UserRepository(prisma).findByName(userId);
    if (!user) {
      throw new NotFoundError(`user ${userId} not found`);
    }

    const withdrawal = await prisma.$transaction(async (tx) => {
      const wallets = new WalletRepository(tx);
      await wallets.ensureExists(user.id);

      // Locks the wallet row so a second concurrent request for this user
      // can't read the same pre-debit balance/timestamp.
      const wallet = await wallets.getForUpdate(user.id);

      if (new Prisma.Decimal(wallet.balance).lt(amountDecimal)) {
        throw new ConflictError("insufficient balance");
      }

      if (wallet.last_withdrawal_requested_at) {
        const retryAfter = new Date(wallet.last_withdrawal_requested_at.getTime() + WITHDRAWAL_COOLDOWN_MS);
        if (retryAfter > new Date()) {
          throw new TooSoonError("only one withdrawal allowed every 24 hours", retryAfter);
        }
      }

      const withdrawals = new WithdrawalRepository(tx);
      const created = await withdrawals.insert({ userId: user.id, amount: amountDecimal, status: "processing" });
      await ledgerService.postWithdrawalDebit(tx, created);
      await wallets.updateLastWithdrawalRequestedAt(user.id, new Date());

      return created;
    });

    await this.gateway.initiate(withdrawal);
    return withdrawal;
  }
}

// stateless (beyond the injected gateway) — safe to share one instance
export const withdrawalService = new WithdrawalService();
