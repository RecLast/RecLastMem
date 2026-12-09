using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Net;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace RecLastMem.Desktop
{
    /// <summary>
    /// Branded tray icon. Runs as its own RecLastMem executable so Windows shows
    /// "RecLastMem" on notifications instead of the PowerShell host name.
    /// </summary>
    internal static class Tray
    {
        private static NotifyIcon notifyIcon;
        private static ContextMenuStrip menu;
        private static ToolStripMenuItem openItem;
        private static ToolStripMenuItem memoryItem;
        private static ToolStripMenuItem notificationsItem;
        private static ToolStripMenuItem exitItem;
        private static Timer healthTimer;
        private static Timer balloonTimer;

        private static int port = 47831;
        private static int servicePid;
        private static string memoryRoot = "";
        private static string token = "";
        private static string baseUrl = "";
        private static string configDir = "";
        private static int failures;
        private static bool exiting;
        private static DateTime lastStringsFetch = DateTime.MinValue;

        private static string textOpen = "Open dashboard";
        private static string textMemory = "Open memory folder";
        private static string textNotifications = "Notifications";
        private static string textNotificationsOn = "Turn notifications off";
        private static string textNotificationsOff = "Turn notifications on";
        private static string textExit = "Stop and exit";
        private static string textBalloon = "Running in the background. Double-click the icon to open the dashboard.";
        private static bool notificationsEnabled = true;

        [STAThread]
        private static void Main(string[] args)
        {
            port = ArgInt(args, "--port", 47831);
            servicePid = ArgInt(args, "--service-pid", 0);
            memoryRoot = ArgString(args, "--memory-root", "");
            token = Environment.GetEnvironmentVariable("RECLASTMEM_TRAY_TOKEN");
            if (string.IsNullOrEmpty(token))
            {
                token = ArgString(args, "--token", "");
            }
            configDir = ServiceControl.ConfigDirectory();
            baseUrl = "http://127.0.0.1:" + port.ToString(CultureInfo.InvariantCulture);

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            menu = new ContextMenuStrip();
            openItem = new ToolStripMenuItem(textOpen);
            openItem.Click += delegate { ServiceControl.OpenUrl(baseUrl); };
            memoryItem = new ToolStripMenuItem(textMemory);
            memoryItem.Click += delegate { ServiceControl.OpenFolder(memoryRoot); };
            notificationsItem = new ToolStripMenuItem(textNotificationsOn);
            notificationsItem.Click += delegate { ToggleNotifications(); };
            exitItem = new ToolStripMenuItem(textExit);
            exitItem.Click += delegate { StopAndExit(); };

            menu.Items.Add(openItem);
            menu.Items.Add(memoryItem);
            menu.Items.Add(notificationsItem);
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add(exitItem);
            menu.Opening += delegate
            {
                RefreshStrings();
                RefreshNotificationState();
            };

            notifyIcon = new NotifyIcon();
            notifyIcon.Icon = LoadIcon();
            notifyIcon.Text = "RecLastMem";
            notifyIcon.ContextMenuStrip = menu;
            notifyIcon.Visible = true;
            notifyIcon.MouseUp += delegate(object sender, MouseEventArgs e)
            {
                if (e.Button == MouseButtons.Left)
                {
                    ServiceControl.OpenUrl(baseUrl);
                }
            };
            notifyIcon.BalloonTipClicked += delegate { ServiceControl.OpenUrl(baseUrl); };

            RefreshStrings();
            RefreshNotificationState();
            notifyIcon.ShowBalloonTip(3000, "RecLastMem", textBalloon, ToolTipIcon.Info);

            healthTimer = new Timer();
            healthTimer.Interval = 5000;
            healthTimer.Tick += delegate { CheckHealth(); };
            healthTimer.Start();

            balloonTimer = new Timer();
            balloonTimer.Interval = 30000;
            balloonTimer.Tick += delegate { CheckBalloons(); };
            balloonTimer.Start();

            Application.Run();
        }

        private static string ArgString(string[] args, string name, string fallback)
        {
            for (int index = 0; index < args.Length - 1; index++)
            {
                if (string.Equals(args[index], name, StringComparison.OrdinalIgnoreCase))
                {
                    return args[index + 1];
                }
            }
            return fallback;
        }

        private static int ArgInt(string[] args, string name, int fallback)
        {
            string value = ArgString(args, name, "");
            int parsed;
            if (int.TryParse(value, NumberStyles.Integer, CultureInfo.InvariantCulture, out parsed))
            {
                return parsed;
            }
            return fallback;
        }

        private static Icon LoadIcon()
        {
            try
            {
                Icon extracted = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
                if (extracted != null)
                {
                    return extracted;
                }
            }
            catch
            {
                // Fall through to the generic icon.
            }
            return SystemIcons.Application;
        }

        /// <summary>Fetches menu labels from the service, at most every 30 seconds.</summary>
        private static void RefreshStrings()
        {
            if ((DateTime.UtcNow - lastStringsFetch).TotalSeconds < 30)
            {
                return;
            }
            lastStringsFetch = DateTime.UtcNow;

            string json = HttpGet("/api/tray/strings");
            if (json == null)
            {
                return;
            }

            try
            {
                JavaScriptSerializer serializer = new JavaScriptSerializer();
                Dictionary<string, object> root = serializer.Deserialize<Dictionary<string, object>>(json);
                object stringsObject;
                if (root == null || !root.TryGetValue("strings", out stringsObject))
                {
                    return;
                }

                Dictionary<string, object> strings = stringsObject as Dictionary<string, object>;
                if (strings == null)
                {
                    return;
                }

                textOpen = GetString(strings, "open", textOpen);
                textMemory = GetString(strings, "memory", textMemory);
                textNotifications = GetString(strings, "notifications", textNotifications);
                textNotificationsOn = GetString(strings, "notificationsOn", textNotificationsOn);
                textNotificationsOff = GetString(strings, "notificationsOff", textNotificationsOff);
                textExit = GetString(strings, "quit", textExit);
                textBalloon = GetString(strings, "balloon", textBalloon);

                openItem.Text = textOpen;
                memoryItem.Text = textMemory;
                notificationsItem.Text = notificationsEnabled ? textNotificationsOn : textNotificationsOff;
                exitItem.Text = textExit;
            }
            catch
            {
                // Keep the previous labels when the payload is unexpected.
            }
        }

        private static string GetString(Dictionary<string, object> values, string key, string fallback)
        {
            object value;
            if (values.TryGetValue(key, out value) && value is string && ((string)value).Length > 0)
            {
                return (string)value;
            }
            return fallback;
        }

        private static string HttpGet(string path)
        {
            try
            {
                HttpWebRequest request = (HttpWebRequest)WebRequest.Create(baseUrl + path);
                request.Method = "GET";
                request.Timeout = 2000;
                request.ReadWriteTimeout = 2000;
                request.Proxy = null;
                if (!string.IsNullOrEmpty(token))
                {
                    request.Headers["x-reclastmem-token"] = token;
                }
                using (HttpWebResponse response = (HttpWebResponse)request.GetResponse())
                using (StreamReader reader = new StreamReader(response.GetResponseStream(), Encoding.UTF8))
                {
                    return reader.ReadToEnd();
                }
            }
            catch
            {
                return null;
            }
        }

        private static void RefreshNotificationState()
        {
            string json = HttpGet("/api/notifications/settings");
            if (json == null)
            {
                return;
            }
            try
            {
                JavaScriptSerializer serializer = new JavaScriptSerializer();
                Dictionary<string, object> root = serializer.Deserialize<Dictionary<string, object>>(json);
                object settingsObject;
                if (root == null || !root.TryGetValue("notifications", out settingsObject))
                {
                    return;
                }
                Dictionary<string, object> settings = settingsObject as Dictionary<string, object>;
                object enabled;
                if (settings != null && settings.TryGetValue("enabled", out enabled))
                {
                    notificationsEnabled = Convert.ToBoolean(enabled);
                }
                notificationsItem.Text = notificationsEnabled ? textNotificationsOn : textNotificationsOff;
            }
            catch
            {
                // Keep the previous state.
            }
        }

        private static void ToggleNotifications()
        {
            bool next = !notificationsEnabled;
            string body = "{\"enabled\":" + (next ? "true" : "false") + "}";
            if (HttpSend("/api/notifications/settings", "PATCH", body) != null)
            {
                notificationsEnabled = next;
                notificationsItem.Text = notificationsEnabled ? textNotificationsOn : textNotificationsOff;
            }
        }

        private static void CheckBalloons()
        {
            if (!notificationsEnabled)
            {
                return;
            }
            string json = HttpGet("/api/notifications/for-tray");
            if (json == null)
            {
                return;
            }
            try
            {
                JavaScriptSerializer serializer = new JavaScriptSerializer();
                Dictionary<string, object> root = serializer.Deserialize<Dictionary<string, object>>(json);
                object listObject;
                if (root == null || !root.TryGetValue("notifications", out listObject))
                {
                    return;
                }
                object[] items = listObject as object[];
                if (items == null || items.Length == 0)
                {
                    return;
                }
                Dictionary<string, object> item = items[0] as Dictionary<string, object>;
                if (item == null)
                {
                    return;
                }
                string id = GetString(item, "id", "");
                string title = GetString(item, "title", "RecLastMem");
                string body = GetString(item, "body", "");
                if (title.Length > 63)
                {
                    title = title.Substring(0, 63);
                }
                if (body.Length > 255)
                {
                    body = body.Substring(0, 255);
                }
                notifyIcon.ShowBalloonTip(5000, title, body, ToolTipIcon.Info);
                if (id.Length > 0)
                {
                    HttpSend("/api/notifications/" + id + "/balloon", "POST", "{}");
                }
            }
            catch
            {
                // A malformed payload must never break the tray.
            }
        }

        private static string HttpSend(string path, string method, string body)
        {
            try
            {
                HttpWebRequest request = (HttpWebRequest)WebRequest.Create(baseUrl + path);
                request.Method = method;
                request.Timeout = 3000;
                request.ReadWriteTimeout = 3000;
                request.Proxy = null;
                request.ContentType = "application/json";
                if (!string.IsNullOrEmpty(token))
                {
                    request.Headers["x-reclastmem-token"] = token;
                }
                if (body != null)
                {
                    byte[] bytes = Encoding.UTF8.GetBytes(body);
                    request.ContentLength = bytes.Length;
                    using (System.IO.Stream stream = request.GetRequestStream())
                    {
                        stream.Write(bytes, 0, bytes.Length);
                    }
                }
                using (HttpWebResponse response = (HttpWebResponse)request.GetResponse())
                using (StreamReader reader = new StreamReader(response.GetResponseStream(), Encoding.UTF8))
                {
                    return reader.ReadToEnd();
                }
            }
            catch
            {
                return null;
            }
        }

        private static void CheckHealth()
        {
            if (exiting)
            {
                return;
            }

            bool healthy = HttpGet("/api/health") != null;
            if (servicePid > 0)
            {
                try
                {
                    Process service = Process.GetProcessById(servicePid);
                    healthy = healthy && !service.HasExited;
                }
                catch
                {
                    healthy = false;
                }
            }

            if (healthy)
            {
                failures = 0;
                return;
            }

            failures += 1;
            if (failures >= 3)
            {
                ExitTray();
            }
        }

        private static void StopAndExit()
        {
            if (exiting)
            {
                return;
            }
            exiting = true;
            ServiceControl.StopService(configDir, servicePid);
            ExitTray();
        }

        private static void ExitTray()
        {
            exiting = true;
            try
            {
                if (healthTimer != null)
                {
                    healthTimer.Stop();
                    healthTimer.Dispose();
                }
                if (balloonTimer != null)
                {
                    balloonTimer.Stop();
                    balloonTimer.Dispose();
                }
                if (notifyIcon != null)
                {
                    notifyIcon.Visible = false;
                    notifyIcon.Dispose();
                }
            }
            catch
            {
                // Already disposed.
            }
            Application.Exit();
        }
    }
}
