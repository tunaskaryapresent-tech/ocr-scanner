using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Runtime.InteropServices;
using System.Security.Cryptography.X509Certificates;
using System.Threading;
using System.Threading.Tasks;

namespace KlikDo;

/// <summary>
/// Downloads a driver from the server of the machine maker and opens the maker's own installer,
/// which shows the licence and asks for administrator rights itself. The page names the file, but
/// only servers listed here are used, and only files that carry the maker's valid signature run.
/// </summary>
internal static class MakerDriver
{
    // Server and the company that must have signed what it sends
    private static readonly Dictionary<string, string> Servers = new(StringComparer.OrdinalIgnoreCase)
    {
        ["origin.pfultd.com"] = "PFU Limited",
    };

    private const long MaxBytes = 1024L * 1024 * 1024;
    private static readonly TimeSpan StallTimeout = TimeSpan.FromMinutes(1);
    private static readonly HttpClient Http = new(new HttpClientHandler { AllowAutoRedirect = false })
    {
        Timeout = Timeout.InfiniteTimeSpan,
    };

    public static bool IsAllowed(string address) =>
        Uri.TryCreate(address, UriKind.Absolute, out var uri)
        && uri.Scheme == Uri.UriSchemeHttps && uri.IsDefaultPort && Servers.ContainsKey(uri.Host)
        && uri.AbsolutePath.EndsWith(".exe", StringComparison.OrdinalIgnoreCase);

    /// <summary>Returns when the maker's installer has been closed</summary>
    public static async Task InstallAsync(string address, Action<int> onPercent, Action onOpened)
    {
        if (!IsAllowed(address)) throw new InvalidOperationException("Not a known maker: " + address);
        var uri = new Uri(address);
        var folder = Path.Combine(Path.GetTempPath(), "KlikDo-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(folder);
        try
        {
            var file = Path.Combine(folder, Path.GetFileName(uri.LocalPath));
            await DownloadAsync(uri, file, onPercent);

            Process process;
            // Held open, so that the file that was checked is the file that runs
            using (File.Open(file, FileMode.Open, FileAccess.Read, FileShare.Read))
            {
                CheckSignature(file, Servers[uri.Host]);
                process = Process.Start(new ProcessStartInfo(file) { UseShellExecute = true })!;
            }
            using (process)
            {
                Log.Write("Opened the maker's installer: " + Path.GetFileName(file));
                onOpened();
                await Task.Run(() => process.WaitForExit());
                Log.Write($"The maker's installer ended with {process.ExitCode}");
            }
        }
        finally
        {
            try
            {
                Directory.Delete(folder, true);
            }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException)
            {
                // Part of the installer still runs; Windows clears the temporary folder later
            }
        }
    }

    private static async Task DownloadAsync(Uri uri, string file, Action<int> onPercent)
    {
        ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
        using var stalled = new CancellationTokenSource(StallTimeout);
        using var response = await Http.GetAsync(uri, HttpCompletionOption.ResponseHeadersRead, stalled.Token);
        response.EnsureSuccessStatusCode();
        var size = response.Content.Headers.ContentLength ?? 0;
        if (size is <= 0 or > MaxBytes) throw new InvalidDataException($"Unexpected size {size}");

        using var source = await response.Content.ReadAsStreamAsync();
        // Reading does not listen to the token here, closing the stream does end it
        using var close = stalled.Token.Register(source.Dispose);
        using var target = File.Create(file);
        var buffer = new byte[128 * 1024];
        long done = 0;
        var percent = -1;
        int read;
        while ((read = await source.ReadAsync(buffer, 0, buffer.Length)) > 0)
        {
            stalled.CancelAfter(StallTimeout);
            await target.WriteAsync(buffer, 0, read);
            done += read;
            var now = (int)(done * 100 / size);
            if (now != percent) onPercent(percent = now);
        }
        if (done != size) throw new InvalidDataException($"Only {done} of {size} bytes arrived");
    }

    private static void CheckSignature(string file, string maker)
    {
        var result = VerifyTrust(file);
        if (result != 0) throw new InvalidDataException($"Signature is not valid: 0x{result:X8}");
        using var certificate = new X509Certificate2(X509Certificate.CreateFromSignedFile(file));
        var signer = certificate.GetNameInfo(X509NameType.SimpleName, false);
        if (signer != maker) throw new InvalidDataException("Signed by someone else: " + signer);
    }

    // Windows checks the signature the same way as for its own warning

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct TrustFile
    {
        public int Size;
        public string Path;
        public IntPtr File;
        public IntPtr Subject;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct TrustData
    {
        public int Size;
        public IntPtr Policy;
        public IntPtr Sip;
        public int Window;
        public int Revocation;
        public int Kind;
        public IntPtr File;
        public int StateAction;
        public IntPtr State;
        public IntPtr Url;
        public int Flags;
        public int Context;
        public IntPtr SignatureSettings;
    }

    [DllImport("wintrust.dll")]
    private static extern int WinVerifyTrust(IntPtr window, ref Guid action, ref TrustData data);

    private static int VerifyTrust(string path)
    {
        const int noWindow = 2, wholeChain = 1, isFile = 1;
        var action = new Guid("00AAC56B-CD44-11D0-8CC2-00C04FC295EE");
        var file = new TrustFile { Size = Marshal.SizeOf<TrustFile>(), Path = path };
        var pointer = Marshal.AllocHGlobal(file.Size);
        try
        {
            Marshal.StructureToPtr(file, pointer, false);
            var data = new TrustData
            {
                Size = Marshal.SizeOf<TrustData>(),
                Window = noWindow,
                Revocation = wholeChain,
                Kind = isFile,
                File = pointer,
            };
            return WinVerifyTrust(new IntPtr(-1), ref action, ref data);
        }
        finally
        {
            Marshal.DestroyStructure<TrustFile>(pointer);
            Marshal.FreeHGlobal(pointer);
        }
    }
}
