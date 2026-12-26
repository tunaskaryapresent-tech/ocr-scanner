using System;
using System.IO;
using System.IO.Pipes;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace KlikDo;

internal static class Program
{
    private const string AuthCallbackPrefix = "com.klikdo.scanner://auth-callback";
    private const int AnyProcess = -1;

    [DllImport("user32.dll")]
    private static extern bool AllowSetForegroundWindow(int processId);

    [STAThread]
    private static int Main(string[] args)
    {
        // Started by the open window with administrator rights, only for this one task
        if (args.Length == 2 && args[0] == ScannerDrivers.InstallArgument)
        {
            return ScannerDrivers.InstallAsAdministrator(args[1]);
        }

        // Windows starts the app a second time to hand over the Google login. That second
        // copy passes the link to the window that is already open and ends.
        var user = WindowsIdentity.GetCurrent().User?.Value ?? "user";
        var name = "KlikDo-" + user;
        var link = args.FirstOrDefault(a => a.StartsWith(AuthCallbackPrefix, StringComparison.OrdinalIgnoreCase)) ?? "";
        using var mutex = new Mutex(true, name, out var isFirst);
        if (!isFirst)
        {
            AllowSetForegroundWindow(AnyProcess);
            SendToOpenWindow(name, link);
            return 0;
        }

        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        AppDomain.CurrentDomain.UnhandledException += (_, e) => Log.Write("Unhandled: " + e.ExceptionObject);
        TaskScheduler.UnobservedTaskException += (_, e) =>
        {
            Log.Write("Unobserved: " + e.Exception);
            e.SetObserved();
        };

        using var form = new MainForm(link);
        ListenForOtherCopies(name, form);
        Application.Run(form);
        return 0;
    }

    private static void SendToOpenWindow(string pipeName, string link)
    {
        try
        {
            using var pipe = new NamedPipeClientStream(".", pipeName, PipeDirection.Out);
            pipe.Connect(5000);
            using var writer = new StreamWriter(pipe);
            writer.WriteLine(link);
        }
        catch (Exception e)
        {
            Log.Write("Could not reach the open window: " + e.Message);
        }
    }

    private static void ListenForOtherCopies(string pipeName, MainForm form)
    {
        var security = new PipeSecurity();
        security.AddAccessRule(new PipeAccessRule(
            WindowsIdentity.GetCurrent().User!, PipeAccessRights.FullControl,
            System.Security.AccessControl.AccessControlType.Allow));

        var thread = new Thread(() =>
        {
            while (true)
            {
                try
                {
                    using var pipe = new NamedPipeServerStream(
                        pipeName, PipeDirection.In, 1, PipeTransmissionMode.Byte, PipeOptions.None, 0, 0, security);
                    pipe.WaitForConnection();
                    using var reader = new StreamReader(pipe);
                    var link = reader.ReadLine() ?? "";
                    var isLogin = link.StartsWith(AuthCallbackPrefix, StringComparison.OrdinalIgnoreCase);
                    form.OnUi(() => form.ShowAgain(isLogin ? link : ""));
                }
                catch (Exception e)
                {
                    Log.Write("Pipe: " + e.Message);
                    Thread.Sleep(1000);
                }
            }
        }) { IsBackground = true };
        thread.Start();
    }
}
