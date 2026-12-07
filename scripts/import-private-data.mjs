import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { getConnectionString } from "@netlify/database";
import postgres from "postgres";

const guestListPath = process.env.INVITATION_GUEST_LIST_PATH || fileURLToPath(new URL("../../../../private-import/invited-guests.json", import.meta.url));
const venuePath = process.env.INVITATION_VENUE_PATH || fileURLToPath(new URL("../../../../private-import/venues.json", import.meta.url));
const guests = JSON.parse(await readFile(guestListPath, "utf8"));
const venues = JSON.parse(await readFile(venuePath, "utf8"));
if (!Array.isArray(guests) || !guests.length || !venues?.nikkah || !venues?.reception) throw new Error("The private guest list or venue file is missing or invalid.");

const prompt = createInterface({ input: stdin, output: stdout });
stdout.write(`This will send ${guests.length} private reception invitations (party allowance total: ${guests.reduce((sum, guest) => sum + Number(guest.partyLimit || 0), 0)}) and private venue details to the Netlify Database connected to this site.\n`);
stdout.write("Nothing is uploaded unless you type exactly: IMPORT PRIVATE INVITATION DATA\n");
const answer = await prompt.question("> ");
prompt.close();
if (answer !== "IMPORT PRIVATE INVITATION DATA") {
  stdout.write("Import cancelled. No invitation data was sent.\n");
  process.exit(0);
}

const sql = postgres(getConnectionString(), { max: 1, prepare: false });
function normalize(value) { return String(value || "").trim().normalize("NFKC").toLocaleLowerCase("en-ZA").split(/\s+/).filter(Boolean).join(" "); }
try {
  await sql.begin(async (tx) => {
    const validGuests = guests.filter((guest) => Number(guest.partyLimit) > 0 && String(guest.name || "").trim());
    for (const guest of validGuests) {
      const name = String(guest.name).trim();
      await tx`INSERT INTO invited_guests(name, normalized_name, party_limit, active)
        VALUES (${name}, ${normalize(name)}, ${Number(guest.partyLimit)}, TRUE)
        ON CONFLICT (normalized_name) DO UPDATE SET name = EXCLUDED.name, party_limit = EXCLUDED.party_limit, active = TRUE`;
    }
    const activeNames = validGuests.map((guest) => normalize(guest.name));
    await tx`UPDATE invited_guests SET active = FALSE WHERE NOT (normalized_name = ANY(${activeNames}))`;
    await tx`INSERT INTO private_settings(setting_key, setting_value) VALUES ('venue', ${tx.json(venues)})
      ON CONFLICT (setting_key) DO UPDATE SET setting_value = EXCLUDED.setting_value`;
  });
  stdout.write(`Imported ${guests.filter((guest) => Number(guest.partyLimit) > 0).length} invitations and private venue details.\n`);
} finally {
  await sql.end();
}
