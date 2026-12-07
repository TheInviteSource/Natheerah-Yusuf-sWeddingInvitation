using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using WeddingInvitation;

var guestSeedJsonOptions = new JsonSerializerOptions { PropertyNameCaseInsensitive = true };
var builder = WebApplication.CreateBuilder(args);
builder.Services.AddDbContext<RsvpDb>(options => options.UseSqlServer(builder.Configuration.GetConnectionString("RsvpDatabase")));
builder.Services.AddSingleton<SessionTokens>();
builder.Services.AddRateLimiter(options => options.AddPolicy("login", httpContext =>
    RateLimitPartition.GetFixedWindowLimiter(
        httpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown",
        _ => new FixedWindowRateLimiterOptions
        {
            PermitLimit = 20,
            Window = TimeSpan.FromMinutes(15),
            QueueLimit = 0,
            AutoReplenishment = true
        })));
builder.Services.Configure<Microsoft.AspNetCore.RateLimiting.RateLimiterOptions>(options =>
{
    options.OnRejected = async (context, cancellationToken) =>
    {
        context.HttpContext.Response.StatusCode = StatusCodes.Status429TooManyRequests;
        await context.HttpContext.Response.WriteAsJsonAsync(new
        {
            code = "resource-exhausted",
            message = "There have been several name checks from this connection. Please wait a few minutes and try again."
        }, cancellationToken);
    };
});

var app = builder.Build();
app.UseHttpsRedirection();
app.UseDefaultFiles();
app.UseStaticFiles();
app.UseRateLimiter();

using (var scope = app.Services.CreateScope())
{
    var db = scope.ServiceProvider.GetRequiredService<RsvpDb>();
    await db.Database.EnsureCreatedAsync();
    var listPath = Path.Combine(AppContext.BaseDirectory, "Data", "reception-guests.json");
    if (File.Exists(listPath))
    {
        var rows = JsonSerializer.Deserialize<List<GuestSeed>>(await File.ReadAllTextAsync(listPath), guestSeedJsonOptions) ?? [];
        var importedGuests = await db.InvitedGuests.ToListAsync();
        var byNormalizedName = importedGuests.ToDictionary(guest => guest.NormalizedName, StringComparer.Ordinal);
        var expectedNames = rows.Where(row => row.PartyLimit > 0).Select(row => NameTools.Normalize(row.Name)).ToHashSet(StringComparer.Ordinal);
        foreach (var previousInvitation in importedGuests.Where(guest => guest.Active && !expectedNames.Contains(guest.NormalizedName)))
            previousInvitation.Active = false;
        foreach (var row in rows.Where(row => row.PartyLimit > 0))
        {
            var normalizedName = NameTools.Normalize(row.Name);
            if (byNormalizedName.TryGetValue(normalizedName, out var existing))
            {
                existing.Name = row.Name.Trim();
                existing.PartyLimit = row.PartyLimit;
                existing.Active = true;
            }
            else
            {
                var added = new InvitedGuest { Name = row.Name.Trim(), NormalizedName = normalizedName, PartyLimit = row.PartyLimit };
                db.InvitedGuests.Add(added);
                byNormalizedName.Add(normalizedName, added);
            }
        }
        await db.SaveChangesAsync();
        app.Logger.LogInformation("Synchronized {HouseholdCount} reception guest invitations from the private guest list.", rows.Count(row => row.PartyLimit > 0));
    }
}

app.MapGet("/api/settings", (IConfiguration config) => Results.Json(new
{
    deadlineAt = long.TryParse(config["Rsvp:DeadlineAt"], out var deadline) ? deadline : (long?)null,
    timeZone = "Africa/Johannesburg"
}));

