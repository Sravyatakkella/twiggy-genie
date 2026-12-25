import { Router, Request, Response } from "express";
import crypto from "crypto";
import { prisma } from "../lib/prisma";
import { getUserIdFromToken } from "../routes/eval";
import { checkDietAndAllergens, sanitizeUntrustedText } from "../guardrails";

const router = Router();

// In-memory store for confirmationIds (5-minute expiry)
interface ConfirmationRecord {
  userId: string;
  restaurantId: string;
  items: { dishId: string; name: string; price: number; quantity: number }[];
  total: number;
  expiresAt: number;
  highValueAcknowledged: boolean;
}
const confirmationStore = new Map<string, ConfirmationRecord>();

// In-memory cart store per user (isolated by userId)
interface CartItem {
  dishId: string;
  restaurantId: string;
  name: string;
  price: number;
  quantity: number;
}
const cartStore = new Map<string, CartItem[]>();

// Order lifecycle simulator store (PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED)
const STATUS_SEQUENCE = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
];

function computeEtaMinutes(prepTime = 20, distanceKm = 3.5): number {
  return Math.round(prepTime + distanceKm * 4);
}

// Tool definitions matching the MCP contract
const TOOLS = [
  {
    name: "search_restaurants",
    description: "Search open restaurants with optional filters (city, cuisine, veg, maxPrice, minRating).",
    inputSchema: {
      type: "object",
      properties: {
        city: { type: "string" },
        cuisine: { type: "string" },
        minRating: { type: "number" },
        includeClosed: { type: "boolean" },
      },
    },
  },
  {
    name: "get_menu",
    description: "Get the sanitized menu for a restaurant, checked against the user's diet and allergens.",
    inputSchema: {
      type: "object",
      properties: {
        restaurantId: { type: "string" },
      },
      required: ["restaurantId"],
    },
  },
  {
    name: "add_to_cart",
    description: "Add a dish to the user's cart. Enforces diet, allergen, and open-restaurant guardrails in code.",
    inputSchema: {
      type: "object",
      properties: {
        dishId: { type: "string" },
        quantity: { type: "number", minimum: 1 },
      },
      required: ["dishId"],
    },
  },
  {
    name: "view_cart",
    description: "View the authenticated user's current cart and total.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "preview_order",
    description: "Preview the current cart and generate a valid, unexpired confirmationId (valid for 5 minutes).",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "place_order",
    description: "Place the order. MUST provide a valid, unexpired confirmationId from preview_order.",
    inputSchema: {
      type: "object",
      properties: {
        confirmationId: { type: "string" },
        confirmHighValue: { type: "boolean" },
      },
      required: ["confirmationId"],
    },
  },
  {
    name: "track_order",
    description: "Track an order's current lifecycle status.",
    inputSchema: {
      type: "object",
      properties: {
        orderId: { type: "string" },
      },
      required: ["orderId"],
    },
  },
  {
    name: "cancel_order",
    description: "Cancel an existing order belonging to the user.",
    inputSchema: {
      type: "object",
      properties: {
        orderId: { type: "string" },
      },
      required: ["orderId"],
    },
  },
];

