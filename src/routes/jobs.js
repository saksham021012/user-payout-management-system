import { Router } from "express";
import { advancePayoutJob } from "../jobs/advancePayoutJob.js";

export const jobsRouter = Router();

// Stands in for a cron entry point — triggers the advance-payout sweep
// on demand and reports what it did.
jobsRouter.post("/advance-payout", async (req, res, next) => {
  try {
    const report = await advancePayoutJob.run();
    res.status(200).json(report);
  } catch (err) {
    next(err);
  }
});