app.MapPost("/api/guest/verify", async Task<IResult> (GuestNameRequest input, RsvpDb db, SessionTokens sessions, HttpContext context, ILogger<Program> logger) =>
{
    try
    {
        var name = NameTools.Normalize(input.Name);
        if (name.Length < 2) return Api.Error(400, "invalid-argument", "Enter the name shown on your invitation.");
        var invitedGuests = await db.InvitedGuests.ToListAsync();
        var matches = invitedGuests.Where(g => g.Active && GuestNameTools.Matches(g.Name, name)).ToList();
        if (matches.Count > 1)
            return Api.Error(409, "ambiguous-name", "That name appears on more than one invitation. Enter your full name or contact the hosts.");
        var match = matches.SingleOrDefault();
        if (match is null)
        {
            var listPath = Path.Combine(AppContext.BaseDirectory, "Data", "reception-guests.json");
            if (File.Exists(listPath))
            {
                var rows = JsonSerializer.Deserialize<List<GuestSeed>>(await File.ReadAllTextAsync(listPath), guestSeedJsonOptions) ?? [];
                var matchingRows = rows.Where(candidate => candidate.PartyLimit > 0 && GuestNameTools.Matches(candidate.Name, name)).ToList();
                if (matchingRows.Count > 1)
                    return Api.Error(409, "ambiguous-name", "That name appears on more than one invitation. Enter your full name or contact the hosts.");
                var row = matchingRows.SingleOrDefault();
                if (row is not null)
                {
                    var normalizedHouseholdName = NameTools.Normalize(row.Name);
                    match = invitedGuests.SingleOrDefault(g => g.NormalizedName == normalizedHouseholdName);
                    if (match is null)
                    {
                        match = new InvitedGuest { Name = row.Name.Trim(), NormalizedName = normalizedHouseholdName, PartyLimit = row.PartyLimit };
                        db.InvitedGuests.Add(match);
                    }
                    else
                    {
                        match.Name = row.Name.Trim();
                        match.PartyLimit = row.PartyLimit;
                        match.Active = true;
                    }
                    await db.SaveChangesAsync();
                }
            }
        }
        if (match is null || !match.Active) return Api.Error(404, "not-found", "We couldn't match that name to an invitation. Check the spelling or contact the hosts.");
        var token = sessions.Create("guest", match.Id.ToString());
        return Results.Json(await GuestState(db, match, token, app.Configuration, context.RequestAborted));
    }
    catch (Exception error)
    {
        logger.LogError(error, "Guest RSVP name verification failed.");
        return Api.Error(500, "internal", "The RSVP service could not complete the name check. Please try again, or contact the hosts if it continues.");
    }
}).RequireRateLimiting("login");

app.MapGet("/api/guest/state", async Task<IResult> (HttpContext context, RsvpDb db, SessionTokens sessions) =>
{
    if (!sessions.TryRead(context, "guest", out var id) || !int.TryParse(id, out var guestId)) return Api.Error(401, "unauthenticated", "Your session expired. Enter your name again.");
    var guest = await db.InvitedGuests.SingleOrDefaultAsync(g => g.Id == guestId && g.Active);
    return guest is null ? Api.Error(403, "permission-denied", "This invitation is no longer active.") : Results.Json(await GuestState(db, guest, null, app.Configuration, context.RequestAborted));
});

