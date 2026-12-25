import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import { prisma } from "./lib/prisma";
import agentRouter from "./routes/agent";
import evalRouter from "./routes/eval";
import mcpRouter from "./mcp/server";

dotenv.config();

const app = express();
const PORT = Number(process.env.PORT) || 4000;

app.use(cors());
app.use(express.json());
app.use("/api/agent", agentRouter);
app.use("/api/eval", evalRouter);
app.use("/mcp", mcpRouter);

// Health check
app.get("/health", async (_req, res) => {
  try {
    const [restaurants, dishes] = await Promise.all([
      prisma.restaurant.count(),
      prisma.dish.count(),
    ]);
    res.json({ status: "ok", restaurants, dishes });
  } catch (err) {
    res.status(500).json({ status: "error", message: String(err) });
  }
});

// Basic REST endpoints
app.get("/api/restaurants", async (req, res) => {
  const { city, cuisine } = req.query;
  const restaurants = await prisma.restaurant.findMany({
    where: {
      ...(city ? { city: { contains: String(city), mode: "insensitive" } } : {}),
      ...(cuisine
        ? { cuisine: { contains: String(cuisine), mode: "insensitive" } }
        : {}),
    },
    take: 50,
    orderBy: { rating: "desc" },
  });
  res.json(restaurants);
});

app.get("/api/restaurants/:id/menu", async (req, res) => {
  const restaurant = await prisma.restaurant.findUnique({
    where: { id: req.params.id },
    include: { dishes: { orderBy: { rating: "desc" } } },
  });
  if (!restaurant) {
    res.status(404).json({ error: "Restaurant not found" });
    return;
  }
  res.json(restaurant);
});

app.listen(PORT, () => {
  console.log(`Twiggy Genie API running at http://localhost:${PORT}`);
  console.log(`Health check: http://localhost:${PORT}/health`);
  console.log(`MCP endpoint: http://localhost:${PORT}/mcp`);
});