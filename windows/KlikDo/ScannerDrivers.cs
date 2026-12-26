using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Linq;
using System.Management;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace KlikDo;

/// <summary>A connected scanner that Windows has no driver for</summary>
internal sealed class MissingDriver
{
    /// <summary>USB vendor and product, such as 04B8:0142</summary>
    public string Id = "";
    public string Name = "";
    /// <summary>searching, available, notFound, installing, downloading, makerInstaller, failed or restart</summary>
    public string State = "searching";
    /// <summary>Of the download from the maker</summary>
    public int Percent;
    /// <summary>The hardware IDs of each part without a driver; a printer with a scanner has several parts</summary>
    public readonly List<string[]> Parts = new();
    public string[] Updates = Array.Empty<string>();
}

/// <summary>
/// Finds scanners without a driver and installs the driver that Windows Update has for them.
/// Drivers come from Microsoft or, in <see cref="MakerDriver"/>, from the maker; KlikDo ships none.
/// Looking works as a normal user; installing starts KlikDo once more as administrator.
/// </summary>
internal sealed class ScannerDrivers
{
    public const string InstallArgument = "--install-driver";

    private const int Installed = 0;
    private const int Failed = 1;
    private const int NeedsRestart = 3010;
    private const int CancelledByUser = 1223;
    private const int WindowsUpdate = 2;
    private const int Succeeded = 2;
    private static readonly TimeSpan SearchTimeout = TimeSpan.FromMinutes(3);
    private static readonly TimeSpan DownloadTimeout = TimeSpan.FromMinutes(20);

    private static readonly Dictionary<string, string> Makers = new(StringComparer.OrdinalIgnoreCase)
    {
        ["04C5"] = "Fujitsu", ["05CA"] = "Ricoh", ["04B8"] = "Epson", ["04A9"] = "Canon", ["1083"] = "Canon",
        ["03F0"] = "HP", ["04F9"] = "Brother", ["040A"] = "Kodak", ["29CC"] = "Kodak Alaris", ["0638"] = "Avision",
        ["07B3"] = "Plustek", ["04A7"] = "Visioneer", ["0461"] = "Xerox", ["0924"] = "Xerox", ["05DA"] = "Microtek",
        ["055F"] = "Mustek", ["0458"] = "Genius", ["04E8"] = "Samsung", ["043D"] = "Lexmark", ["0482"] = "Kyocera",
        ["132B"] = "Konica Minolta", ["04DA"] = "Panasonic",
    };

    private static readonly Regex UsbId = new("VID_([0-9A-F]{4})&PID_([0-9A-F]{4})", RegexOptions.IgnoreCase);

    // Some of these makers also sell phones, cameras and other USB devices
    private static readonly Regex OtherDevice = new(
        @"android|\badb\b|\bmtp\b|modem|galaxy|camera|webcam|\beos\b|keyboard|mouse|bluetooth|audio|storage",
        RegexOptions.IgnoreCase);

    private static readonly Regex NoRealName = new(
        "^(unknown|usb (composite|printing|device|scanner)|scanner$|device$)", RegexOptions.IgnoreCase);

    private readonly object _gate = new();
    private readonly Action<IReadOnlyList<MissingDriver>> _report;
    private List<MissingDriver> _missing = new();

    public ScannerDrivers(Action<IReadOnlyList<MissingDriver>> report) => _report = report;

    /// <summary>
    /// Looks for scanners without a driver, then for their drivers. Returns true when a scanner
    /// that lacked a driver no longer does, so that it can be searched for again.
    /// </summary>
    public async Task<bool> CheckAsync(bool searchAgain)
    {
        List<MissingDriver> open;
        bool solved;
        try
        {
            var now = await Task.Run(FindMissing);
            lock (_gate)
            {
                solved = _missing.Any(old => now.All(m => m.Id != old.Id));
                var next = now.Select(m =>
                {
                    var known = _missing.FirstOrDefault(old => old.Id == m.Id);
                    if (known == null) return m;
                    var isBusy = known.State is not ("available" or "notFound" or "failed");
                    return isBusy || (!searchAgain && known.Parts.Count == m.Parts.Count) ? known : m;
                }).ToList();
                open = next.Where(m => !_missing.Contains(m)).ToList();
                _missing = next;
            }
        }
        catch (Exception e)
        {
            Log.Write($"Driver check: {e.GetType().Name} {e.Message}");
            return false;
        }
        Report();
        if (open.Count > 0) _ = SearchAsync(open);
        return solved;
    }

