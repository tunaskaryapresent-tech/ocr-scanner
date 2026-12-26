using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using NAPS2.Images;
using NAPS2.Images.Gdi;
using NAPS2.Scan;
using NAPS2.Scan.Exceptions;

namespace KlikDo;

internal sealed class ScanRequest
{
    public string ScannerId = "";
    public string Source = "auto";
    public string Color = "color";
    public string Paper = "a4";
    public int Dpi = 300;
    public bool UseDriverWindow;
}

/// <summary>
/// Finds scanners through WIA, TWAIN and the network (eSCL), and scans with them.
/// One machine often shows up in several of these; it is listed once, and when one way
/// fails before the first page, the next one is tried.
/// </summary>
internal sealed class ScannerService : IDisposable
{
    private static readonly TimeSpan SearchTimeout = TimeSpan.FromSeconds(25);
    private static readonly Regex Brackets = new(@"\([^)]*\)|\[[^\]]*\]");
    private static readonly Regex DriverWords = new(@"\b(paperstream|ip|wia|twain|tw|usb|network|driver|scanner|series)\b");
    private static readonly Regex NotAlphanumeric = new("[^a-z0-9]+");

    private sealed class Machine
    {
        public string Id = "";
        public string Name = "";
        public readonly List<ScanDevice> Ways = new();
    }

    private readonly object _gate = new();
    private readonly Lazy<ScanningContext> _context;
    private readonly Lazy<bool> _twainReady;
    private List<Machine> _machines = new();
    private int _searchId;
    private CancellationTokenSource? _scan;

    public ScannerService()
    {
        _context = new Lazy<ScanningContext>(() => new ScanningContext(new GdiImageContext()));
        // TWAIN drivers are 32-bit and run in a separate small program
        _twainReady = new Lazy<bool>(() =>
        {
            try
            {
                _context.Value.SetUpWin32Worker();
                return true;
            }
            catch (Exception e)
            {
                Log.Write("TWAIN is not available: " + e.Message);
                return false;
            }
        });
    }

    /// <summary>Reports the list again each time a machine is found, and once more when the search ends.</summary>
    public async Task FindAsync(Action<IReadOnlyList<(string Id, string Name)>, bool> report)
    {
        var searchId = Interlocked.Increment(ref _searchId);
        var found = new List<Machine>();

        void Report(bool done)
        {
            lock (_gate)
            {
                // A newer search has taken over
                if (searchId != _searchId) return;
                _machines = found;
                report(found.Select(m => (m.Id, m.Name)).ToList(), done);
            }
        }

        async Task Search(Driver driver)
        {
            try
            {
                if (driver == Driver.Twain && !_twainReady.Value) return;
                using var timeout = new CancellationTokenSource(SearchTimeout);
                var controller = new ScanController(_context.Value);
                var search = Task.Run(async () =>
                {
                    await foreach (var device in controller.GetDevices(driver, timeout.Token))
                    {
                        lock (_gate) Add(found, device);
                        Log.Write($"Found {driver}: {device.Name}");
                        Report(false);
                    }
                });
                // A broken driver may never answer, and must not hold up the others
                if (await Task.WhenAny(search, Task.Delay(SearchTimeout)) == search) await search;
                else Log.Write($"Search {driver}: no answer");
            }
            catch (Exception e)
            {
                Log.Write($"Search {driver}: {e.GetType().Name} {e.Message}");
            }
        }

        await Task.WhenAll(new[] { Driver.Wia, Driver.Twain, Driver.Escl }.Select(d => Task.Run(() => Search(d))));
        Report(true);
    }

    private static void Add(List<Machine> machines, ScanDevice device)
    {
        var key = MachineKey(device.Name);
        var machine = machines.FirstOrDefault(m =>
            MachineKey(m.Name) == key && m.Ways.All(w => w.Driver != device.Driver));
        if (machine == null)
        {
            if (machines.Any(m => m.Ways.Contains(device))) return;
            machine = new Machine { Id = $"{device.Driver}|{device.ID}", Name = device.Name };
            machines.Add(machine);
        }
        machine.Ways.Add(device);
        machine.Ways.Sort((a, b) => Rank(a).CompareTo(Rank(b)));
    }

    internal static string MachineKey(string name)
    {
        var plain = DriverWords.Replace(Brackets.Replace(name.ToLowerInvariant(), " "), " ");
        var key = NotAlphanumeric.Replace(plain, "");
        return key.Length > 0 ? key : name;
    }

    private static int Rank(ScanDevice device) => device.Driver switch
    {
        // The makers of the Fujitsu/Ricoh fi machines build them around their TWAIN driver
        Driver.Twain when device.Name.IndexOf("paperstream", StringComparison.OrdinalIgnoreCase) >= 0 => 0,
        Driver.Wia => 1,
        Driver.Twain => 2,
        _ => 3,
    };

    public bool IsScanning => _scan != null;

    public void Cancel() => _scan?.Cancel();

