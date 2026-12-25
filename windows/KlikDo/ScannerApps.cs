using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;

namespace KlikDo;

/// <summary>
/// Finds the scanning programs of the machine makers in the Start menu and opens them.
/// Their scans reach KlikDo through the watched folder.
/// </summary>
internal static class ScannerApps
{
    private static readonly Regex Known = new(
        @"^(scansnap (home|manager)|paperstream (capture|clickscan)|epson scan|epson scansmart|epson document capture"
        + @"|captureontouch|captureperfect|(canon )?ij scan utility|(canon )?mf scan utility|hp (smart document )?scan"
        + @"|brother iprint&scan|iprint&scan|controlcenter4|kodak (capture|smart touch|alaris)|smart touch"
        + @"|avision (button manager|capture)|docaction|vuescan|naps2|windows fax and scan)",
        RegexOptions.IgnoreCase);

    private static readonly Regex NotTheProgram = new(
        @"uninstall|remove|help|manual|guide|readme|setting|setup|update|admin|license|online",
        RegexOptions.IgnoreCase);

    private static List<(string Id, string Name)> _found = new();

    public static IReadOnlyList<(string Id, string Name)> Find()
    {
        var folders = new[] { Environment.SpecialFolder.CommonPrograms, Environment.SpecialFolder.Programs };
        _found = folders
            .Select(Environment.GetFolderPath)
            .SelectMany(Shortcuts)
            .Select(path => (Id: path, Name: Path.GetFileNameWithoutExtension(path)))
            .Where(a => Known.IsMatch(a.Name) && !NotTheProgram.IsMatch(a.Name))
            .GroupBy(a => a.Name, StringComparer.OrdinalIgnoreCase)
            .Select(g => g.First())
            .OrderBy(a => a.Name, StringComparer.CurrentCultureIgnoreCase)
            .ToList();
        return _found;
    }

    /// <summary>Opens only what the last search found, never a path that the page made up</summary>
    public static void Open(string id)
    {
        if (_found.All(a => a.Id != id)) return;
        try
        {
            Process.Start(new ProcessStartInfo(id) { UseShellExecute = true });
        }
        catch (Exception e)
        {
            Log.Write("Could not open the scanner program: " + e.Message);
        }
    }

    private static IEnumerable<string> Shortcuts(string folder)
    {
        var found = new List<string>();
        var open = new Stack<string>();
        if (folder.Length > 0) open.Push(folder);
        while (open.Count > 0)
        {
            var current = open.Pop();
            try
            {
                found.AddRange(Directory.GetFiles(current, "*.lnk"));
                foreach (var child in Directory.GetDirectories(current)) open.Push(child);
            }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException)
            {
                // Some Start menu folders are closed to normal users
            }
        }
        return found;
    }
}
