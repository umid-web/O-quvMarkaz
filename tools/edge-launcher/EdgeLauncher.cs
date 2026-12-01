using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;
using Microsoft.Win32;

internal static class EdgeLauncher
{
    private const string LocalSite = "http://127.0.0.1:5180";

    [STAThread]
    private static void Main()
    {
        try
        {
            var edge = FindEdge();
            if (edge == null)
                throw new InvalidOperationException("Microsoft Edge topilmadi.");

            Process.Start(new ProcessStartInfo(edge, "--app=" + LocalSite)
                { UseShellExecute = false });
        }
        catch (Exception error)
        {
            MessageBox.Show(error.Message, "EduControl Pro", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

    private static string FindEdge()
    {
        const string appPath = @"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe";
        foreach (var hive in new[] { Registry.CurrentUser, Registry.LocalMachine })
        {
            using (var key = hive.OpenSubKey(appPath))
            {
                var path = key == null ? null : key.GetValue(null) as string;
                if (File.Exists(path))
                    return path;
            }
        }

        foreach (var folder in new[] { Environment.SpecialFolder.ProgramFilesX86,
            Environment.SpecialFolder.ProgramFiles, Environment.SpecialFolder.LocalApplicationData })
        {
            var path = Path.Combine(Environment.GetFolderPath(folder), @"Microsoft\Edge\Application\msedge.exe");
            if (File.Exists(path))
                return path;
        }
        return null;
    }
}