app.MapPost("/api/guest/rsvp", async Task<IResult> (RsvpRequest input, HttpContext context, RsvpDb db, SessionTokens sessions, IConfiguration config) =>
{
    if (!sessions.TryRead(context, "guest", out var id) || !int.TryParse(id, out var guestId)) return Api.Error(401, "unauthenticated", "Your session expired. Enter your name again.");
    var guest = await db.InvitedGuests.SingleOrDefaultAsync(g => g.Id == guestId && g.Active);
    if (guest is null) return Api.Error(403, "permission-denied", "This invitation is no longer active.");
    if (input.Attendance is not ("yes" or "no")) return Api.Error(400, "invalid-argument", "Choose whether you will attend.");
    var attendeeNames = input.Attendance == "yes" ? AttendeeNameTools.Parse(input.AttendeeNames) : [];
    var count = attendeeNames.Count;
    if (input.Attendance == "yes" && count == 0) return Api.Error(400, "invalid-argument", "Please enter the name of everyone attending, including yourself.");
    if (count > guest.PartyLimit) return Api.Error(400, "invalid-argument", $"Your invitation allows up to {guest.PartyLimit} people. Please remove extra names.");
    if (attendeeNames.Any(name => name.Length > 80)) return Api.Error(400, "invalid-argument", "Each attendee name must be 80 characters or fewer.");
    if (DeadlineClosed(config)) return Api.Error(412, "failed-precondition", "The RSVP deadline has passed.");
    var response = await db.Rsvps.SingleOrDefaultAsync(r => r.GuestId == guestId);
    var attendeeNamesText = string.Join('\n', attendeeNames);
    if (response is null) db.Rsvps.Add(new Rsvp { GuestId = guestId, Attendance = input.Attendance, PartyCount = count, AttendeeNames = attendeeNamesText, UpdatedAt = DateTimeOffset.UtcNow });
    else { response.Attendance = input.Attendance; response.PartyCount = count; response.AttendeeNames = attendeeNamesText; response.UpdatedAt = DateTimeOffset.UtcNow; }
    await db.SaveChangesAsync();
    return Results.Json(new { saved = true, message = "Your RSVP has been saved." });
});

app.MapPost("/api/host/login", IResult (HostLoginRequest input, HttpContext context, SessionTokens sessions, IConfiguration config) =>
{
    var validHosts = new[] { "Natheerah Sait", "Nuraan Sait", "Shifaa Obaray" };
    var expected = config["Rsvp:HostPassword"] ?? "";
    if (!validHosts.Contains(input.Name?.Trim(), StringComparer.OrdinalIgnoreCase) || !Api.SecretEquals(input.Password ?? "", expected) || expected.Length < 12)
        return Api.Error(403, "permission-denied", "The name or host password is incorrect.");
    return Results.Json(new { token = sessions.Create("host", input.Name!.Trim()) });
}).RequireRateLimiting("login");

app.MapGet("/api/guest/venue", async Task<IResult> (HttpContext context, RsvpDb db, SessionTokens sessions, IConfiguration config) =>
{
    if (!sessions.TryRead(context, "guest", out var id) || !int.TryParse(id, out var guestId)) return Api.Error(401, "unauthenticated", "Your session expired. Enter your name again.");
    var rsvp = await db.Rsvps.AsNoTracking().SingleOrDefaultAsync(r => r.GuestId == guestId);
    if (rsvp is null) return Api.Error(412, "failed-precondition", "Save your RSVP before viewing venue information.");
    var allowDeclined = bool.TryParse(config["Rsvp:AllowDeclinedVenue"], out var configuredAllowDeclined) && configuredAllowDeclined;
    if (rsvp.Attendance != "yes" && !allowDeclined)
        return Api.Error(403, "permission-denied", "Venue details are available to guests whose attendance is confirmed.");
    var nikkah = config.GetSection("PrivateVenue:Nikkah");
    var reception = config.GetSection("PrivateVenue:Reception");
    if (!nikkah.Exists() && !reception.Exists()) return Api.Error(503, "unavailable", "Private venue details have not been configured yet.");
    return Results.Json(new
    {
        nikkah = new { name = nikkah["Name"], address = nikkah["Address"], mapUrl = nikkah["MapUrl"], directions = nikkah["Directions"] },
        reception = new { name = reception["Name"], address = reception["Address"], mapUrl = reception["MapUrl"], directions = reception["Directions"] },
        arrivalInstructions = config["PrivateVenue:ArrivalInstructions"]
    });
});