    private async Task SearchAsync(List<MissingDriver> machines)
    {
        foreach (var m in machines) Log.Write($"No driver: {m.Name} ({m.Id})");
        var found = new List<(MissingDriver Machine, string[] Updates)>();
        try
        {
            var search = Task.Run(() =>
            {
                var updates = SearchWindowsUpdate("IsInstalled=0 and Type='Driver'");
                return machines.Select(m => (m, Choose(m, updates).Select(u => u.Id).ToArray())).ToList();
            });
            if (await Task.WhenAny(search, Task.Delay(SearchTimeout)) == search) found = await search;
            else Log.Write("Windows Update: no answer");
        }
        catch (Exception e)
        {
            // Offline, or switched off by the company that manages this computer
            Log.Write($"Windows Update: {e.GetType().Name} {e.Message}");
        }
        lock (_gate)
        {
            foreach (var m in machines)
            {
                m.Updates = found.FirstOrDefault(f => f.Machine == m).Updates ?? Array.Empty<string>();
                m.State = m.Updates.Length > 0 ? "available" : "notFound";
                Log.Write($"Driver for {m.Id}: {m.State}");
            }
        }
        Report();
    }

    /// <summary>Asks for administrator rights through Windows, then installs</summary>
    public async Task InstallAsync(string id)
    {
        MissingDriver? machine;
        lock (_gate)
        {
            machine = _missing.FirstOrDefault(m => m.Id == id && m.State is ("available" or "failed") && m.Updates.Length > 0);
            if (machine == null) return;
            machine.State = "installing";
        }
        Report();
        string state;
        try
        {
            var code = await Task.Run(() =>
            {
                using var process = Process.Start(new ProcessStartInfo(Application.ExecutablePath)
                {
                    Arguments = $"{InstallArgument} {string.Join(",", machine.Updates)}",
                    Verb = "runas",
                    UseShellExecute = true,
                });
                process!.WaitForExit();
                return process.ExitCode;
            });
            Log.Write($"Driver installation for {machine.Id} ended with {code}");
            // If a part still has no driver after this, only the maker's own software can help
            state = code switch { Installed => "notFound", NeedsRestart => "restart", _ => "failed" };
        }
        catch (Win32Exception e) when (e.NativeErrorCode == CancelledByUser)
        {
            state = "available";
        }
        catch (Exception e)
        {
            Log.Write($"Driver installation: {e.GetType().Name} {e.Message}");
            state = "failed";
        }
        lock (_gate) machine.State = state;
        if (state is not "notFound") Report();
    }

    /// <summary>For machines that Windows Update has no driver for</summary>
    public async Task InstallFromMakerAsync(string id, string address)
    {
        MissingDriver? machine;
        lock (_gate)
        {
            machine = _missing.FirstOrDefault(m => m.Id == id && m.State is ("notFound" or "failed"));
            // One download at a time
            if (machine == null || _missing.Any(m => m.State is "downloading" or "makerInstaller")) return;
            machine.State = "downloading";
            machine.Percent = 0;
        }
        Report();
        var state = "notFound";
        try
        {
            await MakerDriver.InstallAsync(address,
                percent =>
                {
                    lock (_gate) machine.Percent = percent;
                    Report();
                },
                () =>
                {
                    lock (_gate) machine.State = "makerInstaller";
                    Report();
                });
        }
        catch (Win32Exception e) when (e.NativeErrorCode == CancelledByUser)
        {
            // The page offers it again
        }
        catch (Exception e)
        {
            Log.Write($"Driver from the maker: {e.GetType().Name} {e.Message}");
            state = "failed";
        }
        lock (_gate) machine.State = state;
        Report();
    }

    private void Report()
    {
        lock (_gate) _report(_missing);
    }

    private static List<MissingDriver> FindMissing()
    {
        const int noDriver = 28;
        var machines = new List<MissingDriver>();
        using var search = new ManagementObjectSearcher(
            $"SELECT Name, HardwareID, CompatibleID FROM Win32_PnPEntity WHERE ConfigManagerErrorCode = {noDriver}"
#if TEST_BUILD
            // Windows reports no error for the pretend devices of add-device.ps1
            + @" OR (DeviceID LIKE 'ROOT\\KLIKDOTEST%' AND PNPClass IS NULL)"
#endif
            );
        foreach (var device in search.Get())
        {
            var hardware = device["HardwareID"] as string[] ?? Array.Empty<string>();
            var usb = hardware.Select(h => UsbId.Match(h)).FirstOrDefault(m => m.Success);
            if (usb == null || !Makers.TryGetValue(usb.Groups[1].Value, out var maker)) continue;
            var name = (device["Name"] as string ?? "").Trim();
            if (OtherDevice.IsMatch(name)) continue;

            var id = $"{usb.Groups[1].Value}:{usb.Groups[2].Value}".ToUpperInvariant();
            var machine = machines.FirstOrDefault(m => m.Id == id);
            if (machine == null) machines.Add(machine = new MissingDriver { Id = id });
            if (name.Length > 0 && !NoRealName.IsMatch(name)) machine.Name = name;
            else if (machine.Name.Length == 0) machine.Name = "Scanner " + maker;
            machine.Parts.Add(hardware.Concat(device["CompatibleID"] as string[] ?? Array.Empty<string>()).ToArray());
        }
        return machines;
    }

