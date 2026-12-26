using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace KlikDo;

/// <summary>
/// The KlikDo window: shows the KlikDo site and gives it what a browser cannot, namely
/// scanners, a watched folder and Google login through the normal browser.
/// The messages are described in src/utils/windowsApp.ts.
/// </summary>
internal sealed class MainForm : Form
{
    private const string WebViewDownload = "https://go.microsoft.com/fwlink/p/?LinkId=2124703";

    // Scans from the watched folder and files from other devices keep coming in while minimised
    private const string BrowserArguments = "--disable-background-timer-throttling"
        + " --disable-renderer-backgrounding --disable-backgrounding-occluded-windows"
#if TEST_BUILD
        + " --remote-debugging-port=9222"
#endif
        ;

    private static readonly Uri KlikDoSite = SiteAddress();

    private readonly JavaScriptSerializer _json = new() { MaxJsonLength = int.MaxValue };
    private readonly WebView2 _web = new() { Dock = DockStyle.Fill, DefaultBackgroundColor = Color.White };
    private readonly Panel _offline = new() { Dock = DockStyle.Fill, BackColor = Color.White, Visible = false };
    private readonly ScannerService _scanners = new();
    private readonly ScannerDrivers _drivers;
    // Windows reports a new device in many small steps
    private readonly Timer _devicesChanged = new() { Interval = 3000 };
    private bool _scannersWanted;
    private readonly FolderWatcher _folder;
    private readonly string _folderSetting = Path.Combine(Log.DataFolder, "folder.txt");
    private readonly List<string> _waiting = new();
    private string? _watchedFolder;
    private bool _pageReady;

    public MainForm(string loginLink)
    {
        Text = "KlikDo";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        AutoScaleMode = AutoScaleMode.Dpi;
        ClientSize = new Size(1320, 840);
        MinimumSize = new Size(420, 560);
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.White;
        BuildOfflinePanel();
        Controls.Add(_web);
        Controls.Add(_offline);

        _drivers = new ScannerDrivers(SendDrivers);
        _devicesChanged.Tick += async (_, _) =>
        {
            _devicesChanged.Stop();
            if (!_scanners.IsScanning) await CheckDriversAsync(false);
        };
        _folder = new FolderWatcher(files => OnUi(() => SendFiles(files)));
        if (loginLink.Length > 0) Send(new { type = "auth", url = loginLink });
        Load += async (_, _) =>
        {
            // On a small screen the window would hang over the edges
            var screen = Screen.FromControl(this).WorkingArea;
            if (Width >= screen.Width || Height >= screen.Height) WindowState = FormWindowState.Maximized;
            await StartAsync();
        };
    }

    private static Uri SiteAddress()
    {
#if TEST_BUILD
        var test = Environment.GetEnvironmentVariable("KLIKDO_TEST_SITE");
        if (!string.IsNullOrEmpty(test)) return new Uri(test);
#endif
        return new Uri("https://ocr-scanner-rho.vercel.app/");
    }

    private static bool IsOwnSite(string address) =>
        Uri.TryCreate(address, UriKind.Absolute, out var uri)
        && Uri.Compare(uri, KlikDoSite, UriComponents.SchemeAndServer, UriFormat.Unescaped, StringComparison.OrdinalIgnoreCase) == 0;

    public void OnUi(Action action)
    {
        if (IsDisposed || !IsHandleCreated) return;
        try
        {
            BeginInvoke(action);
        }
        catch (InvalidOperationException)
        {
            // The window closed in the meantime
        }
    }

    public void ShowAgain(string loginLink)
    {
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        Activate();
        if (loginLink.Length > 0) Send(new { type = "auth", url = loginLink });
    }

