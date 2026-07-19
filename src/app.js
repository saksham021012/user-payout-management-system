import express from "express";
import { salesRouter } from "./routes/sales.js";
import { jobsRouter } from "./routes/jobs.js";
import { withdrawalsRouter } from "./routes/withdrawals.js";
import { webhooksRouter } from "./routes/webhooks.js";
import { usersRouter } from "./routes/users.js";

export const app = express();

app.use(express.json());

app.use("/sales", salesRouter);
app.use("/jobs", jobsRouter);
app.use("/withdrawals", withdrawalsRouter);
app.use("/webhooks", webhooksRouter);
app.use("/users", usersRouter);

// centralized error handling: routes throw typed errors (see util/errors.js
// — each carries its own statusCode) and call next(err); this is the one
// place that maps them to HTTP responses, so no route repeats that logic.
// A plain Error (no statusCode) means something unexpected broke, so it's
// logged and hidden behind a generic 500 rather than leaking internals.
app.use((err, req, res, next) => {
  if (typeof err.statusCode === "number") {
    const { statusCode, message, retryAfter } = err;
    return res.status(statusCode).json({ error: message, ...(retryAfter && { retryAfter }) });
  }
  console.error(err);
  res.status(500).json({ error: "Internal server error" });
});
