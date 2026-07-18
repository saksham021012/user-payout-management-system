import express from "express";
import { salesRouter } from "./routes/sales.js";
import { jobsRouter } from "./routes/jobs.js";
import { ValidationError, NotFoundError, ConflictError } from "./util/errors.js";

export const app = express();

app.use(express.json());

app.use("/sales", salesRouter);
app.use("/jobs", jobsRouter);

// centralized error handling: routes throw typed errors and call next(err);
// this is the one place that maps them to HTTP status codes, so no route
// has to repeat that logic
app.use((err, req, res, next) => {
  if (err instanceof ValidationError || err instanceof NotFoundError || err instanceof ConflictError) {
    return res.status(err.statusCode).json({ error: err.message });
  }
  console.error(err);
  res.status(500).json({ error: "Internal server error" });
});