    private async Task StartAsync()
    {
        try
        {
            var environment = await CoreWebView2Environment.CreateAsync(
                null, Path.Combine(Log.DataFolder, "WebView2"),
                new CoreWebView2EnvironmentOptions { AdditionalBrowserArguments = BrowserArguments });
            await _web.EnsureCoreWebView2Async(environment);
        }
        catch (Exception e)
        {
            Log.Write("WebView2: " + e);
            var answer = MessageBox.Show(this,
                "KlikDo memerlukan Microsoft Edge WebView2, komponen gratis dari Microsoft.\n\n"
                + "Unduh dan pasang sekarang? Setelah itu, buka KlikDo lagi.",
                "KlikDo", MessageBoxButtons.YesNo, MessageBoxIcon.Information);
            if (answer == DialogResult.Yes) OpenOutside(WebViewDownload);
            Close();
            return;
        }

        var core = _web.CoreWebView2;
        core.Settings.UserAgent += " KlikDoWindows/" + Application.ProductVersion;
        core.Settings.IsStatusBarEnabled = false;
#if !TEST_BUILD
        core.Settings.AreDevToolsEnabled = false;
#endif
        core.WebMessageReceived += OnMessage;
        core.NavigationStarting += (_, e) =>
        {
            // Only KlikDo itself runs in this window, because it can reach the scanner
            if (IsOwnSite(e.Uri))
            {
                _pageReady = false;
                return;
            }
            e.Cancel = true;
            OpenOutside(e.Uri);
        };
        core.NewWindowRequested += (_, e) =>
        {
            e.Handled = true;
            OpenOutside(e.Uri);
        };
        core.NavigationCompleted += (_, e) =>
        {
            var failed = !e.IsSuccess
                && e.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled
                && e.HttpStatusCode == 0;
            _offline.Visible = failed;
            _web.Visible = !failed;
        };
        core.PermissionRequested += (_, e) =>
        {
            if (!IsOwnSite(e.Uri)) e.State = CoreWebView2PermissionState.Deny;
            else if (e.PermissionKind is CoreWebView2PermissionKind.Camera
                     or CoreWebView2PermissionKind.MultipleAutomaticDownloads)
                e.State = CoreWebView2PermissionState.Allow;
        };
        core.DownloadStarting += (_, e) => _folder.IgnoreOwnDownload(e.ResultFilePath);
        core.ProcessFailed += (_, e) =>
        {
            Log.Write("Page stopped: " + e.ProcessFailedKind);
            if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited) core.Reload();
        };

