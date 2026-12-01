using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Net;
using System.Text.RegularExpressions;
using System.Threading;

namespace RecLastMem.Desktop
{
    /// <summary>
    /// Windowless entry point. Starts RecLastMem.Service.exe hidden, waits for
    /// /api/health and then opens the dashboard.
    ///
    /// Flags:
    ///   --silent  start the service without opening the browser (autostart)
    ///   --stop    stop the running service and remove the instance lock
    /// </summary>
    internal static class Launcher
    {
        private const int DefaultPort = 47831;
        private const int HealthAttempts = 40;
        private const int HealthDelayMs = 500;

        [STAThread]
        private static int Main(string[] args)
        {
            bool silent = HasFlag(args, "--silent");
            string configDir = ServiceControl.ConfigDirectory();

            if (HasFlag(args, "--stop"))
            {
                ServiceControl.StopService(configDir, 0);
                return 0;
            }

            int port = ReadPort(configDir);
            string baseUrl = "http://127.0.0.1:" + port.ToString(CultureInfo.InvariantCulture);

            if (!IsHealthy(baseUrl))
            {
                string exeDir = AppDomain.CurrentDomain.BaseDirectory;
                string servicePath = Path.Combine(exeDir, "RecLastMem.Service.exe");
                if (!File.Exists(servicePath))
                {
                    if (!silent)
                    {
                        ServiceControl.ShowError("RecLastMem.Service.exe was not found next to the launcher.\r\n\r\n" + servicePath);
                    }
                    return 2;
                }

                try
                {
                    ProcessStartInfo info = new ProcessStartInfo(servicePath);
                    info.WorkingDirectory = exeDir;
                    info.UseShellExecute = false;
                    info.CreateNoWindow = true;
                    info.WindowStyle = ProcessWindowStyle.Hidden;
                    Process.Start(info);
                }
                catch (Exception error)
                {
                    if (!silent)
                    {
                        ServiceControl.ShowError("RecLastMem could not be started.\r\n\r\n" + error.Message);
                    }
                    return 3;
                }

                bool ready = false;
                for (int attempt = 0; attempt < HealthAttempts; attempt++)
                {
                    Thread.Sleep(HealthDelayMs);
                    if (IsHealthy(baseUrl))
                    {
                        ready = true;
                        break;
                    }
                }

                if (!ready)
                {
                    if (!silent)
                    {
                        ServiceControl.ShowError(
                            "RecLastMem did not answer on " + baseUrl + ".\r\n\r\n" +
                            "Check the log: " + Path.Combine(configDir, "logs", "reclastmem.log"));
                    }
                    return 4;
                }
            }

            if (!silent)
            {
                ServiceControl.OpenUrl(baseUrl);
            }
            return 0;
        }

        private static bool HasFlag(string[] args, string name)
        {
            for (int index = 0; index < args.Length; index++)
            {
                if (string.Equals(args[index], name, StringComparison.OrdinalIgnoreCase))
                {
                    return true;
                }
            }
            return false;
        }

        /// <summary>Reads the port from config.json; falls back to the default.</summary>
        private static int ReadPort(string configDir)
        {
            try
            {
                string file = Path.Combine(configDir, "config.json");
                if (!File.Exists(file))
                {
                    return DefaultPort;
                }
                string json = File.ReadAllText(file);
                Match match = Regex.Match(json, "\"port\"\\s*:\\s*(\\d+)");
                if (match.Success)
                {
                    int port;
                    if (int.TryParse(
                            match.Groups[1].Value,
                            NumberStyles.Integer,
                            CultureInfo.InvariantCulture,
                            out port) && port >= 1024 && port <= 65535)
                    {
                        return port;
                    }
                }
            }
            catch
            {
                // A broken config is handled by the service itself.
            }
            return DefaultPort;
        }

        private static bool IsHealthy(string baseUrl)
        {
            try
            {
                HttpWebRequest request = (HttpWebRequest)WebRequest.Create(baseUrl + "/api/health");
                request.Method = "GET";
                request.Timeout = 1500;
                request.ReadWriteTimeout = 1500;
                request.Proxy = null;
                using (HttpWebResponse response = (HttpWebResponse)request.GetResponse())
                {
                    return response.StatusCode == HttpStatusCode.OK;
                }
            }
            catch
            {
                return false;
            }
        }

    }
}