    /// <summary>Scans until the feeder is empty. Returns the number of pages; throws when nothing more can be tried.</summary>
    public async Task<int> ScanAsync(ScanRequest request, IntPtr window, Action<int, byte[]> onPage)
    {
        List<ScanDevice> ways;
        lock (_gate)
        {
            ways = _machines.FirstOrDefault(m => m.Id == request.ScannerId)?.Ways.ToList() ?? new List<ScanDevice>();
        }
        if (ways.Count == 0) throw new DeviceNotFoundException();

        using var cancel = new CancellationTokenSource();
        if (Interlocked.CompareExchange(ref _scan, cancel, null) != null) throw new DeviceBusyException();
        try
        {
            // The machine's own window exists only in these two
            if (request.UseDriverWindow && ways.Any(w => w.Driver != Driver.Escl))
            {
                ways.RemoveAll(w => w.Driver == Driver.Escl);
            }

            for (var i = 0; ; i++)
            {
                var pages = 0;
                try
                {
                    Log.Write($"Scan with {ways[i].Driver}: {ways[i].Name}, {request.Source}, {request.Dpi} dpi");
                    var controller = new ScanController(_context.Value);
                    await foreach (var image in controller.Scan(BuildOptions(request, ways[i], window), cancel.Token))
                    {
                        using (image)
                        using (var jpeg = image.SaveToMemoryStream(ImageFileFormat.Jpeg, new ImageSaveOptions { Quality = 90 }))
                        {
                            onPage(++pages, jpeg.ToArray());
                        }
                    }
                    Log.Write($"Scan finished, {pages} pages");
                    return pages;
                }
                catch (Exception e) when (cancel.IsCancellationRequested)
                {
                    Log.Write("Scan cancelled: " + e.GetType().Name);
                    return pages;
                }
                catch (Exception e)
                {
                    Log.Write($"Scan failed after {pages} pages: {e.GetType().Name} {e.Message}");
                    if (pages > 0 || i == ways.Count - 1 || NeedsHands(e)) throw;
                }
            }
        }
        finally
        {
            _scan = null;
        }
    }

    /// <summary>Problems at the machine itself, where another driver would only fail the same way</summary>
    private static bool NeedsHands(Exception e) =>
        e is DeviceFeederEmptyException or DevicePaperJamException or DeviceCoverOpenException or DeviceWarmingUpException;

    private static ScanOptions BuildOptions(ScanRequest request, ScanDevice device, IntPtr window) => new()
    {
        Device = device,
        Dpi = request.Dpi is 150 or 200 or 300 or 600 ? request.Dpi : 300,
        PaperSource = request.Source switch
        {
            "flatbed" => PaperSource.Flatbed,
            "feeder" => PaperSource.Feeder,
            "duplex" => PaperSource.Duplex,
            _ => PaperSource.Auto,
        },
        BitDepth = request.Color switch
        {
            "gray" => BitDepth.Grayscale,
            "bw" => BitDepth.BlackAndWhite,
            _ => BitDepth.Color,
        },
        PageSize = request.Paper switch
        {
            "f4" => new PageSize(215, 330, PageSizeUnit.Millimetre),
            "a5" => PageSize.A5,
            "a3" => PageSize.A3,
            "letter" => PageSize.Letter,
            "legal" => PageSize.Legal,
            _ => PageSize.A4,
        },
        Quality = 90,
        AutoDeskew = true,
        UseNativeUI = request.UseDriverWindow,
        DialogParent = window,
    };

    public static string Explain(Exception e) => e switch
    {
        DeviceFeederEmptyException => "Belum ada kertas di mesin. Masukkan kertas, lalu scan lagi.",
        DevicePaperJamException => "Kertas tersangkut. Keluarkan kertasnya, lalu scan lagi.",
        DeviceCoverOpenException => "Penutup mesin masih terbuka. Tutup dulu, lalu scan lagi.",
        DeviceWarmingUpException => "Mesin sedang pemanasan. Tunggu sebentar, lalu scan lagi.",
        DeviceBusyException => "Mesin sedang dipakai. Tunggu sampai selesai, lalu scan lagi.",
        DeviceOfflineException or DeviceNotFoundException =>
            "Mesin tidak terhubung. Pastikan mesin menyala dan kabel atau WiFi-nya tersambung, lalu cari ulang.",
        DeviceCommunicationException => "Sambungan ke mesin terputus. Periksa kabel atau WiFi, lalu scan lagi.",
        NoDuplexSupportException => "Mesin ini tidak bisa scan dua sisi sekaligus. Pilih sumber kertas lain.",
        NoFeederSupportException => "Mesin ini tidak punya pengumpan kertas. Pilih Kaca atau Otomatis.",
        _ => "Scan gagal. Coba lagi, atau nyalakan \"Pakai jendela bawaan mesin\".",
    };

    public void Dispose()
    {
        Cancel();
        if (_context.IsValueCreated) _context.Value.Dispose();
    }
}
