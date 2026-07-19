import { Router } from "express";
import { withdrawalService } from "../services/withdrawalService.js";

export const withdrawalsRouter = Router();

// Body shape matches the sales endpoint's convention: { userId, amount }.
withdrawalsRouter.post("/", async (req, res, next) => {
  try {
    const { userId, amount } = req.body ?? {};
    const withdrawal = await withdrawalService.requestWithdrawal(userId, amount);
    res.status(201).json(withdrawal);
  } catch (err) {
    next(err);
  }
});
