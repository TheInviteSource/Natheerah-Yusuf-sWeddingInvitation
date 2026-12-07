# Natheerah & Yusuf’s Wedding Invitation

The invitation is a static site served from `wwwroot`, with RSVP and organiser endpoints provided by Netlify Functions. Netlify Database stores the private reception invitations, submitted responses, and venue reveal information.

**Live invitation:** https://natheerah-yusuf-sweddinginvitation.netlify.app/

## Netlify configuration

- `netlify.toml` publishes `wwwroot` and maps `/api/*` routes to Netlify Functions.
- `netlify/database/migrations/` contains the database schema. Netlify applies migrations during production deploys.
- Keep the guest list, RSVP responses, venue links, and all secrets out of GitHub and public site files.
- Production and deploy previews have separate visibility. Keep production public for guests and previews private.

## Required function secrets

Set these in the Netlify project’s **Keys and secrets** page, with secret values enabled and the **Functions** scope:

- `NETLIFY_DB_URL`: the production database’s read/write connection string.
- `SESSION_SIGNING_SECRET`: a random secret at least 32 characters long.
- `HOST_DASHBOARD_PASSWORD`: the organiser password, at least 12 characters long.

After changing environment variables, create a new production deploy for the updated values to take effect. With Git-based deploys, pushing a commit to the production branch starts that deploy.

Optional settings:

- `RSVP_DEADLINE_AT`: RSVP deadline as Unix milliseconds. The display timezone is `Africa/Johannesburg`.
- `RSVP_ALLOW_UPDATES`: set to `false` to stop guests changing saved responses.
- `RSVP_ALLOW_DECLINED_VENUE`: set to `true` if guests who decline should also see the venue.

The invitation list and private venue details are kept in the workspace’s separate `private-import` folder and are loaded into the production database through the private import workflow. Do not copy them into `wwwroot`, this README, or a public Git branch.