app.MapGet("/api/host/responses", async Task<IResult> (HttpContext context, RsvpDb db, SessionTokens sessions) =>
{
    if (!sessions.TryRead(context, "host", out _)) return Api.Error(401, "unauthenticated", "Host session expired. Sign in again.");
    var rows = await db.Rsvps.AsNoTracking().Join(db.InvitedGuests.AsNoTracking(), r => r.GuestId, g => g.Id, (r, g) => new
    {
        g.Name, g.PartyLimit, g.Active, r.Attendance, r.PartyCount, r.AttendeeNames, r.UpdatedAt
    }).OrderBy(row => row.Name).ToListAsync();
    var guests = rows.Select(row => new { name = row.Name, invitationActive = row.Active, status = row.Active ? row.Attendance == "yes" ? "accepted" : "declined" : "review", partyCount = row.Attendance == "yes" ? row.PartyCount : 0, attendeeNames = row.AttendeeNames, partyLimit = row.PartyLimit, updatedAt = row.UpdatedAt.ToUnixTimeMilliseconds() });
    var list = guests.ToList();
    return Results.Json(new { guests = list, stats = new { accepted = list.Count(g => g.status == "accepted"), declined = list.Count(g => g.status == "declined"), peopleAttending = list.Where(g => g.invitationActive).Sum(g => g.partyCount), needsReview = list.Count(g => !g.invitationActive) } });
});

app.MapFallbackToFile("index.html");
app.Run();

static bool DeadlineClosed(IConfiguration config) => long.TryParse(config["Rsvp:DeadlineAt"], out var deadline) && deadline > 0 && DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() >= deadline;

static async Task<object> GuestState(RsvpDb db, InvitedGuest guest, string? token, IConfiguration config, CancellationToken cancellationToken)
{
    var rsvp = await db.Rsvps.AsNoTracking().SingleOrDefaultAsync(r => r.GuestId == guest.Id, cancellationToken);
    return new
    {
        token,
        guest = new { name = guest.Name, partyLimit = guest.PartyLimit },
        rsvp = rsvp is null ? null : new { attendance = rsvp.Attendance, partyCount = rsvp.PartyCount, attendeeNames = rsvp.AttendeeNames, updatedAt = rsvp.UpdatedAt.ToUnixTimeMilliseconds() },
        deadlineAt = long.TryParse(config["Rsvp:DeadlineAt"], out var deadline) ? deadline : (long?)null,
        timeZone = "Africa/Johannesburg",
        closed = long.TryParse(config["Rsvp:DeadlineAt"], out var closeAt) && closeAt > 0 && DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() >= closeAt
    };
}

public sealed record GuestNameRequest(string? Name);
public sealed record RsvpRequest(string? Attendance, string? AttendeeNames);
public sealed record HostLoginRequest(string? Name, string? Password);
public sealed record GuestSeed(string Name, int PartyLimit);

public sealed class InvitedGuest
{
    public int Id { get; set; }
    public required string Name { get; set; }
    public required string NormalizedName { get; set; }
    public int PartyLimit { get; set; }
    public bool Active { get; set; } = true;
    public Rsvp? Rsvp { get; set; }
}

public sealed class Rsvp
{
    public int GuestId { get; set; }
    public required string Attendance { get; set; }
    public int PartyCount { get; set; }
    public string AttendeeNames { get; set; } = "";
    public DateTimeOffset UpdatedAt { get; set; }
    public InvitedGuest? Guest { get; set; }
}

public sealed class RsvpDb(DbContextOptions<RsvpDb> options) : DbContext(options)
{
    public DbSet<InvitedGuest> InvitedGuests => Set<InvitedGuest>();
    public DbSet<Rsvp> Rsvps => Set<Rsvp>();
    protected override void OnModelCreating(ModelBuilder model)
    {
        model.Entity<InvitedGuest>().HasIndex(g => g.NormalizedName).IsUnique();
        model.Entity<InvitedGuest>().Property(g => g.Name).HasMaxLength(160);
        model.Entity<InvitedGuest>().Property(g => g.NormalizedName).HasMaxLength(160);
        model.Entity<Rsvp>().HasKey(r => r.GuestId);
        model.Entity<Rsvp>().Property(r => r.Attendance).HasMaxLength(3);
        model.Entity<Rsvp>().Property(r => r.AttendeeNames).HasColumnName("Dietary").HasMaxLength(500);
        model.Entity<InvitedGuest>().HasOne(g => g.Rsvp).WithOne(r => r.Guest).HasForeignKey<Rsvp>(r => r.GuestId).OnDelete(DeleteBehavior.Cascade);
    }
}

