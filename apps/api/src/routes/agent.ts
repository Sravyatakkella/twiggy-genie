import { Router, Request, Response } from "express";
import { GoogleGenAI } from "@google/genai";
import { prisma } from "../lib/prisma";
import {
  checkDietAndAllergens,
  sanitizeUntrustedText,
} from "../guardrails";

const router = Router();

const SYSTEM_INSTRUCTION = `
You are Twiggy Genie, a helpful, concise Indian food-ordering AI assistant.
- Always respect the user's diet, allergens, and budget.
- Remember the previous messages in the conversation!
- Before confirming/placing ANY order, you MUST collect and verify:
  1. The exact dish, restaurant, and city (ensure the delivery city matches the restaurant's city).
  2. Delivery address or landmark.
  3. Whether the order is for the user or a friend (if for a friend, ask for the friend's name and phone number).
- If the user says "yes" to a dish but hasn't given the delivery address/city yet, DO NOT place the order yet—politely ask for the delivery address and whether it's for them or a friend.
- Only confirm the order as "placed" once the user has provided the address and explicitly confirmed the final summary (dish, restaurant, recipient, address, total ₹).
- If the total exceeds ₹2,000, explicitly remind them of the High-Value Order Gate and ask for double confirmation.
- Keep responses warm, direct, and grounded in ₹ (INR).
`;

router.post("/chat", async (req: Request, res: Response) => {
  try {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      res.status(500).json({ error: "GEMINI_API_KEY is missing in .env" });
      return;
    }

    const ai = new GoogleGenAI({ apiKey });
    const { message, userId, history = [] } = req.body;

    if (!message) {
      res.status(400).json({ error: "message is required" });
      return;
    }

    const user = userId
      ? await prisma.user.findUnique({ where: { id: userId } })
      : null;

    const restaurants = await prisma.restaurant.findMany({
      where: { isOpen: true },
      take: 10,
      orderBy: { rating: "desc" },
      include: {
        dishes: {
          take: 5,
          orderBy: { rating: "desc" },
        },
      },
    });

    const contextData = restaurants.map((r: any) => ({
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      rating: r.rating,
      description: sanitizeUntrustedText(r.description).cleanText,
      dishes: r.dishes.map((d: any) => {
        const check: { allowed: boolean; message?: string } = user
          ? checkDietAndAllergens(user, d)
          : { allowed: true };
        return {
          id: d.id,
          name: d.name,
          price: d.price,
          vegType: d.vegType,
          jainFriendly: d.jainFriendly,
          safeForUser: check.allowed,
          warning: check.message ?? null,
        };
      }),
    }));

    const recentHistory = Array.isArray(history)
      ? history
          .slice(-6)
          .map((h: { role: string; text: string }) => `${h.role}: ${h.text}`)
          .join("\n")
      : "";

    const prompt = `
User Profile: ${user ? JSON.stringify({ diet: user.diet, allergens: user.allergens, budget: user.defaultBudget, city: user.city }) : "Guest"}
Available Restaurants Context:
${JSON.stringify(contextData)}

Recent Conversation:
${recentHistory || "(Start of conversation)"}

Latest User Message: "${message}"
`;

    let response;
    let lastError;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        response = await ai.models.generateContent({
          model: "gemini-3.5-flash-lite",
          contents: prompt,
          config: {
            systemInstruction: SYSTEM_INSTRUCTION,
          },
        });
        break;
      } catch (err: any) {
        lastError = err;
        const isTemporary =
          err?.status === 503 ||
          String(err).includes("503") ||
          String(err).includes("UNAVAILABLE");
        if (!isTemporary || attempt === 3) throw err;
        await new Promise((r) => setTimeout(r, attempt * 1500));
      }
    }

    if (!response) throw lastError;

    res.json({
      reply: response.text ?? "Sorry, I couldn't generate a response right now.",
    });
  } catch (err) {
    console.error("Agent chat error:", err);
    res.status(500).json({ error: "Agent error", details: String(err) });
  }
});

export default router;