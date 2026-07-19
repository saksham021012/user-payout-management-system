import { Router } from "express";
import { saleService } from "../services/saleService.js";
import { reconciliationService } from "../services/reconciliationService.js";

export const salesRouter = Router();

// F-1: ingest a sale. Body shape matches the assignment's reference data:
// { userId, brand, earning }.
salesRouter.post("/", async (req, res, next) => {
  try {
    const sale = await saleService.ingest(req.body ?? {});
    res.status(201).json(sale);
  } catch (err) {
    next(err);
  }
});

// F-3: resolve a pending sale. Body: { decision: "approved" | "rejected" }.
// Lives here rather than a separate reconciliation route file — it's a
// sale endpoint, not its own resource.
salesRouter.post("/:id/reconcile", async (req, res, next) => {
  try {
    const result = await reconciliationService.reconcile(req.params.id, req.body?.decision);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
});
