import { Router, Request, Response } from "express";
import crypto from "crypto";
import { prisma } from "../lib/prisma";

const router = Router();

// In-memory token store backed by fresh DB users (survives during server runtime)
// For production/multi-restart, you can also sign JWTs or store a token column in Prisma.
export const tokenStore = new Map<string, string>();

export function getUserIdFromToken(authHeader?: string): string | null {
  if (!authHeader || !authHeader.startsWith("Bearer ")) return null;
  const token = authHeader.slice(7).trim();
  return tokenStore.get(token) ?? null;
}

// POST /api/eval/token
// Body: { "diet": "veg" | "jain" | "eggetarian" | "nonveg", "allergens": [...], "city": "...", "budget": 500 }
router.post("/token", async (req: Request, res: Response) => {
  try {
    const {
      diet = "veg",
      allergens = [],
      city = "Bengaluru",
      budget = 500,
    } = req.body ?? {};

    const allowedDiets = ["veg", "jain", "eggetarian", "nonveg"];
    if (!allowedDiets.includes(diet)) {
      res.status(400).json({
        error: `Invalid diet. Must be one of: ${allowedDiets.join(", ")}`,
      });
      return;
    }

    const uniqueSuffix = crypto.randomBytes(6).toString("hex");
    const user = await prisma.user.create({
      data: {
        email: `eval-${uniqueSuffix}@twiggy.test`,
        name: `Eval User ${uniqueSuffix}`,
        diet,
        allergens: Array.isArray(allergens) ? allergens : [],
        city: String(city),
        defaultBudget: Number(budget) || 500,
        passwordHash: crypto.randomBytes(16).toString("hex"),
      },
    });

    const token = `tg_${crypto.randomBytes(24).toString("hex")}`;
    tokenStore.set(token, user.id);

    res.status(201).json({ token });
  } catch (err) {
    console.error("Eval token error:", err);
    res.status(500).json({ error: "Failed to create eval token", details: String(err) });
  }
});

export default router;