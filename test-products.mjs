/** P6.4 tests — product zod schemas. Run: node test-products.mjs */
import { createProductSchema, updateProductSchema, productIdSchema } from "./src/lib/products/schemas.ts";

let passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log(`  PASS ${name}`); }
  else { failed++; console.log(`  FAIL ${name}`); }
}
const UUID = "123e4567-e89b-42d3-a456-426614174000";

console.log("== createProductSchema ==");
check("valid minimal", createProductSchema.safeParse({ name: "Coffee" }).success);
check("valid full", createProductSchema.safeParse({ name: "Coffee", description: "d", price: 4.5, currency: "usd" }).success);
check("currency normalized uppercase", createProductSchema.safeParse({ name: "x", currency: "pkr" }).data?.currency === "PKR");
check("bad currency rejected", !createProductSchema.safeParse({ name: "x", currency: "US" }).success);
check("empty name rejected", !createProductSchema.safeParse({ name: "  " }).success);
check("name >120 rejected", !createProductSchema.safeParse({ name: "x".repeat(121) }).success);
check("negative price rejected", !createProductSchema.safeParse({ name: "x", price: -1 }).success);
check("description >1000 rejected", !createProductSchema.safeParse({ name: "x", description: "y".repeat(1001) }).success);

console.log("== updateProductSchema / productIdSchema ==");
check("valid update", updateProductSchema.safeParse({ id: UUID, name: "n", description: "", price: null, currency: "USD", isActive: false }).success);
check("bad id rejected", !updateProductSchema.safeParse({ id: "nope", name: "n", currency: "USD", isActive: true }).success);
check("missing isActive rejected", !updateProductSchema.safeParse({ id: UUID, name: "n", currency: "USD" }).success);
check("productIdSchema", productIdSchema.safeParse(UUID).success && !productIdSchema.safeParse("x").success);

console.log(`\n${passed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