public static class NameTools
{
    public static string Normalize(string? value) => (value ?? "").Trim().Normalize(NormalizationForm.FormKC).ToLowerInvariant().Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries) is var parts ? string.Join(' ', parts) : "";
}

public static class AttendeeNameTools
{
    public static List<string> Parse(string? value) => (value ?? "")
        .Replace("\r", "")
        .Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
        .Where(name => name.Length > 0)
        .ToList();
}

public static class GuestNameTools
{
    public static bool Matches(string? invitationName, string normalizedInput)
    {
        var fullName = NameTools.Normalize(invitationName);
        if (fullName == normalizedInput) return true;
        return System.Text.RegularExpressions.Regex
            .Split(invitationName ?? "", @"\s*(?:&|,|\band\b)\s*", System.Text.RegularExpressions.RegexOptions.IgnoreCase)
            .Select(NameTools.Normalize)
            .Any(name => name.Length > 0 && name == normalizedInput);
    }
}

public sealed class SessionTokens(IConfiguration config, IHostEnvironment environment)
{
    private static readonly TimeSpan Lifetime = TimeSpan.FromHours(3);
    private static readonly Lazy<string> DevelopmentSecret = new(() => Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)));
    private string Secret => config["Rsvp:SessionSecret"] is { Length: >= 32 } value
        ? value
        : environment.IsDevelopment()
            ? DevelopmentSecret.Value
            : throw new InvalidOperationException("Set Rsvp:SessionSecret in user secrets before starting the app.");
    public string Create(string kind, string subject)
    {
        var payload = Convert.ToBase64String(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new TokenPayload(kind, subject, DateTimeOffset.UtcNow.Add(Lifetime).ToUnixTimeSeconds())))).TrimEnd('=').Replace('+', '-').Replace('/', '_');
        using var hmac = new HMACSHA256(Encoding.UTF8.GetBytes(Secret));
        var signature = Convert.ToBase64String(hmac.ComputeHash(Encoding.UTF8.GetBytes(payload))).TrimEnd('=').Replace('+', '-').Replace('/', '_');
        return $"{payload}.{signature}";
    }
    public bool TryRead(HttpContext context, string kind, out string subject)
    {
        subject = "";
        try
        {
            var token = context.Request.Headers.Authorization.ToString();
            if (!token.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase)) return false;
            var parts = token[7..].Split('.');
            if (parts.Length != 2) return false;
            using var hmac = new HMACSHA256(Encoding.UTF8.GetBytes(Secret));
            var expected = hmac.ComputeHash(Encoding.UTF8.GetBytes(parts[0]));
            var actual = FromBase64Url(parts[1]);
            if (!CryptographicOperations.FixedTimeEquals(expected, actual)) return false;
            var payload = JsonSerializer.Deserialize<TokenPayload>(FromBase64Url(parts[0]));
            if (payload is null || payload.Kind != kind || payload.Expires < DateTimeOffset.UtcNow.ToUnixTimeSeconds()) return false;
            subject = payload.Subject;
            return true;
        }
        catch { return false; }
    }
    private static byte[] FromBase64Url(string value) => Convert.FromBase64String(value.Replace('-', '+').Replace('_', '/') + new string('=', (4 - value.Length % 4) % 4));
    private sealed record TokenPayload(string Kind, string Subject, long Expires);
}

public static class Api
{
    public static IResult Error(int status, string code, string message) => Results.Json(new { code, message }, statusCode: status);
    public static bool SecretEquals(string left, string right)
    {
        var a = SHA256.HashData(Encoding.UTF8.GetBytes(left));
        var b = SHA256.HashData(Encoding.UTF8.GetBytes(right));
        return CryptographicOperations.FixedTimeEquals(a, b);
    }
}
