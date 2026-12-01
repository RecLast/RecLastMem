using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

namespace RecLastMem.Desktop
{
    /// <summary>Shared helpers for the launcher and the tray icon.</summary>
    internal static class ServiceControl
    {
        internal static string ConfigDirectory()
        {
            string custom = Environment.GetEnvironmentVariable("RECLASTMEM_CONFIG_DIR");
            if (!string.IsNullOrEmpty(custom))
            {
                return Path.GetFullPath(custom);
            }
            return Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
                "RecLastMem");
        }

        /// <summary>
        /// Kills the service only when the PID still points at a RecLastMem
        /// process, so a recycled PID can never kill an unrelated program.
        /// </summary>
        internal static void StopService(string configDir, int preferredPid)
        {
            int pid = preferredPid;
            string lockFile = Path.Combine(configDir, "instance.lock");

            if (pid <= 0)
            {
                try
                {
                    if (File.Exists(lockFile))
                    {
                        int.TryParse(File.ReadAllText(lockFile).Trim(), out pid);
                    }
                }
                catch
                {
                    pid = 0;
                }
            }

            if (pid > 0)
            {
                try
                {
                    Process process = Process.GetProcessById(pid);
                    if (process.ProcessName.IndexOf("RecLastMem", StringComparison.OrdinalIgnoreCase) >= 0)
                    {
                        process.Kill();
                        process.WaitForExit(5000);
                    }
                }
                catch
                {
                    // Already gone.
                }
            }

            // The tray runs in its own process. Stop it too, otherwise an
            // uninstall cannot delete RecLastMem.Tray.exe while it is running.
            // When the tray itself calls this, it exits through its own path.
            if (!string.Equals(
                    Process.GetCurrentProcess().ProcessName,
                    "RecLastMem.Tray",
                    StringComparison.OrdinalIgnoreCase))
            {
                try
                {
                    foreach (Process tray in Process.GetProcessesByName("RecLastMem.Tray"))
                    {
                        try
                        {
                            tray.Kill();
                            tray.WaitForExit(3000);
                        }
                        catch
                        {
                            // Already gone.
                        }
                    }
                }
                catch
                {
                    // Enumeration failed; the tray health check still exits it.
                }
            }

            try
            {
                if (File.Exists(lockFile))
                {
                    File.Delete(lockFile);
                }
            }
            catch
            {
                // The service may still own the file for a moment.
            }
        }

        internal static void OpenUrl(string url)
        {
            try
            {
                ProcessStartInfo info = new ProcessStartInfo(url);
                info.UseShellExecute = true;
                Process.Start(info);
            }
            catch
            {
                // The dashboard is still reachable manually.
            }
        }

        internal static void OpenFolder(string folder)
        {
            try
            {
                if (!string.IsNullOrEmpty(folder) && Directory.Exists(folder))
                {
                    ProcessStartInfo info = new ProcessStartInfo("explorer.exe", "\"" + folder + "\"");
                    info.UseShellExecute = false;
                    Process.Start(info);
                }
            }
            catch
            {
                // Nothing to do.
            }
        }

        internal static void ShowError(string message)
        {
            MessageBox.Show(message, "RecLastMem", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }
}