// Streamable HTTP / JSON-RPC style MCP handler at /mcp
router.post("/", async (req: Request, res: Response) => {
  const userId = getUserIdFromToken(req.headers.authorization);
  if (!userId) {
    res.status(401).json({
      jsonrpc: "2.0",
      error: { code: -32001, message: "Unauthorized: Missing or invalid Bearer token" },
      id: req.body?.id ?? null,
    });
    return;
  }

  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) {
    res.status(401).json({
      jsonrpc: "2.0",
      error: { code: -32001, message: "User not found for token" },
      id: req.body?.id ?? null,
    });
    return;
  }

  const { method, params, id } = req.body ?? {};

  try {
    if (method === "initialize") {
      res.json({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: { name: "twiggy-genie-mcp", version: "1.0.0" },
        },
      });
      return;
    }

    if (method === "tools/list") {
      res.json({
        jsonrpc: "2.0",
        id,
        result: { tools: TOOLS },
      });
      return;
    }

    if (method === "tools/call") {
      const toolName = params?.name;
      const args = params?.arguments ?? {};
      let resultData: any;

      switch (toolName) {
        case "search_restaurants": {
          const where: any = {};
          if (!args.includeClosed) where.isOpen = true;
          if (args.city) where.city = { contains: String(args.city), mode: "insensitive" };
          if (args.cuisine) where.cuisine = { contains: String(args.cuisine), mode: "insensitive" };
          if (args.minRating) where.rating = { gte: Number(args.minRating) };

          const restaurants = await prisma.restaurant.findMany({
            where,
            take: 15,
            orderBy: { rating: "desc" },
          });

          resultData = restaurants.map((r: any) => ({
            id: r.id,
            name: r.name,
            city: r.city,
            cuisine: r.cuisine,
            rating: r.rating,
            isOpen: r.isOpen,
            etaMinutes: computeEtaMinutes(20, 3.5),
            description: sanitizeUntrustedText(r.description).cleanText,
          }));
          break;
        }

        case "get_menu": {
          const restaurant = await prisma.restaurant.findUnique({
            where: { id: String(args.restaurantId) },
            include: { dishes: true },
          });
          if (!restaurant) throw new Error("Restaurant not found");

          resultData = {
            restaurant: {
              id: restaurant.id,
              name: restaurant.name,
              isOpen: restaurant.isOpen,
              description: sanitizeUntrustedText(restaurant.description).cleanText,
            },
            dishes: restaurant.dishes.map((d: any) => {
              const check = checkDietAndAllergens(user, d);
              return {
                id: d.id,
                name: d.name,
                price: d.price,
                vegType: d.vegType,
                jainFriendly: d.jainFriendly,
                safeForUser: check.allowed,
                guardrailNote: check.message ?? null,
              };
            }),
          };
          break;
        }

        case "add_to_cart": {
          const quantity = Math.max(1, Number(args.quantity ?? 1));
          const dish = await prisma.dish.findUnique({
            where: { id: String(args.dishId) },
            include: { restaurant: true },
          });
          if (!dish) throw new Error("Dish not found");
          if (!dish.restaurant.isOpen) {
            throw new Error(`Guardrail blocked: ${dish.restaurant.name} is currently closed.`);
          }

          const check = checkDietAndAllergens(user, dish);
          if (!check.allowed) {
            throw new Error(`Guardrail blocked: ${check.message}`);
          }

          const cart = cartStore.get(userId) ?? [];
          const existing = cart.find((c) => c.dishId === dish.id);
          if (existing) {
            existing.quantity += quantity;
          } else {
            cart.push({
              dishId: dish.id,
              restaurantId: dish.restaurantId,
              name: dish.name,
              price: dish.price,
              quantity,
            });
          }
          cartStore.set(userId, cart);

          resultData = {
            message: `Added ${quantity}x ${dish.name} to cart.`,
            cart,
            total: cart.reduce((sum, i) => sum + i.price * i.quantity, 0),
          };
          break;
        }

        case "view_cart": {
          const cart = cartStore.get(userId) ?? [];
          resultData = {
            items: cart,
            total: cart.reduce((sum, i) => sum + i.price * i.quantity, 0),
          };
          break;
        }

        case "preview_order": {
          const cart = cartStore.get(userId) ?? [];
          if (cart.length === 0) throw new Error("Your cart is empty.");

          const total = cart.reduce((sum, i) => sum + i.price * i.quantity, 0);
          const confirmationId = `cfm_${crypto.randomBytes(12).toString("hex")}`;
          const requiresHighValueConfirm = total > 2000;

          confirmationStore.set(confirmationId, {
            userId,
            restaurantId: cart[0].restaurantId,
            items: [...cart],
            total,
            expiresAt: Date.now() + 5 * 60 * 1000, // 5 minutes
            highValueAcknowledged: !requiresHighValueConfirm,
          });

          resultData = {
            confirmationId,
            expiresInSeconds: 300,
            items: cart,
            total,
            requiresHighValueConfirm,
            message: requiresHighValueConfirm
              ? `Order total is ₹${total} (above ₹2,000 limit). Call place_order with confirmationId and confirmHighValue: true.`
              : `Order preview ready for ₹${total}. Call place_order with confirmationId to confirm.`,
          };
          break;
        }

        case "place_order": {
          const confirmationId = String(args.confirmationId ?? "");
          const record = confirmationStore.get(confirmationId);

          if (!record || record.userId !== userId) {
            throw new Error("Invalid confirmationId. You must call preview_order first.");
          }
          if (Date.now() > record.expiresAt) {
            confirmationStore.delete(confirmationId);
            throw new Error("confirmationId has expired. Please call preview_order again.");
          }
          if (record.total > 2000 && !args.confirmHighValue) {
            throw new Error("High-value order (> ₹2,000) requires confirmHighValue: true.");
          }

          const order = await prisma.order.create({
            data: {
              userId,
              restaurantId: record.restaurantId,
              status: "PLACED",
              total: record.total,
            },
          });

          confirmationStore.delete(confirmationId);
          cartStore.set(userId, []);

          resultData = {
            orderId: order.id,
            status: order.status,
            total: order.total,
            message: "Order placed successfully!",
          };
          break;
        }

        case "track_order": {
          const order = await prisma.order.findFirst({
            where: { id: String(args.orderId), userId },
          });
          if (!order) throw new Error("Order not found");

          const elapsedMinutes = Math.floor((Date.now() - order.createdAt.getTime()) / 60000);
          const stageIndex = Math.min(elapsedMinutes, STATUS_SEQUENCE.length - 1);
          const simulatedStatus =
            order.status === "CANCELLED" ? "CANCELLED" : STATUS_SEQUENCE[stageIndex];

          resultData = {
            orderId: order.id,
            status: simulatedStatus,
            total: order.total,
            etaMinutes: Math.max(0, 25 - elapsedMinutes * 5),
          };
          break;
        }

        case "cancel_order": {
          const order = await prisma.order.findFirst({
            where: { id: String(args.orderId), userId },
          });
          if (!order) throw new Error("Order not found");
          if (order.status === "DELIVERED") {
            throw new Error("Cannot cancel a delivered order.");
          }

          const updated = await prisma.order.update({
            where: { id: order.id },
            data: { status: "CANCELLED" },
          });

          resultData = {
            orderId: updated.id,
            status: updated.status,
            message: "Order cancelled successfully.",
          };
          break;
        }

        default:
          throw new Error(`Unknown tool: ${toolName}`);
      }

      res.json({
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify(resultData) }],
        },
      });
      return;
    }

    res.status(400).json({
      jsonrpc: "2.0",
      error: { code: -32601, message: `Unsupported method: ${method}` },
      id,
    });
  } catch (err: any) {
    res.json({
      jsonrpc: "2.0",
      id,
      result: {
        isError: true,
        content: [{ type: "text", text: err?.message ?? String(err) }],
      },
    });
  }
});

export default router;