import { Router } from "express";
import { withdrawalService } from "../services/withdrawalService.js";
import { NotFoundError } from "../util/errors.js";

export const webhooksRouter = Router();

// Simulates the payment gateway calling back with a withdrawal's outcome,
// since the real gateway is stubbed. Body: { withdrawalId, outcome }.
webhooksRouter.post("/gateway", async (req, res, next) => {
  try {
    const { withdrawalId, outcome } = req.body ?? {};
    const withdrawal = await withdrawalService.handleGatewayCallback(withdrawalId, outcome);
    if (!withdrawal) {
      throw new NotFoundError(`withdrawal ${withdrawalId} not found`);
    }
    res.status(200).json(withdrawal);
  } catch (err) {
    next(err);
  }
});
