# Wedding invitation · Visual Studio 2022

This solution serves the existing invitation and its RSVP endpoints from one ASP.NET Core 9 site. SQL Server LocalDB stores the reception invitations and RSVP replies. The 46-household reception list is loaded from the private `Data/reception-guests.json` file into the database the first time the app starts; the file is outside `wwwroot` and is never served to guests.

## Open and run

1. Open `WeddingInvitation.sln` (or `WeddingInvitation.slnx`) in Visual Studio 2022 Enterprise.
2. Let Visual Studio restore the two Entity Framework packages.
3. Open **View → Terminal** in Visual Studio and run these commands from this folder if you want to enable the private host dashboard. Choose a private password of at least 12 characters. Local development creates a temporary signing secret in memory automatically; production must provide its own signing secret. The project already has its User Secrets ID configured.

```powershell
dotnet user-secrets set "Rsvp:HostPassword" "replace-with-a-private-password" --project .\WeddingInvitation.csproj
```

4. Press **F5**. LocalDB creates the database on first run and seeds the invited households.
5. The site opens locally. Use the **❧ Hosts** link and the selected host name plus the private host password to view submitted replies.

The site uses the no-code name lookup previously requested. Guests type their invited household name; SQL Server supplies the authoritative party limit, and the server rejects a larger number. This avoids distributing invitation codes, although a household name alone is a weaker identity check than a private code.

## RSVP deadline and venue

The RSVP deadline can be set as Unix milliseconds in User Secrets, in the Cape Town timezone (South Africa uses UTC+02:00):

```powershell
dotnet user-secrets set "Rsvp:DeadlineAt" "<unix-milliseconds>" --project .\WeddingInvitation.csproj
```

Private venue information can be configured under `PrivateVenue` using User Secrets; it is returned only after a verified guest has saved an RSVP. For example:

```powershell
dotnet user-secrets set "PrivateVenue:reception:name" "Nico Malan" --project .\WeddingInvitation.csproj
dotnet user-secrets set "PrivateVenue:reception:address" "<private address>" --project .\WeddingInvitation.csproj
dotnet user-secrets set "PrivateVenue:reception:mapUrl" "<private map link>" --project .\WeddingInvitation.csproj
```

Do not put host passwords, signing secrets, private venue addresses, or a production database password in `appsettings.json` or `wwwroot`.

## Database and online use

The default connection is Visual Studio's SQL Server LocalDB, which is for development on this computer. For a network SQL Server, set `ConnectionStrings:RsvpDatabase` in User Secrets to its connection string and create the database/user with least privilege. **Visual Studio is the development tool, not an internet host**: guests cannot submit from their phones until this ASP.NET Core app and a reachable SQL Server are deployed to internet-accessible hosting. LocalDB must not be exposed directly to the internet.

The current host screen lists responses and totals. No guestbook or public response list is exposed. Backups, hosting, TLS, and a proper production SQL Server account still need configuration before public launch.