        RestoreFolder();
        core.Navigate(KlikDoSite.AbsoluteUri);
    }

    private static void OpenOutside(string address)
    {
        if (!Uri.TryCreate(address, UriKind.Absolute, out var uri)) return;
        if (uri.Scheme != Uri.UriSchemeHttps && uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeMailto) return;
        try
        {
            Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true });
        }
        catch (Exception e)
        {
            Log.Write("Could not open the browser: " + e.Message);
        }
    }

    // Messages to the page

    /// <summary>Kept until the page is there to receive it, so that no login or scan gets lost</summary>
    private void Send(object message)
    {
        var json = _json.Serialize(message);
        if (_pageReady) _web.CoreWebView2.PostWebMessageAsJson(json);
        else _waiting.Add(json);
    }

    private void SendFiles(IReadOnlyList<ScannedFile> files)
    {
        for (var i = 0; i < files.Count; i++)
        {
            Send(new
            {
                type = "folderFile",
                name = files[i].Name,
                mime = files[i].Mime,
                data = Convert.ToBase64String(files[i].Data),
                isLast = i == files.Count - 1,
            });
        }
    }

    private void SendFolder() => Send(new
    {
        type = "folder",
        path = _watchedFolder,
        scanSnapPath = FolderWatcher.FindScanSnapFolder(),
    });

    // Messages from the page

    private void OnMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (!IsOwnSite(e.Source)) return;
        try
        {
            var message = _json.Deserialize<Dictionary<string, object?>>(e.WebMessageAsJson);
            string Text(string key) => message.TryGetValue(key, out var value) ? value as string ?? "" : "";

            switch (Text("type"))
            {
                case "ready":
                    _pageReady = true;
                    foreach (var json in _waiting) _web.CoreWebView2.PostWebMessageAsJson(json);
                    _waiting.Clear();
                    SendFolder();
                    break;
                case "findScanners":
                    _scannersWanted = true;
                    _ = FindScannersAsync();
                    _ = CheckDriversAsync(true);
                    break;
                case "installDriver":
                    _ = InstallDriverAsync(() => _drivers.InstallAsync(Text("id")));
                    break;
                case "installMakerDriver":
                    _ = InstallDriverAsync(() => _drivers.InstallFromMakerAsync(Text("id"), Text("url")));
                    break;
                case "scan":
                    _ = ScanAsync(new ScanRequest
                    {
                        ScannerId = Text("scannerId"),
                        Source = Text("source"),
                        Color = Text("color"),
                        Paper = Text("paper"),
                        Dpi = message.TryGetValue("dpi", out var dpi) && dpi is int number ? number : 300,
                        UseDriverWindow = message.TryGetValue("useDriverWindow", out var own) && own is true,
                    });
                    break;
                case "findScannerApps":
                    _ = SendScannerAppsAsync();
                    break;
                case "openScannerApp":
                    ScannerApps.Open(Text("id"));
                    break;
                case "cancelScan":
                    _scanners.Cancel();
                    break;
                case "openUrl":
                    OpenOutside(Text("url"));
                    break;
                case "chooseFolder":
                    // Opened after this event ends: WebView2 does not allow a dialog inside it
                    OnUi(ChooseFolder);
                    break;
                case "useScanSnapFolder":
                    if (FolderWatcher.FindScanSnapFolder() is { } scanSnap) SetFolder(scanSnap);
                    break;
                case "stopFolder":
                    SetFolder(null);
                    break;
            }
        }
        catch (Exception error)
        {
            Log.Write("Message: " + error);
        }
    }

    private Task FindScannersAsync() => _scanners.FindAsync((machines, done) => OnUi(() => Send(new
    {
        type = "scanners",
        scanners = machines.Select(m => new { id = m.Id, name = m.Name }).ToArray(),
        done,
    })));

    // Drivers

    protected override void WndProc(ref Message m)
    {
        const int deviceChange = 0x0219;
        if (m.Msg == deviceChange && _scannersWanted)
        {
            _devicesChanged.Stop();
            _devicesChanged.Start();
        }
        base.WndProc(ref m);
    }

    private async Task CheckDriversAsync(bool searchAgain)
    {
        // The machine has just got its driver, from here or from the maker's own installer
        if (await _drivers.CheckAsync(searchAgain) && !_scanners.IsScanning) await FindScannersAsync();
    }

    private async Task InstallDriverAsync(Func<Task> install)
    {
        await install();
        await CheckDriversAsync(false);
    }

    private void SendDrivers(IReadOnlyList<MissingDriver> machines)
    {
        var drivers = machines.Select(m => new { id = m.Id, name = m.Name, state = m.State, percent = m.Percent }).ToArray();
        OnUi(() => Send(new { type = "missingDrivers", drivers }));
    }

    private async Task SendScannerAppsAsync()
    {
        var apps = await Task.Run(ScannerApps.Find);
        Send(new { type = "scannerApps", apps = apps.Select(a => new { id = a.Id, name = a.Name }).ToArray() });
    }

    private async Task ScanAsync(ScanRequest request)
    {
        string? error = null;
        var pages = 0;
        var window = Handle;
        try
        {
            await Task.Run(() => _scanners.ScanAsync(request, window, (number, jpeg) =>
            {
                var data = Convert.ToBase64String(jpeg);
                OnUi(() =>
                {
                    pages = number;
                    Send(new { type = "scanPage", number, data });
                });
            }));
        }
        catch (Exception e)
        {
            error = ScannerService.Explain(e);
        }
        // Queued behind the pages, so that it never overtakes the last one
        OnUi(() => Send(new { type = "scanDone", pages, error }));
    }

    // Watched folder

    private void RestoreFolder()
    {
        try
        {
            if (!File.Exists(_folderSetting)) return;
            var folder = File.ReadAllText(_folderSetting).Trim();
            if (folder.Length == 0) return;
            _watchedFolder = folder;
            // A network drive may connect later; the watcher keeps trying
            _folder.Watch(folder);
        }
        catch (Exception e)
        {
            Log.Write("Folder setting: " + e.Message);
        }
    }

    private void ChooseFolder()
    {
        using var dialog = new FolderBrowserDialog
        {
            Description = "Pilih folder tempat mesin scanner menyimpan hasilnya",
            ShowNewFolderButton = true,
            SelectedPath = _watchedFolder ?? "",
        };
        if (dialog.ShowDialog(this) == DialogResult.OK) SetFolder(dialog.SelectedPath);
    }

    private void SetFolder(string? folder)
    {
        if (!_folder.Watch(folder))
        {
            _folder.Watch(_watchedFolder);
            Send(new { type = "folderError", message = "Folder ini tidak bisa dipantau. Pilih folder lain." });
            return;
        }
        _watchedFolder = folder;
        Directory.CreateDirectory(Log.DataFolder);
        File.WriteAllText(_folderSetting, folder ?? "");
        SendFolder();
    }

    private void BuildOfflinePanel()
    {
        var text = new Label
        {
            Text = "KlikDo belum bisa dibuka.\nPeriksa koneksi internet, lalu coba lagi.",
            Font = new Font("Segoe UI", 12f),
            AutoSize = true,
            TextAlign = ContentAlignment.MiddleCenter,
            Anchor = AnchorStyles.None,
        };
        var retry = new Button
        {
            Text = "Coba Lagi",
            Font = new Font("Segoe UI Semibold", 11f),
            AutoSize = true,
            Padding = new Padding(18, 6, 18, 6),
            BackColor = Color.FromArgb(25, 103, 255),
            ForeColor = Color.White,
            FlatStyle = FlatStyle.Flat,
            Anchor = AnchorStyles.None,
            Margin = new Padding(0, 18, 0, 0),
        };
        retry.Click += (_, _) => _web.CoreWebView2?.Navigate(KlikDoSite.AbsoluteUri);
        var layout = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 1, RowCount = 4 };
        layout.RowStyles.Add(new RowStyle(SizeType.Percent, 50));
        layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        layout.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        layout.RowStyles.Add(new RowStyle(SizeType.Percent, 50));
        layout.Controls.Add(text, 0, 1);
        layout.Controls.Add(retry, 0, 2);
        _offline.Controls.Add(layout);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            _devicesChanged.Dispose();
            _folder.Dispose();
            _scanners.Dispose();
        }
        base.Dispose(disposing);
    }
}
