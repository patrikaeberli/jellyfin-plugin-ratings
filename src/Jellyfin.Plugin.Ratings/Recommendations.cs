using MediaBrowser.Controller.Collections;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace Jellyfin.Plugin.Ratings;

/// <summary>Berechnet, was als Empfehlung gilt (Schnitt &gt; Grenze, genug Bewertungen).</summary>
public class Recommendations
{
    private readonly RatingStore _store;
    private readonly ILibraryManager _library;

    public Recommendations(RatingStore store, ILibraryManager library)
    {
        _store = store;
        _library = library;
    }

    public static PluginConfiguration Config => Plugin.Instance?.Configuration ?? new PluginConfiguration();

    public static bool IsRateable(BaseItem? item) => item is Movie || item is Series;

    /// <summary>Alle empfohlenen Titel, bester Schnitt zuerst.</summary>
    public List<(BaseItem Item, RatingSummary Summary)> All()
    {
        var cfg = Config;
        return _store.Summaries()
            .Where(s => s.Average > cfg.MinAverage && s.Count >= Math.Max(1, cfg.MinRatings))
            .Select(s => (Item: Guid.TryParse(s.ItemId, out var id) ? _library.GetItemById(id) : null, Summary: s))
            .Where(x => IsRateable(x.Item))
            .Select(x => (x.Item!, x.Summary))
            .OrderByDescending(x => x.Summary.Average)
            .ThenByDescending(x => x.Summary.Count)
            .ToList();
    }
}

/// <summary>
/// Pflegt die Sammlung „Empfehlungen“ (sichtbar in allen Clients, auch TV-Apps).
/// Läuft beim Start, alle 30 Minuten und kurz nach jeder Bewertung.
/// </summary>
public class CollectionSync : IHostedService, IDisposable
{
    private const string CollectionName = "Empfehlungen";
    private readonly Recommendations _recs;
    private readonly ILibraryManager _library;
    private readonly ICollectionManager _collections;
    private readonly RatingStore _store;
    private readonly ILogger<CollectionSync> _log;
    private readonly SemaphoreSlim _gate = new(1, 1);
    private Timer? _timer;
    private Timer? _debounce;

    public CollectionSync(Recommendations recs, ILibraryManager library, ICollectionManager collections, RatingStore store, ILogger<CollectionSync> log)
    {
        _recs = recs;
        _library = library;
        _collections = collections;
        _store = store;
        _log = log;
    }

    public Task StartAsync(CancellationToken cancellationToken)
    {
        _store.Changed += OnChanged;
        if (Plugin.Instance != null)
        {
            Plugin.Instance.ConfigurationChanged += OnConfigChanged;
        }

        // Erster Lauf nach 2 Minuten (Bibliothek ist dann geladen), danach alle 30 Minuten
        _timer = new Timer(_ => _ = SyncAsync(), null, TimeSpan.FromMinutes(2), TimeSpan.FromMinutes(30));
        return Task.CompletedTask;
    }

    public Task StopAsync(CancellationToken cancellationToken)
    {
        _store.Changed -= OnChanged;
        if (Plugin.Instance != null)
        {
            Plugin.Instance.ConfigurationChanged -= OnConfigChanged;
        }

        _timer?.Change(Timeout.Infinite, Timeout.Infinite);
        return Task.CompletedTask;
    }

    public void Dispose()
    {
        _timer?.Dispose();
        _debounce?.Dispose();
        _gate.Dispose();
    }

    private void OnConfigChanged(object? sender, MediaBrowser.Model.Plugins.BasePluginConfiguration e) => OnChanged(sender, EventArgs.Empty);

    // Mehrere Änderungen kurz hintereinander → nur ein Lauf
    private void OnChanged(object? sender, EventArgs e)
    {
        _debounce?.Dispose();
        _debounce = new Timer(_ => _ = SyncAsync(), null, TimeSpan.FromSeconds(10), Timeout.InfiniteTimeSpan);
    }

    public async Task SyncAsync()
    {
        if (!await _gate.WaitAsync(0).ConfigureAwait(false))
        {
            return;
        }

        try
        {
            var plugin = Plugin.Instance;
            if (plugin == null)
            {
                return;
            }

            var cfg = plugin.Configuration;
            if (!cfg.CollectionEnabled)
            {
                // Nur die eigene Sammlung löschen (per gespeicherter ID), nie eine gleichnamige von Hand angelegte
                if (Guid.TryParse(cfg.CollectionId, out var ownId) && _library.GetItemById(ownId) is BoxSet own)
                {
                    var boxSetToDelete = own;
                    _library.DeleteItem(boxSetToDelete, new DeleteOptions { DeleteFileLocation = true });
                    cfg.CollectionId = null;
                    plugin.SaveConfiguration();
                    _log.LogInformation("Sammlung „{Name}“ entfernt (deaktiviert)", CollectionName);
                }

                return;
            }

            var boxSet = FindCollection(cfg);
            var wanted = _recs.All().Select(x => x.Item.Id).ToHashSet();

            if (boxSet == null)
            {
                if (wanted.Count == 0)
                {
                    return; // leere Sammlung nicht anlegen
                }

                boxSet = await _collections.CreateCollectionAsync(new CollectionCreationOptions
                {
                    Name = CollectionName,
                    ItemIdList = wanted.Select(id => id.ToString("N")).ToArray(),
                    IsLocked = true,
                }).ConfigureAwait(false);
                cfg.CollectionId = boxSet.Id.ToString("N");
                plugin.SaveConfiguration();
                _log.LogInformation("Sammlung „{Name}“ mit {Count} Titeln angelegt", CollectionName, wanted.Count);
                return;
            }

            var current = boxSet.GetLinkedChildren().Select(i => i.Id).ToHashSet();
            var add = wanted.Except(current).ToList();
            var remove = current.Except(wanted).ToList();
            if (add.Count > 0)
            {
                await _collections.AddToCollectionAsync(boxSet.Id, add).ConfigureAwait(false);
            }

            if (remove.Count > 0)
            {
                await _collections.RemoveFromCollectionAsync(boxSet.Id, remove).ConfigureAwait(false);
            }

            if (add.Count + remove.Count > 0)
            {
                _log.LogInformation("Sammlung „{Name}“: +{Add} / -{Remove}", CollectionName, add.Count, remove.Count);
            }
        }
        catch (Exception ex)
        {
            _log.LogError(ex, "Sammlung „{Name}“ konnte nicht aktualisiert werden", CollectionName);
        }
        finally
        {
            _gate.Release();
        }
    }

    // Nur die vom Plugin angelegte Sammlung (gespeicherte ID) – eigene Sammlungen bleiben unberührt
    private BoxSet? FindCollection(PluginConfiguration cfg)
        => Guid.TryParse(cfg.CollectionId, out var id) ? _library.GetItemById(id) as BoxSet : null;
}
