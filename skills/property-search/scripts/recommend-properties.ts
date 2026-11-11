import { recommendProperties, formatRecommendations, formatRecommendationError } from "../../../src/skills/property-search/recommendProperties";
import { closeDatabase } from "../../../src/tools/database";

async function main() {
  try {
    if (process.argv.length !== 3) throw new Error("Expected one listing ID argument.");
    console.log(formatRecommendations(await recommendProperties(process.argv[2])));
  } catch (error) {
    console.error(formatRecommendationError(error));
    process.exitCode = 1;
  } finally {
    await closeDatabase();
  }
}

main();
