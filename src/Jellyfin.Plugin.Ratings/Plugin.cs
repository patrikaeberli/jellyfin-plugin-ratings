using MediaBrowser.Common.Configuration;
using MediaBrowser.Common.Plugins;
using MediaBrowser.Model.Plugins;
using MediaBrowser.Model.Serialization;

namespace Jellyfin.Plugin.Ratings;

/// <summary>Einstiegspunkt des Plugins. IHasWebPages = Einstellungsseite im Dashboard.</summary>
public class Plugin : BasePlugin<PluginConfiguration>, IHasWebPages
{
    public Plugin(IApplicationPaths applicationPaths, IXmlSerializer xmlSerializer)
        : base(applicationPaths, xmlSerializer)
    {
        Instance = this;
    }

    public static Plugin? Instance { get; private set; }

    public override string Name => "Bewertungen";

    // Eindeutige ID – nie ändern
    public override Guid Id => Guid.Parse("56e9b22e-952d-4c24-b8e1-9858445a9a91");

    public override string Description => "Filme und Serien mit 0.5–5 Sternen bewerten, Empfehlungen anzeigen, schlecht Bewertetes zum Aufräumen finden.";

    public IEnumerable<PluginPageInfo> GetPages()
    {
        yield return new PluginPageInfo
        {
            Name = Name,
            EmbeddedResourcePath = "Jellyfin.Plugin.Ratings.Configuration.configPage.html",
        };
    }
}

/// <summary>Einstellungen – werden im Dashboard unter Plugins → Bewertungen bearbeitet.</summary>
public class PluginConfiguration : BasePluginConfiguration
{
    /// <summary>Empfehlung, wenn der Schnitt ÜBER diesem Wert liegt.</summary>
    public double MinAverage { get; set; } = 3.5;

    /// <summary>Mindestanzahl Bewertungen für eine Empfehlung.</summary>
    public int MinRatings { get; set; } = 1;

    /// <summary>Popup nach dem Schauen (Web-Clients).</summary>
    public bool PopupEnabled { get; set; } = true;

    /// <summary>Sammlung „Empfehlungen“ pflegen – sichtbar in jedem Client, auch TV-Apps.</summary>
    public bool CollectionEnabled { get; set; }

    /// <summary>Kachel „Empfehlungen“ unter My Media (Web-Clients).</summary>
    public bool TileEnabled { get; set; } = true;

    /// <summary>Reihe „Empfehlungen“ zuoberst auf der Startseite (Web-Clients).</summary>
    public bool RowEnabled { get; set; } = true;

    /// <summary>Intern: ID der gepflegten Sammlung.</summary>
    public string? CollectionId { get; set; }
}
