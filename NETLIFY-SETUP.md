# Netlify setup

This project serves the existing invitation from `wwwroot` and uses Netlify Functions plus Netlify Database for RSVP processing. The reception list, venue details, and passwords must stay out of GitHub.

## Connect the repository

1. In Netlify, choose **Add new project → Import an existing project** and select `TheInviteSource/Natheerah-Yusuf-sWeddingInvitation`.
2. Leave the base directory and build command empty. `netlify.toml` selects `wwwroot` for the site and `netlify/functions` for the API.
3. Enable Netlify Database in the new site's **Data & Storage → Database** area. The initial schema is in `netlify/database/migrations`.
4. Add these environment variables in the site's Netlify UI. Do not put their values in the repository:
   - `SESSION_SIGNING_SECRET`: a random secret with at least 32 characters.
   - `HOST_DASHBOARD_PASSWORD`: the shared host password.
   - `RSVP_ALLOW_UPDATES`: `true`.
   - `RSVP_ALLOW_DECLINED_VENUE`: `false` unless the hosts decide otherwise.
   - `PRIVATE_VENUE_JSON` is not used; the private venue data is inserted into the database by the local import script.
5. Add a local-only file at `private-import/venues.json` with the agreed venue data. That folder is outside this repository and must remain private.
6. Run the private-data import script only after confirming the destination is the correct Netlify site. It requires the Netlify Database connection to be available to the local Node process and asks for the exact phrase `IMPORT PRIVATE INVITATION DATA` before sending anything.

## Free plan note

Netlify's Free plan has a hard monthly usage limit. Database compute and traffic use credits; keep automatic paid upgrades or auto-recharge disabled. If a limit is reached, the site may pause until the monthly reset.

## Current app behavior

- Guest name checks and RSVP limits are validated in server functions.
- RSVP attendee names are saved with the response; dietary fields are not used.
- Venue information is returned only after a saved RSVP and is stored in the private database.
- Host responses require a host name and the server-side password.
- The database seed and venue files are private and must never be committed.
