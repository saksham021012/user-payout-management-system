import { Router } from "express";
import { prisma } from "../db/prisma.js";
import { UserRepository } from "../repositories/userRepository.js";
import { ledgerService } from "../services/ledgerService.js";
import { NotFoundError } from "../util/errors.js";

export const usersRouter = Router();

async function requireUser(id) {
  const user = await new UserRepository(prisma).findById(id);
  if (!user) {
    throw new NotFoundError(`user ${id} not found`);
  }
  return user;
}

// F-7: current withdrawable balance for a user.
usersRouter.get("/:id/balance", async (req, res, next) => {
  try {
    await requireUser(req.params.id);
    const balance = await ledgerService.getBalance(prisma, req.params.id);
    res.status(200).json({ userId: req.params.id, balance });
  } catch (err) {
    next(err);
  }
});

// F-7: a user's ledger history, newest first. ?limit=&offset= for paging.
usersRouter.get("/:id/ledger", async (req, res, next) => {
  try {
    await requireUser(req.params.id);
    const limit = req.query.limit !== undefined ? Number(req.query.limit) : undefined;
    const offset = req.query.offset !== undefined ? Number(req.query.offset) : undefined;
    const entries = await ledgerService.getHistory(prisma, req.params.id, { limit, offset });
    res.status(200).json(entries);
  } catch (err) {
    next(err);
  }
});
