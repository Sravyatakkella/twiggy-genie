# Twiggy Genie

AI-powered Indian food ordering assistant with a **Model Context Protocol (MCP)** server, code-level safety guardrails, multi-turn conversational memory, and a live Zomato/Swiggy-inspired web dashboard.

## Features
- **Per-User Auth & Eval Token Contract**: `POST /api/eval/token` creates a fresh isolated user in Neon Postgres with diet, allergens, city, and budget preferences and returns a Bearer token.
- **8-Tool MCP Server (`/mcp`)**: Typed Streamable HTTP / JSON-RPC endpoint supporting `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, and `cancel_order`.
- **Hard Code-Level Guardrails**: Enforces allergen checks, diet restrictions (Veg, Jain, Eggetarian, Non-Veg), closed-restaurant blocking, prompt-injection sanitization on restaurant descriptions, and a ₹2,000 high-value order gate.
- **Two-Step Order Confirmation**: `place_order` strictly requires a valid, unexpired `confirmationId` (5-minute TTL) issued by `preview_order`.
- **Order Lifecycle Simulator**: Tracks orders across `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` (or `CANCELLED`).
- **Conversational AI Agent**: Powered by Gemini API with multi-turn memory, delivery address/friend-recipient clarification, and formatted markdown responses.
{ "token": "tg_..." }
## Getting a Test Token (Automated Eval Contract)
Create a fresh user profile and retrieve a Bearer token for `/mcp`:

```bash
curl -X POST http://localhost:4000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"jain","allergens":["peanuts"],"city":"Pune","budget":500}'

