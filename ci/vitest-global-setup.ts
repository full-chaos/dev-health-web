import { generateStreamValidators } from "../scripts/generate-stream-validators.mjs";

// CHAOS-15217: src/lib/acr/streamValidators.{js,d.ts} are built from the vendored schemas, not committed.
export default async function setup(): Promise<void> {
    await generateStreamValidators();
}
