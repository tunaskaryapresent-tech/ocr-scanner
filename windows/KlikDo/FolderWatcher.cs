using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Linq;
using System.Threading;

namespace KlikDo;

internal sealed class ScannedFile
{
    public string Name = "";
    public string Mime = "";
    public byte[] Data = Array.Empty<byte>();
}

/// <summary>
/// Picks up new files from the folder a scanner saves to, for machines such as ScanSnap that
/// other programs cannot control. Files that were already there are left alone.
/// </summary>
internal sealed class FolderWatcher : IDisposable
{
    private const long MaxBytes = 100L * 1024 * 1024;
    /// <summary>Seconds without any new file before the pages count as one document</summary>
    private const int QuietTicks = 3;
    private const int GiveUpTicks = 180;

    private static readonly Dictionary<string, string> MimeTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        [".jpg"] = "image/jpeg",
        [".jpeg"] = "image/jpeg",
        [".png"] = "image/png",
        [".pdf"] = "application/pdf",
        [".tif"] = "image/tiff",
        [".tiff"] = "image/tiff",
        [".bmp"] = "image/bmp",
    };

    private sealed class Arrival
    {
        public long Size = -1;
        public int Ticks;
        public bool Ready;
    }

    private readonly object _gate = new();
    private readonly Dictionary<string, Arrival> _arrivals = new(StringComparer.OrdinalIgnoreCase);
    private readonly HashSet<string> _ownDownloads = new(StringComparer.OrdinalIgnoreCase);
    private readonly Action<IReadOnlyList<ScannedFile>> _onBatch;
    private readonly Timer _timer;
    private FileSystemWatcher? _watcher;
    private string? _folder;
    private int _quiet;
    private int _ticking;

    public FolderWatcher(Action<IReadOnlyList<ScannedFile>> onBatch)
    {
        _onBatch = onBatch;
        _timer = new Timer(_ => Tick(), null, 1000, 1000);
    }

    /// <summary>The usual ScanSnap Home folder, if this computer has one</summary>
    public static string? FindScanSnapFolder()
    {
        var path = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "PFU", "ScanSnap Home", "ScanSnap Home");
        return Directory.Exists(path) ? path : null;
    }

    public bool Watch(string? folder)
    {
        lock (_gate)
        {
            _watcher?.Dispose();
            _watcher = null;
            _arrivals.Clear();
            _folder = folder;
            return folder == null || Start();
        }
    }

    private bool Start()
    {
        try
        {
            if (!Directory.Exists(_folder)) return false;
            var watcher = new FileSystemWatcher(_folder!)
            {
                IncludeSubdirectories = true,
                NotifyFilter = NotifyFilters.FileName | NotifyFilters.DirectoryName,
                InternalBufferSize = 64 * 1024,
            };
            watcher.Created += (_, e) => Notice(e.FullPath);
            watcher.Renamed += (_, e) => Notice(e.FullPath);
            watcher.Error += (_, e) => Lost(watcher, e.GetException());
            watcher.EnableRaisingEvents = true;
            _watcher = watcher;
            return true;
        }
        catch (Exception e)
        {
            Log.Write("Folder watch: " + e.Message);
            return false;
        }
    }

    /// <summary>The folder went away, for example a network drive or USB stick. Tick starts it again.</summary>
    private void Lost(FileSystemWatcher watcher, Exception e)
    {
        Log.Write("Folder watch stopped: " + e.Message);
        lock (_gate)
        {
            if (_watcher != watcher) return;
            _watcher = null;
        }
        watcher.Dispose();
    }

    /// <summary>Files KlikDo saves itself must not come back in as new scans</summary>
    public void IgnoreOwnDownload(string path)
    {
        lock (_gate)
        {
            _ownDownloads.Add(path);
            _arrivals.Remove(path);
        }
    }

    private void Notice(string path)
    {
        if (!MimeTypes.ContainsKey(Path.GetExtension(path))) return;
        lock (_gate)
        {
            if (_ownDownloads.Contains(path)) return;
            _arrivals[path] = new Arrival();
            _quiet = 0;
        }
    }

    private void Tick()
    {
        // Reading large files can take longer than a second
        if (Interlocked.Exchange(ref _ticking, 1) == 1) return;
        try
        {
            List<string> batch;
            lock (_gate)
            {
                if (_folder != null && _watcher == null) Start();
                if (_arrivals.Count == 0) return;
                foreach (var pair in _arrivals.ToList())
                {
                    if (pair.Value.Ready) continue;
                    if (IsComplete(pair.Key, pair.Value)) pair.Value.Ready = true;
                    else if (++pair.Value.Ticks > GiveUpTicks || !File.Exists(pair.Key)) _arrivals.Remove(pair.Key);
                    _quiet = 0;
                }
                if (_arrivals.Count == 0 || _arrivals.Values.Any(a => !a.Ready) || ++_quiet < QuietTicks) return;
                batch = _arrivals.Keys.OrderBy(p => p, NaturalOrder.Instance).ToList();
                _arrivals.Clear();
            }

            var files = batch.SelectMany(Read).ToList();
            Log.Write($"Folder: {batch.Count} new files, {files.Count} usable");
            if (files.Count > 0) _onBatch(files);
        }
        catch (Exception e)
        {
            Log.Write("Folder: " + e.Message);
        }
        finally
        {
            Interlocked.Exchange(ref _ticking, 0);
        }
    }

    /// <summary>True once the scanner has let go of the file and it no longer grows</summary>
    private static bool IsComplete(string path, Arrival arrival)
    {
        try
        {
            using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read);
            var same = stream.Length > 0 && stream.Length == arrival.Size;
            arrival.Size = stream.Length;
            return same;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            return false;
        }
    }

    private static IEnumerable<ScannedFile> Read(string path)
    {
        try
        {
            if (new FileInfo(path).Length > MaxBytes)
            {
                Log.Write("Folder: file is too large");
                return Array.Empty<ScannedFile>();
            }
            var data = File.ReadAllBytes(path);
            var name = Path.GetFileName(path);
            var mime = MimeTypes[Path.GetExtension(path)];
            // Browsers cannot show TIFF
            return mime == "image/tiff"
                ? TiffToJpeg(data, Path.GetFileNameWithoutExtension(path))
                : new[] { new ScannedFile { Name = name, Mime = mime, Data = data } };
        }
        catch (Exception e)
        {
            Log.Write("Folder: could not read a file, " + e.Message);
            return Array.Empty<ScannedFile>();
        }
    }

    private static List<ScannedFile> TiffToJpeg(byte[] data, string baseName)
    {
        using var stream = new MemoryStream(data);
        using var tiff = Image.FromStream(stream);
        var pages = tiff.GetFrameCount(FrameDimension.Page);
        var encoder = ImageCodecInfo.GetImageEncoders().First(c => c.FormatID == ImageFormat.Jpeg.Guid);
        using var quality = new EncoderParameters(1);
        quality.Param[0] = new EncoderParameter(Encoder.Quality, 92L);
        var files = new List<ScannedFile>();
        for (var i = 0; i < pages; i++)
        {
            tiff.SelectActiveFrame(FrameDimension.Page, i);
            using var page = new Bitmap(tiff.Width, tiff.Height, PixelFormat.Format24bppRgb);
            using (var canvas = Graphics.FromImage(page))
            {
                canvas.Clear(Color.White);
                canvas.DrawImage(tiff, 0, 0, tiff.Width, tiff.Height);
            }
            using var jpeg = new MemoryStream();
            page.Save(jpeg, encoder, quality);
            files.Add(new ScannedFile { Name = $"{baseName}_{i + 1}.jpg", Mime = "image/jpeg", Data = jpeg.ToArray() });
        }
        return files;
    }

    public void Dispose()
    {
        _timer.Dispose();
        _watcher?.Dispose();
    }
}
