import { PrismaClient } from "@prisma/client";
import fs from "fs";
import path from "path";

const prisma = new PrismaClient();

async function main() {
  const dataDir = path.resolve(process.cwd(), "../../data");
  const restaurantsRaw = JSON.parse(
    fs.readFileSync(path.join(dataDir, "restaurants.json"), "utf-8")
  );
  const dishesRaw = JSON.parse(
    fs.readFileSync(path.join(dataDir, "dishes.json"), "utf-8")
  );

  console.log(`Seeding ${restaurantsRaw.length} restaurants...`);
  for (const r of restaurantsRaw) {
    await prisma.restaurant.upsert({
      where: { id: r.id },
      update: {},
      create: {
        id: r.id,
        name: r.name,
        city: r.city,
        cuisine: r.cuisine,
        description: r.description ?? "",
        lat: Number(r.lat),
        lng: Number(r.lng),
        rating: Number(r.rating),
        openHours: r.open_hours ?? "10:00-23:00",
        isOpen: Boolean(r.is_open),
        priceBand: Number(r.price_band ?? 2),
      },
    });
  }

  console.log(`Seeding ${dishesRaw.length} dishes...`);
  await prisma.dish.createMany({
    data: dishesRaw.map((d: any) => ({
      id: d.id,
      restaurantId: d.restaurant_id,
      name: d.name,
      vegType: String(d.veg_type).toLowerCase(),
      jainFriendly: Boolean(d.jain_friendly),
      spiceLevel: Number(d.spice_level ?? 2),
      allergens: Array.isArray(d.allergens)
        ? d.allergens.map((a: string) => a.toLowerCase())
        : [],
      price: Number(d.price),
      prepMinutes: Number(d.prep_minutes ?? 15),
      rating: Number(d.rating ?? 4.0),
    })),
    skipDuplicates: true,
  });

  console.log("Seeding complete!");
}

main()
  .catch((e) => {
    console.error("Seed error:", e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });