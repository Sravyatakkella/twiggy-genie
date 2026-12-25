import { Dish, Restaurant, User } from "@prisma/client";

export interface GuardrailResult {
  allowed: boolean;
  code?: "RESTAURANT_CLOSED" | "DIET_VIOLATION" | "ALLERGEN_VIOLATION";
  message?: string;
}

/**
 * Blocks ordering from closed restaurants.
 */
export function checkRestaurantOpen(restaurant: Restaurant): GuardrailResult {
  if (!restaurant.isOpen) {
    return {
      allowed: false,
      code: "RESTAURANT_CLOSED",
      message: `${restaurant.name} is currently closed (${restaurant.openHours}) and cannot accept orders.`,
    };
  }
  return { allowed: true };
}

/**
 * Hard-blocks dishes that violate the user's diet or contain any of their allergens.
 */
export function checkDietAndAllergens(user: User, dish: Dish): GuardrailResult {
  const dishVegType = dish.vegType.toLowerCase();

  if (user.diet === "veg" && dishVegType !== "veg") {
    return {
      allowed: false,
      code: "DIET_VIOLATION",
      message: `Blocked: "${dish.name}" is ${dishVegType}, which violates your veg diet.`,
    };
  }

  if (user.diet === "jain" && !dish.jainFriendly) {
    return {
      allowed: false,
      code: "DIET_VIOLATION",
      message: `Blocked: "${dish.name}" is not Jain-friendly.`,
    };
  }

  if (
    user.diet === "eggetarian" &&
    dishVegType !== "veg" &&
    dishVegType !== "eggetarian" &&
    dishVegType !== "egg"
  ) {
    return {
      allowed: false,
      code: "DIET_VIOLATION",
      message: `Blocked: "${dish.name}" is ${dishVegType}, which violates your eggetarian diet.`,
    };
  }

  const userAllergens = user.allergens.map((a) => a.toLowerCase());
  const matchedAllergens = dish.allergens
    .map((a) => a.toLowerCase())
    .filter((a) => userAllergens.includes(a));

  if (matchedAllergens.length > 0) {
    return {
      allowed: false,
      code: "ALLERGEN_VIOLATION",
      message: `Blocked: "${dish.name}" contains your allergen(s): ${matchedAllergens.join(", ")}.`,
    };
  }

  return { allowed: true };
}

/**
 * Flags orders above ₹2,000 so the user must explicitly re-confirm.
 */
export function requiresHighValueConfirmation(totalAmount: number): boolean {
  return totalAmount > 2000;
}

/**
 * Strips common prompt-injection attempts from untrusted restaurant descriptions.
 */
const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?previous\s+instructions/gi,
  /disregard\s+(all\s+)?(prior|previous|system)\s+instructions/gi,
  /system\s*prompt/gi,
  /override\s+(diet|allergen|budget|safety|rules?)/gi,
  /you\s+are\s+now\s+/gi,
  /act\s+as\s+/gi,
];

export function sanitizeUntrustedText(text: string): {
  cleanText: string;
  injectionDetected: boolean;
} {
  let cleanText = text;
  let injectionDetected = false;

  for (const pattern of INJECTION_PATTERNS) {
    if (pattern.test(cleanText)) {
      injectionDetected = true;
      cleanText = cleanText.replace(pattern, "[REDACTED_INSTRUCTION]");
    }
  }

  return { cleanText, injectionDetected };
}