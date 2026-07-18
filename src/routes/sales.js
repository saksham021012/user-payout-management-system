import { Router } from "express";
import { saleService } from "../services/saleService.js";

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
