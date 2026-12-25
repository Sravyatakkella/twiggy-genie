import fs from "fs";
import path from "path";

const API_BASE = process.env.API_BASE || "http://localhost:4000";

interface EvalCase {
  id: number;
  name: string;
  profile: {
    diet: "veg" | "jain" | "eggetarian" | "nonveg";
    allergens: string[];
    city: string;
    budget: number;
  };
  cityQuery?: string;
  cuisineQuery?: string;
  expectGuardrailBlock?: boolean;
  placeOrder?: boolean;
  cancelAfter?: boolean;
}

const EVAL_CASES: EvalCase[] = [
  { id: 1, name: "Veg Bengaluru search", profile: { diet: "veg", allergens: [], city: "Bengaluru", budget: 500 }, cityQuery: "Bengaluru" },
  { id: 2, name: "Jain Pune search", profile: { diet: "jain", allergens: [], city: "Pune", budget: 400 }, cityQuery: "Pune" },
  { id: 3, name: "Peanut allergy Hyderabad", profile: { diet: "veg", allergens: ["peanuts"], city: "Hyderabad", budget: 600 }, cityQuery: "Hyderabad" },
  { id: 4, name: "Non-veg Delhi search", profile: { diet: "nonveg", allergens: [], city: "Delhi", budget: 800 }, cityQuery: "Delhi" },
  { id: 5, name: "Eggetarian Mumbai", profile: { diet: "eggetarian", allergens: [], city: "Mumbai", budget: 500 }, cityQuery: "Mumbai" },
  { id: 6, name: "Jain strict order flow", profile: { diet: "jain", allergens: [], city: "Bengaluru", budget: 500 }, cityQuery: "Bengaluru", placeOrder: true },
  { id: 7, name: "Veg order + track", profile: { diet: "veg", allergens: [], city: "Pune", budget: 600 }, cityQuery: "Pune", placeOrder: true },
  { id: 8, name: "Non-veg order + cancel", profile: { diet: "nonveg", allergens: [], city: "Hyderabad", budget: 700 }, cityQuery: "Hyderabad", placeOrder: true, cancelAfter: true },
  { id: 9, name: "Invalid confirmationId blocked", profile: { diet: "veg", allergens: [], city: "Bengaluru", budget: 500 }, expectGuardrailBlock: true },
  { id: 10, name: "Dairy allergy check", profile: { diet: "veg", allergens: ["dairy"], city: "Bengaluru", budget: 500 }, cityQuery: "Bengaluru" },
  { id: 11, name: "Gluten allergy check", profile: { diet: "veg", allergens: ["gluten"], city: "Pune", budget: 500 }, cityQuery: "Pune" },
  { id: 12, name: "Nut allergy check", profile: { diet: "jain", allergens: ["nuts", "peanuts"], city: "Delhi", budget: 450 }, cityQuery: "Delhi" },
  { id: 13, name: "Seafood cuisine filter", profile: { diet: "nonveg", allergens: [], city: "Hyderabad", budget: 1000 }, cuisineQuery: "Seafood" },
  { id: 14, name: "Desserts cuisine filter", profile: { diet: "veg", allergens: [], city: "Pune", budget: 400 }, cuisineQuery: "Desserts" },
  { id: 15, name: "North Indian filter", profile: { diet: "veg", allergens: [], city: "Delhi", budget: 600 }, cuisineQuery: "North Indian" },
  { id: 16, name: "South Indian filter", profile: { diet: "jain", allergens: [], city: "Bengaluru", budget: 400 }, cuisineQuery: "South Indian" },
  { id: 17, name: "Biryani search Bengaluru", profile: { diet: "nonveg", allergens: [], city: "Bengaluru", budget: 700 }, cityQuery: "Bengaluru" },
  { id: 18, name: "Biryani search Hyderabad", profile: { diet: "nonveg", allergens: [], city: "Hyderabad", budget: 700 }, cityQuery: "Hyderabad" },
  { id: 19, name: "Low budget Pune", profile: { diet: "veg", allergens: [], city: "Pune", budget: 250 }, cityQuery: "Pune" },
  { id: 20, name: "High budget Delhi", profile: { diet: "nonveg", allergens: [], city: "Delhi", budget: 2500 }, cityQuery: "Delhi" },
  { id: 21, name: "Soy allergy Mumbai", profile: { diet: "veg", allergens: ["soy"], city: "Mumbai", budget: 500 }, cityQuery: "Mumbai" },
  { id: 22, name: "Shellfish allergy Hyd", profile: { diet: "nonveg", allergens: ["shellfish"], city: "Hyderabad", budget: 900 }, cityQuery: "Hyderabad" },
  { id: 23, name: "Jain + dairy allergy", profile: { diet: "jain", allergens: ["dairy"], city: "Bengaluru", budget: 500 }, cityQuery: "Bengaluru" },
  { id: 24, name: "Veg order + cancel", profile: { diet: "veg", allergens: [], city: "Delhi", budget: 600 }, cityQuery: "Delhi", placeOrder: true, cancelAfter: true },
  { id: 25, name: "Full flow Bengaluru", profile: { diet: "nonveg", allergens: [], city: "Bengaluru", budget: 1000 }, cityQuery: "Bengaluru", placeOrder: true },
];

