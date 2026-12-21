import { Prisma } from "@prisma/client";
import { HttpError } from "./httpError.js";
import type { FastifyError, FastifyReply, FastifyRequest } from "fastify";

// What the common database refusals mean to a caller.
const DATABASE_ERRORS: Record<string, [number, string]> = {
  P2002: [409, "That already exists"],
  P2003: [400, "That refers to something that doesn't exist any more"],
  P2025: [404, "not found"],
};

/**
 * Every unhandled error ends up here and leaves as `{ error: message }`, the
 * shape the app reads. Unexpected ones are logged in full but answered with a
 * plain sentence, not the server's file paths and queries.
 */
export function errorHandler(err: FastifyError, req: FastifyRequest, reply: FastifyReply) {
  const known = err instanceof Prisma.PrismaClientKnownRequestError ? DATABASE_ERRORS[err.code] : undefined;
  if (known) {
    req.log.warn(err);
    return reply.code(known[0]).send({ statusCode: known[0], error: known[1] });
  }
  if (err instanceof Prisma.PrismaClientValidationError) {
    req.log.error(err);
    return reply.code(400).send({ statusCode: 400, error: "One of the values isn't the right kind" });
  }
  // HttpError, and Fastify's own (bad JSON, too large, rate limited): their messages are meant to be read.
  const status = err.statusCode ?? 500;
  if (status < 500 || err instanceof HttpError) return reply.code(status).send({ statusCode: status, error: err.message });

  req.log.error(err);
  return reply.code(500).send({ statusCode: 500, error: "Something went wrong on the server. The details are in its log" });
}
