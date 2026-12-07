using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace WeddingInvitation;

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
    public static string Normalize(string? value)
    {
        var parts = (value ?? "").Trim().Normalize(NormalizationForm.FormKC).ToLowerInvariant()
            .Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries);
        return string.Join(' ', parts);
    }
}

public sealed class SessionTokens
{
    private static readonly TimeSpan Lifetime = TimeSpan.FromHours(3);
    private readonly string secret;

    public SessionTokens(IConfiguration config, IHostEnvironment environment)
    {
        var configuredSecret = config["Rsvp:SessionSecret"];
        secret = configuredSecret is { Length: >= 32 }
            ? configuredSecret
            : environment.IsDevelopment()
                ? Convert.ToBase64String(RandomNumberGenerator.GetBytes(48))
                : "";
    }

    private string Secret => secret.Length >= 32 ? secret : throw new InvalidOperationException("Set Rsvp:SessionSecret in a secure production configuration source.");
    public string Create(string kind, string subject)
    {
        var payload = ToBase64Url(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new TokenPayload(kind, subject, DateTimeOffset.UtcNow.Add(Lifetime).ToUnixTimeSeconds()))));
        using var hmac = new HMACSHA256(Encoding.UTF8.GetBytes(Secret));
        return $"{payload}.{ToBase64Url(hmac.ComputeHash(Encoding.UTF8.GetBytes(payload)))}";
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
            if (!CryptographicOperations.FixedTimeEquals(expected, FromBase64Url(parts[1]))) return false;
            var payload = JsonSerializer.Deserialize<TokenPayload>(FromBase64Url(parts[0]));
            if (payload is null || payload.Kind != kind || payload.Expires < DateTimeOffset.UtcNow.ToUnixTimeSeconds()) return false;
            subject = payload.Subject;
            return true;
        }
        catch { return false; }
    }
    private static string ToBase64Url(byte[] bytes) => Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');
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