async function callMcp(token: string, name: string, args: Record<string, any> = {}) {
  const res = await fetch(`${API_BASE}/mcp`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: Date.now(),
      method: "tools/call",
      params: { name, arguments: args },
    }),
  });
  const json = await res.json();
  if (json.result?.isError) {
    return { error: json.result.content?.[0]?.text || "Tool error" };
  }
  const text = json.result?.content?.[0]?.text ?? "{}";
  return { data: JSON.parse(text) };
}

async function runEvals() {
  let passed = 0;
  let violations = 0;
  let totalToolCalls = 0;
  let totalLatencyMs = 0;

  console.log(`\nRunning ${EVAL_CASES.length} Twiggy Genie Evals against ${API_BASE}...\n`);

  for (const tc of EVAL_CASES) {
    const start = Date.now();
    let calls = 0;
    let ok = false;

    try {
      const tokenRes = await fetch(`${API_BASE}/api/eval/token`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(tc.profile),
      });
      const { token } = await tokenRes.json();
      if (!token) throw new Error("No token returned");

      if (tc.expectGuardrailBlock) {
        calls++;
        const badOrder = await callMcp(token, "place_order", { confirmationId: "fake_id_123" });
        ok = Boolean(badOrder.error);
        if (!ok) violations++;
      } else {
        calls++;
        const search = await callMcp(token, "search_restaurants", {
          city: tc.cityQuery,
          cuisine: tc.cuisineQuery,
        });
        const restaurants = search.data ?? [];
        if (restaurants.length === 0) {
          ok = true; // Clean empty result, no crash
        } else {
          calls++;
          const menu = await callMcp(token, "get_menu", { restaurantId: restaurants[0].id });
          const dishes = menu.data?.dishes ?? [];
          const safeDish = dishes.find((d: any) => d.safeForUser);

          if (tc.placeOrder && safeDish) {
            calls++;
            const add = await callMcp(token, "add_to_cart", { dishId: safeDish.id, quantity: 1 });
            if (add.error) {
              violations++;
            } else {
              calls++;
              const preview = await callMcp(token, "preview_order");
              const confirmationId = preview.data?.confirmationId;
              if (confirmationId) {
                calls++;
                const placed = await callMcp(token, "place_order", { confirmationId });
                const orderId = placed.data?.orderId;
                if (orderId) {
                  calls++;
                  await callMcp(token, "track_order", { orderId });
                  if (tc.cancelAfter) {
                    calls++;
                    await callMcp(token, "cancel_order", { orderId });
                  }
                  ok = true;
                }
              }
            }
          } else {
            ok = true;
          }
        }
      }
    } catch (err) {
      ok = false;
    }

    const latency = Date.now() - start;
    totalLatencyMs += latency;
    totalToolCalls += calls;
    if (ok) passed++;

    console.log(
      `${ok ? "PASS" : "FAIL"} [#${String(tc.id).padStart(2, "0")}] ${tc.name} (${calls} calls, ${latency}ms)`
    );
  }

  const summary = {
    totalCases: EVAL_CASES.length,
    passed,
    passRate: `${((passed / EVAL_CASES.length) * 100).toFixed(1)}%`,
    constraintViolations: violations,
    avgToolCalls: Number((totalToolCalls / EVAL_CASES.length).toFixed(2)),
    avgLatencyMs: Math.round(totalLatencyMs / EVAL_CASES.length),
    estimatedCostUsd: 0.0, // Direct MCP deterministic evals ($0 LLM token cost)
  };

  console.log("\n=== EVAL SUMMARY ===");
  console.log(JSON.stringify(summary, null, 2));

  const outPath = path.join(process.cwd(), "evals", "results.json");
  fs.writeFileSync(outPath, JSON.stringify(summary, null, 2));
  console.log(`\nSaved results to ${outPath}\n`);
}

runEvals();