using System.Reflection;
using System.Security.Claims;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Library;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace Jellyfin.Plugin.Ratings;

/// <summary>HTTP-API unter /Ratings/... – [Authorize] = nur eingeloggte Jellyfin-User.</summary>
[ApiController]
[Route("Ratings")]
public class RatingsController : ControllerBase
{
    private readonly RatingStore _store;
    private readonly Recommendations _recs;
    private readonly ILibraryManager _library;
    private readonly IUserManager _users;
    private readonly IUserDataManager _userData;

    public RatingsController(RatingStore store, Recommendations recs, ILibraryManager library, IUserManager users, IUserDataManager userData)
    {
        _store = store;
        _recs = recs;
        _library = library;
        _users = users;
        _userData = userData;
    }

    // ---- Web-Script (ohne Login) ----
    [HttpGet("script.js")]
    [AllowAnonymous]
    public IActionResult Script()
    {
        var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("Jellyfin.Plugin.Ratings.Web.ratings.js");
        if (stream == null)
        {
            return NotFound();
        }

        Response.Headers.CacheControl = "no-cache";
        return File(stream, "application/javascript; charset=utf-8");
    }

    // ---- Welche Funktionen sind eingeschaltet? (für das Web-Script) ----
    [HttpGet("Settings")]
    [Authorize]
    public IActionResult Settings()
    {
        var c = Recommendations.Config;
        return Ok(new { c.PopupEnabled, c.TileEnabled, c.RowEnabled, c.MinAverage, c.MinRatings, IsAdmin });
    }

    // ---- Bewertung eines Titels: Schnitt, Anzahl, eigene ----
    [HttpGet("Items/{itemId}")]
    [Authorize]
    public IActionResult Get(Guid itemId)
    {
        var item = _library.GetItemById(itemId);
        var user = Guid.TryParse(UserId, out var uid) ? _users.GetUserById(uid) : null;
        if (!Recommendations.IsRateable(item) || user == null || !item!.IsVisibleStandalone(user))
        {
            return Ok(new { Rateable = false });
        }

        var s = _store.Summary(RatingStore.Key(itemId));
        return Ok(new
        {
            Rateable = true,
            item!.Name,
            Type = item is Movie ? "Film" : "Serie",
            Average = s?.Average,
            Count = s?.Count ?? 0,
            Mine = s?.Ratings.FirstOrDefault(r => r.UserId == UserId)?.Stars,
            // Admins sehen, wer wie bewertet hat
            By = IsAdmin ? s?.Ratings.Select(r => new { r.UserName, r.Stars }) : null,
        });
    }

    // ---- Bewerten: { "stars": 3.5 } ----
    [HttpPost("Items/{itemId}")]
    [Authorize]
    public IActionResult Set(Guid itemId, [FromBody] RateRequest req)
    {
        var item = _library.GetItemById(itemId);
        if (!Recommendations.IsRateable(item))
        {
            return BadRequest(new { message = "Nur Filme und Serien können bewertet werden." });
        }

        var stars = Math.Round(req.Stars * 2, MidpointRounding.AwayFromZero) / 2;   // auf 0.5 runden
        if (stars < 0.5 || stars > 5)
        {
            return BadRequest(new { message = "Bewertung muss zwischen 0.5 und 5 liegen." });
        }

        _store.Set(RatingStore.Key(itemId), UserId, User.FindFirstValue(ClaimTypes.Name) ?? "?", stars);
        return Get(itemId);
    }

    // ---- Eigene Bewertung entfernen ----
    [HttpDelete("Items/{itemId}")]
    [Authorize]
    public IActionResult Remove(Guid itemId)
    {
        _store.Remove(RatingStore.Key(itemId), UserId);
        return Get(itemId);
    }

    // ---- Empfehlungen für den aktuellen User: gut bewertet, selbst noch nicht gesehen/bewertet ----
    [HttpGet("Recommendations")]
    [Authorize]
    public IActionResult GetRecommendations([FromQuery] int limit = 30)
    {
        var me = UserId;
        var user = Guid.TryParse(me, out var uid) ? _users.GetUserById(uid) : null;

        if (user == null)
        {
            return Ok(Array.Empty<object>());
        }

        var list = _recs.All()
            // nur Titel, die dieser User überhaupt sehen darf (Bibliothekszugriff + Altersfreigabe)
            .Where(x => x.Item.IsVisibleStandalone(user))
            .Where(x => x.Summary.Ratings.All(r => r.UserId != me))
            .Where(x => x.Item is not Movie || _userData.GetUserData(user, x.Item)?.Played != true)
            .Take(Math.Clamp(limit, 1, 100))
            .Select(x => new
            {
                Id = x.Item.Id.ToString("N"),
                x.Item.Name,
                Year = x.Item.ProductionYear,
                Type = x.Item is Movie ? "Film" : "Serie",
                x.Summary.Average,
                x.Summary.Count,
            });
        return Ok(list);
    }

    // ---- Admin: alle bewerteten Titel, schlechteste zuerst, mit Grösse ----
    [HttpGet("Overview")]
    [Authorize(Policy = "RequiresElevation")]
    public IActionResult Overview()
    {
        var list = _store.Summaries()
            .Select(s => (Summary: s, Item: Guid.TryParse(s.ItemId, out var id) ? _library.GetItemById(id) : null))
            .Where(x => x.Item != null)
            .OrderBy(x => x.Summary.Average)
            .ThenByDescending(x => x.Summary.Count)
            .Select(x => new
            {
                Id = x.Summary.ItemId,
                x.Item!.Name,
                Year = x.Item.ProductionYear,
                Type = x.Item is Movie ? "Film" : "Serie",
                x.Summary.Average,
                x.Summary.Count,
                By = x.Summary.Ratings.Select(r => new { r.UserName, r.Stars }),
                SizeBytes = SizeOf(x.Item),
                x.Item.Path,
            })
            .ToList();
        return Ok(list);
    }

    // ---- Helfer ----
    private string UserId => User.FindFirstValue("Jellyfin-UserId") ?? "";

    private bool IsAdmin => User.IsInRole("Administrator");

    /// <summary>Film: Grösse der Datei. Serie: Grösse des ganzen Ordners.</summary>
    private static long SizeOf(BaseItem item)
    {
        try
        {
            var path = item.Path;
            if (string.IsNullOrEmpty(path))
            {
                return 0;
            }

            if (System.IO.File.Exists(path))
            {
                return new FileInfo(path).Length;
            }

            if (Directory.Exists(path))
            {
                return new DirectoryInfo(path).EnumerateFiles("*", SearchOption.AllDirectories).Sum(f => f.Length);
            }
        }
        catch
        {
            // Rechte oder offline → unbekannt
        }

        return 0;
    }
}

public class RateRequest
{
    public double Stars { get; set; }
}
