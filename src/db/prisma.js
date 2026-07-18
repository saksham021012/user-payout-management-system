import { PrismaClient } from "@prisma/client";
import "dotenv/config";

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL is not set — copy .env.example to .env and fill it in.");
}

// single shared Prisma Client — every repository imports this instead of
// creating its own client (each client opens its own connection pool
// internally, so one instance per process is what we want)
export const prisma = new PrismaClient();
