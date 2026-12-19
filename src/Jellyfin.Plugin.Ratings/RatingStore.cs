using System.Text.Json;
using MediaBrowser.Common.Configuration;

namespace Jellyfin.Plugin.Ratings;

public class Rating
{
    public string ItemId { get; set; } = "";      // Jellyfin-Item-ID ("N"-Format)
    public string UserId { get; set; } = "";
    public string UserName { get; set; } = "";
    public double Stars { get; set; }              // 0.5 … 5 in 0.5er-Schritten
    public DateTime Date { get; set; } = DateTime.UtcNow;
}

/// <summary>Durchschnitt und Anzahl pro Titel.</summary>
public record RatingSummary(string ItemId, double Average, int Count, IReadOnlyList<Rating> Ratings);

/// <summary>
/// Speichert alle Bewertungen als JSON:
/// /var/lib/jellyfin/plugins/configurations/Ratings/ratings.json
/// </summary>
public class RatingStore
{
    private static readonly JsonSerializerOptions JsonOpts = new() { WriteIndented = true };
    private readonly string _file;
    private readonly object _lock = new();
    private List<Rating>? _cache;

    public RatingStore(IApplicationPaths paths)
    {
        var dir = Path.Combine(paths.PluginConfigurationsPath, "Ratings");
        Directory.CreateDirectory(dir);
        _file = Path.Combine(dir, "ratings.json");
    }

    /// <summary>Wird nach jeder Änderung ausgelöst (z.B. für die Sammlung).</summary>
    public event EventHandler? Changed;

    public static string Key(Guid id) => id.ToString("N");

    public List<Rating> GetAll()
    {
        lock (_lock)
        {
            return Load().ToList();
        }
    }

    public RatingSummary? Summary(string itemId)
    {
        lock (_lock)
        {
            var list = Load().Where(r => r.ItemId == itemId).ToList();
            return list.Count == 0 ? null : new RatingSummary(itemId, Math.Round(list.Average(r => r.Stars), 1), list.Count, list);
        }
    }

    public List<RatingSummary> Summaries()
    {
        lock (_lock)
        {
            return Load().GroupBy(r => r.ItemId)
                .Select(g => new RatingSummary(g.Key, Math.Round(g.Average(r => r.Stars), 1), g.Count(), g.ToList()))
                .ToList();
        }
    }

    public void Set(string itemId, string userId, string userName, double stars)
    {
        lock (_lock)
        {
            var list = Load();
            var r = list.FirstOrDefault(x => x.ItemId == itemId && x.UserId == userId);
            if (r == null)
            {
                list.Add(new Rating { ItemId = itemId, UserId = userId, UserName = userName, Stars = stars });
            }
            else
            {
                r.Stars = stars;
                r.UserName = userName;
                r.Date = DateTime.UtcNow;
            }

            Save(list);
        }

        Changed?.Invoke(this, EventArgs.Empty);
    }

    public bool Remove(string itemId, string userId)
    {
        bool removed;
        lock (_lock)
        {
            var list = Load();
            removed = list.RemoveAll(x => x.ItemId == itemId && x.UserId == userId) > 0;
            if (removed)
            {
                Save(list);
            }
        }

        if (removed)
        {
            Changed?.Invoke(this, EventArgs.Empty);
        }

        return removed;
    }

    private List<Rating> Load()
    {
        if (_cache != null)
        {
            return _cache;
        }

        _cache = File.Exists(_file)
            ? JsonSerializer.Deserialize<List<Rating>>(File.ReadAllText(_file)) ?? new List<Rating>()
            : new List<Rating>();
        return _cache;
    }

    private void Save(List<Rating> list)
    {
        var tmp = _file + ".tmp";
        File.WriteAllText(tmp, JsonSerializer.Serialize(list, JsonOpts));
        File.Move(tmp, _file, true);
        _cache = list;
    }
}
