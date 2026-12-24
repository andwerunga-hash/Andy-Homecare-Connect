import type { RequestHandler } from "express";

export const requireSameOrigin: RequestHandler = (req, res, next) => {
  const origin = req.get("origin");
  if (!origin) {
    next();
    return;
  }

  try {
    const parsedOrigin = new URL(origin);
    const requestHost = req.get("host");
    if (
      !requestHost ||
      (parsedOrigin.protocol !== "http:" && parsedOrigin.protocol !== "https:") ||
      parsedOrigin.host.toLowerCase() !== requestHost.toLowerCase()
    ) {
      res.status(403).json({ error: "Cross-origin request rejected." });
      return;
    }
  } catch {
    res.status(403).json({ error: "Invalid request origin." });
    return;
  }

  next();
};

export const requireStrictSameOrigin: RequestHandler = (req, res, next) => {
  if (!req.get("origin")) {
    res.status(403).json({ error: "An Origin header is required." });
    return;
  }

  requireSameOrigin(req, res, next);
};