    // Windows Update

    private sealed class DriverUpdate
    {
        public string Id = "";
        public string HardwareId = "";
        public DateTime Date;
        public object Source = "";
    }

    private static dynamic Create(string name) =>
        Activator.CreateInstance(Type.GetTypeFromProgID("Microsoft.Update." + name, true)!)!;

    private static List<DriverUpdate> SearchWindowsUpdate(string criteria)
    {
        var searcher = Create("Session").CreateUpdateSearcher();
        // Also on computers that normally ask a company server
        searcher.ServerSelection = WindowsUpdate;
        var updates = searcher.Search(criteria).Updates;
        var found = new List<DriverUpdate>();
        for (var i = 0; i < (int)updates.Count; i++)
        {
            var update = updates.Item(i);
            found.Add(new DriverUpdate
            {
                Id = (string)update.Identity.UpdateID,
                HardwareId = (string)update.DriverHardwareID,
                Date = (DateTime)update.DriverVerDate,
                Source = update,
            });
            Log.Write($"Windows Update has: {(string)update.Title}");
        }
        return found;
    }

    /// <summary>For each part the driver made most exactly for it, and of those the newest</summary>
    private static IEnumerable<DriverUpdate> Choose(MissingDriver machine, List<DriverUpdate> updates) => machine.Parts
        .Select(ids => updates
            .Select(u => (Update: u, Rank: Array.FindIndex(ids, h => h.Equals(u.HardwareId, StringComparison.OrdinalIgnoreCase))))
            .Where(u => u.Rank >= 0)
            .OrderBy(u => u.Rank)
            .ThenByDescending(u => u.Update.Date)
            .Select(u => u.Update)
            .FirstOrDefault())
        .Where(u => u != null)
        .Select(u => u!)
        .Distinct();

    /// <summary>
    /// The part that runs as administrator. It installs only drivers from Windows Update for a
    /// scanner that is connected and has none, whatever it is asked for.
    /// </summary>
    public static int InstallAsAdministrator(string list)
    {
        // Must not stay behind forever when the internet drops; an installation is never cut off
        using var timeout = new System.Threading.Timer(_ => Environment.Exit(Failed), null, DownloadTimeout, Timeout.InfiniteTimeSpan);
        try
        {
            var wanted = list.Split(',').Where(id => Guid.TryParse(id, out _)).ToList();
            var updates = SearchWindowsUpdate("IsInstalled=0 and Type='Driver'")
                .Where(u => wanted.Contains(u.Id, StringComparer.OrdinalIgnoreCase)).ToList();
            var chosen = FindMissing().SelectMany(m => Choose(m, updates)).Distinct().ToList();
            if (chosen.Count == 0)
            {
                Log.Write("Driver installation: nothing to install");
                return Failed;
            }

            var batch = Create("UpdateColl");
            foreach (var driver in chosen)
            {
                dynamic update = driver.Source;
                if (!(bool)update.EulaAccepted)
                {
                    var answer = MessageBox.Show((string)update.EulaText + "\n\nSetuju dengan ketentuan driver ini?",
                        "KlikDo", MessageBoxButtons.YesNo, MessageBoxIcon.Question);
                    if (answer != DialogResult.Yes) return Failed;
                    update.AcceptEula();
                }
                batch.Add(update);
            }

            var session = Create("Session");
            var downloader = session.CreateUpdateDownloader();
            downloader.Updates = batch;
            var download = (int)downloader.Download().ResultCode;
            if (download != Succeeded)
            {
                Log.Write($"Driver download ended with {download}");
                return Failed;
            }

            timeout.Change(Timeout.InfiniteTimeSpan, Timeout.InfiniteTimeSpan);
            var installer = session.CreateUpdateInstaller();
            installer.Updates = batch;
            var result = installer.Install();
            Log.Write($"Driver install result {(int)result.ResultCode}, 0x{(int)result.HResult:X8}");
            if ((int)result.ResultCode != Succeeded) return Failed;
            return (bool)result.RebootRequired ? NeedsRestart : Installed;
        }
        catch (Exception e)
        {
            Log.Write($"Driver installation: {e.GetType().Name} {e.Message}");
            return e is COMException && e.HResult != 0 ? e.HResult : Failed;
        }
    }
}
