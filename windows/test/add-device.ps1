# Adds pretend devices that Windows sees as connected scanners without a driver.
# Usage: add-device.ps1 "USB\VID_04B8&PID_0142" ...   (as administrator)
param([Parameter(Mandatory, ValueFromRemainingArguments)][string[]]$HardwareIds)

Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;

public static class PretendDevice
{
    [StructLayout(LayoutKind.Sequential)]
    private struct DeviceInfo { public int Size; public Guid Class; public int Instance; public IntPtr Reserved; }

    [DllImport("setupapi.dll", SetLastError = true)]
    private static extern IntPtr SetupDiCreateDeviceInfoList(IntPtr classGuid, IntPtr window);
    [DllImport("setupapi.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern bool SetupDiCreateDeviceInfoW(IntPtr set, string name, ref Guid classGuid, string description, IntPtr window, int flags, ref DeviceInfo info);
    [DllImport("setupapi.dll", SetLastError = true)]
    private static extern bool SetupDiSetDeviceRegistryPropertyW(IntPtr set, ref DeviceInfo info, int property, byte[] value, int size);
    [DllImport("setupapi.dll", SetLastError = true)]
    private static extern bool SetupDiCallClassInstaller(int function, IntPtr set, ref DeviceInfo info);

    public static void Add(string hardwareId)
    {
        const int generateId = 1, hardwareIdProperty = 1, registerDevice = 0x19;
        var none = Guid.Empty;
        var info = new DeviceInfo { Size = Marshal.SizeOf(typeof(DeviceInfo)) };
        var set = SetupDiCreateDeviceInfoList(IntPtr.Zero, IntPtr.Zero);
        var value = Encoding.Unicode.GetBytes(hardwareId + "\0\0");
        if (!SetupDiCreateDeviceInfoW(set, "KLIKDOTEST", ref none, null, IntPtr.Zero, generateId, ref info)
            || !SetupDiSetDeviceRegistryPropertyW(set, ref info, hardwareIdProperty, value, value.Length)
            || !SetupDiCallClassInstaller(registerDevice, set, ref info)) throw new Win32Exception();
    }
}
'@

foreach ($id in $HardwareIds) { [PretendDevice]::Add($id) }
pnputil /scan-devices | Out-Null
