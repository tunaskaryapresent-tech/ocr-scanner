using System.Collections.Generic;
using System.Runtime.InteropServices;

namespace KlikDo;

/// <summary>Sorts like Windows Explorer, so that page 2 comes before page 10</summary>
internal sealed class NaturalOrder : IComparer<string>
{
    public static readonly NaturalOrder Instance = new();

    [DllImport("shlwapi.dll", CharSet = CharSet.Unicode)]
    private static extern int StrCmpLogicalW(string a, string b);

    public int Compare(string? a, string? b) => StrCmpLogicalW(a ?? "", b ?? "");
}
